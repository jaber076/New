package com.aurelia.assistant.voice

import android.content.Context
import android.os.SystemClock
import com.aurelia.assistant.data.AssistantConfig
import com.aurelia.assistant.data.AssistantState
import com.aurelia.assistant.data.LiveServerEvent
import com.aurelia.assistant.data.SessionUiState
import com.aurelia.assistant.data.Speaker
import com.aurelia.assistant.data.ThemeMode
import com.aurelia.assistant.data.TranscriptEntry
import com.aurelia.assistant.tools.ToolRegistry
import com.aurelia.assistant.tools.ToolResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

class VoiceSessionController(
    context: Context,
    private val toolRegistry: ToolRegistry,
    private val networkMonitor: NetworkMonitor,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private val _uiState = MutableStateFlow(SessionUiState())
    val uiState: StateFlow<SessionUiState> = _uiState.asStateFlow()

    private val liveClient = GeminiLiveClient(toolRegistry)

    private val audioFocus = AudioFocusController(
        context = context,
        onFocusLost = { permanent ->
            if (permanent) {
                stopSession()
            } else {
                playbackEngine.interruptImmediately()
            }
        },
    )

    private val playbackEngine = AudioPlaybackEngine(
        scope = scope,
        onFirstChunkPlayed = { playedAtMs ->
            cancelThinkingWatchdog()
            val speechEnd = lastSpeechEndMs
            val latency = if (speechEnd > 0L) (playedAtMs - speechEnd).coerceAtLeast(0L) else null
            lastSpeechEndMs = 0L
            _uiState.update { state ->
                state.copy(
                    assistantState = AssistantState.SPEAKING,
                    debug = state.debug.copy(
                        lastLatencyMs = latency ?: state.debug.lastLatencyMs,
                        lastEvent = "firstAudioChunk",
                    ),
                )
            }
        },
    )

    private val captureEngine = AudioCaptureEngine(
        scope = scope,
        isAssistantSpeaking = { _uiState.value.assistantState == AssistantState.SPEAKING },
        onAudioChunk = { pcm -> liveClient.sendPcm16Audio(pcm) },
        onAudioLevel = { level -> _uiState.update { it.copy(audioLevel = level) } },
        onSpeechStarted = {
            cancelThinkingWatchdog()
            _uiState.update {
                it.copy(
                    assistantState = AssistantState.LISTENING,
                    debug = it.debug.copy(lastEvent = "vadSpeechStart"),
                )
            }
        },
        onSpeechEnded = { elapsedMs ->
            lastSpeechEndMs = elapsedMs
            playbackEngine.prepareNewTurn()
            _uiState.update {
                it.copy(
                    assistantState = AssistantState.THINKING,
                    debug = it.debug.copy(lastEvent = "vadSpeechEnd"),
                )
            }
            startThinkingWatchdog()
        },
        onBargeInDetected = {
            handleLocalBargeIn()
        },
    )

    @Volatile
    private var lastSpeechEndMs: Long = 0L
    @Volatile
    private var resumptionHandle: String? = null
    @Volatile
    private var activeNetworkHandle: Long? = null

    private var reconnectAttempt = 0
    private var thinkingWatchdogJob: Job? = null
    private var reconnectJob: Job? = null
    private var networkJob: Job? = null

    init {
        scope.launch {
            liveClient.events.collect { event -> handleServerEvent(event) }
        }
    }

    fun setMicPermission(granted: Boolean) {
        _uiState.update { it.copy(hasMicPermission = granted) }
    }

    fun toggleTheme() {
        _uiState.update { state ->
            val next = if (state.themeMode == ThemeMode.DARK) ThemeMode.LIGHT else ThemeMode.DARK
            state.copy(themeMode = next)
        }
    }

    fun startSession() {
        if (_uiState.value.isSessionActive) return
        if (!AssistantConfig.hasApiKey()) {
            _uiState.update {
                it.copy(
                    errorMessage = "Add GEMINI_API_KEY to local.properties and rebuild.",
                    debug = it.debug.copy(lastEvent = "missingApiKey"),
                )
            }
            return
        }
        if (!audioFocus.requestFocus()) {
            _uiState.update {
                it.copy(
                    errorMessage = "Could not acquire audio focus.",
                    debug = it.debug.copy(lastEvent = "audioFocusDenied"),
                )
            }
            return
        }

        reconnectAttempt = 0
        _uiState.update {
            it.copy(
                isSessionActive = true,
                assistantState = AssistantState.LISTENING,
                errorMessage = null,
                debug = it.debug.copy(lastEvent = "connecting"),
            )
        }

        playbackEngine.start()
        liveClient.connect(resumptionHandle)
        observeNetworkForReconnect()
    }

    fun stopSession() {
        cancelThinkingWatchdog()
        reconnectJob?.cancel()
        networkJob?.cancel()
        captureEngine.stop()
        playbackEngine.stop()
        liveClient.disconnect()
        audioFocus.abandonFocus()
        lastSpeechEndMs = 0L

        _uiState.update {
            it.copy(
                isSessionActive = false,
                assistantState = AssistantState.IDLE,
                audioLevel = 0f,
                debug = it.debug.copy(
                    isConnected = false,
                    lastEvent = "sessionStopped",
                ),
            )
        }
    }

    private fun handleLocalBargeIn() {
        playbackEngine.interruptImmediately()
        cancelThinkingWatchdog()
        lastSpeechEndMs = 0L
        _uiState.update {
            it.copy(
                assistantState = AssistantState.LISTENING,
                debug = it.debug.copy(lastEvent = "bargeIn"),
            )
        }
    }

    private fun handleServerEvent(event: LiveServerEvent) {
        when (event) {
            LiveServerEvent.SetupComplete -> {
                reconnectAttempt = 0
                if (_uiState.value.isSessionActive) {
                    captureEngine.start()
                }
                _uiState.update {
                    it.copy(
                        assistantState = AssistantState.LISTENING,
                        errorMessage = null,
                        debug = it.debug.copy(
                            isConnected = true,
                            lastEvent = "setupComplete",
                        ),
                    )
                }
            }

            is LiveServerEvent.AudioChunk -> {
                if (!_uiState.value.isSessionActive) return
                playbackEngine.enqueue(event.pcmBytes)
                _uiState.update {
                    it.copy(debug = it.debug.copy(lastEvent = "audioChunk"))
                }
            }

            is LiveServerEvent.InputTranscript -> {
                appendTranscript(Speaker.USER, event.text, isFinal = false)
                _uiState.update { it.copy(debug = it.debug.copy(lastEvent = "inputTranscript")) }
            }

            is LiveServerEvent.OutputTranscript -> {
                cancelThinkingWatchdog()
                appendTranscript(Speaker.ASSISTANT, event.text, isFinal = false)
                _uiState.update { it.copy(debug = it.debug.copy(lastEvent = "outputTranscript")) }
            }

            LiveServerEvent.TurnComplete -> {
                cancelThinkingWatchdog()
                finalizeLastEntries()
                playbackEngine.prepareNewTurn()
                // Stay in LISTENING — keep the single session open across turns
                _uiState.update { state ->
                    state.copy(
                        assistantState = if (state.isSessionActive) AssistantState.LISTENING else AssistantState.IDLE,
                        debug = state.debug.copy(lastEvent = "turnComplete"),
                    )
                }
            }

            LiveServerEvent.Interrupted -> {
                playbackEngine.interruptImmediately()
                cancelThinkingWatchdog()
                finalizeLastEntries()
                _uiState.update { state ->
                    state.copy(
                        assistantState = if (state.isSessionActive) AssistantState.LISTENING else AssistantState.IDLE,
                        debug = state.debug.copy(lastEvent = "interrupted"),
                    )
                }
            }

            is LiveServerEvent.SessionResumptionUpdate -> {
                if (event.resumable) {
                    resumptionHandle = event.handle
                }
                _uiState.update {
                    it.copy(
                        debug = it.debug.copy(
                            hasResumptionHandle = !resumptionHandle.isNullOrBlank(),
                            lastEvent = "sessionResumptionUpdate",
                        ),
                    )
                }
            }

            is LiveServerEvent.GoAway -> {
                _uiState.update { it.copy(debug = it.debug.copy(lastEvent = "goAway")) }
                if (_uiState.value.isSessionActive) {
                    scheduleReconnect(immediate = true, reason = "goAway")
                }
            }

            is LiveServerEvent.ToolCallRequest -> {
                scope.launch {
                    val result = toolRegistry.dispatch(event.name, event.argsJson)
                    val payload = when (result) {
                        is ToolResult.Success -> result.payloadJson
                        is ToolResult.Failure -> "{\"error\":\"${result.message}\"}"
                    }
                    liveClient.sendToolResponse(event.id, event.name, payload)
                }
                _uiState.update { it.copy(debug = it.debug.copy(lastEvent = "toolCall:${event.name}")) }
            }

            is LiveServerEvent.Closed -> {
                _uiState.update {
                    it.copy(debug = it.debug.copy(isConnected = false, lastEvent = "onClose(${event.code})"))
                }
                if (_uiState.value.isSessionActive) {
                    scheduleReconnect(immediate = false, reason = "onClose")
                }
            }

            is LiveServerEvent.Failure -> {
                _uiState.update {
                    it.copy(
                        debug = it.debug.copy(isConnected = false, lastEvent = "onFailure"),
                        errorMessage = event.message,
                    )
                }
                if (_uiState.value.isSessionActive) {
                    scheduleReconnect(immediate = false, reason = "onFailure")
                }
            }
        }
    }

    private fun startThinkingWatchdog() {
        cancelThinkingWatchdog()
        thinkingWatchdogJob = scope.launch {
            delay(AssistantConfig.THINKING_WATCHDOG_MS)
            if (_uiState.value.isSessionActive && _uiState.value.assistantState == AssistantState.THINKING) {
                lastSpeechEndMs = 0L
                _uiState.update {
                    it.copy(
                        assistantState = AssistantState.LISTENING,
                        debug = it.debug.copy(lastEvent = "thinkingWatchdogTimeout"),
                    )
                }
                // Re-sync session cleanly if connection stalled
                if (!_uiState.value.debug.isConnected) {
                    scheduleReconnect(immediate = true, reason = "watchdog")
                }
            }
        }
    }

    private fun cancelThinkingWatchdog() {
        thinkingWatchdogJob?.cancel()
        thinkingWatchdogJob = null
    }

    private fun observeNetworkForReconnect() {
        networkJob?.cancel()
        networkJob = scope.launch {
            networkMonitor.observeNetworkChanges().collect { netEvent ->
                if (!_uiState.value.isSessionActive) return@collect
                when (netEvent) {
                    is NetworkEvent.Available -> {
                        val previous = activeNetworkHandle
                        activeNetworkHandle = netEvent.networkHandle
                        if (previous != null && previous != netEvent.networkHandle) {
                            scheduleReconnect(immediate = true, reason = "networkChanged")
                        } else if (!_uiState.value.debug.isConnected) {
                            scheduleReconnect(immediate = true, reason = "networkRestored")
                        }
                    }
                    NetworkEvent.Lost -> {
                        _uiState.update {
                            it.copy(debug = it.debug.copy(isConnected = false, lastEvent = "networkLost"))
                        }
                    }
                }
            }
        }
    }

    private fun scheduleReconnect(immediate: Boolean, reason: String) {
        if (!_uiState.value.isSessionActive) return
        reconnectJob?.cancel()
        reconnectJob = scope.launch {
            val delayMs = if (immediate) {
                150L
            } else {
                val backoff = AssistantConfig.INITIAL_RECONNECT_DELAY_MS * (1L shl reconnectAttempt.coerceAtMost(3))
                reconnectAttempt++
                backoff.coerceAtMost(AssistantConfig.MAX_RECONNECT_DELAY_MS)
            }
            delay(delayMs)
            if (!_uiState.value.isSessionActive) return@launch
            _uiState.update {
                it.copy(
                    debug = it.debug.copy(
                        reconnectCount = it.debug.reconnectCount + 1,
                        lastEvent = "reconnecting:$reason",
                    ),
                )
            }
            liveClient.connect(resumptionHandle)
        }
    }

    private fun appendTranscript(speaker: Speaker, chunk: String, isFinal: Boolean) {
        _uiState.update { state ->
            val list = state.transcript.toMutableList()
            val last = list.lastOrNull()
            if (last != null && last.speaker == speaker && !last.isFinal) {
                val merged = if (last.text.endsWith(" ") || chunk.startsWith(" ")) {
                    last.text + chunk
                } else {
                    last.text + chunk
                }
                list[list.lastIndex] = last.copy(text = merged.trimStart(), isFinal = isFinal)
            } else {
                list.add(
                    TranscriptEntry(
                        id = UUID.randomUUID().toString(),
                        speaker = speaker,
                        text = chunk.trim(),
                        isFinal = isFinal,
                        timestampMs = SystemClock.elapsedRealtime(),
                    )
                )
            }
            state.copy(transcript = list)
        }
    }

    private fun finalizeLastEntries() {
        _uiState.update { state ->
            state.copy(transcript = state.transcript.map { it.copy(isFinal = true) })
        }
    }

    fun release() {
        stopSession()
        playbackEngine.release()
    }
}

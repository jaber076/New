import type { AndroidProjectFile } from './gradleFiles';

export const VOICE_CORE_FILES: AndroidProjectFile[] = [
  {
    path: 'app/src/main/java/com/aurelia/assistant/voice/AudioFocusController.kt',
    fileName: 'AudioFocusController.kt',
    packageGroup: 'voice',
    language: 'kotlin',
    summary: 'Requests transient voice-communication audio focus via AudioFocusRequest and cleanly handles focus loss or ducking.',
    code: `package com.aurelia.assistant.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager

class AudioFocusController(
    context: Context,
    private val onFocusLost: (permanent: Boolean) -> Unit,
) {
    private val audioManager =
        context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    private var focusRequest: AudioFocusRequest? = null
    private var hasFocus = false

    private val focusChangeListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> {
                hasFocus = false
                onFocusLost(true)
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                onFocusLost(false)
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                hasFocus = true
            }
        }
    }

    fun requestFocus(): Boolean {
        if (hasFocus) return true
        val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()

        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener(focusChangeListener)
            .setAcceptsDelayedFocusGain(false)
            .build()

        focusRequest = request
        val result = audioManager.requestAudioFocus(request)
        hasFocus = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
        if (hasFocus) {
            audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
        }
        return hasFocus
    }

    fun abandonFocus() {
        focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        focusRequest = null
        hasFocus = false
        audioManager.mode = AudioManager.MODE_NORMAL
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/voice/AudioCaptureEngine.kt',
    fileName: 'AudioCaptureEngine.kt',
    packageGroup: 'voice',
    language: 'kotlin',
    summary: 'Streams 16 kHz mono PCM16 in 20 ms chunks via VOICE_COMMUNICATION with hardware AEC + NoiseSuppressor, adaptive VAD noise-gating, and barge-in detection.',
    code: `package com.aurelia.assistant.voice

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Process
import android.os.SystemClock
import com.aurelia.assistant.data.AssistantConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Captures 16 kHz mono PCM16 in 20 ms chunks on a background IO coroutine.
 * Attaches hardware AEC + NoiseSuppressor, filters noise-only turns with an
 * adaptive noise floor + pre-roll ring buffer, and detects barge-in immediately.
 */
class AudioCaptureEngine(
    private val scope: CoroutineScope,
    private val isAssistantSpeaking: () -> Boolean,
    private val onAudioChunk: (ByteArray) -> Unit,
    private val onAudioLevel: (Float) -> Unit,
    private val onSpeechStarted: () -> Unit,
    private val onSpeechEnded: (elapsedRealtimeMs: Long) -> Unit,
    private val onBargeInDetected: () -> Unit,
) {
    private var captureJob: Job? = null

    @SuppressLint("MissingPermission")
    fun start() {
        if (captureJob?.isActive == true) return
        captureJob = scope.launch(Dispatchers.IO) {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            runCaptureLoop()
        }
    }

    fun stop() {
        captureJob?.cancel()
        captureJob = null
        onAudioLevel(0f)
    }

    @SuppressLint("MissingPermission")
    private suspend fun runCaptureLoop() {
        val minBuf = AudioRecord.getMinBufferSize(
            AssistantConfig.INPUT_SAMPLE_RATE_HZ,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        val bufferSize = maxOf(minBuf, AssistantConfig.CAPTURE_BYTES_PER_CHUNK * 4)

        val record = AudioRecord(
            MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            AssistantConfig.INPUT_SAMPLE_RATE_HZ,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            bufferSize,
        )
        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            return
        }

        val aec = if (AcousticEchoCanceler.isAvailable()) {
            AcousticEchoCanceler.create(record.audioSessionId)?.apply { enabled = true }
        } else null

        val ns = if (NoiseSuppressor.isAvailable()) {
            NoiseSuppressor.create(record.audioSessionId)?.apply { enabled = true }
        } else null

        val shortBuffer = ShortArray(AssistantConfig.CAPTURE_SAMPLES_PER_CHUNK)
        val preRoll = ArrayDeque<ByteArray>(AssistantConfig.VAD_PRE_ROLL_FRAMES)

        var noiseFloorRms = 320.0
        var inSpeech = false
        var voicedDurationMs = 0L
        var silenceDurationMs = 0L
        var bargeInStreak = 0

        try {
            record.startRecording()
            while (currentCoroutineContext().isActive) {
                val read = record.read(shortBuffer, 0, shortBuffer.size, AudioRecord.READ_BLOCKING)
                if (read <= 0) continue

                val rms = computeRms(shortBuffer, read)
                val normalizedLevel = min(1f, (rms / 6_000.0).toFloat())
                onAudioLevel(normalizedLevel)

                val pcmBytes = shortsToLittleEndianBytes(shortBuffer, read)
                val speakingNow = isAssistantSpeaking()

                // 1. Immediate barge-in detector while assistant is playing audio
                val bargeThreshold = maxOf(AssistantConfig.VAD_BARGE_IN_RMS_FLOOR, noiseFloorRms * 3.2)
                if (speakingNow) {
                    if (rms >= bargeThreshold) {
                        bargeInStreak++
                        if (bargeInStreak >= AssistantConfig.VAD_BARGE_IN_CONSECUTIVE_FRAMES) {
                            bargeInStreak = 0
                            inSpeech = true
                            voicedDurationMs = AssistantConfig.VAD_MIN_VOICED_MS
                            silenceDurationMs = 0L
                            onBargeInDetected()
                            preRoll.forEach { onAudioChunk(it) }
                            preRoll.clear()
                            onAudioChunk(pcmBytes)
                            continue
                        }
                    } else {
                        bargeInStreak = 0
                    }
                    pushPreRoll(preRoll, pcmBytes)
                    continue
                } else {
                    bargeInStreak = 0
                }

                // 2. Adaptive noise floor & noise-only turn gating
                val speechThreshold = maxOf(AssistantConfig.VAD_SPEECH_RMS_FLOOR, noiseFloorRms * 2.4)
                val isVoicedFrame = rms >= speechThreshold

                if (!inSpeech) {
                    pushPreRoll(preRoll, pcmBytes)
                    if (isVoicedFrame) {
                        voicedDurationMs += AssistantConfig.CAPTURE_CHUNK_MS
                        if (voicedDurationMs >= AssistantConfig.VAD_MIN_VOICED_MS) {
                            inSpeech = true
                            silenceDurationMs = 0L
                            onSpeechStarted()
                            preRoll.forEach { onAudioChunk(it) }
                            preRoll.clear()
                        }
                    } else {
                        voicedDurationMs = 0L
                        // Smoothly adapt ambient noise floor when silent
                        noiseFloorRms = (noiseFloorRms * 0.95) + (rms * 0.05)
                    }
                } else {
                    // Actively streaming a verified user speech turn
                    onAudioChunk(pcmBytes)
                    if (isVoicedFrame) {
                        silenceDurationMs = 0L
                    } else {
                        silenceDurationMs += AssistantConfig.CAPTURE_CHUNK_MS
                        if (silenceDurationMs >= AssistantConfig.VAD_END_OF_SPEECH_MS) {
                            inSpeech = false
                            voicedDurationMs = 0L
                            silenceDurationMs = 0L
                            onSpeechEnded(SystemClock.elapsedRealtime())
                        }
                    }
                }
            }
        } finally {
            runCatching { record.stop() }
            runCatching { aec?.release() }
            runCatching { ns?.release() }
            runCatching { record.release() }
        }
    }

    private fun pushPreRoll(queue: ArrayDeque<ByteArray>, chunk: ByteArray) {
        if (queue.size >= AssistantConfig.VAD_PRE_ROLL_FRAMES) {
            queue.removeFirst()
        }
        queue.addLast(chunk)
    }

    private fun computeRms(samples: ShortArray, count: Int): Double {
        var sumSq = 0.0
        for (i in 0 until count) {
            val s = samples[i].toDouble()
            sumSq += s * s
        }
        return sqrt(sumSq / count)
    }

    private fun shortsToLittleEndianBytes(samples: ShortArray, count: Int): ByteArray {
        val out = ByteArray(count * 2)
        ByteBuffer.wrap(out).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(samples, 0, count)
        return out
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/voice/AudioPlaybackEngine.kt',
    fileName: 'AudioPlaybackEngine.kt',
    packageGroup: 'voice',
    language: 'kotlin',
    summary: 'Streams 24 kHz mono PCM16 directly to low-latency AudioTrack on first chunk, with atomic generation-tagged flush on barge-in.',
    code: `package com.aurelia.assistant.voice

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Process
import android.os.SystemClock
import com.aurelia.assistant.data.AssistantConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.newSingleThreadContext
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

private data class QueuedAudio(val generation: Long, val bytes: ByteArray)

/**
 * Low-latency 24 kHz mono PCM16 AudioTrack streamer.
 * Starts playback immediately on the very first chunk and supports sub-10ms
 * instant stop + queue drain when barge-in occurs.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AudioPlaybackEngine(
    private val scope: CoroutineScope,
    private val onFirstChunkPlayed: (elapsedRealtimeMs: Long) -> Unit,
) {
    private val playbackDispatcher = newSingleThreadContext("AureliaPlayback")
    private val queue = Channel<QueuedAudio>(capacity = Channel.UNLIMITED)
    private val generation = AtomicLong(0L)
    private val awaitingFirstChunkOfTurn = AtomicBoolean(true)

    @Volatile
    private var audioTrack: AudioTrack? = null
    private var consumerJob: Job? = null

    fun start() {
        if (consumerJob?.isActive == true) return
        consumerJob = scope.launch(playbackDispatcher) {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
            val track = createAudioTrack()
            audioTrack = track
            try {
                for (item in queue) {
                    if (!isActive) break
                    if (item.generation != generation.get()) continue

                    if (track.playState != AudioTrack.PLAYSTATE_PLAYING) {
                        track.play()
                    }
                    if (awaitingFirstChunkOfTurn.compareAndSet(true, false)) {
                        onFirstChunkPlayed(SystemClock.elapsedRealtime())
                    }
                    writeBlocking(track, item.bytes, item.generation)
                }
            } finally {
                runCatching {
                    track.pause()
                    track.flush()
                    track.release()
                }
                audioTrack = null
            }
        }
    }

    fun prepareNewTurn() {
        awaitingFirstChunkOfTurn.set(true)
    }

    fun enqueue(pcm24kBytes: ByteArray) {
        if (pcm24kBytes.isEmpty()) return
        queue.trySend(QueuedAudio(generation.get(), pcm24kBytes))
    }

    /** Stops playback immediately and clears every queued audio chunk on barge-in. */
    fun interruptImmediately() {
        generation.incrementAndGet()
        awaitingFirstChunkOfTurn.set(true)
        while (queue.tryReceive().isSuccess) {
            // Drain pending chunks synchronously
        }
        audioTrack?.let { track ->
            runCatching {
                if (track.playState == AudioTrack.PLAYSTATE_PLAYING) {
                    track.pause()
                }
                track.flush()
            }
        }
    }

    fun stop() {
        interruptImmediately()
        consumerJob?.cancel()
        consumerJob = null
    }

    fun release() {
        stop()
        queue.close()
        playbackDispatcher.close()
    }

    private fun createAudioTrack(): AudioTrack {
        val minBuffer = AudioTrack.getMinBufferSize(
            AssistantConfig.OUTPUT_SAMPLE_RATE_HZ,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        // Small buffer for instant start on first chunk while avoiding underruns
        val smallBuffer = maxOf(minBuffer, 4_800)

        return AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(AssistantConfig.OUTPUT_SAMPLE_RATE_HZ)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
            )
            .setBufferSizeInBytes(smallBuffer)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .setSessionId(AudioManager.AUDIO_SESSION_ID_GENERATE)
            .build()
    }

    private fun writeBlocking(track: AudioTrack, data: ByteArray, itemGen: Long) {
        var offset = 0
        while (offset < data.size && itemGen == generation.get()) {
            val written = track.write(data, offset, data.size - offset, AudioTrack.WRITE_BLOCKING)
            if (written <= 0) break
            offset += written
        }
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/voice/NetworkMonitor.kt',
    fileName: 'NetworkMonitor.kt',
    packageGroup: 'voice',
    language: 'kotlin',
    summary: 'Observes ConnectivityManager default network changes (Wi-Fi / Cellular handoff) to trigger seamless Live session reconnection.',
    code: `package com.aurelia.assistant.voice

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

sealed interface NetworkEvent {
    data class Available(val networkHandle: Long) : NetworkEvent
    data object Lost : NetworkEvent
}

class NetworkMonitor(context: Context) {
    private val connectivityManager =
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    fun observeNetworkChanges(): Flow<NetworkEvent> = callbackFlow {
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                trySend(NetworkEvent.Available(network.networkHandle))
            }

            override fun onLost(network: Network) {
                trySend(NetworkEvent.Lost)
            }
        }

        connectivityManager.registerDefaultNetworkCallback(callback)
        awaitClose {
            runCatching { connectivityManager.unregisterNetworkCallback(callback) }
        }
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/voice/GeminiLiveClient.kt',
    fileName: 'GeminiLiveClient.kt',
    packageGroup: 'voice',
    language: 'kotlin',
    summary: 'OkHttp WebSocket client for Gemini Live API v1beta with minimal thinking, 400ms VAD, bidirectional transcripts, session resumption, GoAway, and tool hooks.',
    code: `package com.aurelia.assistant.voice

import android.util.Base64
import com.aurelia.assistant.data.AssistantConfig
import com.aurelia.assistant.data.LiveServerEvent
import com.aurelia.assistant.tools.ToolRegistry
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.util.concurrent.TimeUnit

class GeminiLiveClient(
    private val toolRegistry: ToolRegistry,
) {
    private val json = Json { ignoreUnknownKeys = true }

    private val okHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS) // Persistent bidirectional WebSocket
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    private val _events = MutableSharedFlow<LiveServerEvent>(extraBufferCapacity = 128)
    val events: SharedFlow<LiveServerEvent> = _events.asSharedFlow()

    @Volatile
    private var webSocket: WebSocket? = null

    fun connect(resumptionHandle: String? = null) {
        disconnect()
        if (!AssistantConfig.hasApiKey()) {
            _events.tryEmit(
                LiveServerEvent.Failure("GEMINI_API_KEY missing in local.properties")
            )
            return
        }

        val request = Request.Builder()
            .url(AssistantConfig.LIVE_WS_ENDPOINT)
            .addHeader("x-goog-api-key", AssistantConfig.apiKey)
            .build()

        webSocket = okHttpClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                ws.send(buildSetupPayload(resumptionHandle))
            }

            override fun onMessage(ws: WebSocket, text: String) {
                parseServerFrame(text)
            }

            override fun onMessage(ws: WebSocket, bytes: ByteString) {
                parseServerFrame(bytes.utf8())
            }

            override fun onClosing(ws: WebSocket, code: Int, reason: String) {
                ws.close(1000, null)
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                if (webSocket === ws) webSocket = null
                _events.tryEmit(LiveServerEvent.Closed(code, reason))
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (webSocket === ws) webSocket = null
                _events.tryEmit(LiveServerEvent.Failure(t.message ?: "WebSocket failure"))
            }
        })
    }

    fun sendPcm16Audio(pcmBytes: ByteArray) {
        val ws = webSocket ?: return
        val base64 = Base64.encodeToString(pcmBytes, Base64.NO_WRAP)
        val payload = buildJsonObject {
            put("realtimeInput", buildJsonObject {
                put("audio", buildJsonObject {
                    put("mimeType", "audio/pcm;rate=\${AssistantConfig.INPUT_SAMPLE_RATE_HZ}")
                    put("data", base64)
                })
            })
        }
        ws.send(payload.toString())
    }

    fun sendToolResponse(callId: String, name: String, responseJson: String) {
        val ws = webSocket ?: return
        val payload = buildJsonObject {
            put("toolResponse", buildJsonObject {
                put("functionResponses", buildJsonArray {
                    add(buildJsonObject {
                        put("id", callId)
                        put("name", name)
                        put("response", buildJsonObject {
                            put("result", responseJson)
                        })
                    })
                })
            })
        }
        ws.send(payload.toString())
    }

    fun disconnect() {
        val ws = webSocket
        webSocket = null
        ws?.close(1000, "Client stopped session")
    }

    private fun buildSetupPayload(resumptionHandle: String?): String {
        val setup = buildJsonObject {
            put("model", AssistantConfig.MODEL_NAME)
            put("generationConfig", buildJsonObject {
                put("responseModalities", buildJsonArray {
                    add(kotlinx.serialization.json.JsonPrimitive("AUDIO"))
                })
                put("thinkingConfig", buildJsonObject {
                    put("thinkingLevel", "MINIMAL")
                })
                put("speechConfig", buildJsonObject {
                    put("voiceConfig", buildJsonObject {
                        put("prebuiltVoiceConfig", buildJsonObject {
                            put("voiceName", AssistantConfig.VOICE_NAME)
                        })
                    })
                })
            })
            put("systemInstruction", buildJsonObject {
                put("parts", buildJsonArray {
                    add(buildJsonObject {
                        put("text", AssistantConfig.SYSTEM_INSTRUCTION)
                    })
                })
            })
            put("inputAudioTranscription", buildJsonObject {})
            put("outputAudioTranscription", buildJsonObject {})
            put("realtimeInputConfig", buildJsonObject {
                put("automaticActivityDetection", buildJsonObject {
                    put("disabled", false)
                    put("startOfSpeechSensitivity", "START_SENSITIVITY_HIGH")
                    put("endOfSpeechSensitivity", "END_SENSITIVITY_HIGH")
                    put("prefixPaddingMs", 120)
                    put("silenceDurationMs", AssistantConfig.VAD_END_OF_SPEECH_MS)
                })
            })
            put("sessionResumption", buildJsonObject {
                if (!resumptionHandle.isNullOrBlank()) {
                    put("handle", resumptionHandle)
                }
            })
            if (!toolRegistry.isEmpty()) {
                put("tools", buildJsonArray {
                    add(buildJsonObject {
                        put("functionDeclarations", toolRegistry.toGeminiFunctionDeclarations())
                    })
                })
            }
        }
        return buildJsonObject { put("setup", setup) }.toString()
    }

    private fun parseServerFrame(rawText: String) {
        val root = runCatching { json.parseToJsonElement(rawText).jsonObject }.getOrNull() ?: return

        if (root.containsKey("setupComplete")) {
            _events.tryEmit(LiveServerEvent.SetupComplete)
            return
        }

        root["sessionResumptionUpdate"]?.jsonObject?.let { update ->
            val handle = update["newHandle"]?.jsonPrimitive?.contentOrNull
            val resumable = update["resumable"]?.jsonPrimitive?.booleanOrNull ?: true
            if (!handle.isNullOrBlank()) {
                _events.tryEmit(LiveServerEvent.SessionResumptionUpdate(handle, resumable))
            }
        }

        root["goAway"]?.jsonObject?.let { goAway ->
            val timeLeftStr = goAway["timeLeft"]?.jsonPrimitive?.contentOrNull
            val seconds = timeLeftStr?.removeSuffix("s")?.toLongOrNull()
            _events.tryEmit(LiveServerEvent.GoAway(seconds))
        }

        root["toolCall"]?.jsonObject?.get("functionCalls")?.jsonArray?.forEach { callEl ->
            val obj = callEl.jsonObject
            val id = obj["id"]?.jsonPrimitive?.contentOrNull ?: return@forEach
            val name = obj["name"]?.jsonPrimitive?.contentOrNull ?: return@forEach
            val args = obj["args"]?.toString() ?: "{}"
            _events.tryEmit(LiveServerEvent.ToolCallRequest(id, name, args))
        }

        root["serverContent"]?.jsonObject?.let { content ->
            parseServerContent(content)
        }
    }

    private fun parseServerContent(content: JsonObject) {
        if (content["interrupted"]?.jsonPrimitive?.booleanOrNull == true) {
            _events.tryEmit(LiveServerEvent.Interrupted)
        }

        content["inputTranscription"]?.jsonObject
            ?.get("text")?.jsonPrimitive?.contentOrNull
            ?.takeIf { it.isNotBlank() }
            ?.let { _events.tryEmit(LiveServerEvent.InputTranscript(it)) }

        content["outputTranscription"]?.jsonObject
            ?.get("text")?.jsonPrimitive?.contentOrNull
            ?.takeIf { it.isNotBlank() }
            ?.let { _events.tryEmit(LiveServerEvent.OutputTranscript(it)) }

        content["modelTurn"]?.jsonObject
            ?.get("parts")?.jsonArray
            ?.forEach { part ->
                val inlineData = part.jsonObject["inlineData"]?.jsonObject
                val mime = inlineData?.get("mimeType")?.jsonPrimitive?.contentOrNull.orEmpty()
                val data = inlineData?.get("data")?.jsonPrimitive?.contentOrNull
                if (data != null && mime.startsWith("audio/pcm")) {
                    val decoded = Base64.decode(data, Base64.DEFAULT)
                    _events.tryEmit(LiveServerEvent.AudioChunk(decoded))
                }
            }

        if (content["turnComplete"]?.jsonPrimitive?.booleanOrNull == true) {
            _events.tryEmit(LiveServerEvent.TurnComplete)
        }
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/voice/VoiceSessionController.kt',
    fileName: 'VoiceSessionController.kt',
    packageGroup: 'voice',
    language: 'kotlin',
    summary: 'Core orchestrator keeping one persistent Live session open across turns with barge-in, 8s thinking watchdog, latency telemetry, session resumption, and network auto-reconnect.',
    code: `package com.aurelia.assistant.voice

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
                        is ToolResult.Failure -> "{\\"error\\":\\"\${result.message}\\"}"
                    }
                    liveClient.sendToolResponse(event.id, event.name, payload)
                }
                _uiState.update { it.copy(debug = it.debug.copy(lastEvent = "toolCall:\${event.name}")) }
            }

            is LiveServerEvent.Closed -> {
                _uiState.update {
                    it.copy(debug = it.debug.copy(isConnected = false, lastEvent = "onClose(\${event.code})"))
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
                        lastEvent = "reconnecting:\$reason",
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
`,
  },
];

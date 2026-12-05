package com.aurelia.assistant.data

enum class AssistantState(val label: String) {
    IDLE("Tap to talk"),
    LISTENING("Listening"),
    THINKING("Thinking"),
    SPEAKING("Speaking"),
}

enum class Speaker {
    USER,
    ASSISTANT,
}

data class TranscriptEntry(
    val id: String,
    val speaker: Speaker,
    val text: String,
    val isFinal: Boolean = false,
    val timestampMs: Long = System.currentTimeMillis(),
)

data class DebugMetrics(
    val lastLatencyMs: Long? = null,
    val lastEvent: String = "idle",
    val isConnected: Boolean = false,
    val hasResumptionHandle: Boolean = false,
    val reconnectCount: Int = 0,
)

enum class ThemeMode {
    SYSTEM,
    DARK,
    LIGHT,
}

data class SessionUiState(
    val assistantState: AssistantState = AssistantState.IDLE,
    val isSessionActive: Boolean = false,
    val hasMicPermission: Boolean = false,
    val audioLevel: Float = 0f,
    val transcript: List<TranscriptEntry> = emptyList(),
    val debug: DebugMetrics = DebugMetrics(),
    val themeMode: ThemeMode = ThemeMode.DARK,
    val errorMessage: String? = null,
)

sealed interface LiveServerEvent {
    data object SetupComplete : LiveServerEvent
    data class AudioChunk(val pcmBytes: ByteArray) : LiveServerEvent
    data class InputTranscript(val text: String) : LiveServerEvent
    data class OutputTranscript(val text: String) : LiveServerEvent
    data object TurnComplete : LiveServerEvent
    data object Interrupted : LiveServerEvent
    data class GoAway(val timeLeftSeconds: Long?) : LiveServerEvent
    data class SessionResumptionUpdate(val handle: String, val resumable: Boolean) : LiveServerEvent
    data class ToolCallRequest(val id: String, val name: String, val argsJson: String) : LiveServerEvent
    data class Closed(val code: Int, val reason: String) : LiveServerEvent
    data class Failure(val message: String) : LiveServerEvent
}

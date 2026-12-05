import type { AndroidProjectFile } from './gradleFiles';

export const DATA_AND_TOOLS_FILES: AndroidProjectFile[] = [
  {
    path: 'app/src/main/java/com/aurelia/assistant/data/AssistantConfig.kt',
    fileName: 'AssistantConfig.kt',
    packageGroup: 'data',
    language: 'kotlin',
    summary: 'Reads BuildConfig.GEMINI_API_KEY and defines Live API endpoint, 16kHz/24kHz audio constants, 400ms VAD tuning, 8s watchdog, and multilingual prompt.',
    code: `package com.aurelia.assistant.data

import com.aurelia.assistant.BuildConfig

object AssistantConfig {
    /** Read securely from local.properties via BuildConfig — never hardcoded. */
    val apiKey: String
        get() = BuildConfig.GEMINI_API_KEY

    fun hasApiKey(): Boolean = apiKey.isNotBlank()

    const val LIVE_WS_ENDPOINT =
        "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"

    const val MODEL_NAME = "models/gemini-4-live"
    const val VOICE_NAME = "Zephyr"

    // Audio streaming specs (low latency)
    const val INPUT_SAMPLE_RATE_HZ = 16_000
    const val OUTPUT_SAMPLE_RATE_HZ = 24_000
    const val CAPTURE_CHUNK_MS = 20 // 20 ms chunks (within 20-40 ms target)
    const val CAPTURE_SAMPLES_PER_CHUNK = (INPUT_SAMPLE_RATE_HZ * CAPTURE_CHUNK_MS) / 1_000 // 320 samples
    const val CAPTURE_BYTES_PER_CHUNK = CAPTURE_SAMPLES_PER_CHUNK * 2 // 640 bytes PCM16 mono

    // Tuned VAD & noise-only suppression
    const val VAD_END_OF_SPEECH_MS = 400L // 300-500 ms silence target
    const val VAD_MIN_VOICED_MS = 240L // Reject brief clicks / noise-only bursts
    const val VAD_PRE_ROLL_FRAMES = 10 // 200 ms pre-roll so initial syllables are preserved
    const val VAD_SPEECH_RMS_FLOOR = 850.0
    const val VAD_BARGE_IN_RMS_FLOOR = 1450.0
    const val VAD_BARGE_IN_CONSECUTIVE_FRAMES = 4 // 80 ms sustained speech to interrupt

    // Reliability timers
    const val THINKING_WATCHDOG_MS = 8_000L
    const val INITIAL_RECONNECT_DELAY_MS = 600L
    const val MAX_RECONNECT_DELAY_MS = 5_000L

    /** Short system prompt optimized for low-latency native audio turns. */
    const val SYSTEM_INSTRUCTION =
        "You are Aurelia, a calm, concise personal voice assistant on Android. " +
            "Always reply naturally in the exact language or mix the user speaks " +
            "(Bangla, Banglish, English, or Hindi). " +
            "Keep replies brief—one to two short spoken sentences—with no bullet lists or formatting."
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/data/VoiceModels.kt',
    fileName: 'VoiceModels.kt',
    packageGroup: 'data',
    language: 'kotlin',
    summary: 'Immutable UI state, assistant lifecycle states, transcript entries, debug telemetry, and Live WebSocket event sealed hierarchy.',
    code: `package com.aurelia.assistant.data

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
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/tools/Tool.kt',
    fileName: 'Tool.kt',
    packageGroup: 'tools',
    language: 'kotlin',
    summary: 'Clean extensible Tool contract and schema definitions so future phone-control capabilities plug in without touching voice core.',
    code: `package com.aurelia.assistant.tools

/**
 * Contract for modular assistant actions (Step 2+: alarms, calls, messaging, device controls).
 * Kept intentionally lightweight so new Android tools register cleanly into [ToolRegistry].
 */
data class ToolParameter(
    val name: String,
    val type: String, // "STRING", "INTEGER", "NUMBER", "BOOLEAN"
    val description: String,
    val required: Boolean = true,
)

data class ToolSchema(
    val name: String,
    val description: String,
    val parameters: List<ToolParameter> = emptyList(),
)

sealed interface ToolResult {
    data class Success(val payloadJson: String) : ToolResult
    data class Failure(val message: String) : ToolResult
}

interface Tool {
    val schema: ToolSchema
    suspend fun execute(argumentsJson: String): ToolResult
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/tools/ToolRegistry.kt',
    fileName: 'ToolRegistry.kt',
    packageGroup: 'tools',
    language: 'kotlin',
    summary: 'Thread-safe registry for Assistant tools (empty in Step 1) with Gemini Live functionDeclarations JSON serialization.',
    code: `package com.aurelia.assistant.tools

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.concurrent.ConcurrentHashMap

/**
 * Central registry for phone-control tools.
 * Empty in Step 1 (voice foundation only); Step 2 registers concrete [Tool] modules here.
 */
class ToolRegistry {
    private val tools = ConcurrentHashMap<String, Tool>()

    fun register(tool: Tool) {
        tools[tool.schema.name] = tool
    }

    fun unregister(name: String) {
        tools.remove(name)
    }

    fun find(name: String): Tool? = tools[name]

    fun isEmpty(): Boolean = tools.isEmpty()

    fun allSchemas(): List<ToolSchema> = tools.values.map { it.schema }

    suspend fun dispatch(name: String, argumentsJson: String): ToolResult {
        val tool = tools[name]
            ?: return ToolResult.Failure("Tool '$name' is not registered.")
        return runCatching { tool.execute(argumentsJson) }
            .getOrElse { ToolResult.Failure(it.message ?: "Tool execution failed") }
    }

    /** Serializes registered tools for the Gemini Live setup frame. */
    fun toGeminiFunctionDeclarations(): JsonArray = buildJsonArray {
        allSchemas().forEach { schema ->
            add(buildToolDeclaration(schema))
        }
    }

    private fun buildToolDeclaration(schema: ToolSchema): JsonObject = buildJsonObject {
        put("name", schema.name)
        put("description", schema.description)
        put("parameters", buildJsonObject {
            put("type", "OBJECT")
            put("properties", buildJsonObject {
                schema.parameters.forEach { param ->
                    put(param.name, buildJsonObject {
                        put("type", param.type)
                        put("description", param.description)
                    })
                }
            })
            val requiredParams = schema.parameters.filter { it.required }
            if (requiredParams.isNotEmpty()) {
                put("required", buildJsonArray {
                    requiredParams.forEach { add(JsonPrimitive(it.name)) }
                })
            }
        })
    }
}
`,
  },
];

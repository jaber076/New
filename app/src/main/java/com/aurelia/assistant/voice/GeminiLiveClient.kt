package com.aurelia.assistant.voice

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
                    put("mimeType", "audio/pcm;rate=${AssistantConfig.INPUT_SAMPLE_RATE_HZ}")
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

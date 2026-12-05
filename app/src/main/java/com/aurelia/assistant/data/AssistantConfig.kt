package com.aurelia.assistant.data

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

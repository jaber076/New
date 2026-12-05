package com.aurelia.assistant.voice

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

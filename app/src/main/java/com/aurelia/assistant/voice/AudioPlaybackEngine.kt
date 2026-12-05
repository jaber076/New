package com.aurelia.assistant.voice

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

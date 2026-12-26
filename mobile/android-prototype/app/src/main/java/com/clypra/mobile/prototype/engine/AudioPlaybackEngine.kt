package com.clypra.mobile.prototype.engine

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Native Android PCM audio engine backed by Rust FFmpeg decode and [AudioTrack].
 * Exposes a hardware-locked master audio clock (`playbackHeadPosition / sampleRate`)
 * so video playback tracks real audio samples with zero drift (mirroring desktop `PlaybackClock`).
 */
object AudioPlaybackEngine {
    private const val SAMPLE_RATE = 48_000
    private const val CHANNELS = 2
    private val engine by lazy { ClypraEngine() }
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "clypra-audio-playback").apply { isDaemon = true }
    }
    private val sessionSeq = AtomicLong(0L)
    private val active = AtomicBoolean(false)

    @Volatile private var track: AudioTrack? = null
    @Volatile private var baseTimelineSec: Double = 0.0

    fun start(
        project: Project,
        atTimelineSec: Double,
        currentPlayhead: () -> Double = { atTimelineSec }
    ) {
        stop()
        val sid = sessionSeq.incrementAndGet()
        val mutedTracks = project.tracks.filter { it.muted }.map { it.id }.toSet()
        val clip = project.clips.firstOrNull { c ->
            (c.kind == ClipKind.VIDEO || c.kind == ClipKind.AUDIO) &&
                c.trackId !in mutedTracks &&
                c.volume > 0.001f &&
                c.mediaAssetId?.startsWith("/") == true &&
                atTimelineSec >= c.startTimeSec &&
                atTimelineSec < c.startTimeSec + c.durationSec
        } ?: return
        val path = clip.mediaAssetId ?: return

        val offsetInClip = (atTimelineSec - clip.startTimeSec).coerceAtLeast(0.0)
        val sourceStart = (clip.trimStartSec + offsetInClip).coerceAtLeast(0.0)
        val remainingDur = (clip.durationSec - offsetInClip).coerceIn(0.1, 60.0)
        val gain = clip.volume.coerceIn(0f, 1f)

        executor.execute {
            val pcm = engine.decodeAudioF32(path, sourceStart, remainingDur, SAMPLE_RATE, CHANNELS)
                ?: return@execute
            if (sessionSeq.get() != sid || pcm.isEmpty()) return@execute

            val minBuf = AudioTrack.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_OUT_STEREO,
                AudioFormat.ENCODING_PCM_FLOAT
            ).coerceAtLeast(SAMPLE_RATE / 5 * 4 * CHANNELS)

            val audioTrack = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                        .setSampleRate(SAMPLE_RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                        .build()
                )
                .setBufferSizeInBytes(minBuf)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()

            if (gain != 1f) {
                for (i in pcm.indices) pcm[i] = (pcm[i] * gain).coerceIn(-1f, 1f)
            }

            if (sessionSeq.get() != sid) {
                audioTrack.release()
                return@execute
            }

            val liveNow = currentPlayhead()
            val elapsedSec = (liveNow - atTimelineSec).coerceIn(0.0, (remainingDur - 0.05).coerceAtLeast(0.0))
            val skipFrames = (elapsedSec * SAMPLE_RATE).toInt()
            val startFloatOffset = (skipFrames * CHANNELS).coerceIn(0, pcm.size)
            val anchorTimelineSec = atTimelineSec + skipFrames.toDouble() / SAMPLE_RATE.toDouble()

            track = audioTrack
            baseTimelineSec = anchorTimelineSec
            active.set(true)
            audioTrack.play()
            engine.devLog(
                "audio",
                "info",
                "audio_clock_started",
                String.format(Locale.US, "{\"t\":%.3f,\"frames\":%d,\"sr\":%d}", anchorTimelineSec, (pcm.size - startFloatOffset) / CHANNELS, SAMPLE_RATE)
            )

            var offset = startFloatOffset
            val chunk = 4096
            while (sessionSeq.get() == sid && offset < pcm.size) {
                val count = (pcm.size - offset).coerceAtMost(chunk)
                val written = audioTrack.write(pcm, offset, count, AudioTrack.WRITE_BLOCKING)
                if (written <= 0) break
                offset += written
            }
        }
    }

    /** Hardware-locked audio timeline timestamp, or `null` when falling back to wall clock. */
    fun currentTimelineTimeSec(): Double? {
        val t = track ?: return null
        if (!active.get()) return null
        return runCatching {
            val frames = t.playbackHeadPosition.toLong() and 0xFFFFFFFFL
            if (frames == 0L) null else baseTimelineSec + frames.toDouble() / SAMPLE_RATE.toDouble()
        }.getOrNull()
    }

    fun stop() {
        sessionSeq.incrementAndGet()
        active.set(false)
        val t = track
        track = null
        if (t != null) {
            runCatching {
                t.pause()
                t.flush()
                t.release()
            }
        }
    }
}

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
    private const val INITIAL_CHUNK_SEC = 4.0
    private const val NEXT_CHUNK_SEC = 10.0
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

        val clipEndTimeline = clip.startTimeSec + clip.durationSec
        val offsetInClip = (atTimelineSec - clip.startTimeSec).coerceAtLeast(0.0)
        val sourceStart = (clip.trimStartSec + offsetInClip).coerceAtLeast(0.0)
        val firstDur = minOf(INITIAL_CHUNK_SEC, (clipEndTimeline - atTimelineSec).coerceAtLeast(0.1))
        val gain = clip.volume.coerceIn(0f, 1f)

        executor.execute {
            val firstPcm = engine.decodeAudioF32(path, sourceStart, firstDur, SAMPLE_RATE, CHANNELS)
                ?: return@execute
            if (sessionSeq.get() != sid || firstPcm.isEmpty()) return@execute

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
                for (i in firstPcm.indices) firstPcm[i] = (firstPcm[i] * gain).coerceIn(-1f, 1f)
            }

            if (sessionSeq.get() != sid) {
                audioTrack.release()
                return@execute
            }

            val liveNow = currentPlayhead()
            val elapsedSec = (liveNow - atTimelineSec).coerceIn(0.0, (firstDur - 0.05).coerceAtLeast(0.0))
            val skipFrames = (elapsedSec * SAMPLE_RATE).toInt()
            val startFloatOffset = (skipFrames * CHANNELS).coerceIn(0, firstPcm.size)
            val anchorTimelineSec = atTimelineSec + skipFrames.toDouble() / SAMPLE_RATE.toDouble()

            track = audioTrack
            baseTimelineSec = anchorTimelineSec
            active.set(true)
            audioTrack.play()
            engine.devLog(
                "audio",
                "info",
                "audio_clock_started",
                String.format(Locale.US, "{\"t\":%.3f,\"frames\":%d,\"sr\":%d,\"chunked\":true}", anchorTimelineSec, (firstPcm.size - startFloatOffset) / CHANNELS, SAMPLE_RATE)
            )

            // Write initial fast chunk, then seamlessly stream subsequent chunks up to clip end
            var offset = startFloatOffset
            val writeBlock = 4096
            while (sessionSeq.get() == sid && offset < firstPcm.size) {
                val count = (firstPcm.size - offset).coerceAtMost(writeBlock)
                val written = audioTrack.write(firstPcm, offset, count, AudioTrack.WRITE_BLOCKING)
                if (written <= 0) return@execute
                offset += written
            }

            var cursorTimeline = atTimelineSec + firstDur
            while (sessionSeq.get() == sid && cursorTimeline < clipEndTimeline - 0.05) {
                val nextDur = minOf(NEXT_CHUNK_SEC, clipEndTimeline - cursorTimeline)
                val nextSourceStart = clip.trimStartSec + (cursorTimeline - clip.startTimeSec)
                val pcm = engine.decodeAudioF32(path, nextSourceStart, nextDur, SAMPLE_RATE, CHANNELS) ?: break
                if (sessionSeq.get() != sid || pcm.isEmpty()) break
                if (gain != 1f) {
                    for (i in pcm.indices) pcm[i] = (pcm[i] * gain).coerceIn(-1f, 1f)
                }
                var idx = 0
                while (sessionSeq.get() == sid && idx < pcm.size) {
                    val count = (pcm.size - idx).coerceAtMost(writeBlock)
                    val written = audioTrack.write(pcm, idx, count, AudioTrack.WRITE_BLOCKING)
                    if (written <= 0) return@execute
                    idx += written
                }
                cursorTimeline += nextDur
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

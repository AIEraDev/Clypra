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
 *
 * Reliability invariants for instant Play / Pause / Resume:
 * - Each playback session gets its own lightweight daemon task (cached pool) so a new
 *   `start()` NEVER stalls behind a cancelled session's in-flight `decodeAudioF32` or `write()`.
 * - Fast chunks (`1.5s` initial, `4.0s` lookahead) + small `2048`-float write blocks keep
 *   cancellation latency < ~25 ms.
 * - All `AudioTrack` operations (`play`, `write`, `pause`, `flush`, `release`) serialize on
 *   `trackLock` to eliminate use-after-release crashes on rapid Play/Pause toggles.
 * - Hardware-locked master clock (`playbackHeadPosition`) is strictly monotonic within a session.
 */
object AudioPlaybackEngine {
    private const val SAMPLE_RATE = 48_000
    private const val CHANNELS = 2
    private const val INITIAL_CHUNK_SEC = 1.5
    private const val NEXT_CHUNK_SEC = 4.0
    private const val WRITE_BLOCK_FLOATS = 2048

    private val engine by lazy { ClypraEngine() }
    private val workerPool = Executors.newCachedThreadPool { r ->
        Thread(r, "clypra-audio-worker").apply {
            isDaemon = true
            priority = Thread.NORM_PRIORITY + 1
        }
    }
    private val releaseExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "clypra-audio-release").apply { isDaemon = true }
    }

    private val trackLock = Any()
    private val sessionSeq = AtomicLong(0L)
    private val active = AtomicBoolean(false)

    @Volatile private var track: AudioTrack? = null
    @Volatile private var activeTrackSessionId: Long = -1L
    @Volatile private var baseTimelineSec: Double = 0.0
    @Volatile private var lastReportedSec: Double = 0.0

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

        workerPool.execute {
            if (sessionSeq.get() != sid) return@execute
            val firstPcm = engine.decodeAudioF32(path, sourceStart, firstDur, SAMPLE_RATE, CHANNELS)
                ?: return@execute
            if (sessionSeq.get() != sid || firstPcm.isEmpty()) return@execute

            val minBuf = AudioTrack.getMinBufferSize(
                SAMPLE_RATE,
                AudioFormat.CHANNEL_OUT_STEREO,
                AudioFormat.ENCODING_PCM_FLOAT
            ).coerceAtLeast((SAMPLE_RATE / 4) * 4 * CHANNELS) // >= 250ms hardware buffer to absorb spikes

            val audioTrack = runCatching {
                AudioTrack.Builder()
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
            }.getOrNull() ?: return@execute

            if (gain != 1f) {
                for (i in firstPcm.indices) firstPcm[i] = (firstPcm[i] * gain).coerceIn(-1f, 1f)
            }

            val liveNow = runCatching { currentPlayhead() }.getOrDefault(atTimelineSec)
            val elapsedSec = (liveNow - atTimelineSec).coerceIn(0.0, (firstDur - 0.05).coerceAtLeast(0.0))
            val skipFrames = (elapsedSec * SAMPLE_RATE).toInt()
            val startFloatOffset = (skipFrames * CHANNELS).coerceIn(0, firstPcm.size)
            val anchorTimelineSec = atTimelineSec + skipFrames.toDouble() / SAMPLE_RATE.toDouble()

            val startedOk = synchronized(trackLock) {
                if (sessionSeq.get() != sid) {
                    runCatching { audioTrack.release() }
                    false
                } else {
                    track = audioTrack
                    activeTrackSessionId = sid
                    baseTimelineSec = anchorTimelineSec
                    lastReportedSec = anchorTimelineSec
                    active.set(true)
                    runCatching { audioTrack.play() }.isSuccess
                }
            }
            if (!startedOk) {
                synchronized(trackLock) {
                    if (activeTrackSessionId == sid) {
                        track = null
                        activeTrackSessionId = -1L
                        active.set(false)
                    }
                }
                runCatching { audioTrack.release() }
                return@execute
            }

            engine.devLog(
                "audio",
                "info",
                "audio_clock_started",
                String.format(
                    Locale.US,
                    "{\"t\":%.3f,\"frames\":%d,\"sr\":%d,\"chunked\":true}",
                    anchorTimelineSec, (firstPcm.size - startFloatOffset) / CHANNELS, SAMPLE_RATE
                )
            )

            // Helper safely writing blocks without racing with `stop()` releasing the track.
            fun writeChunkSafely(pcm: FloatArray, fromOffset: Int): Boolean {
                var offset = fromOffset
                while (sessionSeq.get() == sid && offset < pcm.size) {
                    val count = (pcm.size - offset).coerceAtMost(WRITE_BLOCK_FLOATS)
                    val written = synchronized(trackLock) {
                        if (sessionSeq.get() != sid || track !== audioTrack || activeTrackSessionId != sid) {
                            return false
                        }
                        runCatching {
                            audioTrack.write(pcm, offset, count, AudioTrack.WRITE_BLOCKING)
                        }.getOrDefault(-1)
                    }
                    if (written <= 0) return false
                    offset += written
                }
                return sessionSeq.get() == sid
            }

            if (!writeChunkSafely(firstPcm, startFloatOffset)) return@execute

            var cursorTimeline = atTimelineSec + firstDur
            while (sessionSeq.get() == sid && cursorTimeline < clipEndTimeline - 0.04) {
                val nextDur = minOf(NEXT_CHUNK_SEC, clipEndTimeline - cursorTimeline)
                val nextSourceStart = clip.trimStartSec + (cursorTimeline - clip.startTimeSec)
                val pcm = engine.decodeAudioF32(path, nextSourceStart, nextDur, SAMPLE_RATE, CHANNELS) ?: break
                if (sessionSeq.get() != sid || pcm.isEmpty()) break
                if (gain != 1f) {
                    for (i in pcm.indices) pcm[i] = (pcm[i] * gain).coerceIn(-1f, 1f)
                }
                if (!writeChunkSafely(pcm, 0)) break
                cursorTimeline += nextDur
            }
        }
    }

    /** Hardware-locked monotonic audio timeline timestamp, or `null` to use wall clock fallback. */
    fun currentTimelineTimeSec(): Double? {
        if (!active.get()) return null
        return synchronized(trackLock) {
            val t = track ?: return null
            if (!active.get()) return null
            runCatching {
                val frames = t.playbackHeadPosition.toLong() and 0xFFFFFFFFL
                if (frames == 0L) null else {
                    val candidate = baseTimelineSec + frames.toDouble() / SAMPLE_RATE.toDouble()
                    if (candidate >= lastReportedSec) {
                        lastReportedSec = candidate
                        candidate
                    } else {
                        lastReportedSec
                    }
                }
            }.getOrNull()
        }
    }

    /**
     * Immediate 0ms silence on the calling thread (`pause()`), followed by safe off-thread
     * `flush() + release()` so Play/Pause never stalls the UI or races with `write()`.
     */
    fun stop() {
        sessionSeq.incrementAndGet()
        active.set(false)
        val stale: AudioTrack?
        synchronized(trackLock) {
            stale = track
            track = null
            activeTrackSessionId = -1L
            stale?.let { runCatching { it.pause() } }
        }
        if (stale != null) {
            releaseExecutor.execute {
                runCatching {
                    stale.flush()
                    stale.release()
                }
            }
        }
    }
}

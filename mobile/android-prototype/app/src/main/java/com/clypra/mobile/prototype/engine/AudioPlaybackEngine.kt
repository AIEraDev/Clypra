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
    @Volatile private var audioTimelineEndSec: Double = 0.0
    @Volatile private var streamCompleted: Boolean = false

    fun start(
        project: Project,
        atTimelineSec: Double,
        currentPlayhead: () -> Double = { atTimelineSec }
    ) {
        stop()
        val sid = sessionSeq.incrementAndGet()
        val mutedTracks = project.tracks.filter { it.muted }.map { it.id }.toSet()
        val audibleClips = project.clips
            .filter { c ->
                (c.kind == ClipKind.VIDEO || c.kind == ClipKind.AUDIO) &&
                    c.trackId !in mutedTracks &&
                    c.volume > 0.001f &&
                    c.mediaAssetId?.startsWith("/") == true &&
                    c.durationSec > 0.005
            }
            .sortedBy { it.startTimeSec }
        val timelineEnd = audibleClips.maxOfOrNull { it.startTimeSec + it.durationSec } ?: 0.0
        if (timelineEnd <= atTimelineSec + 0.01) return

        val firstDur = minOf(INITIAL_CHUNK_SEC, (timelineEnd - atTimelineSec).coerceAtLeast(0.1))

        workerPool.execute {
            if (sessionSeq.get() != sid) return@execute
            val firstPcm = mixTimelineChunk(audibleClips, atTimelineSec, firstDur)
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
                    audioTimelineEndSec = timelineEnd
                    streamCompleted = false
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

            // Non-blocking writes prevent holding `trackLock` while waiting for hardware buffer drain,
            // so the main UI thread's `currentTimelineTimeSec()` and `stop()` NEVER stall behind audio writes!
            fun writeChunkSafely(pcm: FloatArray, fromOffset: Int): Boolean {
                var offset = fromOffset
                while (sessionSeq.get() == sid && offset < pcm.size) {
                    val count = (pcm.size - offset).coerceAtMost(WRITE_BLOCK_FLOATS)
                    val written = synchronized(trackLock) {
                        if (sessionSeq.get() != sid || track !== audioTrack || activeTrackSessionId != sid) {
                            return false
                        }
                        runCatching {
                            audioTrack.write(pcm, offset, count, AudioTrack.WRITE_NON_BLOCKING)
                        }.getOrDefault(-1)
                    }
                    when {
                        written > 0 -> offset += written
                        written == 0 -> {
                            // Hardware buffer full — sleep briefly OUTSIDE trackLock so UI clock & stop() stay 0ms.
                            try {
                                Thread.sleep(6L)
                            } catch (_: InterruptedException) {
                                return false
                            }
                        }
                        else -> return false
                    }
                }
                return sessionSeq.get() == sid
            }

            if (!writeChunkSafely(firstPcm, startFloatOffset)) return@execute

            var cursorTimeline = atTimelineSec + firstDur
            while (sessionSeq.get() == sid && cursorTimeline < timelineEnd - 0.01) {
                val nextDur = minOf(NEXT_CHUNK_SEC, timelineEnd - cursorTimeline)
                if (nextDur <= 0.005) break
                val pcm = mixTimelineChunk(audibleClips, cursorTimeline, nextDur)
                if (sessionSeq.get() != sid || pcm.isEmpty()) break
                if (!writeChunkSafely(pcm, 0)) break
                cursorTimeline += nextDur
            }
            if (sessionSeq.get() == sid) {
                audioTimelineEndSec = cursorTimeline
                streamCompleted = true
            }
        }
    }

    /**
     * Decodes interleaved PCM F32 covering `timelineDur` at playback `speed` (0.25x..4.0x).
     * When `speed != 1.0`, decodes `timelineDur * speed` source seconds and linearly resamples
     * to `timelineDur` so preview and export audio stay chunk-aligned without stutter.
     */
    internal fun decodeSpeedMatchedF32(
        engine: ClypraEngine,
        path: String,
        srcStart: Double,
        timelineDur: Double,
        speed: Double,
        sampleRate: Int,
        channels: Int
    ): FloatArray? {
        val clampedSpeed = speed.coerceIn(0.25, 4.0)
        if (kotlin.math.abs(clampedSpeed - 1.0) <= 0.01) {
            return engine.decodeAudioF32(path, srcStart, timelineDur, sampleRate, channels)
        }
        val srcDur = (timelineDur * clampedSpeed).coerceAtLeast(0.01)
        val raw = engine.decodeAudioF32(path, srcStart, srcDur, sampleRate, channels) ?: return null
        if (raw.isEmpty()) return raw
        val inFrames = raw.size / channels
        val outFrames = (timelineDur * sampleRate).toInt().coerceAtLeast(1)
        if (inFrames < 2) return FloatArray(outFrames * channels)
        val out = FloatArray(outFrames * channels)
        val lastIn = inFrames - 1
        for (of in 0 until outFrames) {
            val srcPos = of * clampedSpeed
            val i0 = srcPos.toInt().coerceIn(0, lastIn)
            val i1 = (i0 + 1).coerceAtMost(lastIn)
            val frac = (srcPos - i0).toFloat().coerceIn(0f, 1f)
            val outIdx = of * channels
            val base0 = i0 * channels
            val base1 = i1 * channels
            for (ch in 0 until channels) {
                val s0 = raw[base0 + ch]
                val s1 = raw[base1 + ch]
                out[outIdx + ch] = s0 + (s1 - s0) * frac
            }
        }
        return out
    }

    /**
     * Mixes all audible clips overlapping `[chunkStart, chunkStart + chunkDur)` into interleaved stereo F32.
     * Emits silence across gaps and seamlessly bridges consecutive split/cut boundaries.
     */
    private fun mixTimelineChunk(
        clips: List<com.clypra.mobile.prototype.model.Clip>,
        chunkStart: Double,
        chunkDur: Double
    ): FloatArray {
        val totalFrames = (chunkDur * SAMPLE_RATE).toInt().coerceAtLeast(1)
        val totalSamples = totalFrames * CHANNELS
        val chunkEnd = chunkStart + chunkDur

        val overlapping = clips.filter { c ->
            c.startTimeSec < chunkEnd && (c.startTimeSec + c.durationSec) > chunkStart
        }
        if (overlapping.isEmpty()) return FloatArray(totalSamples)

        // Fast path when a single clip covers the entire chunk.
        if (overlapping.size == 1) {
            val clip = overlapping[0]
            val clipEnd = clip.startTimeSec + clip.durationSec
            val path = clip.mediaAssetId
            if (clip.startTimeSec <= chunkStart + 0.001 && clipEnd >= chunkEnd - 0.001 && path != null) {
                val speed = clip.speed.toDouble().coerceIn(0.25, 4.0)
                val srcStart = (clip.trimStartSec + (chunkStart - clip.startTimeSec) * speed).coerceAtLeast(0.0)
                val decoded = decodeSpeedMatchedF32(engine, path, srcStart, chunkDur, speed, SAMPLE_RATE, CHANNELS)
                if (decoded != null && decoded.isNotEmpty()) {
                    val baseGain = clip.volume.coerceIn(0f, 1f)
                    val fadeIn = clip.fadeInSec.toDouble().coerceAtLeast(0.0)
                    val fadeOut = clip.fadeOutSec.toDouble().coerceAtLeast(0.0)
                    val pan = clip.pan.coerceIn(-1f, 1f)
                    val isSimple = baseGain == 1f && fadeIn < 0.005 && fadeOut < 0.005 && kotlin.math.abs(pan) < 0.005f
                    if (!isSimple) {
                        val lPan = if (pan > 0f) 1f - pan else 1f
                        val rPan = if (pan < 0f) 1f + pan else 1f
                        val frames = decoded.size / CHANNELS
                        for (f in 0 until frames) {
                            val t = (chunkStart - clip.startTimeSec) + f.toDouble() / SAMPLE_RATE
                            val rem = clip.durationSec - t
                            var env = baseGain
                            if (fadeIn > 0.005 && t < fadeIn) env *= (t / fadeIn).toFloat().coerceIn(0f, 1f)
                            if (fadeOut > 0.005 && rem < fadeOut) env *= (rem / fadeOut).toFloat().coerceIn(0f, 1f)
                            val idx = f * CHANNELS
                            decoded[idx] = (decoded[idx] * env * lPan).coerceIn(-1f, 1f)
                            if (idx + 1 < decoded.size) decoded[idx + 1] = (decoded[idx + 1] * env * rPan).coerceIn(-1f, 1f)
                        }
                    }
                    if (decoded.size >= totalSamples) {
                        return if (decoded.size == totalSamples) decoded else decoded.copyOf(totalSamples)
                    }
                    // Zero-pad short tail decodes so chunk timeline duration never drifts early.
                    val padded = FloatArray(totalSamples)
                    System.arraycopy(decoded, 0, padded, 0, decoded.size)
                    return padded
                }
            }
        }

        val mix = FloatArray(totalSamples)
        for (clip in overlapping) {
            val path = clip.mediaAssetId ?: continue
            val ovStart = maxOf(chunkStart, clip.startTimeSec)
            val ovEnd = minOf(chunkEnd, clip.startTimeSec + clip.durationSec)
            val ovDur = ovEnd - ovStart
            if (ovDur <= 0.002) continue

            val speed = clip.speed.toDouble().coerceIn(0.25, 4.0)
            val srcStart = (clip.trimStartSec + (ovStart - clip.startTimeSec) * speed).coerceAtLeast(0.0)
            val decoded = decodeSpeedMatchedF32(engine, path, srcStart, ovDur, speed, SAMPLE_RATE, CHANNELS) ?: continue
            if (decoded.isEmpty()) continue

            val dstFrameOffset = ((ovStart - chunkStart) * SAMPLE_RATE).toInt().coerceAtLeast(0)
            val dstSampleOffset = dstFrameOffset * CHANNELS
            if (dstSampleOffset >= totalSamples) continue
            val count = minOf(decoded.size, totalSamples - dstSampleOffset)
            val baseGain = clip.volume.coerceIn(0f, 1f)
            val fadeIn = clip.fadeInSec.toDouble().coerceAtLeast(0.0)
            val fadeOut = clip.fadeOutSec.toDouble().coerceAtLeast(0.0)
            val pan = clip.pan.coerceIn(-1f, 1f)
            val lPan = if (pan > 0f) 1f - pan else 1f
            val rPan = if (pan < 0f) 1f + pan else 1f
            for (i in 0 until count) {
                val f = i / CHANNELS
                val t = (ovStart - clip.startTimeSec) + f.toDouble() / SAMPLE_RATE
                val rem = clip.durationSec - t
                var env = baseGain
                if (fadeIn > 0.005 && t < fadeIn) env *= (t / fadeIn).toFloat().coerceIn(0f, 1f)
                if (fadeOut > 0.005 && rem < fadeOut) env *= (rem / fadeOut).toFloat().coerceIn(0f, 1f)
                val panGain = if (i % CHANNELS == 0) lPan else rPan
                mix[dstSampleOffset + i] = (mix[dstSampleOffset + i] + decoded[i] * env * panGain).coerceIn(-1f, 1f)
            }
        }
        return mix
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
                    if (streamCompleted && candidate >= audioTimelineEndSec - 0.03) {
                        return null
                    }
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

package com.clypra.mobile.prototype.engine

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.*
import android.media.*
import android.opengl.*
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.provider.MediaStore
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.view.Surface
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.ExportConfig
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.TrackType
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.*

/**
 * Hardware-accelerated native Android MP4 video exporter (`MediaExtractor` + `MediaCodec`
 * H.264/AAC + `EGL14` textured video + alpha-blended `Canvas` overlay pass + `MediaMuxer`).
 *
 * Non-negotiable invariants:
 * - Export ALWAYS reads original source paths (`clip.mediaAssetId`), NEVER proxy files.
 * - Never mutates `PrototypeStore` timeline state.
 * - Writes atomically (`*.tmp.mp4` -> `*.mp4`) under `files/exports/`.
 */
object VideoExportEngine {
    private const val SAMPLE_RATE = 48_000
    private const val CHANNELS = 2
    private const val AUDIO_BITRATE = 192_000

    private val engine by lazy { ClypraEngine() }
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "clypra-video-export").apply { isDaemon = true }
    }
    private val cancelFlag = AtomicBoolean(false)
    private val exportGen = AtomicInteger(0)

    fun exportsDir(context: Context): File =
        File(context.filesDir, "exports").apply { mkdirs() }

    fun cleanupOrphans(context: Context, olderThanMs: Long = 3_600_000L): Int =
        ExportPreflight.cleanupOrphanTempFiles(exportsDir(context), olderThanMs)

    /**
     * Probes the highest real source resolution & frame rate across local video/image clips
     * so Export can recommend the best honest output quality and warn on pointless upscaling.
     */
    fun inspectSourceProfile(project: Project?): ExportSourceProfile? {
        if (project == null) return null
        var maxShort = 0
        var maxFps = 0
        var vCount = 0
        var iCount = 0
        val hiddenIds = project.tracks.filter { it.hidden }.map { it.id }.toSet()

        for (clip in project.clips) {
            if (clip.trackId in hiddenIds) continue
            val path = clip.mediaAssetId ?: continue
            if (!path.startsWith("/") || !File(path).exists()) continue
            when (clip.kind) {
                ClipKind.VIDEO -> {
                    vCount++
                    val ex = MediaExtractor()
                    try {
                        ex.setDataSource(path)
                        for (i in 0 until ex.trackCount) {
                            val fmt = ex.getTrackFormat(i)
                            if (fmt.getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true) {
                                val w = if (fmt.containsKey(MediaFormat.KEY_WIDTH)) fmt.getInteger(MediaFormat.KEY_WIDTH) else 0
                                val h = if (fmt.containsKey(MediaFormat.KEY_HEIGHT)) fmt.getInteger(MediaFormat.KEY_HEIGHT) else 0
                                val shortSide = min(w, h)
                                if (shortSide > maxShort) maxShort = shortSide
                                val fps = if (fmt.containsKey(MediaFormat.KEY_FRAME_RATE)) fmt.getInteger(MediaFormat.KEY_FRAME_RATE) else 0
                                if (fps > maxFps) maxFps = fps
                                break
                            }
                        }
                    } catch (_: Throwable) {
                    } finally {
                        runCatching { ex.release() }
                    }
                }
                ClipKind.IMAGE -> {
                    iCount++
                    runCatching {
                        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeFile(path, opts)
                        val shortSide = min(opts.outWidth, opts.outHeight)
                        if (shortSide > maxShort) maxShort = shortSide
                    }
                }
                else -> Unit
            }
        }
        return if (vCount > 0 || iCount > 0) ExportSourceProfile(maxShort, maxFps, vCount, iCount) else null
    }

    fun inspectDevice(context: Context, isOnline: Boolean = true): ExportDeviceSnapshot {
        val dir = exportsDir(context)
        val freeBytes = runCatching { StatFs(dir.absolutePath).availableBytes }.getOrDefault(-1L)

        var batPct = -1
        var charging = false
        runCatching {
            val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            if (intent != null) {
                val lvl = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
                if (lvl >= 0) batPct = ((lvl * 100f) / scale).roundToInt().coerceIn(0, 100)
                val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
                charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                    status == BatteryManager.BATTERY_STATUS_FULL
            }
        }

        val warm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching {
                val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
                (pm?.currentThermalStatus ?: PowerManager.THERMAL_STATUS_NONE) >= PowerManager.THERMAL_STATUS_MODERATE
            }.getOrDefault(false)
        } else false

        val supports4k60 = supportsHardwareEncode(MediaFormat.MIMETYPE_VIDEO_AVC, 3840, 2160, 60)
        val supportsHevc = supportsHardwareEncode(MediaFormat.MIMETYPE_VIDEO_HEVC, 1920, 1080, 30)

        return ExportDeviceSnapshot(
            freeBytes = freeBytes,
            batteryPercent = batPct,
            isCharging = charging,
            isThermalThrottled = warm,
            supports4k60 = supports4k60,
            supportsHevc = supportsHevc,
            isOnline = isOnline,
            osLabel = "Android ${Build.VERSION.RELEASE}",
            deviceLabel = Build.MODEL ?: "Android"
        )
    }

    private fun supportsHardwareEncode(mime: String, width: Int, height: Int, fps: Int): Boolean {
        return runCatching {
            val list = MediaCodecList(MediaCodecList.REGULAR_CODECS)
            list.codecInfos.any { info ->
                if (!info.isEncoder) return@any false
                if (!info.supportedTypes.any { it.equals(mime, ignoreCase = true) }) return@any false
                val caps = info.getCapabilitiesForType(mime).videoCapabilities ?: return@any false
                caps.areSizeAndRateSupported(width, height, fps.toDouble())
            }
        }.getOrDefault(false)
    }

    private fun verifyExportedMp4(file: File, expectAudio: Boolean): Pair<Boolean, String> {
        if (!file.exists()) return false to "Exported file was not created."
        if (file.length() < 4096L) return false to "Exported MP4 is too small (${file.length()} bytes)."
        val ex = MediaExtractor()
        return try {
            ex.setDataSource(file.absolutePath)
            var hasVideo = false
            var hasAudio = false
            var maxDurUs = 0L
            for (i in 0 until ex.trackCount) {
                val fmt = ex.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME).orEmpty()
                if (mime.startsWith("video/")) hasVideo = true
                if (mime.startsWith("audio/")) hasAudio = true
                if (fmt.containsKey(MediaFormat.KEY_DURATION)) {
                    maxDurUs = max(maxDurUs, fmt.getLong(MediaFormat.KEY_DURATION))
                }
            }
            when {
                !hasVideo -> false to "Exported MP4 is missing its video track."
                expectAudio && !hasAudio -> false to "Exported MP4 is missing its expected audio track."
                maxDurUs < 50_000L -> false to "Exported MP4 has invalid duration."
                else -> true to ""
            }
        } catch (err: Throwable) {
            false to (err.message ?: "Exported MP4 could not be parsed.")
        } finally {
            runCatching { ex.release() }
        }
    }

    fun resolveRenderSize(aspectRatio: String, resolution: String): Pair<Int, Int> {
        val shortSide = when (resolution) {
            "4K" -> 2160
            "720p" -> 720
            else -> 1080
        }
        fun even(v: Float): Int {
            val n = max(16, v.roundToInt())
            return n and 1.inv()
        }
        return when (aspectRatio) {
            "9:16" -> even(shortSide.toFloat()) to even(shortSide * 16f / 9f)
            "1:1" -> even(shortSide.toFloat()) to even(shortSide.toFloat())
            "4:5" -> even(shortSide.toFloat()) to even(shortSide * 5f / 4f)
            "21:9" -> even(shortSide * 21f / 9f) to even(shortSide.toFloat())
            else -> even(shortSide * 16f / 9f) to even(shortSide.toFloat())
        }
    }

    fun estimateSizeMb(project: Project?, config: ExportConfig): Double =
        ExportPreflight.estimateSizeMb(project, config)

    fun cancel() {
        cancelFlag.set(true)
        exportGen.incrementAndGet()
    }

    fun exportProject(
        context: Context,
        project: Project,
        config: ExportConfig,
        onProgress: (Float, String) -> Unit,
        onComplete: (File, Long) -> Unit,
        onFailure: (String) -> Unit,
        onFailureWithCode: ((ExportErrorCode, String) -> Unit)? = null,
        isOnline: Boolean = true,
        unavailableEffects: List<String> = emptyList()
    ) {
        val appCtx = context.applicationContext
        cancelFlag.set(false)
        val gen = exportGen.incrementAndGet()
        cleanupOrphans(appCtx, olderThanMs = 3_600_000L)

        fun reportFail(code: ExportErrorCode, msg: String) {
            if (exportGen.get() != gen) return
            mainHandler.post {
                if (onFailureWithCode != null) onFailureWithCode(code, msg) else onFailure(msg)
            }
        }

        val devSnapshot = inspectDevice(appCtx, isOnline = isOnline)
        val preflight = ExportPreflight.evaluate(
            project = project,
            config = config,
            device = devSnapshot,
            unavailableEffects = unavailableEffects
        )
        val firstBlocker = preflight.blockers.firstOrNull()
        if (firstBlocker != null) {
            reportFail(firstBlocker.code, firstBlocker.detail)
            return
        }

        val snapshot = project
        val (outW, outH) = resolveRenderSize(snapshot.aspectRatio, config.resolution)
        val fps = config.fps.coerceIn(15, 60)
        val useHevc = config.codec.lowercase(Locale.US) == "hevc" && devSnapshot.supportsHevc
        val videoMime = if (useHevc) MediaFormat.MIMETYPE_VIDEO_HEVC else MediaFormat.MIMETYPE_VIDEO_AVC
        val videoBitrate = (ExportPreflight.targetVideoBitrateMbps(config) * 1_000_000.0)
            .roundToInt()
            .coerceAtLeast(1_500_000)

        val hasCustomName = config.customFileName.isNotBlank()
        val safeName = ExportPreflight.sanitizeExportFileName(config.customFileName, snapshot.name)
        val stamp = System.currentTimeMillis() / 1000L
        val outDir = exportsDir(appCtx)
        val finalFile = if (hasCustomName) {
            var candidate = File(outDir, "${safeName}.mp4")
            var idx = 2
            while (candidate.exists()) {
                candidate = File(outDir, "${safeName}_${idx}.mp4")
                idx++
            }
            candidate
        } else {
            File(outDir, "${safeName}_${config.resolution}_${stamp}.mp4")
        }
        val tmpFile = File(outDir, "${safeName}_${stamp}.tmp.mp4")
        if (tmpFile.exists()) tmpFile.delete()

        mainHandler.post { onProgress(0.02f, "Preparing timeline…") }
        com.clypra.mobile.prototype.platform.ExportForegroundService.start(appCtx, snapshot.name, "Preparing timeline…")
        var lastNotifPct = -1

        executor.execute {
            if (cancelFlag.get() || exportGen.get() != gen) {
                com.clypra.mobile.prototype.platform.ExportForegroundService.stop(appCtx)
                return@execute
            }
            try {
                val mutedTracks = snapshot.tracks.filter { it.muted }.map { it.id }.toSet()
                val expectAudio = snapshot.clips.any {
                    (it.kind == ClipKind.VIDEO || it.kind == ClipKind.AUDIO) &&
                        it.trackId !in mutedTracks &&
                        it.volume > 0.001f &&
                        it.mediaAssetId?.startsWith("/") == true &&
                        File(it.mediaAssetId).exists()
                }
                val errMsg = renderProjectMp4(
                    context = appCtx,
                    project = snapshot,
                    outW = outW,
                    outH = outH,
                    fps = fps,
                    videoMime = videoMime,
                    videoBitrate = videoBitrate,
                    dstFile = tmpFile
                ) { p, label ->
                    if (exportGen.get() == gen && !cancelFlag.get()) {
                        val pctInt = (p * 100f).toInt().coerceIn(0, 100)
                        if (pctInt != lastNotifPct && (pctInt % 5 == 0 || pctInt >= 97)) {
                            lastNotifPct = pctInt
                            com.clypra.mobile.prototype.platform.ExportForegroundService.update(appCtx, snapshot.name, label, pctInt)
                        }
                        mainHandler.post { onProgress(p, label) }
                    }
                }

                if (cancelFlag.get() || exportGen.get() != gen) {
                    runCatching { tmpFile.delete() }
                    return@execute
                }
                if (errMsg != null || !tmpFile.exists() || tmpFile.length() < 4096L) {
                    val reason = errMsg ?: "Encoded MP4 was empty (${tmpFile.length()} bytes)."
                    engine.devLog("export", "error", "export_failed", "{\"reason\":\"${reason.replace("\"", "'")}\"}")
                    runCatching { tmpFile.delete() }
                    reportFail(ExportErrorCode.MUX_OR_INTEGRITY, reason)
                    return@execute
                }
                mainHandler.post { onProgress(0.97f, "Verifying MP4 integrity…") }
                val (ok, vErr) = verifyExportedMp4(tmpFile, expectAudio = expectAudio)
                if (!ok) {
                    engine.devLog("export", "error", "export_verify_failed", "{\"reason\":\"${vErr.replace("\"", "'")}\"}")
                    runCatching { tmpFile.delete() }
                    reportFail(ExportErrorCode.MUX_OR_INTEGRITY, vErr)
                    return@execute
                }
                if (finalFile.exists()) finalFile.delete()
                if (!tmpFile.renameTo(finalFile)) {
                    tmpFile.copyTo(finalFile, overwrite = true)
                    tmpFile.delete()
                }
                val bytes = finalFile.length()
                mainHandler.post {
                    if (exportGen.get() != gen) return@post
                    onProgress(1f, "Complete")
                    onComplete(finalFile, bytes)
                }
            } catch (err: Throwable) {
                runCatching { tmpFile.delete() }
                if (!cancelFlag.get() && exportGen.get() == gen) {
                    reportFail(ExportErrorCode.MUX_OR_INTEGRITY, err.message ?: "Unexpected encoder failure.")
                }
            } finally {
                com.clypra.mobile.prototype.platform.ExportForegroundService.stop(appCtx)
            }
        }
    }

    /** Saves an exported `.mp4` directly into the device Gallery (`Movies/Clypra`). */
    fun saveToGallery(context: Context, file: File, displayName: String, onDone: (Boolean, String) -> Unit) {
        executor.execute {
            val result = runCatching {
                val values = ContentValues().apply {
                    put(MediaStore.Video.Media.DISPLAY_NAME, "${displayName.replace(Regex("[^a-zA-Z0-9._-]"), "_")}.mp4")
                    put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        put(MediaStore.Video.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/Clypra")
                        put(MediaStore.Video.Media.IS_PENDING, 1)
                    }
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                    ?: error("Gallery insert returned null.")
                resolver.openOutputStream(uri)?.use { out ->
                    file.inputStream().use { inp -> inp.copyTo(out) }
                } ?: error("Could not open Gallery output stream.")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.clear()
                    values.put(MediaStore.Video.Media.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                }
                "Saved to Movies / Clypra"
            }
            mainHandler.post {
                result.onSuccess { onDone(true, it) }
                    .onFailure { onDone(false, it.message ?: "Could not save to Gallery.") }
            }
        }
    }

    private fun renderProjectMp4(
        context: Context,
        project: Project,
        outW: Int,
        outH: Int,
        fps: Int,
        videoMime: String,
        videoBitrate: Int,
        dstFile: File,
        onProgress: (Float, String) -> Unit
    ): String? {
        val totalDurSec = max(0.5, project.totalDurationSec)
        val totalUs = (totalDurSec * 1_000_000.0).toLong()
        val mutedTracks = project.tracks.filter { it.muted }.map { it.id }.toSet()
        val hiddenTracks = project.tracks.filter { it.hidden }.map { it.id }.toSet()
        val videoTrackIds = project.tracks.filter { it.type == TrackType.VIDEO && it.id !in hiddenTracks }.map { it.id }.toSet()
        val baseVideoClips = project.clips
            .filter { it.kind == ClipKind.VIDEO && it.trackId in videoTrackIds && it.mediaAssetId?.startsWith("/") == true && File(it.mediaAssetId).exists() }
            .sortedBy { it.startTimeSec }
        val overlayClips = project.clips
            .filter { it.trackId !in hiddenTracks && (it.kind == ClipKind.TEXT || it.kind == ClipKind.CAPTION || (it.kind == ClipKind.IMAGE && it.mediaAssetId?.startsWith("/") == true)) }
            .sortedBy { it.startTimeSec }
        val audibleClips = project.clips
            .filter { (it.kind == ClipKind.VIDEO || it.kind == ClipKind.AUDIO) && it.trackId !in mutedTracks && it.volume > 0.001f && it.mediaAssetId?.startsWith("/") == true && File(it.mediaAssetId).exists() }

        engine.devLog(
            "export",
            "info",
            "export_started",
            "{\"out\":\"${outW}x${outH}\",\"fps\":$fps,\"dur\":${String.format(Locale.US, "%.2f", totalDurSec)},\"videoClips\":${baseVideoClips.size},\"overlays\":${overlayClips.size},\"audioClips\":${audibleClips.size}}"
        )

        if (baseVideoClips.isEmpty() && overlayClips.isEmpty()) {
            return "Nothing to export — add a video, image, or text clip first."
        }

        val videoEncFormat = MediaFormat.createVideoFormat(videoMime, outW, outH).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, videoBitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
            // Enforce explicit BT.709 limited-range SDR tagging matching Desktop export contract.
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.N) {
                setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT709)
                setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED)
                setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_SDR_VIDEO)
            }
        }
        val audioEncFormat = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, CHANNELS).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, AUDIO_BITRATE)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16 * 1024)
        }

        var vEncoder: MediaCodec? = null
        var aEncoder: MediaCodec? = null
        var muxer: MediaMuxer? = null
        var eglSurface: ExportEglSurface? = null
        var overlayRenderer: ExportOverlayRenderer? = null
        var muxerStarted = false
        var vTrackIdx = -1
        var aTrackIdx = -1
        val hasAudio = audibleClips.isNotEmpty()

        try {
            vEncoder = MediaCodec.createEncoderByType(videoMime)
            // Request tight bitrate control (prefer CBR when supported so output matches UI size estimate).
            runCatching {
                val encCaps = vEncoder.codecInfo.getCapabilitiesForType(videoMime)?.encoderCapabilities
                if (encCaps != null) {
                    when {
                        encCaps.isBitrateModeSupported(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR) ->
                            videoEncFormat.setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
                        encCaps.isBitrateModeSupported(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR) ->
                            videoEncFormat.setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR)
                    }
                }
            }
            vEncoder.configure(videoEncFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            eglSurface = ExportEglSurface(vEncoder.createInputSurface(), outW, outH)
            vEncoder.start()
            eglSurface.makeCurrent()
            overlayRenderer = ExportOverlayRenderer(outW, outH)

            if (hasAudio) {
                aEncoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
                aEncoder.configure(audioEncFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                aEncoder.start()
            }

            muxer = MediaMuxer(dstFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

            val vInfo = MediaCodec.BufferInfo()
            val aInfo = MediaCodec.BufferInfo()

            fun maybeStartMuxer() {
                if (muxerStarted) return
                val ready = vTrackIdx >= 0 && (!hasAudio || aTrackIdx >= 0)
                if (ready) {
                    muxer.start()
                    muxerStarted = true
                }
            }

            fun drainVideoEncoder(eos: Boolean) {
                while (true) {
                    val idx = vEncoder.dequeueOutputBuffer(vInfo, if (eos) 10_000 else 0)
                    when {
                        idx == MediaCodec.INFO_TRY_AGAIN_LATER -> if (!eos) break
                        idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                            if (vTrackIdx < 0) {
                                vTrackIdx = muxer.addTrack(vEncoder.outputFormat)
                                maybeStartMuxer()
                            }
                        }
                        idx >= 0 -> {
                            val buf = vEncoder.getOutputBuffer(idx)!!
                            if ((vInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) vInfo.size = 0
                            if (vInfo.size > 0 && muxerStarted) {
                                buf.position(vInfo.offset)
                                buf.limit(vInfo.offset + vInfo.size)
                                muxer.writeSampleData(vTrackIdx, buf, vInfo)
                            }
                            vEncoder.releaseOutputBuffer(idx, false)
                            if ((vInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break
                        }
                    }
                }
            }

            onProgress(0.05f, "Preparing text & effects…")
            val baseVideoIds = baseVideoClips.map { it.id }.toSet()
            val preparedOverlays = ExportOverlayComposer.prepareLayers(
                context = context,
                clips = project.clips,
                hiddenTracks = hiddenTracks,
                baseVideoIds = baseVideoIds,
                outW = outW,
                outH = outH
            )
            onProgress(0.07f, "Rendering ${outW}×${outH} · $fps fps…")

            // Frame-accurate composite loop:
            // Reads ORIGINAL video frame from MediaExtractor/MediaCodec sequentially per clip,
            // draws full per-clip transformed video texture + 1:1 WYSIWYG overlay bitmap
            // (Studio effects, animated templates, word-timed captions, built-in text styles, images)
            // directly into the H.264 encoder surface with exact presentationTimeNs!
            val overlayBmp = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888)
            val overlayCanvas = Canvas(overlayBmp)
            try {

            val frameStepUs = (1_000_000.0 / fps).toLong()
            val videoTex = VideoDecoderSurface()
            var activeClipId: String? = null
            var lastOverlayKey = ""
            var overlayDirty = true

            // Keep pending video frames queued into muxer until audio track format arrives cleanly.
            val pendingVideoSamples = if (hasAudio) mutableListOf<Pair<ByteBuffer, MediaCodec.BufferInfo>>() else null
            fun drainVideoQueued(eos: Boolean) {
                var eosIdleTries = 0
                while (true) {
                    val idx = vEncoder.dequeueOutputBuffer(vInfo, if (eos) 10_000 else 0)
                    when {
                        idx == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                            if (!eos || ++eosIdleTries > 500) break
                        }
                        idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                            if (vTrackIdx < 0) {
                                vTrackIdx = muxer.addTrack(vEncoder.outputFormat)
                                val wasStarted = muxerStarted
                                maybeStartMuxer()
                                if (!wasStarted && muxerStarted) {
                                    // Must flush queued samples before writing newer frames in the same drain loop.
                                    pendingVideoSamples?.forEach { (b, ci) -> muxer.writeSampleData(vTrackIdx, b, ci) }
                                    pendingVideoSamples?.clear()
                                }
                            }
                        }
                        idx >= 0 -> {
                            val buf = vEncoder.getOutputBuffer(idx)!!
                            if ((vInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) vInfo.size = 0
                            if (vInfo.size > 0) {
                                if (muxerStarted) {
                                    buf.position(vInfo.offset)
                                    buf.limit(vInfo.offset + vInfo.size)
                                    muxer.writeSampleData(vTrackIdx, buf, vInfo)
                                } else if (pendingVideoSamples != null) {
                                    val copy = ByteBuffer.allocateDirect(vInfo.size)
                                    buf.position(vInfo.offset)
                                    buf.limit(vInfo.offset + vInfo.size)
                                    copy.put(buf).flip()
                                    val ci = MediaCodec.BufferInfo().apply { set(0, vInfo.size, vInfo.presentationTimeUs, vInfo.flags) }
                                    pendingVideoSamples.add(copy to ci)
                                }
                            }
                            vEncoder.releaseOutputBuffer(idx, false)
                            if ((vInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break
                        }
                    }
                }
            }

            // Streaming interleaved AAC audio mixer: encodes strictly in 1s chunks on demand
            // so peak heap usage stays O(1s) even on 30–60 minute timelines (zero OOM risk).
            var audioCursorSec = 0.0
            var audioPtsUs = 0L
            var audioFormatReported = false
            var audioEosSent = !hasAudio
            var audioEosDrained = !hasAudio
            val aChunkOutInfo = MediaCodec.BufferInfo()
            val pendingAudioChunks = mutableListOf<Pair<ByteBuffer, MediaCodec.BufferInfo>>()

            fun drainAudioEncoder(eos: Boolean) {
                val enc = aEncoder ?: return
                if (audioEosDrained) return
                var eosIdleTries = 0
                while (true) {
                    val idx = enc.dequeueOutputBuffer(aChunkOutInfo, if (eos) 10_000 else 0)
                    when {
                        idx == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                            if (!eos || ++eosIdleTries > 500) break
                        }
                        idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                            if (!audioFormatReported) {
                                audioFormatReported = true
                                if (aTrackIdx < 0) aTrackIdx = muxer.addTrack(enc.outputFormat)
                                val wasStarted = muxerStarted
                                maybeStartMuxer()
                                if (!wasStarted && muxerStarted) {
                                    pendingVideoSamples?.forEach { (vb, vci) ->
                                        if (vTrackIdx >= 0) muxer.writeSampleData(vTrackIdx, vb, vci)
                                    }
                                    pendingVideoSamples?.clear()
                                    pendingAudioChunks.forEach { (ab, aci) ->
                                        if (aTrackIdx >= 0) muxer.writeSampleData(aTrackIdx, ab, aci)
                                    }
                                    pendingAudioChunks.clear()
                                }
                            }
                        }
                        idx >= 0 -> {
                            val b = enc.getOutputBuffer(idx)!!
                            if ((aChunkOutInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) aChunkOutInfo.size = 0
                            if (aChunkOutInfo.size > 0) {
                                b.position(aChunkOutInfo.offset)
                                b.limit(aChunkOutInfo.offset + aChunkOutInfo.size)
                                if (muxerStarted && aTrackIdx >= 0) {
                                    muxer.writeSampleData(aTrackIdx, b, aChunkOutInfo)
                                } else {
                                    val copy = ByteBuffer.allocateDirect(aChunkOutInfo.size)
                                    copy.put(b).flip()
                                    val ci = MediaCodec.BufferInfo().apply {
                                        set(0, aChunkOutInfo.size, aChunkOutInfo.presentationTimeUs, aChunkOutInfo.flags)
                                    }
                                    pendingAudioChunks.add(copy to ci)
                                }
                            }
                            enc.releaseOutputBuffer(idx, false)
                            if ((aChunkOutInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                                audioEosDrained = true
                                break
                            }
                        }
                    }
                }
            }

            fun flushPendingIntoMuxer() {
                if (!muxerStarted) return
                pendingVideoSamples?.forEach { (buf, info) ->
                    if (vTrackIdx >= 0) muxer.writeSampleData(vTrackIdx, buf, info)
                }
                pendingVideoSamples?.clear()
                pendingAudioChunks.forEach { (buf, info) ->
                    if (aTrackIdx >= 0) muxer.writeSampleData(aTrackIdx, buf, info)
                }
                pendingAudioChunks.clear()
            }

            fun pumpAudioUpTo(targetSec: Double) {
                val enc = aEncoder ?: return
                if (!hasAudio || audioEosSent) return
                val capped = min(totalDurSec, targetSec)
                while (!cancelFlag.get() && audioCursorSec < capped) {
                    val dur = min(1.0, totalDurSec - audioCursorSec)
                    if (dur <= 0.001) break
                    val frameCount = max(1, (dur * SAMPLE_RATE).roundToInt())
                    val mix = FloatArray(frameCount * CHANNELS)
                    for (clip in audibleClips) {
                        val cStart = clip.startTimeSec
                        val cEnd = clip.startTimeSec + clip.durationSec
                        val ovStart = max(audioCursorSec, cStart)
                        val ovEnd = min(audioCursorSec + dur, cEnd)
                        if (ovEnd <= ovStart) continue
                        val speed = clip.speed.toDouble().coerceIn(0.25, 4.0)
                        val srcStart = (clip.trimStartSec + (ovStart - cStart) * speed).coerceAtLeast(0.0)
                        val ovDur = ovEnd - ovStart
                        val path = clip.mediaAssetId ?: continue
                        val pcm = AudioPlaybackEngine.decodeSpeedMatchedF32(engine, path, srcStart, ovDur, speed, SAMPLE_RATE, CHANNELS) ?: continue
                        val dstOff = (((ovStart - audioCursorSec) * SAMPLE_RATE).roundToInt() * CHANNELS).coerceIn(0, mix.size)
                        val baseGain = clip.volume.coerceIn(0f, 1f)
                        val fadeIn = clip.fadeInSec.toDouble().coerceAtLeast(0.0)
                        val fadeOut = clip.fadeOutSec.toDouble().coerceAtLeast(0.0)
                        val pan = clip.pan.coerceIn(-1f, 1f)
                        val lPan = if (pan > 0f) 1f - pan else 1f
                        val rPan = if (pan < 0f) 1f + pan else 1f
                        val n = min(pcm.size, mix.size - dstOff)
                        for (i in 0 until n) {
                            val f = i / CHANNELS
                            val t = (ovStart - cStart) + f.toDouble() / SAMPLE_RATE
                            val rem = clip.durationSec - t
                            var env = baseGain
                            if (fadeIn > 0.005 && t < fadeIn) env *= (t / fadeIn).toFloat().coerceIn(0f, 1f)
                            if (fadeOut > 0.005 && rem < fadeOut) env *= (rem / fadeOut).toFloat().coerceIn(0f, 1f)
                            val panGain = if (i % CHANNELS == 0) lPan else rPan
                            mix[dstOff + i] = (mix[dstOff + i] + pcm[i] * env * panGain).coerceIn(-1f, 1f)
                        }
                    }
                    val pcm16 = ShortArray(mix.size) { (mix[it].coerceIn(-1f, 1f) * 32767f).toInt().toShort() }
                    var offset = 0
                    while (!cancelFlag.get() && offset < pcm16.size) {
                        val inIdx = enc.dequeueInputBuffer(10_000)
                        if (inIdx >= 0) {
                            val buf = enc.getInputBuffer(inIdx)!!
                            buf.clear()
                            val maxShorts = buf.remaining() / 2
                            val count = min(maxShorts, pcm16.size - offset)
                            for (i in 0 until count) buf.putShort(pcm16[offset + i])
                            enc.queueInputBuffer(inIdx, 0, count * 2, audioPtsUs, 0)
                            audioPtsUs += ((count / CHANNELS) * 1_000_000L) / SAMPLE_RATE
                            offset += count
                        }
                        drainAudioEncoder(eos = false)
                        flushPendingIntoMuxer()
                    }
                    audioCursorSec += dur
                }
                if (audioCursorSec >= totalDurSec - 0.001 && !audioEosSent) {
                    val eosIdx = enc.dequeueInputBuffer(10_000)
                    if (eosIdx >= 0) {
                        enc.queueInputBuffer(eosIdx, 0, 0, audioPtsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                        audioEosSent = true
                        drainAudioEncoder(eos = true)
                    } else {
                        drainAudioEncoder(eos = false)
                    }
                    flushPendingIntoMuxer()
                }
            }

            var renderedFrames = 0
            if (hasAudio && aEncoder != null) {
                onProgress(0.06f, "Mixing audio…")
                pumpAudioUpTo(min(1.0, totalDurSec))
            }

            var lastPct = -1
            var lastSubmittedOutUs = -1L
            val lutCache = mutableMapOf<String, Pair<Int, ByteArray>>()
            var activeLutKey = ""
            val emitSolidFrame: (Long) -> Unit = { tUs ->
                val tSec = tUs / 1_000_000.0
                val activeOv = preparedOverlays.filter { tSec >= it.startSec && tSec < it.endSec }
                overlayCanvas.drawColor(Color.BLACK)
                ExportOverlayComposer.drawActiveLayers(overlayCanvas, activeOv, tSec, outW, outH)
                overlayRenderer.drawSolidOverlay(overlayBmp)
                eglSurface.setPresentationTime(tUs * 1000L)
                eglSurface.swapBuffers()
                lastSubmittedOutUs = tUs
                drainVideoQueued(eos = false)
                flushPendingIntoMuxer()
                if (hasAudio && tSec + 0.5 > audioCursorSec) {
                    pumpAudioUpTo(tSec + 1.0)
                }
                renderedFrames++
                lastOverlayKey = ""
                overlayDirty = true
            }
            for (clip in baseVideoClips) {
                if (cancelFlag.get()) break
                val srcPath = clip.mediaAssetId ?: continue
                val speed = clip.speed.toDouble().coerceIn(0.25, 4.0)
                val clipStartUs = (clip.startTimeSec * 1_000_000.0).toLong()
                val clipEndUs = ((clip.startTimeSec + clip.durationSec) * 1_000_000.0).toLong()
                if (clipEndUs <= lastSubmittedOutUs + 1L) continue
                val srcTrimUs = (clip.trimStartSec * 1_000_000.0).toLong()

                // Fill any leading or inter-clip timeline gap with black/overlay frames so sync holds.
                var gapUs = if (lastSubmittedOutUs >= 0L) lastSubmittedOutUs + frameStepUs else 0L
                while (!cancelFlag.get() && gapUs < clipStartUs) {
                    emitSolidFrame(gapUs)
                    gapUs += frameStepUs
                }

                val dec = videoTex.open(srcPath, srcTrimUs) ?: continue
                activeClipId = clip.id
                engine.devLog(
                    "export",
                    "info",
                    "video_clip_opened",
                    "{\"w\":${videoTex.videoW},\"h\":${videoTex.videoH},\"rot\":${videoTex.rotationDeg},\"dur\":${String.format(Locale.US, "%.2f", clip.durationSec)}}"
                )
                // Enforce strictly monotonic PTS across overlapping video clips.
                var nextEmitOutUs = max(clipStartUs, if (lastSubmittedOutUs >= 0L) lastSubmittedOutUs + frameStepUs else clipStartUs)
                val decInfo = MediaCodec.BufferInfo()
                var inDone = false

                while (!cancelFlag.get() && nextEmitOutUs < clipEndUs) {
                    val targetSrcUs = srcTrimUs + ((nextEmitOutUs - clipStartUs) * speed).toLong()
                    if (!inDone) {
                        val inIdx = dec.dequeueInputBuffer(5_000)
                        if (inIdx >= 0) {
                            val b = dec.getInputBuffer(inIdx)!!
                            val sz = videoTex.readSample(b)
                            if (sz < 0) {
                                dec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inDone = true
                            } else {
                                dec.queueInputBuffer(inIdx, 0, sz, videoTex.sampleTimeUs, 0)
                                videoTex.advance()
                            }
                        }
                    }

                    val outIdx = dec.dequeueOutputBuffer(decInfo, 10_000)
                    if (outIdx >= 0) {
                        val isEos = (decInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                        val pts = decInfo.presentationTimeUs
                        val halfStepUs = frameStepUs / 2L
                        val render = decInfo.size > 0 && pts >= targetSrcUs - halfStepUs
                        dec.releaseOutputBuffer(outIdx, render)
                        if (render) {
                            videoTex.awaitFrame()
                            do {
                                val tSec = nextEmitOutUs / 1_000_000.0
                                val activeOv = preparedOverlays.filter { tSec >= it.startSec && tSec < it.endSec }
                                val hasKf = activeOv.any {
                                    val ac = it.clip
                                    ac.keyframes.isNotEmpty() ||
                                        !ac.animInId.isNullOrBlank() ||
                                        !ac.animOutId.isNullOrBlank() ||
                                        !ac.animLoopId.isNullOrBlank()
                                }
                                val key = if (hasKf) "kf:$tSec:" + activeOv.joinToString("|") { it.clip.id }
                                    else activeOv.joinToString("|") { "${it.clip.id}:${it.startSec}:${it.bitmap.hashCode()}" }
                                if (key != lastOverlayKey) {
                                    lastOverlayKey = key
                                    overlayCanvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
                                    ExportOverlayComposer.drawActiveLayers(overlayCanvas, activeOv, tSec, outW, outH)
                                    overlayDirty = true
                                }
                                val (effFilterPreset, effFilterIntensity) = com.clypra.mobile.prototype.ui.editor.TimelineRules.effectiveFilter(
                                    clip, project.tracks, project.clips, tSec
                                )
                                if (effFilterPreset != activeLutKey) {
                                    activeLutKey = effFilterPreset
                                    val clipLut = if (effFilterPreset.startsWith("builtin:") || effFilterPreset.lowercase(Locale.US).endsWith(".cube")) {
                                        lutCache.getOrPut(effFilterPreset) { engine.loadLutRgba8(effFilterPreset) ?: (0 to ByteArray(0)) }.takeIf { it.first >= 2 }
                                    } else null
                                    overlayRenderer.setLut(clipLut)
                                }
                                overlayRenderer.drawFrame(
                                    videoTexId = videoTex.textureId,
                                    stMatrix = videoTex.stMatrix,
                                    srcW = videoTex.videoW,
                                    srcH = videoTex.videoH,
                                    clip = clip,
                                    overlayBmp = if (activeOv.isNotEmpty()) overlayBmp else null,
                                    uploadOverlay = overlayDirty,
                                    localSec = (tSec - clip.startTimeSec).coerceAtLeast(0.0),
                                    overlayBlendMode = activeOv.lastOrNull()?.clip?.blendMode ?: "Normal",
                                    lutIntensityOverride = effFilterIntensity
                                )
                                overlayDirty = false
                                eglSurface.setPresentationTime(nextEmitOutUs * 1000L)
                                eglSurface.swapBuffers()
                                lastSubmittedOutUs = nextEmitOutUs
                                drainVideoQueued(eos = false)
                                flushPendingIntoMuxer()
                                if (hasAudio && (nextEmitOutUs / 1_000_000.0) + 0.5 > audioCursorSec) {
                                    pumpAudioUpTo((nextEmitOutUs / 1_000_000.0) + 1.0)
                                }
                                renderedFrames++

                                nextEmitOutUs += frameStepUs
                                val pct = (0.10f + 0.85f * (nextEmitOutUs.toFloat() / totalUs.coerceAtLeast(1L))).coerceIn(0.10f, 0.95f)
                                val pctInt = (pct * 100).toInt()
                                if (pctInt != lastPct && pctInt % 2 == 0) {
                                    lastPct = pctInt
                                    onProgress(pct, "Rendering ${configLabel(outW, outH)} · $fps fps…")
                                }
                                val nextTargetSrcUs = srcTrimUs + ((nextEmitOutUs - clipStartUs) * speed).toLong()
                            } while (!cancelFlag.get() && nextEmitOutUs < clipEndUs && nextTargetSrcUs <= pts + halfStepUs)
                        }
                        if (isEos) break
                    }
                }
                videoTex.close()
            }

            // Fill trailing timeline gap (e.g. text/audio extending past the last base video clip).
            if (activeClipId != null && lastSubmittedOutUs >= 0L) {
                var tailUs = lastSubmittedOutUs + frameStepUs
                while (!cancelFlag.get() && tailUs < totalUs) {
                    emitSolidFrame(tailUs)
                    tailUs += frameStepUs
                }
            }

            // Text/image-only project fallback (no base video clip)
            if (activeClipId == null && preparedOverlays.isNotEmpty()) {
                var tUs = 0L
                while (!cancelFlag.get() && tUs < totalUs) {
                    val tSec = tUs / 1_000_000.0
                    val activeOv = preparedOverlays.filter { tSec >= it.startSec && tSec < it.endSec }
                    overlayCanvas.drawColor(Color.BLACK)
                    ExportOverlayComposer.drawActiveLayers(overlayCanvas, activeOv, tSec, outW, outH)
                    overlayRenderer.drawSolidOverlay(overlayBmp)
                    eglSurface.setPresentationTime(tUs * 1000L)
                    eglSurface.swapBuffers()
                    drainVideoQueued(eos = false)
                    flushPendingIntoMuxer()
                    if (hasAudio && (tUs / 1_000_000.0) + 0.5 > audioCursorSec) {
                        pumpAudioUpTo((tUs / 1_000_000.0) + 1.0)
                    }
                    renderedFrames++
                    tUs += frameStepUs
                    val pct = (0.10f + 0.85f * (tUs.toFloat() / totalUs.coerceAtLeast(1L))).coerceIn(0.10f, 0.95f)
                    onProgress(pct, "Rendering canvas…")
                }
            }

            if (cancelFlag.get()) return "Cancelled."

            if (hasAudio && !audioEosSent) {
                pumpAudioUpTo(totalDurSec)
            } else if (hasAudio && !audioEosDrained) {
                drainAudioEncoder(eos = true)
            }
            vEncoder.signalEndOfInputStream()
            drainVideoQueued(eos = true)

            if (!muxerStarted && vTrackIdx >= 0 && (!hasAudio || aTrackIdx >= 0)) {
                muxer.start()
                muxerStarted = true
            }
            flushPendingIntoMuxer()

            engine.devLog(
                "export",
                "info",
                "export_mux_finish",
                "{\"muxerStarted\":$muxerStarted,\"vTrackIdx\":$vTrackIdx,\"aTrackIdx\":$aTrackIdx,\"renderedFrames\":$renderedFrames,\"hasAudio\":$hasAudio}"
            )

            if (!muxerStarted) {
                return "Encoder did not emit track format (v=$vTrackIdx, a=$aTrackIdx, frames=$renderedFrames, hasAudio=$hasAudio)."
            }
            if (renderedFrames == 0) {
                return "Decoder rendered 0 frames from source video."
            }
            return null
            } finally {
                ExportOverlayComposer.recycleAll(preparedOverlays)
                if (!overlayBmp.isRecycled) overlayBmp.recycle()
            }
        } finally {
            runCatching { overlayRenderer?.release() }
            runCatching { eglSurface?.release() }
            runCatching { vEncoder?.stop(); vEncoder?.release() }
            runCatching { aEncoder?.stop(); aEncoder?.release() }
            runCatching { if (muxerStarted) muxer?.stop(); muxer?.release() }
        }
    }

    private fun configLabel(w: Int, h: Int): String = "${w}×${h}"

    private fun encodeMixedAudio(
        audibleClips: List<Clip>,
        totalDurSec: Double,
        aEncoder: MediaCodec,
        onFormat: (MediaFormat) -> Unit,
        onSample: (ByteBuffer, MediaCodec.BufferInfo) -> Unit
    ) {
        val chunkSec = 2.0
        val outInfo = MediaCodec.BufferInfo()
        var formatReported = false
        var cursorSec = 0.0
        var ptsUs = 0L

        fun drain(eos: Boolean) {
            while (true) {
                val idx = aEncoder.dequeueOutputBuffer(outInfo, if (eos) 10_000 else 0)
                when {
                    idx == MediaCodec.INFO_TRY_AGAIN_LATER -> if (!eos) break
                    idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        if (!formatReported) {
                            formatReported = true
                            onFormat(aEncoder.outputFormat)
                        }
                    }
                    idx >= 0 -> {
                        val b = aEncoder.getOutputBuffer(idx)!!
                        if ((outInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) outInfo.size = 0
                        if (outInfo.size > 0) {
                            val copy = ByteBuffer.allocateDirect(outInfo.size)
                            b.position(outInfo.offset)
                            b.limit(outInfo.offset + outInfo.size)
                            copy.put(b).flip()
                            val ci = MediaCodec.BufferInfo().apply { set(0, outInfo.size, outInfo.presentationTimeUs, outInfo.flags) }
                            onSample(copy, ci)
                        }
                        aEncoder.releaseOutputBuffer(idx, false)
                        if ((outInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break
                    }
                }
            }
        }

        while (!cancelFlag.get() && cursorSec < totalDurSec) {
            val dur = min(chunkSec, totalDurSec - cursorSec)
            val frameCount = max(1, (dur * SAMPLE_RATE).roundToInt())
            val mix = FloatArray(frameCount * CHANNELS)

            for (clip in audibleClips) {
                val cStart = clip.startTimeSec
                val cEnd = clip.startTimeSec + clip.durationSec
                val ovStart = max(cursorSec, cStart)
                val ovEnd = min(cursorSec + dur, cEnd)
                if (ovEnd <= ovStart) continue
                val speed = clip.speed.toDouble().coerceIn(0.25, 4.0)
                val srcStart = (clip.trimStartSec + (ovStart - cStart) * speed).coerceAtLeast(0.0)
                val ovDur = ovEnd - ovStart
                val path = clip.mediaAssetId ?: continue
                val pcm = AudioPlaybackEngine.decodeSpeedMatchedF32(engine, path, srcStart, ovDur, speed, SAMPLE_RATE, CHANNELS) ?: continue
                val dstOffsetFloats = (((ovStart - cursorSec) * SAMPLE_RATE).roundToInt() * CHANNELS).coerceIn(0, mix.size)
                val baseGain = clip.volume.coerceIn(0f, 1f)
                val fadeIn = clip.fadeInSec.toDouble().coerceAtLeast(0.0)
                val fadeOut = clip.fadeOutSec.toDouble().coerceAtLeast(0.0)
                val pan = clip.pan.coerceIn(-1f, 1f)
                val lPan = if (pan > 0f) 1f - pan else 1f
                val rPan = if (pan < 0f) 1f + pan else 1f
                val n = min(pcm.size, mix.size - dstOffsetFloats)
                for (i in 0 until n) {
                    val f = i / CHANNELS
                    val t = (ovStart - cStart) + f.toDouble() / SAMPLE_RATE
                    val rem = clip.durationSec - t
                    var env = baseGain
                    if (fadeIn > 0.005 && t < fadeIn) env *= (t / fadeIn).toFloat().coerceIn(0f, 1f)
                    if (fadeOut > 0.005 && rem < fadeOut) env *= (rem / fadeOut).toFloat().coerceIn(0f, 1f)
                    val panGain = if (i % CHANNELS == 0) lPan else rPan
                    mix[dstOffsetFloats + i] = (mix[dstOffsetFloats + i] + pcm[i] * env * panGain).coerceIn(-1f, 1f)
                }
            }

            // Convert float32 -> PCM16 bytes for universal AAC encoder compatibility.
            val pcm16 = ShortArray(mix.size) { (mix[it].coerceIn(-1f, 1f) * 32767f).toInt().toShort() }
            var offset = 0
            while (!cancelFlag.get() && offset < pcm16.size) {
                val inIdx = aEncoder.dequeueInputBuffer(10_000)
                if (inIdx >= 0) {
                    val buf = aEncoder.getInputBuffer(inIdx)!!
                    buf.clear()
                    val maxShorts = buf.remaining() / 2
                    val count = min(maxShorts, pcm16.size - offset)
                    for (i in 0 until count) buf.putShort(pcm16[offset + i])
                    aEncoder.queueInputBuffer(inIdx, 0, count * 2, ptsUs, 0)
                    ptsUs += ((count / CHANNELS) * 1_000_000L) / SAMPLE_RATE
                    offset += count
                }
                drain(eos = false)
            }
            cursorSec += dur
        }

        val eosIdx = aEncoder.dequeueInputBuffer(10_000)
        if (eosIdx >= 0) aEncoder.queueInputBuffer(eosIdx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
        drain(eos = true)
    }

    private fun drawOverlays(canvas: Canvas, clips: List<Clip>, imgCache: Map<String, Bitmap>, outW: Int, outH: Int, timeSec: Double = 0.0) {
        val scaleRef = outW / 360f
        for (c in clips) {
            val kf = com.clypra.mobile.prototype.ui.editor.TimelineRules.evaluateClipTransform(c, (timeSec - c.startTimeSec).coerceAtLeast(0.0))
            val cx = outW * (0.5f + kf.offsetX)
            val cy = outH * (0.5f + kf.offsetY)
            canvas.save()
            canvas.translate(cx, cy)
            canvas.rotate(kf.rotationDeg)
            if (c.kind == ClipKind.IMAGE) {
                val bmp = c.mediaAssetId?.let { imgCache[it] }
                if (bmp == null) { canvas.restore(); continue }
                val targetW = outW * 0.72f * kf.scale.coerceAtLeast(0.2f)
                val targetH = targetW * (bmp.height.toFloat() / max(1, bmp.width))
                val p = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                    alpha = (kf.opacity.coerceIn(0f, 1f) * 255).toInt()
                    val mode = when (c.blendMode.lowercase(Locale.US)) {
                        "multiply" -> android.graphics.PorterDuff.Mode.MULTIPLY
                        "screen" -> android.graphics.PorterDuff.Mode.SCREEN
                        "overlay" -> android.graphics.PorterDuff.Mode.OVERLAY
                        else -> null
                    }
                    if (mode != null) xfermode = android.graphics.PorterDuffXfermode(mode)
                }
                canvas.drawBitmap(bmp, null, RectF(-targetW / 2f, -targetH / 2f, targetW / 2f, targetH / 2f), p)
            } else if (c.kind == ClipKind.TEXT || c.kind == ClipKind.CAPTION) {
                val raw = c.textContent.trim()
                if (raw.isEmpty()) { canvas.restore(); continue }
                val text = if (c.kind == ClipKind.CAPTION) raw.uppercase(Locale.US) else raw
                val basePt = c.textFontSize ?: if (c.kind == ClipKind.CAPTION) 22f else 26f
                val fontPx = (basePt * scaleRef * 0.78f * kf.scale.coerceAtLeast(0.35f)).coerceIn(18f, 140f)
                val tp = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                    textSize = fontPx
                    typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                    color = (c.textColorHex?.toInt() ?: 0xFFFFFF) or 0xFF000000.toInt()
                    alpha = (kf.opacity.coerceIn(0f, 1f) * 255).toInt()
                }
                val maxW = (outW * 0.86f).toInt().coerceAtLeast(100)
                val layout = StaticLayout.Builder.obtain(text, 0, text.length, tp, maxW)
                    .setAlignment(Layout.Alignment.ALIGN_CENTER)
                    .setIncludePad(false)
                    .build()
                val textW = (0 until layout.lineCount).maxOfOrNull { layout.getLineWidth(it) } ?: 0f
                val textH = layout.height.toFloat()
                if (c.textBgEnabled == true) {
                    val padX = fontPx * 0.5f
                    val padY = fontPx * 0.25f
                    val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb((c.opacity.coerceIn(0f, 1f) * 195).toInt(), 10, 14, 20) }
                    canvas.drawRoundRect(
                        RectF(-textW / 2f - padX, -textH / 2f - padY, textW / 2f + padX, textH / 2f + padY),
                        fontPx * 0.24f, fontPx * 0.24f, bgPaint
                    )
                }
                // Stroke pass for legibility
                val strokePaint = TextPaint(tp).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = if (c.kind == ClipKind.CAPTION) fontPx * 0.08f else fontPx * 0.05f
                    color = Color.argb((c.opacity.coerceIn(0f, 1f) * 230).toInt(), 0, 0, 0)
                }
                val strokeLayout = StaticLayout.Builder.obtain(text, 0, text.length, strokePaint, maxW)
                    .setAlignment(Layout.Alignment.ALIGN_CENTER)
                    .setIncludePad(false)
                    .build()
                canvas.translate(-maxW / 2f, -textH / 2f)
                strokeLayout.draw(canvas)
                layout.draw(canvas)
            }
            canvas.restore()
        }
    }

    // --- Minimal Self-Contained EGL14 + GLES2 Compositor ---

    private class ExportEglSurface(private val surface: Surface, val w: Int, val h: Int) {
        private var display = EGL14.EGL_NO_DISPLAY
        private var context = EGL14.EGL_NO_CONTEXT
        private var eglSurface = EGL14.EGL_NO_SURFACE
        init {
            display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
            val vers = IntArray(2)
            EGL14.eglInitialize(display, vers, 0, vers, 1)
            val cfgAttr = intArrayOf(
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
                EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                0x3142, 1, EGL14.EGL_NONE
            )
            val cfgs = arrayOfNulls<EGLConfig>(1)
            val n = IntArray(1)
            EGL14.eglChooseConfig(display, cfgAttr, 0, cfgs, 0, 1, n, 0)
            context = EGL14.eglCreateContext(display, cfgs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
            eglSurface = EGL14.eglCreateWindowSurface(display, cfgs[0], surface, intArrayOf(EGL14.EGL_NONE), 0)
        }
        fun makeCurrent() { EGL14.eglMakeCurrent(display, eglSurface, eglSurface, context); GLES20.glViewport(0, 0, w, h) }
        fun setPresentationTime(ns: Long) { EGLExt.eglPresentationTimeANDROID(display, eglSurface, ns) }
        fun swapBuffers() { EGL14.eglSwapBuffers(display, eglSurface) }
        fun release() {
            if (display !== EGL14.EGL_NO_DISPLAY) {
                EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
                EGL14.eglDestroySurface(display, eglSurface)
                EGL14.eglDestroyContext(display, context)
                EGL14.eglReleaseThread()
                EGL14.eglTerminate(display)
            }
            surface.release()
            display = EGL14.EGL_NO_DISPLAY
        }
    }

    private class VideoDecoderSurface : SurfaceTexture.OnFrameAvailableListener {
        private var extractor: MediaExtractor? = null
        private var decoder: MediaCodec? = null
        private var st: SurfaceTexture? = null
        private var surf: Surface? = null
        private val frameLock = Object()
        @Volatile private var frameAvail = false
        var textureId = 0; private set
        var videoW = 16; private set
        var videoH = 16; private set
        var rotationDeg = 0; private set
        var sampleTimeUs = 0L; private set
        val stMatrix = FloatArray(16)

        fun open(path: String, startUs: Long): MediaCodec? {
            close()
            val ex = MediaExtractor()
            ex.setDataSource(path)
            var vTrack = -1
            var fmt: MediaFormat? = null
            for (i in 0 until ex.trackCount) {
                val f = ex.getTrackFormat(i)
                if (f.getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true) { vTrack = i; fmt = f; break }
            }
            if (vTrack < 0 || fmt == null) { ex.release(); return null }
            ex.selectTrack(vTrack)
            if (startUs > 0) ex.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val rawW = fmt.getInteger(MediaFormat.KEY_WIDTH).coerceAtLeast(16)
            val rawH = fmt.getInteger(MediaFormat.KEY_HEIGHT).coerceAtLeast(16)
            rotationDeg = if (fmt.containsKey(MediaFormat.KEY_ROTATION)) fmt.getInteger(MediaFormat.KEY_ROTATION) else 0
            if (rotationDeg == 90 || rotationDeg == 270) {
                videoW = rawH; videoH = rawW
            } else {
                videoW = rawW; videoH = rawH
            }
            val tex = IntArray(1); GLES20.glGenTextures(1, tex, 0); textureId = tex[0]
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, textureId)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            val stObj = SurfaceTexture(textureId).apply { setOnFrameAvailableListener(this@VideoDecoderSurface) }
            val sObj = Surface(stObj)
            val dec = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME)!!)
            dec.configure(fmt, sObj, null, 0)
            dec.start()
            extractor = ex; decoder = dec; st = stObj; surf = sObj
            return dec
        }
        fun readSample(buf: ByteBuffer): Int {
            val ex = extractor ?: return -1
            val sz = ex.readSampleData(buf, 0)
            sampleTimeUs = if (sz >= 0) ex.sampleTime else 0L
            return sz
        }
        fun advance() { extractor?.advance() }
        override fun onFrameAvailable(surfaceTexture: SurfaceTexture?) {
            synchronized(frameLock) { frameAvail = true; frameLock.notifyAll() }
        }
        fun awaitFrame() {
            synchronized(frameLock) {
                if (!frameAvail) frameLock.wait(250L)
                frameAvail = false
            }
            st?.updateTexImage()
            st?.getTransformMatrix(stMatrix)
        }
        fun close() {
            runCatching { decoder?.stop(); decoder?.release() }
            runCatching { extractor?.release() }
            runCatching { surf?.release() }
            runCatching { st?.release() }
            if (textureId != 0) GLES20.glDeleteTextures(1, intArrayOf(textureId), 0)
            decoder = null; extractor = null; surf = null; st = null; textureId = 0
        }
    }

    private class ExportOverlayRenderer(private val outW: Int, private val outH: Int) {
        private val quadBuf: FloatBuffer = ByteBuffer.allocateDirect(16 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
            put(floatArrayOf(-1f, -1f, 0f, 0f, 1f, -1f, 1f, 0f, -1f, 1f, 0f, 1f, 1f, 1f, 1f, 1f)).position(0)
        }
        private val extProg = makeProgram(
            "uniform mat4 uST; uniform mat4 uMVP; attribute vec4 aPos; attribute vec4 aTex; varying vec2 vUV; varying vec2 vScreen; void main(){ gl_Position=uMVP*aPos; vScreen=aPos.xy*0.5+0.5; vUV=(uST*aTex).xy; }",
            "#extension GL_OES_EGL_image_external : require\nprecision highp float; varying vec2 vUV; varying vec2 vScreen; uniform samplerExternalOES sTex; uniform sampler2D sLut; uniform float uLutSize; uniform float uLutIntensity; uniform float uAlpha; uniform float uExposure; uniform float uContrast; uniform float uSaturation; uniform float uBrightness; uniform float uTemperature; uniform float uTint; uniform float uVignette; uniform float uGrain; uniform float uTime; float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*0.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); } void main(){ vec4 c=texture2D(sTex,vUV); vec3 rgb=c.rgb * pow(2.0, uExposure); rgb=(rgb-0.5)*uContrast+0.5; rgb+=vec3(uBrightness*0.45); float luma=dot(rgb,vec3(0.2126,0.7152,0.0722)); rgb=mix(vec3(luma),rgb,uSaturation); rgb.r+=uTemperature*0.14; rgb.b-=uTemperature*0.14; rgb.g-=uTint*0.10; rgb=clamp(rgb,0.0,1.0); if (uLutIntensity > 0.001 && uLutSize >= 2.0) { float bs=rgb.b*(uLutSize-1.0); float b0=floor(bs); float b1=min(b0+1.0,uLutSize-1.0); float bf=bs-b0; float invW=1.0/(uLutSize*uLutSize); float invH=1.0/uLutSize; float rx=rgb.r*(uLutSize-1.0)+0.5; float gy=(rgb.g*(uLutSize-1.0)+0.5)*invH; vec3 l0=texture2D(sLut,vec2((b0*uLutSize+rx)*invW,gy)).rgb; vec3 l1=texture2D(sLut,vec2((b1*uLutSize+rx)*invW,gy)).rgb; rgb=mix(rgb,mix(l0,l1,bf),uLutIntensity); } if (uGrain > 0.001) { float n=hash12(floor(vScreen*vec2(720.0,1280.0))+vec2(floor(uTime*30.0)*17.0,floor(uTime*30.0)*31.0)); rgb=clamp(rgb+vec3((n-0.5)*uGrain*0.28),0.0,1.0); } if (uVignette > 0.001) { float d=length(vScreen-vec2(0.5))*1.414; float edge=smoothstep(0.45,1.05,d); rgb=mix(rgb,vec3(0.0),edge*uVignette); } gl_FragColor=vec4(rgb*uAlpha, c.a*uAlpha); }"
        )
        private val lutTexId = IntArray(1).also {
            GLES20.glGenTextures(1, it, 0)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, it[0])
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
        }[0]
        private var activeLutSize: Int = 0
        private var uploadedLutRef: ByteArray? = null

        fun setLut(lut: Pair<Int, ByteArray>?) {
            if (lut == null || lut.first < 2) {
                activeLutSize = 0
                uploadedLutRef = null
                return
            }
            val (sz, src) = lut
            activeLutSize = sz
            if (uploadedLutRef === src) return
            uploadedLutRef = src
            // Pack size^3 RGBA8 into a (size*size) x size 2D strip: col = b*size + r, row = g.
            val stripW = sz * sz
            val buf = ByteBuffer.allocateDirect(stripW * sz * 4)
            for (g in 0 until sz) {
                for (b in 0 until sz) {
                    val srcOff = ((b * sz + g) * sz) * 4
                    buf.put(src, srcOff, sz * 4)
                }
            }
            buf.flip()
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, lutTexId)
            GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, stripW, sz, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, buf)
        }
        private val mvp = FloatArray(16)
        private val ovProg = makeProgram(
            "attribute vec4 aPos; attribute vec2 aTex; varying vec2 vUV; void main(){ gl_Position=aPos; vUV=vec2(aTex.x, 1.0-aTex.y); }",
            "precision mediump float; varying vec2 vUV; uniform sampler2D sTex; void main(){ gl_FragColor=texture2D(sTex,vUV); }"
        )
        private val ovOverlayProg = makeProgram(
            "attribute vec4 aPos; attribute vec2 aTex; varying vec2 vUV; varying vec2 vBgUV; void main(){ gl_Position=aPos; vUV=vec2(aTex.x, 1.0-aTex.y); vBgUV=aTex; }",
            "precision mediump float; varying vec2 vUV; varying vec2 vBgUV; uniform sampler2D sTex; uniform sampler2D sBg; void main(){ vec4 sc=texture2D(sTex,vUV); vec3 b=texture2D(sBg,vBgUV).rgb; vec3 s=sc.a>0.0001 ? clamp(sc.rgb/sc.a, 0.0, 1.0) : vec3(0.0); vec3 ov=vec3(b.r<0.5 ? 2.0*b.r*s.r : 1.0-2.0*(1.0-b.r)*(1.0-s.r), b.g<0.5 ? 2.0*b.g*s.g : 1.0-2.0*(1.0-b.g)*(1.0-s.g), b.b<0.5 ? 2.0*b.b*s.b : 1.0-2.0*(1.0-b.b)*(1.0-s.b)); gl_FragColor=vec4(mix(b, ov, sc.a), 1.0); }"
        )
        private val ovTexId = IntArray(1).also {
            GLES20.glGenTextures(1, it, 0)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, it[0])
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
        }[0]
        private val bgTexId = IntArray(1).also {
            GLES20.glGenTextures(1, it, 0)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, it[0])
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, outW, outH, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
        }[0]

        fun drawFrame(
            videoTexId: Int,
            stMatrix: FloatArray,
            srcW: Int,
            srcH: Int,
            clip: Clip,
            overlayBmp: Bitmap?,
            uploadOverlay: Boolean,
            localSec: Double = 0.0,
            overlayBlendMode: String = "Normal",
            lutIntensityOverride: Float = clip.filterIntensity
        ) {
            GLES20.glClearColor(0f, 0f, 0f, 1f)
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
            GLES20.glDisable(GLES20.GL_BLEND)
            val kf = com.clypra.mobile.prototype.ui.editor.TimelineRules.evaluateClipTransform(clip, localSec)
            val srcAsp = srcW.toFloat() / max(1, srcH)
            val outAsp = outW.toFloat() / max(1, outH)
            val fitFill = clip.fitMode == "Fill"
            val sx = if (fitFill) max(1f, srcAsp / outAsp) else min(1f, srcAsp / outAsp)
            val sy = if (fitFill) max(1f, outAsp / srcAsp) else min(1f, outAsp / srcAsp)
            val fx = if (clip.flipX) -1f else 1f
            val fy = if (clip.flipY) -1f else 1f
            val sc = kf.scale.coerceAtLeast(0.1f)
            quadBuf.put(0, -1f).put(1, -1f).put(4, 1f).put(5, -1f).put(8, -1f).put(9, 1f).put(12, 1f).put(13, 1f)

            android.opengl.Matrix.setIdentityM(mvp, 0)
            // Apply screen-normalized translation (offsetX, offsetY), clockwise rotation, user scale, flip, and fit ratio.
            android.opengl.Matrix.translateM(mvp, 0, kf.offsetX * 2f, -kf.offsetY * 2f, 0f)
            android.opengl.Matrix.scaleM(mvp, 0, 1f / outAsp, 1f, 1f)
            android.opengl.Matrix.rotateM(mvp, 0, -kf.rotationDeg, 0f, 0f, 1f)
            android.opengl.Matrix.scaleM(mvp, 0, outAsp, 1f, 1f)
            android.opengl.Matrix.scaleM(mvp, 0, sx * sc * fx, sy * sc * fy, 1f)

            GLES20.glUseProgram(extProg)
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, videoTexId)
            val aPos = GLES20.glGetAttribLocation(extProg, "aPos")
            val aTex = GLES20.glGetAttribLocation(extProg, "aTex")
            val uST = GLES20.glGetUniformLocation(extProg, "uST")
            val uMVP = GLES20.glGetUniformLocation(extProg, "uMVP")
            val uAlpha = GLES20.glGetUniformLocation(extProg, "uAlpha")
            val uLutSize = GLES20.glGetUniformLocation(extProg, "uLutSize")
            val uLutIntensity = GLES20.glGetUniformLocation(extProg, "uLutIntensity")
            val sLut = GLES20.glGetUniformLocation(extProg, "sLut")
            GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, lutTexId)
            GLES20.glUniform1i(sLut, 1)
            GLES20.glUniform1f(uLutSize, activeLutSize.toFloat())
            GLES20.glUniform1f(uLutIntensity, if (activeLutSize >= 2) lutIntensityOverride.coerceIn(0f, 1f) else 0f)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uExposure"), clip.exposure)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uContrast"), clip.contrast)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uSaturation"), clip.saturation)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uBrightness"), clip.brightness)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uTemperature"), clip.temperature)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uTint"), clip.tint)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uVignette"), clip.vignette)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uGrain"), clip.grainIntensity)
            GLES20.glUniform1f(GLES20.glGetUniformLocation(extProg, "uTime"), localSec.toFloat())
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            quadBuf.position(0); GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 16, quadBuf); GLES20.glEnableVertexAttribArray(aPos)
            quadBuf.position(2); GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 16, quadBuf); GLES20.glEnableVertexAttribArray(aTex)
            GLES20.glUniformMatrix4fv(uST, 1, false, stMatrix, 0)
            GLES20.glUniformMatrix4fv(uMVP, 1, false, mvp, 0)
            GLES20.glUniform1f(uAlpha, kf.opacity.coerceIn(0f, 1f))
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)

            val bfxSpec = BodyEffectSpec.resolve(clip.bodyEffectKind)
            val bfxApplied = if (bfxSpec != null) {
                applyBodyEffectPass(bfxSpec, localSec)
            } else {
                false
            }

            if (overlayBmp != null) drawOverlayPass(overlayBmp, uploadOverlay || bfxApplied, overlayBlendMode)
        }

        private var bodyReadBuf: java.nio.ByteBuffer? = null
        private var bodyFullBmp: Bitmap? = null

        private fun applyBodyEffectPass(spec: BodyEffectSpec, localSec: Double): Boolean {
            // Read back the rendered video frame, run offline ML Kit selfie segmentation,
            // and composite the resulting matte effect back into the EGL surface.
            val capW = 270
            val capH = max(1, ((capW.toFloat() / max(1, outW)) * outH).toInt())
            val fullNeeded = outW * outH * 4
            val readBuf = bodyReadBuf?.takeIf { it.capacity() == fullNeeded }
                ?: java.nio.ByteBuffer.allocateDirect(fullNeeded).order(java.nio.ByteOrder.nativeOrder()).also { bodyReadBuf = it }
            readBuf.position(0)
            GLES20.glReadPixels(0, 0, outW, outH, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, readBuf)
            readBuf.position(0)
            val fullBmp = bodyFullBmp?.takeIf { it.width == outW && it.height == outH }
                ?: Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888).also { bodyFullBmp = it }
            fullBmp.copyPixelsFromBuffer(readBuf)
            val flipMatrix = android.graphics.Matrix().apply {
                preScale(capW.toFloat() / outW, -(capH.toFloat() / outH))
                postTranslate(0f, capH.toFloat())
            }
            val smallBmp = Bitmap.createBitmap(fullBmp, 0, 0, outW, outH, flipMatrix, true)
            val fxBmp = BodyEffectRenderer.renderOverlayBitmap(smallBmp, spec, localSec)
            var applied = false
            if (fxBmp != null) {
                if (spec.kind == BodyEffectSpec.Kind.CUTOUT) {
                    GLES20.glClearColor(0f, 0f, 0f, 1f)
                    GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
                }
                drawOverlayPass(fxBmp, true, "Normal")
                fxBmp.recycle()
                applied = true
            }
            smallBmp.recycle()
            return applied
        }

        fun drawSolidOverlay(overlayBmp: Bitmap) {
            GLES20.glClearColor(0f, 0f, 0f, 1f)
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
            drawOverlayPass(overlayBmp, true, "Normal")
        }

        private fun drawOverlayPass(bmp: Bitmap, upload: Boolean, blendMode: String) {
            val bm = blendMode.lowercase(Locale.US)
            quadBuf.put(0, -1f).put(1, -1f).put(4, 1f).put(5, -1f).put(8, -1f).put(9, 1f).put(12, 1f).put(13, 1f)
            if (bm == "overlay") {
                // Capture the already-rendered video frame into bgTexId and blend via exact W3C Overlay math.
                GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, bgTexId)
                GLES20.glCopyTexSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, 0, 0, outW, outH)
                GLES20.glDisable(GLES20.GL_BLEND)
                GLES20.glUseProgram(ovOverlayProg)
                GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, ovTexId)
                if (upload) GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bmp, 0)
                GLES20.glUniform1i(GLES20.glGetUniformLocation(ovOverlayProg, "sTex"), 0)
                GLES20.glUniform1i(GLES20.glGetUniformLocation(ovOverlayProg, "sBg"), 1)
                val aPos = GLES20.glGetAttribLocation(ovOverlayProg, "aPos")
                val aTex = GLES20.glGetAttribLocation(ovOverlayProg, "aTex")
                quadBuf.position(0); GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 16, quadBuf); GLES20.glEnableVertexAttribArray(aPos)
                quadBuf.position(2); GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 16, quadBuf); GLES20.glEnableVertexAttribArray(aTex)
                GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
                return
            }
            GLES20.glEnable(GLES20.GL_BLEND)
            when (bm) {
                "multiply" -> GLES20.glBlendFunc(GLES20.GL_DST_COLOR, GLES20.GL_ONE_MINUS_SRC_ALPHA)
                "screen" -> GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_COLOR)
                // Android Bitmaps are premultiplied ARGB_8888; use GL_ONE to avoid dark alpha halos.
                else -> GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
            }
            GLES20.glUseProgram(ovProg)
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, ovTexId)
            if (upload) GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bmp, 0)
            val aPos = GLES20.glGetAttribLocation(ovProg, "aPos")
            val aTex = GLES20.glGetAttribLocation(ovProg, "aTex")
            quadBuf.position(0); GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 16, quadBuf); GLES20.glEnableVertexAttribArray(aPos)
            quadBuf.position(2); GLES20.glVertexAttribPointer(aTex, 2, GLES20.GL_FLOAT, false, 16, quadBuf); GLES20.glEnableVertexAttribArray(aTex)
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
            GLES20.glDisable(GLES20.GL_BLEND)
        }

        fun release() {
            bodyFullBmp?.recycle()
            bodyFullBmp = null
            bodyReadBuf = null
            GLES20.glDeleteProgram(extProg)
            GLES20.glDeleteProgram(ovProg)
            GLES20.glDeleteProgram(ovOverlayProg)
            GLES20.glDeleteTextures(3, intArrayOf(ovTexId, bgTexId, lutTexId), 0)
        }

        private fun makeProgram(vs: String, fs: String): Int {
            fun sh(type: Int, src: String): Int = GLES20.glCreateShader(type).also {
                GLES20.glShaderSource(it, src); GLES20.glCompileShader(it)
            }
            return GLES20.glCreateProgram().also {
                GLES20.glAttachShader(it, sh(GLES20.GL_VERTEX_SHADER, vs))
                GLES20.glAttachShader(it, sh(GLES20.GL_FRAGMENT_SHADER, fs))
                GLES20.glLinkProgram(it)
            }
        }
    }
}

package com.clypra.mobile.prototype.ui.components

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.engine.StudioTextEffectRenderer
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.SubtitleTools
import com.clypra.mobile.prototype.model.TextEffectRenderSpec
import com.clypra.mobile.prototype.model.TextTemplateMeta
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.ui.ClypraIcons
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Canonical project poster thumbnail service mirroring desktop `ProjectThumbnailService.ts`.
 * Composites video/image frames, overlays, `@clypra-studio/engine` text effect PNGs,
 * template cards, and styled text/captions into an atomic JPEG at `filesDir/project_thumbs/<id>.jpg`.
 */
object ProjectThumbnailService {
    private val memoryCache = LruCache<String, Bitmap>(80)
    private val inFlight = mutableSetOf<String>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "clypra-project-thumb").apply { isDaemon = true }
    }

    private fun dir(context: Context): File = File(context.filesDir, "project_thumbs").apply { mkdirs() }

    private fun fileFor(context: Context, projectId: String): File {
        val safe = projectId.replace(Regex("[^a-zA-Z0-9._-]+"), "_")
        return File(dir(context), "$safe.v2.jpg")
    }

    fun getCached(context: Context, projectId: String): Bitmap? {
        memoryCache.get(projectId)?.let { return it }
        val f = fileFor(context, projectId)
        if (!f.exists()) return null
        return runCatching { BitmapFactory.decodeFile(f.absolutePath) }.getOrNull()?.also {
            memoryCache.put(projectId, it)
        }
    }

    fun hasSavedThumbnail(context: Context, projectId: String): Boolean = fileFor(context, projectId).exists()

    fun deleteThumbnail(context: Context, projectId: String) {
        memoryCache.remove(projectId)
        runCatching { fileFor(context, projectId).delete() }
    }

    fun clearMemoryCache() {
        memoryCache.evictAll()
    }

    /** Mirrors desktop `resolvePosterTimestamp`: `0.0s` if active visual exists there, else earliest visual start. */
    fun resolvePosterTimestamp(clips: List<Clip>): Double {
        val visuals = clips.filter {
            it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE || it.kind == ClipKind.TEXT || it.kind == ClipKind.CAPTION
        }
        if (visuals.isEmpty()) return 0.0
        if (visuals.any { it.startTimeSec <= 0.001 && it.startTimeSec + it.durationSec > 0.001 }) {
            return 0.0
        }
        return max(0.0, visuals.minOf { it.startTimeSec })
    }

    private fun activeClipsAt(project: Project, timeSec: Double): List<Clip> {
        val hiddenIds = project.tracks.filter { it.hidden }.map { it.id }.toSet()
        val order = project.tracks.associate { it.id to it.index }
        return project.clips.filter { c ->
            c.trackId !in hiddenIds &&
                timeSec >= c.startTimeSec - 0.001 &&
                timeSec < c.startTimeSec + c.durationSec
        }.sortedBy { order[it.trackId] ?: 0 }
    }

    /**
     * Generates and persists a composited poster JPEG for [project].
     * When [preferredTimeSec] shows visual content, captures that exact live preview frame.
     */
    fun captureAndSave(
        context: Context,
        project: Project,
        preferredTimeSec: Double? = null,
        force: Boolean = false,
        onComplete: ((Bitmap?) -> Unit)? = null
    ) {
        val appCtx = context.applicationContext
        val pid = project.id
        if (!force && hasSavedThumbnail(appCtx, pid)) {
            val hit = getCached(appCtx, pid)
            onComplete?.let { cb -> mainHandler.post { cb(hit) } }
            return
        }
        synchronized(inFlight) {
            if (!force && !inFlight.add(pid)) return
            inFlight.add(pid)
        }

        val activePreferred = preferredTimeSec?.takeIf { t ->
            activeClipsAt(project, t).any {
                it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE || it.kind == ClipKind.TEXT || it.kind == ClipKind.CAPTION
            }
        }?.let { max(0.0, it) }
        val targetSec = activePreferred ?: resolvePosterTimestamp(project.clips)
        val active = activeClipsAt(project, targetSec)

        // Grab already-cached @clypra-studio/engine text effect PNGs & animated template hero frames (instant)
        val fxBitmaps = mutableMapOf<String, Bitmap>()
        active.filter { it.kind == ClipKind.TEXT }.forEach { c ->
            val tplRaw = c.textTemplateSpecJson?.takeIf { it.isNotBlank() }
            if (tplRaw != null) {
                val meta = TextTemplateMeta.parse(tplRaw)
                val heroT = meta?.heroTimeSec ?: minOf(1.2, maxOf(0.35, c.durationSec * 0.45))
                val ctrlJson = c.textTemplateControlsJson.orEmpty().ifBlank { "{}" }
                StudioTextEffectRenderer.getCachedTemplateFrame(appCtx, tplRaw, ctrlJson, heroT, c.durationSec.coerceAtLeast(0.5))?.let {
                    fxBitmaps[c.id] = it
                    return@forEach
                }
            }
            val spec = TextEffectRenderSpec.fromJsonString(c.textEffectSpecJson) ?: return@forEach
            val raw = spec.rawJson?.takeIf { it.isNotBlank() } ?: return@forEach
            val txt = c.textContent.ifBlank { spec.sampleText.ifBlank { "CLYPRA" } }
            StudioTextEffectRenderer.getCached(appCtx, raw, txt)?.let { fxBitmaps[c.id] = it }
        }
        active.filter { it.kind == ClipKind.CAPTION }.forEach { c ->
            val styleJson = c.captionStyleJson ?: SubtitleTools.builtInStyles[0].toPresetJson()
            StudioTextEffectRenderer.getCachedCaptionFrame(appCtx, c.textContent, styleJson, 0)?.let { fxBitmaps[c.id] = it }
        }

        executor.execute {
            val bmp = renderPoster(project, active, targetSec, fxBitmaps)
            if (bmp != null) {
                val dest = fileFor(appCtx, pid)
                val tmp = File(dest.parentFile, "${dest.name}.tmp")
                runCatching {
                    FileOutputStream(tmp).use { out ->
                        bmp.compress(Bitmap.CompressFormat.JPEG, 84, out)
                        out.flush()
                    }
                    if (dest.exists()) dest.delete()
                    if (!tmp.renameTo(dest)) {
                        tmp.copyTo(dest, overwrite = true)
                        tmp.delete()
                    }
                }.onFailure { tmp.delete() }
                memoryCache.put(pid, bmp)
            }
            synchronized(inFlight) { inFlight.remove(pid) }
            onComplete?.let { cb -> mainHandler.post { cb(bmp) } }
        }
    }

    private fun renderPoster(
        project: Project,
        active: List<Clip>,
        targetSec: Double,
        fxBitmaps: Map<String, Bitmap>
    ): Bitmap? {
        if (active.isEmpty()) return null

        val (w, h) = when (project.aspectRatio) {
            "16:9" -> 640 to 360
            "21:9" -> 640 to 274
            "4:5" -> 480 to 600
            "1:1" -> 480 to 480
            else -> 360 to 640 // 9:16 exact portrait aspect
        }
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        canvas.drawColor(Color.rgb(10, 13, 18))

        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        val baseClip = active.firstOrNull { it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE }
        if (baseClip != null) {
            val baseBmp = decodeMediaFrame(baseClip, targetSec, h)
            if (baseBmp != null) {
                paint.colorFilter = buildColorFilter(baseClip, project, targetSec)
                drawTransformedMedia(canvas, baseBmp, baseClip, max(0.0, targetSec - baseClip.startTimeSec), w.toFloat(), h.toFloat(), paint)
                paint.colorFilter = null
                paint.alpha = 255
            } else {
                val c = baseClip.colorSeedHex.toInt()
                val grad = LinearGradient(
                    0f, 0f, w.toFloat(), h.toFloat(),
                    blendColor(c, Color.WHITE, 0.12f),
                    blendColor(c, Color.BLACK, 0.48f),
                    Shader.TileMode.CLAMP
                )
                paint.shader = grad
                canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), paint)
                paint.shader = null
            }
        }

        // Overlay videos/images
        active.filter { (it.kind == ClipKind.VIDEO || it.kind == ClipKind.IMAGE) && it.id != baseClip?.id }.forEach { ov ->
            val ovBmp = decodeMediaFrame(ov, targetSec, 240) ?: return@forEach
            val kf = com.clypra.mobile.prototype.ui.editor.TimelineRules.evaluateClipTransform(ov, max(0.0, targetSec - ov.startTimeSec))
            val sc = max(0.1f, kf.scale)
            val maxBox = min(w, h) * 0.46f * sc
            val imgAspect = max(0.1f, ovBmp.width.toFloat() / max(1, ovBmp.height).toFloat())
            val drawW = if (imgAspect >= 1f) maxBox else maxBox * imgAspect
            val drawH = if (imgAspect >= 1f) maxBox / imgAspect else maxBox
            paint.colorFilter = buildColorFilter(ov, project, targetSec)
            paint.alpha = (kf.opacity.coerceIn(0f, 1f) * 255f).toInt()
            canvas.save()
            canvas.translate(w * 0.5f + kf.offsetX * w, h * 0.5f + kf.offsetY * h)
            canvas.rotate(kf.rotationDeg)
            canvas.scale(if (ov.flipX) -1f else 1f, if (ov.flipY) -1f else 1f)
            canvas.drawBitmap(ovBmp, null, RectF(-drawW * 0.5f, -drawH * 0.5f, drawW * 0.5f, drawH * 0.5f), paint)
            canvas.restore()
            paint.colorFilter = null
            paint.alpha = 255
        }

        // Text effects, templates & styled text
        active.filter { it.kind == ClipKind.TEXT }.forEach { t ->
            val cx = w * 0.5f + t.offsetX * w
            val cy = h * 0.5f + t.offsetY * h
            val sc = max(0.25f, t.scale)
            canvas.save()
            canvas.translate(cx, cy)
            canvas.rotate(t.rotationDeg)
            canvas.scale(sc, sc)
            val fxBmp = fxBitmaps[t.id]
            if (fxBmp != null) {
                val isTpl = !t.textTemplateSpecJson.isNullOrBlank()
                val maxW = w * (if (isTpl) 0.94f else 0.86f)
                val maxH = max(60f, h * (if (isTpl) 0.62f else 0.46f))
                val imgAspect = max(0.2f, fxBmp.width.toFloat() / max(1, fxBmp.height).toFloat())
                val drawW = min(maxW, maxH * imgAspect)
                val drawH = drawW / imgAspect
                canvas.drawBitmap(fxBmp, null, RectF(-drawW * 0.5f, -drawH * 0.5f, drawW * 0.5f, drawH * 0.5f), paint)
            } else {
                drawStyledText(canvas, t, w.toFloat(), h.toFloat())
            }
            canvas.restore()
        }

        // Captions
        active.filter { it.kind == ClipKind.CAPTION }.forEach { cap ->
            val capBmp = fxBitmaps[cap.id]
            if (capBmp != null) {
                val maxW = w * 0.88f
                val maxH = max(48f, h * 0.28f)
                val aspect = max(0.3f, capBmp.width.toFloat() / max(1, capBmp.height).toFloat())
                val drawW = min(maxW, maxH * aspect)
                val drawH = drawW / aspect
                val sc = max(0.25f, cap.scale)
                canvas.save()
                canvas.translate(w * 0.5f + cap.offsetX * w, h * 0.5f + cap.offsetY * h)
                canvas.rotate(cap.rotationDeg)
                canvas.scale(sc, sc)
                canvas.drawBitmap(capBmp, null, RectF(-drawW * 0.5f, -drawH * 0.5f, drawW * 0.5f, drawH * 0.5f), paint)
                canvas.restore()
                return@forEach
            }
            val txt = cap.textContent.ifBlank { return@forEach }
            val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.WHITE
                textSize = max(12f, h * 0.055f)
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            }
            val tw = textPaint.measureText(txt)
            val fm = textPaint.fontMetrics
            val th = fm.descent - fm.ascent
            val padX = 10f
            val padY = 5f
            val rect = RectF((w - tw) * 0.5f - padX, h * 0.82f - th * 0.5f - padY, (w + tw) * 0.5f + padX, h * 0.82f + th * 0.5f + padY)
            val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(184, 0, 0, 0) }
            canvas.drawRoundRect(rect, 6f, 6f, bgPaint)
            canvas.drawText(txt, rect.left + padX, rect.top + padY - fm.ascent, textPaint)
        }

        return out
    }

    private fun decodeMediaFrame(clip: Clip, projectSec: Double, maxHeight: Int): Bitmap? {
        val path = clip.mediaAssetId?.takeIf { it.startsWith("/") } ?: return null
        if (clip.kind == ClipKind.IMAGE) {
            return StudioThumbnailLoader.loadDownsampledLocalImage(path, max(240, maxHeight * 2))
        }
        val localSec = max(0.0, clip.trimStartSec + (projectSec - clip.startTimeSec) * max(0.1f, clip.speed))
        val res = ClypraEngine().extractThumbnailRgba(path, localSec, max(96, maxHeight)) ?: return null
        val (rw, rh, rgba) = res
        return runCatching {
            Bitmap.createBitmap(rw, rh, Bitmap.Config.ARGB_8888).apply {
                copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
            }
        }.getOrNull()
    }

    /** Renders an exact live snapshot at [timeSec] for Export confirm preview without overwriting disk cache. */
    fun renderLiveSnapshot(
        context: Context,
        project: Project,
        timeSec: Double,
        onComplete: (Bitmap?) -> Unit
    ) {
        val clampedT = max(0.0, timeSec)
        val hiddenIds = project.tracks.filter { it.hidden }.map { it.id }.toSet()
        val trackOrder = project.tracks.associate { it.id to it.index }
        val active = project.clips.filter { c ->
            c.trackId !in hiddenIds &&
                clampedT >= c.startTimeSec &&
                clampedT < c.startTimeSec + c.durationSec
        }.sortedBy { trackOrder[it.trackId] ?: 0 }
        if (active.isEmpty()) {
            onComplete(null)
            return
        }
        val appCtx = context.applicationContext
        val fxBitmaps = mutableMapOf<String, Bitmap>()
        active.filter { it.kind == ClipKind.TEXT }.forEach { c ->
            val tplRaw = c.textTemplateSpecJson?.takeIf { it.isNotBlank() }
            if (tplRaw != null) {
                val localT = (clampedT - c.startTimeSec).coerceIn(0.0, c.durationSec.coerceAtLeast(0.5))
                val ctrlJson = c.textTemplateControlsJson.orEmpty().ifBlank { "{}" }
                StudioTextEffectRenderer.getCachedTemplateFrame(appCtx, tplRaw, ctrlJson, localT, max(0.5, c.durationSec))?.let {
                    fxBitmaps[c.id] = it
                    return@forEach
                }
            }
            val spec = TextEffectRenderSpec.fromJsonString(c.textEffectSpecJson)
            val raw = spec?.rawJson
            if (!raw.isNullOrBlank()) {
                val txt = c.textContent.ifBlank { spec.sampleText.ifBlank { "CLYPRA" } }
                StudioTextEffectRenderer.getCached(appCtx, raw, txt)?.let { fxBitmaps[c.id] = it }
            }
        }
        active.filter { it.kind == ClipKind.CAPTION }.forEach { c ->
            val styleJson = c.captionStyleJson ?: SubtitleTools.builtInStyles[0].toPresetJson()
            StudioTextEffectRenderer.getCachedCaptionFrame(appCtx, c.textContent, styleJson, 0)?.let { fxBitmaps[c.id] = it }
        }
        executor.execute {
            val bmp = runCatching { renderPoster(project, active, clampedT, fxBitmaps) }.getOrNull()
            mainHandler.post { onComplete(bmp) }
        }
    }

    private fun drawTransformedMedia(
        canvas: Canvas,
        bmp: Bitmap,
        clip: Clip,
        localSec: Double,
        boxW: Float,
        boxH: Float,
        paint: Paint
    ) {
        val kf = com.clypra.mobile.prototype.ui.editor.TimelineRules.evaluateClipTransform(clip, max(0.0, localSec))
        val imgW = max(1f, bmp.width.toFloat())
        val imgH = max(1f, bmp.height.toFloat())
        val sx = boxW / imgW
        val sy = boxH / imgH
        val baseScale = if (clip.fitMode == "Fill") max(sx, sy) else min(sx, sy)
        val drawW = imgW * baseScale
        val drawH = imgH * baseScale
        val cx = boxW * (0.5f + kf.offsetX)
        val cy = boxH * (0.5f + kf.offsetY)
        val userScale = max(0.05f, kf.scale)
        val fx = if (clip.flipX) -1f else 1f
        val fy = if (clip.flipY) -1f else 1f
        paint.alpha = (kf.opacity.coerceIn(0f, 1f) * 255f).toInt()
        canvas.save()
        canvas.translate(cx, cy)
        canvas.rotate(kf.rotationDeg)
        canvas.scale(userScale * fx, userScale * fy)
        canvas.drawBitmap(bmp, Rect(0, 0, bmp.width, bmp.height), RectF(-drawW * 0.5f, -drawH * 0.5f, drawW * 0.5f, drawH * 0.5f), paint)
        canvas.restore()
    }

    private fun buildColorFilter(clip: Clip, project: Project, timeSec: Double): android.graphics.ColorFilter? {
        val (preset, intensity) = com.clypra.mobile.prototype.ui.editor.TimelineRules.effectiveFilter(clip, project.tracks, project.clips, timeSec)
        val hasPreset = preset.isNotEmpty() && preset != "None"
        val hasAdj = kotlin.math.abs(clip.exposure) > 0.01f || kotlin.math.abs(clip.contrast - 1f) > 0.01f ||
            kotlin.math.abs(clip.saturation - 1f) > 0.01f || kotlin.math.abs(clip.brightness) > 0.01f ||
            kotlin.math.abs(clip.temperature) > 0.01f
        if (!hasPreset && !hasAdj) return null
        var contrast = clip.contrast
        var sat = clip.saturation
        var bright = clip.brightness * 90f + clip.exposure * 40f
        var warm = clip.temperature * 24f
        if (hasPreset) {
            val amt = intensity.coerceIn(0f, 1f)
            val key = preset.lowercase(java.util.Locale.US)
            when {
                key.contains("noir") || key.contains("b&w") -> {
                    sat *= (1f - 0.85f * amt); contrast *= (1f + 0.18f * amt); warm -= 14f * amt
                }
                key.contains("sepia") || key.contains("vintage") -> {
                    sat *= (1f - 0.45f * amt); warm += 22f * amt
                }
                key.contains("warm") || key.contains("film") -> {
                    warm += 18f * amt; sat *= (1f + 0.08f * amt)
                }
                key.contains("cool") -> {
                    warm -= 18f * amt; sat *= (1f - 0.06f * amt)
                }
                key.contains("cinematic") || key.contains("teal") -> {
                    contrast *= (1f + 0.1f * amt); sat *= (1f - 0.1f * amt)
                }
            }
        }
        val cm = android.graphics.ColorMatrix().apply { setSaturation(sat.coerceIn(0f, 2f)) }
        val t = (-0.5f * contrast + 0.5f) * 255f + bright
        val cMat = android.graphics.ColorMatrix(
            floatArrayOf(
                contrast, 0f, 0f, 0f, t + warm,
                0f, contrast, 0f, 0f, t,
                0f, 0f, contrast, 0f, t - warm,
                0f, 0f, 0f, 1f, 0f
            )
        )
        cm.postConcat(cMat)
        return android.graphics.ColorMatrixColorFilter(cm)
    }

    private fun drawStyledText(canvas: Canvas, clip: Clip, canvasW: Float, canvasH: Float) {
        val isTemplate = !clip.textTemplateId.isNullOrBlank()
        val sizeNorm = (((clip.textFontSize ?: 22f) - 14f) / 26f).coerceIn(0f, 1f)
        val fontPx = (canvasW * (0.052f + sizeNorm * 0.036f)).coerceIn(8f, 68f)
        val fg = (clip.textColorHex ?: 0xFFFFFFFFL).toInt()
        val txt = clip.textContent.ifBlank { clip.name }
        val textPaint = android.text.TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = fg
            textSize = fontPx
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }
        val padX = fontPx * 0.52f
        val padY = fontPx * 0.26f
        val showPill = !isTemplate && ((clip.textBgEnabled == true) || clip.textEffectStyle == "pill-dark" || clip.textEffectStyle == "pill-yellow")
        val maxTextW = (canvasW * 0.86f - if (showPill) padX * 2f else 0f).roundToInt().coerceAtLeast(16)
        val align = when (clip.textAlign) {
            "left" -> android.text.Layout.Alignment.ALIGN_NORMAL
            "right" -> android.text.Layout.Alignment.ALIGN_OPPOSITE
            else -> android.text.Layout.Alignment.ALIGN_CENTER
        }
        val layout = android.text.StaticLayout.Builder.obtain(txt, 0, txt.length, textPaint, maxTextW)
            .setAlignment(align)
            .setIncludePad(false)
            .build()
        var actualW = 0f
        for (i in 0 until layout.lineCount) {
            actualW = max(actualW, layout.getLineWidth(i))
        }
        val tw = actualW.coerceAtLeast(1f)
        val th = layout.height.toFloat().coerceAtLeast(fontPx)

        if (isTemplate) {
            val sub = clip.textSubtitle.orEmpty()
            val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(204, 255, 255, 255)
                textSize = max(10f, fontPx * 0.52f)
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.NORMAL)
            }
            val subW = if (sub.isNotBlank()) subPaint.measureText(sub) else 0f
            val subFm = subPaint.fontMetrics
            val subH = if (sub.isNotBlank()) subFm.descent - subFm.ascent else 0f
            val innerW = min(canvasW * 0.8f, max(tw, subW))
            val innerH = th + if (sub.isNotBlank()) subH + 2f else 0f
            val box = RectF(-(innerW * 0.5f + padX + 5f), -(innerH * 0.5f + padY), innerW * 0.5f + padX + 5f, innerH * 0.5f + padY)
            canvas.drawRoundRect(box, 8f, 8f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(194, 0, 0, 0) })
            canvas.drawRoundRect(box, 8f, 8f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE; strokeWidth = 1f; color = Color.argb(42, 255, 255, 255)
            })
            val bar = RectF(box.left + padX * 0.7f, box.top + padY, box.left + padX * 0.7f + 3.5f, box.bottom - padY)
            canvas.drawRoundRect(bar, 2f, 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(124, 196, 232) })
            canvas.save()
            canvas.translate(bar.right + 8f - (maxTextW - innerW) * 0.5f, box.top + padY)
            layout.draw(canvas)
            canvas.restore()
            if (sub.isNotBlank()) {
                canvas.drawText(sub, bar.right + 8f, box.top + padY + th + 2f - subFm.ascent, subPaint)
            }
        } else {
            if (showPill) {
                val rad = clip.textBgRadius.coerceIn(0f, 24f) * (canvasW / 360f)
                val alpha = (clip.textBgOpacity.coerceIn(0f, 1f) * 255f).toInt()
                val pill = RectF(-tw * 0.5f - padX, -th * 0.5f - padY, tw * 0.5f + padX, th * 0.5f + padY)
                val baseRgb = if (clip.textEffectStyle == "pill-yellow") Color.rgb(250, 204, 21) else Color.BLACK
                val pillColor = Color.argb(alpha, Color.red(baseRgb), Color.green(baseRgb), Color.blue(baseRgb))
                canvas.drawRoundRect(pill, rad, rad, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = pillColor })
            }
            canvas.save()
            canvas.translate(-maxTextW * 0.5f, -th * 0.5f)
            layout.draw(canvas)
            canvas.restore()
        }
    }

    private fun blendColor(a: Int, b: Int, f: Float): Int {
        val r = (Color.red(a) + (Color.red(b) - Color.red(a)) * f).toInt().coerceIn(0, 255)
        val g = (Color.green(a) + (Color.green(b) - Color.green(a)) * f).toInt().coerceIn(0, 255)
        val bl = (Color.blue(a) + (Color.blue(b) - Color.blue(a)) * f).toInt().coerceIn(0, 255)
        return Color.rgb(r, g, bl)
    }
}

/** Shared reactive poster thumbnail composable used on Home & Projects cards. */
@Composable
fun ProjectPosterImage(
    store: PrototypeStore,
    project: Project,
    modifier: Modifier = Modifier,
    showPlayFallback: Boolean = true
) {
    val context = LocalContext.current
    val baseSeed = project.clips.firstOrNull()?.let { androidx.compose.ui.graphics.Color(it.colorSeedHex) } ?: androidx.compose.ui.graphics.Color(0xFF2B3540)
    val version = store.thumbnailVersion
    var thumb by remember(project.id, version) {
        mutableStateOf(ProjectThumbnailService.getCached(context, project.id))
    }

    LaunchedEffect(project.id, version, project.clips.size) {
        val cached = ProjectThumbnailService.getCached(context, project.id)
        if (cached != null) {
            thumb = cached
            return@LaunchedEffect
        }
        if (project.clips.isNotEmpty()) {
            ProjectThumbnailService.captureAndSave(context, project, force = false) { bmp ->
                if (bmp != null) thumb = bmp
            }
        } else {
            thumb = null
        }
    }

    Box(
        modifier = modifier.background(
            Brush.linearGradient(colors = listOf(lerp(baseSeed, androidx.compose.ui.graphics.Color.White, 0.14f), lerp(baseSeed, androidx.compose.ui.graphics.Color.Black, 0.44f)))
        ),
        contentAlignment = Alignment.Center
    ) {
        val bmp = thumb
        if (bmp != null) {
            Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = project.name,
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxSize()
                    .background(androidx.compose.ui.graphics.Color(0xFF0A0D12))
            )
        } else if (showPlayFallback) {
            Icon(
                painter = painterResource(ClypraIcons.Play),
                contentDescription = null,
                tint = androidx.compose.ui.graphics.Color.White.copy(alpha = 0.24f),
                modifier = Modifier.size(22.dp)
            )
        }
    }
}

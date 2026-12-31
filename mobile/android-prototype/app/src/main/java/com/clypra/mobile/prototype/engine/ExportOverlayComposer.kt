package com.clypra.mobile.prototype.engine

import android.content.Context
import android.graphics.*
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.SubtitleTools
import com.clypra.mobile.prototype.model.TemplateRendererCompatibility
import com.clypra.mobile.prototype.model.TextEffectRenderSpec
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.*

/**
 * Pre-rasterizes EVERY visual overlay clip (Studio API text effects, animated text templates,
 * word-timed Studio captions, built-in styled text effects, lower-third template cards, and
 * image/PIP overlays) into trimmed upright bitmaps sized with the **EXACT** proportional math
 * of `EditorPreviewCanvas.kt` so exported video is 1:1 WYSIWYG with the live editor preview.
 */
object ExportOverlayComposer {

    data class PreparedLayer(
        val startSec: Double,
        val endSec: Double,
        val clip: Clip,
        val bitmap: Bitmap,
        val targetW: Float,
        val targetH: Float,
        val kineticPlan: KineticChoreographyRuntime.BatchPlanEnvelope? = null,
        val kineticBeatBitmaps: Map<String, Bitmap>? = null,
        val kineticBlurLevels: Map<String, List<Bitmap>>? = null,
        val kineticGatedNotices: List<String> = emptyList()
    )

    fun recycleAll(layers: List<PreparedLayer>) {
        val seen = HashSet<Bitmap>()
        for (layer in layers) {
            if (seen.add(layer.bitmap) && !layer.bitmap.isRecycled) {
                layer.bitmap.recycle()
            }
            layer.kineticBlurLevels?.values?.forEach { list ->
                list.forEach { bmp ->
                    if (seen.add(bmp) && !bmp.isRecycled) bmp.recycle()
                }
            }
        }
    }

    private fun decodeDownsampledOrientedImage(path: String, maxEdge: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, bounds)
        val rawW = bounds.outWidth
        val rawH = bounds.outHeight
        if (rawW <= 0 || rawH <= 0) return null
        var sample = 1
        while (max(rawW, rawH) / sample > maxEdge * 2) {
            sample *= 2
        }
        val opts = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val decoded = runCatching { BitmapFactory.decodeFile(path, opts) }.getOrNull() ?: return null
        val rotation = runCatching {
            when (android.media.ExifInterface(path).getAttributeInt(
                android.media.ExifInterface.TAG_ORIENTATION,
                android.media.ExifInterface.ORIENTATION_NORMAL
            )) {
                android.media.ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                android.media.ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                android.media.ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
        }.getOrDefault(0f)
        if (rotation == 0f) return decoded
        val matrix = Matrix().apply { postRotate(rotation) }
        val rotated = runCatching {
            Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
        }.getOrNull() ?: return decoded
        if (rotated !== decoded) decoded.recycle()
        return rotated
    }

    fun prepareLayers(
        context: Context,
        clips: List<Clip>,
        hiddenTracks: Set<String>,
        baseVideoIds: Set<String>,
        outW: Int,
        outH: Int
    ): List<PreparedLayer> {
        val appCtx = context.applicationContext
        val result = mutableListOf<PreparedLayer>()
        val ordered = clips
            .filter { it.trackId !in hiddenTracks && it.id !in baseVideoIds }
            .sortedBy { it.startTimeSec }

        for (clip in ordered) {
            val start = clip.startTimeSec
            val end = clip.startTimeSec + clip.durationSec
            when (clip.kind) {
                ClipKind.IMAGE -> {
                    val path = clip.mediaAssetId ?: continue
                    val bmp = decodeDownsampledOrientedImage(path, maxEdge = max(outW, outH).coerceAtLeast(1080)) ?: continue
                    val (tw, th) = aspectFit(bmp.width.toFloat(), bmp.height.toFloat(), outW * 0.56f, outH * 0.30f)
                    result.add(PreparedLayer(start, end, clip, bmp, tw, th))
                }

                ClipKind.CAPTION -> {
                    val raw = clip.textContent.trim()
                    if (raw.isEmpty()) continue
                    val kineticJson = clip.textTemplateSpecJson?.trim().orEmpty()
                    if (kineticJson.isNotEmpty() && KineticChoreographyRuntime.isKineticTemplate(kineticJson)) {
                        val dur = clip.durationSec.coerceAtLeast(0.5)
                        val controls = clip.textTemplateControlsJson.orEmpty().ifBlank { "{}" }
                        val reqJson = KineticChoreographyRuntime.buildBatchRequestJson(
                            templateRawJson = kineticJson,
                            controlsJson = controls,
                            text = raw,
                            durationSec = dur,
                            canvasWidth = outW,
                            canvasHeight = outH,
                            fps = 30.0
                        )
                        val plan = if (reqJson != null) awaitKineticBatch(appCtx, reqJson) else null
                        if (plan != null) {
                            val beatBitmaps = LinkedHashMap<String, Bitmap>()
                            val blurLevels = LinkedHashMap<String, List<Bitmap>>()
                            for (beat in KineticChoreographyRuntime.uniqueBeats(plan)) {
                                val bitmap = awaitKineticBeat(appCtx, beat.rawJson, beat.rasterKey, outW, outH)
                                if (bitmap != null) {
                                    beatBitmaps[beat.rasterKey] = bitmap
                                    blurLevels[beat.rasterKey] = buildFallbackBlurLevels(bitmap, outW)
                                }
                            }
                            if (beatBitmaps.isNotEmpty()) {
                                result.add(PreparedLayer(
                                    startSec = start,
                                    endSec = end,
                                    clip = clip,
                                    bitmap = beatBitmaps.values.first(),
                                    targetW = outW.toFloat(),
                                    targetH = outH.toFloat(),
                                    kineticPlan = plan,
                                    kineticBeatBitmaps = beatBitmaps,
                                    kineticBlurLevels = blurLevels
                                ))
                                continue
                            }
                        }
                        val placeholder = renderUnsupportedTemplatePlaceholder(
                            "Kinetic caption failed to render on v${TemplateRendererCompatibility.BUNDLED_RENDERER_VERSION}",
                            outW,
                            outH
                        )
                        result.add(PreparedLayer(start, end, clip, placeholder, placeholder.width.toFloat(), placeholder.height.toFloat()))
                        continue
                    }
                    val styleJson = clip.captionStyleJson ?: SubtitleTools.builtInStyles[0].toPresetJson()
                    val dur = clip.durationSec.coerceAtLeast(0.4)
                    val words = raw.split(Regex("\\s+")).filter { it.isNotEmpty() }
                    val wordCount = words.size.coerceAtLeast(1)
                    val stepSec = dur / wordCount.toDouble()

                    var anyRendered = false
                    for (idx in 0 until wordCount) {
                        val segStart = start + idx * stepSec
                        val segEnd = if (idx == wordCount - 1) end else start + (idx + 1) * stepSec
                        val bmp = awaitCaptionFrame(appCtx, raw, styleJson, idx, dur * 1000.0)
                        if (bmp != null) {
                            anyRendered = true
                            val (tw, th) = aspectFit(bmp.width.toFloat(), bmp.height.toFloat(), outW * 0.88f, max(44f, outH * 0.28f))
                            result.add(PreparedLayer(segStart, segEnd, clip, bmp, tw, th))
                        }
                    }
                    if (!anyRendered) {
                        val fb = renderFallbackCaption(raw, outW, outH)
                        result.add(PreparedLayer(start, end, clip, fb, fb.width.toFloat(), fb.height.toFloat()))
                    }
                }

                ClipKind.TEXT -> {
                    val styleId = clip.textEffectStyle.lowercase(Locale.US)
                    val tplRaw = clip.textTemplateSpecJson?.trim().orEmpty()
                    if (tplRaw.isNotEmpty()) {
                        // Fail explicitly with a labeled placeholder if the template requires a newer renderer
                        // than our frozen 1.6.0 bundle — NEVER silently fall back to styled text.
                        val resolution = TemplateRendererCompatibility.resolveTemplateExportAction(tplRaw)
                        if (resolution is TemplateRendererCompatibility.ExportResolution.UnsupportedPlaceholder) {
                            val ph = renderUnsupportedTemplatePlaceholder(resolution.message, outW, outH)
                            result.add(PreparedLayer(start, end, clip, ph, ph.width.toFloat(), ph.height.toFloat()))
                            continue
                        }
                        // M1b: v4 kinetic choreography templates run on the frozen 1.7.0 engine bundle
                        // using ONE batched solve per clip + retained per-beat bitmaps at export scale.
                        if (KineticChoreographyRuntime.isKineticTemplate(tplRaw)) {
                            val dur = clip.durationSec.coerceAtLeast(0.5)
                            val ctrl = clip.textTemplateControlsJson.orEmpty().ifBlank { "{}" }
                            val gatedNotices = KineticChoreographyRuntime.detectGatedNotices(tplRaw, ctrl)
                            if (gatedNotices.isNotEmpty()) {
                                android.util.Log.i("KineticExport", "Gated notices for clip ${clip.id}: ${gatedNotices.joinToString("; ")}")
                            }
                            val reqJson = KineticChoreographyRuntime.buildBatchRequestJson(
                                templateRawJson = tplRaw,
                                controlsJson = ctrl,
                                text = clip.textContent,
                                durationSec = dur,
                                canvasWidth = outW,
                                canvasHeight = outH,
                                fps = 30.0
                            )
                            val envelope = if (reqJson != null) awaitKineticBatch(appCtx, reqJson) else null
                            if (envelope != null) {
                                val beatBitmaps = LinkedHashMap<String, Bitmap>()
                                val blurLevelsMap = LinkedHashMap<String, List<Bitmap>>()
                                for (beat in KineticChoreographyRuntime.uniqueBeats(envelope)) {
                                    val bmp = awaitKineticBeat(appCtx, beat.rawJson, beat.rasterKey, outW, outH)
                                    if (bmp != null) {
                                        beatBitmaps[beat.rasterKey] = bmp
                                        // Software export Canvas cannot apply RenderEffect directly; pre-blurred
                                        // 4-level cross-fade guarantees real Gaussian-matched blur on API 24..36.
                                        blurLevelsMap[beat.rasterKey] = buildFallbackBlurLevels(bmp, outW)
                                    }
                                }
                                if (beatBitmaps.isNotEmpty()) {
                                    val sentinel = beatBitmaps.values.first()
                                    result.add(
                                        PreparedLayer(
                                            startSec = start,
                                            endSec = end,
                                            clip = clip,
                                            bitmap = sentinel,
                                            targetW = outW.toFloat(),
                                            targetH = outH.toFloat(),
                                            kineticPlan = envelope,
                                            kineticBeatBitmaps = beatBitmaps,
                                            kineticBlurLevels = blurLevelsMap,
                                            kineticGatedNotices = gatedNotices
                                        )
                                    )
                                    continue
                                }
                            }
                            val ph = renderUnsupportedTemplatePlaceholder(
                                "Kinetic template failed to render on v${TemplateRendererCompatibility.BUNDLED_RENDERER_VERSION}",
                                outW,
                                outH
                            )
                            result.add(PreparedLayer(start, end, clip, ph, ph.width.toFloat(), ph.height.toFloat()))
                            continue
                        }
                        val dur = clip.durationSec.coerceAtLeast(0.5)
                        val ctrl = clip.textTemplateControlsJson.orEmpty().ifBlank { "{}" }
                        val sampleFps = when {
                            dur <= 6.0 -> 12.0
                            dur <= 12.0 -> 8.0
                            else -> 5.0
                        }
                        val step = 1.0 / sampleFps
                        val count = max(1, ceil(dur * sampleFps).toInt())
                        var lastBmp: Bitmap? = null
                        for (i in 0 until count) {
                            val localT = (i * step).coerceAtMost(dur)
                            val qTime = StudioTextEffectRenderer.quantizeTemplateTime(localT, dur)
                            val bmp = awaitTemplateFrame(appCtx, tplRaw, ctrl, qTime, dur) ?: lastBmp
                            if (bmp != null) {
                                lastBmp = bmp
                                val (tw, th) = aspectFit(bmp.width.toFloat(), bmp.height.toFloat(), outW * 0.94f, max(72f, outH * 0.62f))
                                val segStart = start + i * step
                                val segEnd = if (i == count - 1) end else min(end, start + (i + 1) * step)
                                result.add(PreparedLayer(segStart, segEnd, clip, bmp, tw, th))
                            }
                        }
                        if (lastBmp == null) {
                            val card = renderStyledTextBitmap(clip, outW, outH)
                            result.add(PreparedLayer(start, end, clip, card, card.width.toFloat(), card.height.toFloat()))
                        }
                    } else if (styleId == "api-spec") {
                        val spec = TextEffectRenderSpec.fromJsonString(clip.textEffectSpecJson)
                        val rawJson = spec?.rawJson
                        val headline = clip.textContent.ifBlank { "Title" }
                        val bmp = if (!rawJson.isNullOrBlank()) awaitTextEffect(appCtx, rawJson, headline) else null
                        if (bmp != null) {
                            val (tw, th) = aspectFit(bmp.width.toFloat(), bmp.height.toFloat(), outW * 0.86f, max(60f, outH * 0.46f))
                            result.add(PreparedLayer(start, end, clip, bmp, tw, th))
                        } else {
                            val fb = renderStyledTextBitmap(clip, outW, outH)
                            result.add(PreparedLayer(start, end, clip, fb, fb.width.toFloat(), fb.height.toFloat()))
                        }
                    } else {
                        val bmp = renderStyledTextBitmap(clip, outW, outH)
                        result.add(PreparedLayer(start, end, clip, bmp, bmp.width.toFloat(), bmp.height.toFloat()))
                    }
                }

                else -> continue
            }
        }
        return result
    }

    /** Paints all layers active at `tSec` onto `canvas` using EXACT Preview Canvas transform math, keyframes, and blend modes. */
    fun drawActiveLayers(canvas: Canvas, layers: List<PreparedLayer>, tSec: Double, outW: Int, outH: Int) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        for (layer in layers) {
            if (tSec < layer.startSec || tSec >= layer.endSec) continue
            val kPlan = layer.kineticPlan
            val kBitmaps = layer.kineticBeatBitmaps
            if (kPlan != null && kBitmaps != null) {
                drawKineticBeats(
                    canvas = canvas,
                    plan = kPlan,
                    beatBitmaps = kBitmaps,
                    blurLevelsMap = layer.kineticBlurLevels,
                    localTimeSec = (tSec - layer.startSec).coerceAtLeast(0.0),
                    outW = outW,
                    outH = outH,
                    paint = paint
                )
                continue
            }
            val c = layer.clip
            val kf = com.clypra.mobile.prototype.ui.editor.TimelineRules.evaluateClipTransform(
                c,
                (tSec - c.startTimeSec).coerceAtLeast(0.0)
            )
            val anim = ClipAnimationCatalog.evaluate(c, tSec)
            val txScale = outW / 360f
            val cx = outW * (0.5f + kf.offsetX) + anim.translateX.toFloat() * txScale
            val cy = outH * (0.5f + kf.offsetY) + anim.translateY.toFloat() * txScale
            val sc = (kf.scale * anim.scaleMul.toFloat()).coerceAtLeast(0.05f)
            val fx = if (c.flipX) -1f else 1f
            val fy = if (c.flipY) -1f else 1f
            paint.alpha = ((kf.opacity * anim.opacityMul.toFloat()).coerceIn(0f, 1f) * 255f).roundToInt()
            // Keep overlay RGB+alpha intact; VideoExportEngine blends against the actual base video frame in GLES20.
            paint.xfermode = null

            canvas.save()
            canvas.translate(cx, cy)
            canvas.rotate(kf.rotationDeg + anim.rotationDeltaDeg.toFloat())
            canvas.scale(sc * fx, sc * fy)
            canvas.drawBitmap(
                layer.bitmap,
                null,
                RectF(-layer.targetW / 2f, -layer.targetH / 2f, layer.targetW / 2f, layer.targetH / 2f),
                paint
            )
            canvas.restore()
            paint.xfermode = null
        }
    }

    /** Exact Preview Canvas proportional formula for `text` + all 12 built-in effects + lower-third cards. */
    private fun renderStyledTextBitmap(clip: Clip, outW: Int, outH: Int): Bitmap {
        val cW = outW.toFloat().coerceAtLeast(120f)
        val safeW = cW * 0.86f
        val styleId = clip.textEffectStyle.lowercase(Locale.US)
        val sizeNorm = ((clip.textFontSize - 14f) / 26f).coerceIn(0f, 1f)
        val fontPx = cW * (0.052f + sizeNorm * 0.036f)
        val strokeW = (fontPx * 0.095f).coerceAtLeast(2f)
        val customStrokePx = clip.textStrokeWidth.coerceAtLeast(0f) * (cW / 360f)
        val customStrokeColor = (clip.textStrokeColorHex.toInt()) or 0xFF000000.toInt()
        val customBgAlpha = (clip.textBgOpacity.coerceIn(0f, 1f) * 255f).roundToInt()
        val letterSpacing = ((if (styleId == "cinema") fontPx * 0.14f else 0f) + (clip.textLetterSpacing * (cW / 360f))) / fontPx.coerceAtLeast(1f)
        val rawHeadline = clip.textContent.ifBlank { "Title" }
        val headline = if (styleId == "cinema") rawHeadline.uppercase(Locale.US) else rawHeadline
        val subtitle = clip.textSubtitle
        val isTemplateCard = !clip.textTemplateId.isNullOrBlank()
        val padH = fontPx * 0.52f
        val padV = fontPx * 0.26f
        val pillRadius = (clip.textBgRadius.coerceIn(0f, 24f) * (cW / 360f))
        val accentBarW = max(3f, cW * 0.0083f)
        val barGap = fontPx * 0.42f
        val subGap = fontPx * 0.12f

        val align = when (clip.textAlign) {
            "left" -> Layout.Alignment.ALIGN_NORMAL
            "right" -> Layout.Alignment.ALIGN_OPPOSITE
            else -> Layout.Alignment.ALIGN_CENTER
        }
        val fgColor = when (styleId) {
            "gold" -> 0xFFFCD34D.toInt()
            "pill-yellow" -> 0xFF0B0E12.toInt()
            else -> (clip.textColorHex.toInt()) or 0xFF000000.toInt()
        }
        val hasBox = isTemplateCard || clip.textBgEnabled || styleId == "pill-dark" || styleId == "pill-yellow"
        val innerMaxW = max(60, ceil(safeW - (if (hasBox) padH * 2f else fontPx * 0.3f) - (if (isTemplateCard) accentBarW + barGap else 0f)).toInt() + 2)

        val headPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = fontPx
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            color = fgColor
            this.letterSpacing = letterSpacing
        }
        val headLayout = buildLayout(headline, headPaint, innerMaxW, align)
        val headW = (0 until headLayout.lineCount).maxOfOrNull { headLayout.getLineWidth(it) } ?: 10f
        val headH = headLayout.height.toFloat()

        val subPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = fontPx * 0.60f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
            color = Color.argb(204, 255, 255, 255)
        }
        val subLayout = if (subtitle.isNotBlank()) buildLayout(subtitle, subPaint, innerMaxW, align) else null
        val subW = subLayout?.let { l -> (0 until l.lineCount).maxOfOrNull { l.getLineWidth(it) } ?: 0f } ?: 0f
        val subH = subLayout?.height?.toFloat() ?: 0f

        val textW = max(headW, subW)
        val textH = headH + if (subLayout != null) (subGap + subH) else 0f
        val bleed = ceil(fontPx * 0.32f + customStrokePx * 2f)
        val contentW = textW + if (isTemplateCard) (accentBarW + barGap) else 0f
        val boxW = contentW + if (hasBox) padH * 2f else 0f
        val valign = clip.textValign.lowercase(Locale.US)
        val rawBoxH = textH + if (hasBox) padV * 2f else 0f
        val boxH = if (hasBox && valign != "center") max(rawBoxH, fontPx * 2.8f) else rawBoxH
        val bmpW = max(16, ceil(boxW + bleed * 2f).toInt())
        val bmpH = max(16, ceil(boxH + bleed * 2f).toInt())

        val bmp = Bitmap.createBitmap(bmpW, bmpH, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val boxRect = RectF(bleed, bleed, bleed + boxW, bleed + boxH)

        if (isTemplateCard) {
            canvas.drawRoundRect(boxRect, pillRadius, pillRadius, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.argb(184, 0, 0, 0)
            })
            canvas.drawRoundRect(boxRect, pillRadius, pillRadius, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = max(1f, cW * 0.002f)
                color = Color.argb(42, 255, 255, 255)
            })
            val barH = if (subtitle.isNotBlank()) fontPx * 1.9f else fontPx * 1.1f
            val bx = boxRect.left + padH
            val by = boxRect.centerY() - barH / 2f
            canvas.drawRoundRect(
                RectF(bx, by, bx + accentBarW, by + barH),
                accentBarW / 2f, accentBarW / 2f,
                Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = if (styleId == "gold") 0xFFFBBF24.toInt() else 0xFF7CC4E8.toInt()
                }
            )
        } else if (hasBox) {
            canvas.drawRoundRect(boxRect, pillRadius, pillRadius, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = if (styleId == "pill-yellow") Color.argb(customBgAlpha, 250, 204, 21) else Color.argb(customBgAlpha, 0, 0, 0)
            })
        }

        val textX = boxRect.left + (if (hasBox) padH else 0f) + (if (isTemplateCard) accentBarW + barGap else 0f)
        val extraH = (boxH - (textH + if (hasBox) padV * 2f else 0f)).coerceAtLeast(0f)
        val valignShiftY = when (valign) {
            "top" -> 0f
            "bottom" -> extraH
            else -> extraH / 2f
        }
        val textY = boxRect.top + (if (hasBox) padV else 0f) + valignShiftY
        val layoutShiftX = textX - (innerMaxW - textW) / 2f * when (align) {
            Layout.Alignment.ALIGN_NORMAL -> 0f
            Layout.Alignment.ALIGN_OPPOSITE -> 2f
            else -> 1f
        }

        canvas.save()
        canvas.translate(layoutShiftX, textY)
        when (styleId) {
            "glitch" -> {
                val off = max(2f, fontPx * 0.068f)
                val cPaint = TextPaint(headPaint).apply { color = Color.argb(217, 34, 211, 238) }
                val rPaint = TextPaint(headPaint).apply { color = Color.argb(217, 244, 63, 94) }
                canvas.save(); canvas.translate(-off, -off * 0.25f); buildLayout(headline, cPaint, innerMaxW, align).draw(canvas); canvas.restore()
                canvas.save(); canvas.translate(off, off * 0.25f); buildLayout(headline, rPaint, innerMaxW, align).draw(canvas); canvas.restore()
                headLayout.draw(canvas)
            }
            "outline" -> {
                val sp = TextPaint(headPaint).apply { style = Paint.Style.STROKE; this.strokeWidth = strokeW * 1.9f; strokeJoin = Paint.Join.ROUND; color = Color.BLACK }
                buildLayout(headline, sp, innerMaxW, align).draw(canvas)
                headLayout.draw(canvas)
            }
            "outline-light" -> {
                val sp = TextPaint(headPaint).apply { style = Paint.Style.STROKE; this.strokeWidth = strokeW * 1.9f; strokeJoin = Paint.Join.ROUND; color = Color.WHITE }
                buildLayout(headline, sp, innerMaxW, align).draw(canvas)
                headLayout.draw(canvas)
            }
            "gold" -> {
                val sp = TextPaint(headPaint).apply {
                    style = Paint.Style.STROKE; this.strokeWidth = strokeW * 1.4f; strokeJoin = Paint.Join.ROUND; color = 0xFFB45309.toInt()
                    setShadowLayer(fontPx * 0.16f, 0f, fontPx * 0.05f, Color.argb(140, 245, 158, 11))
                }
                buildLayout(headline, sp, innerMaxW, align).draw(canvas)
                headLayout.draw(canvas)
            }
            "neon" -> {
                val glow1 = TextPaint(headPaint).apply { setShadowLayer(fontPx * 0.55f, 0f, 0f, Color.argb(190, 168, 85, 247)) }
                buildLayout(headline, glow1, innerMaxW, align).draw(canvas)
                val glow2 = TextPaint(headPaint).apply { setShadowLayer(fontPx * 0.30f, 0f, 0f, Color.argb(240, 124, 196, 232)) }
                buildLayout(headline, glow2, innerMaxW, align).draw(canvas)
            }
            "retro" -> {
                headPaint.setShadowLayer(0.5f, fontPx * 0.1f, fontPx * 0.1f, 0xFFE11D48.toInt())
                headLayout.draw(canvas)
            }
            "shadow-hard" -> {
                headPaint.setShadowLayer(0.5f, fontPx * 0.1f, fontPx * 0.1f, Color.BLACK)
                headLayout.draw(canvas)
            }
            "shadow-soft" -> {
                headPaint.setShadowLayer(fontPx * 0.28f, 0f, 0f, Color.argb(184, 255, 255, 255))
                headLayout.draw(canvas)
            }
            "pill-yellow", "pill-dark" -> headLayout.draw(canvas)
            else -> {
                headPaint.setShadowLayer(fontPx * 0.12f, 0f, fontPx * 0.05f, Color.argb(115, 0, 0, 0))
                if (customStrokePx > 0.25f) {
                    val sp = TextPaint(headPaint).apply {
                        style = Paint.Style.STROKE
                        this.strokeWidth = customStrokePx * 2f
                        strokeJoin = Paint.Join.ROUND
                        color = customStrokeColor
                        clearShadowLayer()
                    }
                    buildLayout(headline, sp, innerMaxW, align).draw(canvas)
                }
                headLayout.draw(canvas)
            }
        }
        if (subLayout != null) {
            canvas.translate(0f, headH + subGap)
            subLayout.draw(canvas)
        }
        canvas.restore()
        return bmp
    }

    private fun renderFallbackCaption(text: String, outW: Int, outH: Int): Bitmap {
        val fontPx = max(24f, outW * 0.048f)
        val tp = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = fontPx
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            color = 0xFFFACC15.toInt()
        }
        val maxW = (outW * 0.88f).toInt().coerceAtLeast(100)
        val layout = buildLayout(text.uppercase(Locale.US), tp, maxW, Layout.Alignment.ALIGN_CENTER)
        val textW = (0 until layout.lineCount).maxOfOrNull { layout.getLineWidth(it) } ?: 40f
        val textH = layout.height.toFloat()
        val padX = fontPx * 0.55f
        val padY = fontPx * 0.28f
        val bmp = Bitmap.createBitmap((textW + padX * 2).toInt().coerceAtLeast(16), (textH + padY * 2).toInt().coerceAtLeast(16), Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawRoundRect(RectF(0f, 0f, bmp.width.toFloat(), bmp.height.toFloat()), fontPx * 0.26f, fontPx * 0.26f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(194, 0, 0, 0) })
        c.translate(padX - (maxW - textW) / 2f, padY)
        layout.draw(c)
        return bmp
    }

    private fun buildLayout(text: String, paint: TextPaint, width: Int, align: Layout.Alignment): StaticLayout =
        StaticLayout.Builder.obtain(text, 0, text.length, paint, width.coerceAtLeast(16))
            .setAlignment(align)
            .setIncludePad(false)
            .build()

    /** Explicit labeled placeholder rendered whenever a template requires a newer `rendererVersion` than bundled 1.6.0. */
    private fun renderUnsupportedTemplatePlaceholder(message: String, outW: Int, outH: Int): Bitmap {
        val w = (outW * 0.72f).toInt().coerceAtLeast(240)
        val h = (outH * 0.16f).toInt().coerceAtLeast(96)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val rect = RectF(2f, 2f, w - 2f, h - 2f)
        val r = max(10f, h * 0.14f)
        c.drawRoundRect(rect, r, r, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(230, 23, 23, 31)
            style = Paint.Style.FILL
        })
        c.drawRoundRect(rect, r, r, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.argb(242, 245, 158, 11)
            style = Paint.Style.STROKE
            strokeWidth = max(2f, h * 0.025f)
        })
        val fontSize = (h * 0.22f).coerceIn(14f, 34f)
        val tp = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = fontSize
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            color = Color.rgb(253, 227, 138)
        }
        val maxW = (w - 28).coerceAtLeast(40)
        val layout = buildLayout(message, tp, maxW, Layout.Alignment.ALIGN_CENTER)
        c.save()
        c.translate(14f, (h - layout.height) * 0.5f)
        layout.draw(c)
        c.restore()
        return bmp
    }

    private fun aspectFit(srcW: Float, srcH: Float, maxW: Float, maxH: Float): Pair<Float, Float> {
        val aspect = (srcW / max(1f, srcH)).coerceAtLeast(0.15f)
        val w = min(maxW, maxH * aspect)
        return w to (w / aspect)
    }

    private fun awaitTextEffect(context: Context, rawJson: String, text: String): Bitmap? {
        StudioTextEffectRenderer.getCached(context, rawJson, text)?.let { return it }
        val latch = CountDownLatch(1)
        val out = AtomicReference<Bitmap?>(null)
        StudioTextEffectRenderer.render(context, rawJson, text) { bmp ->
            out.set(bmp)
            latch.countDown()
        }
        latch.await(4500L, TimeUnit.MILLISECONDS)
        return out.get()
    }

    private fun awaitTemplateFrame(context: Context, rawJson: String, controlsJson: String, timeSec: Double, durationSec: Double): Bitmap? {
        StudioTextEffectRenderer.getCachedTemplateFrame(context, rawJson, controlsJson, timeSec, durationSec)?.let { return it }
        val latch = CountDownLatch(1)
        val out = AtomicReference<Bitmap?>(null)
        StudioTextEffectRenderer.renderTemplateFrame(context, rawJson, controlsJson, timeSec, durationSec) { bmp ->
            out.set(bmp)
            latch.countDown()
        }
        latch.await(3500L, TimeUnit.MILLISECONDS)
        return out.get()
    }

    private fun awaitCaptionFrame(context: Context, text: String, styleJson: String, activeWordIdx: Int, durationMs: Double): Bitmap? {
        StudioTextEffectRenderer.getCachedCaptionFrame(context, text, styleJson, activeWordIdx)?.let { return it }
        val latch = CountDownLatch(1)
        val out = AtomicReference<Bitmap?>(null)
        StudioTextEffectRenderer.renderCaptionFrame(context, text, styleJson, activeWordIdx, durationMs) { bmp ->
            out.set(bmp)
            latch.countDown()
        }
        latch.await(3500L, TimeUnit.MILLISECONDS)
        return out.get()
    }

    private fun awaitKineticBatch(context: Context, requestJson: String): KineticChoreographyRuntime.BatchPlanEnvelope? {
        StudioTextEffectRenderer.getCachedKineticBatch(requestJson)?.let { return it }
        val latch = CountDownLatch(1)
        val out = AtomicReference<KineticChoreographyRuntime.BatchPlanEnvelope?>(null)
        StudioTextEffectRenderer.solveKineticBatch(context, requestJson) { env ->
            out.set(env)
            latch.countDown()
        }
        latch.await(5000L, TimeUnit.MILLISECONDS)
        return out.get()
    }

    private fun awaitKineticBeat(context: Context, beatJson: String, rasterKey: String, outW: Int, outH: Int): Bitmap? {
        StudioTextEffectRenderer.getCachedKineticBeat(rasterKey, outW, outH)?.let { return it }
        val latch = CountDownLatch(1)
        val out = AtomicReference<Bitmap?>(null)
        StudioTextEffectRenderer.renderKineticBeat(context, beatJson, rasterKey, outW, outH) { bmp ->
            out.set(bmp)
            latch.countDown()
        }
        latch.await(4000L, TimeUnit.MILLISECONDS)
        return out.get()
    }

    /** Generates 4 pre-blurred bitmap levels `[0, 8, 16, 24]` (scaled to output width) for API 24..30 fallback. */
    private fun buildFallbackBlurLevels(base: Bitmap, outW: Int): List<Bitmap> {
        val scale = max(1.0, outW.toDouble()) / 1920.0
        return KineticChoreographyRuntime.FALLBACK_BLUR_LEVELS_1080P.mapIndexed { idx, levelPx ->
            if (idx == 0) base.copy(Bitmap.Config.ARGB_8888, false)
            else {
                val targetSigma = levelPx * scale * KineticChoreographyRuntime.BLUR_SIGMA_PER_RADIUS
                boxBlurBitmapKovesi(base, KineticChoreographyRuntime.kovesiBoxHalfWidths(targetSigma, passes = 3))
            }
        }
    }

    /** Kovesi mixed-width 3-pass separable box blur approximating true Gaussian (`47.3–53.0 dB`, run once per beat). */
    private fun boxBlurBitmapKovesi(src: Bitmap, halfWidths: IntArray): Bitmap {
        val w = src.width
        val h = src.height
        val pixels = IntArray(w * h)
        val tmp = IntArray(w * h)
        src.getPixels(pixels, 0, w, 0, 0, w, h)
        for (rawR in halfWidths) {
            val r = rawR.coerceIn(0, 24)
            if (r == 0) continue
            val div = 2 * r + 1
            for (y in 0 until h) {
                var aSum = 0; var rSum = 0; var gSum = 0; var bSum = 0
                val row = y * w
                for (dx in -r..r) {
                    val c = pixels[row + dx.coerceIn(0, w - 1)]
                    aSum += (c ushr 24) and 0xFF; rSum += (c ushr 16) and 0xFF
                    gSum += (c ushr 8) and 0xFF; bSum += c and 0xFF
                }
                for (x in 0 until w) {
                    tmp[row + x] = ((aSum / div) shl 24) or ((rSum / div) shl 16) or ((gSum / div) shl 8) or (bSum / div)
                    val outC = pixels[row + (x - r).coerceIn(0, w - 1)]
                    val inC = pixels[row + (x + r + 1).coerceIn(0, w - 1)]
                    aSum += ((inC ushr 24) and 0xFF) - ((outC ushr 24) and 0xFF)
                    rSum += ((inC ushr 16) and 0xFF) - ((outC ushr 16) and 0xFF)
                    gSum += ((inC ushr 8) and 0xFF) - ((outC ushr 8) and 0xFF)
                    bSum += (inC and 0xFF) - (outC and 0xFF)
                }
            }
            for (x in 0 until w) {
                var aSum = 0; var rSum = 0; var gSum = 0; var bSum = 0
                for (dy in -r..r) {
                    val c = tmp[dy.coerceIn(0, h - 1) * w + x]
                    aSum += (c ushr 24) and 0xFF; rSum += (c ushr 16) and 0xFF
                    gSum += (c ushr 8) and 0xFF; bSum += c and 0xFF
                }
                for (y in 0 until h) {
                    pixels[y * w + x] = ((aSum / div) shl 24) or ((rSum / div) shl 16) or ((gSum / div) shl 8) or (bSum / div)
                    val outC = tmp[(y - r).coerceIn(0, h - 1) * w + x]
                    val inC = tmp[(y + r + 1).coerceIn(0, h - 1) * w + x]
                    aSum += ((inC ushr 24) and 0xFF) - ((outC ushr 24) and 0xFF)
                    rSum += ((inC ushr 16) and 0xFF) - ((outC ushr 16) and 0xFF)
                    gSum += ((inC ushr 8) and 0xFF) - ((outC ushr 8) and 0xFF)
                    bSum += (inC and 0xFF) - (outC and 0xFF)
                }
            }
        }
        return Bitmap.createBitmap(pixels, w, h, Bitmap.Config.ARGB_8888)
    }

    private fun drawKineticBeats(
        canvas: Canvas,
        plan: KineticChoreographyRuntime.BatchPlanEnvelope,
        beatBitmaps: Map<String, Bitmap>,
        blurLevelsMap: Map<String, List<Bitmap>>?,
        localTimeSec: Double,
        outW: Int,
        outH: Int,
        paint: Paint
    ) {
        val states = KineticChoreographyRuntime.statesAtTime(plan, localTimeSec)
        for (st in states) {
            if (st.opacity <= 0.001) continue
            val base = beatBitmaps[st.rasterKey] ?: continue
            val bw = base.width.toFloat()
            val bh = base.height.toFloat()
            val cx = outW * st.transform.translateX.toFloat()
            val cy = outH * st.transform.translateY.toFloat()
            val alphaInt = (st.opacity.coerceIn(0.0, 1.0) * 255.0).roundToInt()

            canvas.save()
            canvas.translate(cx, cy)
            canvas.rotate(st.transform.rotateDeg.toFloat())
            canvas.scale(st.transform.scaleX.toFloat(), st.transform.scaleY.toFloat())
            st.clipRect?.let { clip ->
                canvas.clipRect(
                    -bw * 0.5f + bw * clip.x.toFloat(),
                    -bh * 0.5f + bh * clip.y.toFloat(),
                    -bw * 0.5f + bw * (clip.x + clip.w).toFloat(),
                    -bh * 0.5f + bh * (clip.y + clip.h).toFloat()
                )
            }
            val dst = RectF(-bw * 0.5f, -bh * 0.5f, bw * 0.5f, bh * 0.5f)
            val sigma = KineticChoreographyRuntime.sigmaPx(st.blurFractionOfOutputWidth, outW.toDouble()).toFloat()
            val levels = blurLevelsMap?.get(st.rasterKey)
            if (sigma > 0.01f && levels != null && levels.size >= 2) {
                val blend = KineticChoreographyRuntime.resolveFallbackBlurBlend(st.blurFractionOfOutputWidth, outW.toDouble())
                val loBmp = levels[blend.lowerLevelIndex]
                val hiBmp = levels[blend.upperLevelIndex]
                if (blend.lowerLevelIndex == blend.upperLevelIndex || blend.upperWeight <= 0.001) {
                    paint.alpha = alphaInt
                    canvas.drawBitmap(loBmp, null, dst, paint)
                } else {
                    paint.alpha = (alphaInt * (1.0 - blend.upperWeight)).roundToInt().coerceIn(0, 255)
                    canvas.drawBitmap(loBmp, null, dst, paint)
                    paint.alpha = (alphaInt * blend.upperWeight).roundToInt().coerceIn(0, 255)
                    canvas.drawBitmap(hiBmp, null, dst, paint)
                }
            } else {
                paint.alpha = alphaInt
                paint.maskFilter = null
                canvas.drawBitmap(base, null, dst, paint)
            }
            canvas.restore()
        }
    }
}

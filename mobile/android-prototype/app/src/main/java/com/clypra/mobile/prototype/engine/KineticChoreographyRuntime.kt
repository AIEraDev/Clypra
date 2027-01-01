package com.clypra.mobile.prototype.engine

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * M1 Mobile Kinetic Typography runtime for Android (Option 1b, `minSdk = 24`).
 * Pure-Kotlin core consumes precomputed `solveAndEvaluateBatch()` tables emitted by
 * `studio-text-engine-1.7.0.js` (`7179629`). ZERO per-frame JS calls during export/preview.
 */
object KineticChoreographyRuntime {
    const val BUNDLE_RENDERER_VERSION: String = "1.7.0"
    const val BLUR_SIGMA_PER_RADIUS: Double = 3.0 / 8.0
    const val BLUR_PADDING_MULTIPLIER: Double = 1.25
    const val MOBILE_MAX_BLUR_FRACTION_OF_WIDTH: Double = 0.012
    const val PIXEL_CENTER_CONVENTION: String = "geometric-half-extent"
    const val TICKS_PER_SECOND: Double = 1_000_000.0

    /** Pre-blurred fallback levels (in px @ 1080p ref width) for API 24..30 (no RenderEffect). */
    val FALLBACK_BLUR_LEVELS_1080P: DoubleArray = doubleArrayOf(0.0, 8.0, 16.0, 24.0)

    /** Mirrors desktop `getClientKineticCapabilities()` shape exactly. */
    fun clientCapabilities(clymatteAvailable: Boolean = false): Map<String, Any> = mapOf(
        "text.retainedLayers" to true,
        "text.gpuBlur" to true,
        "text.behindSubject.clymatte" to clymatteAvailable,
        "text.springBezier" to true,
        "text.graphemeTracking" to true,
        "text.spans" to true,
        "text.wordTimingsCanonical" to false,
        "text.motion.riseSettle" to false,
        "maxBlurFractionOfWidth" to MOBILE_MAX_BLUR_FRACTION_OF_WIDTH
    )

    fun supportsRequiredCapabilities(
        required: List<String>,
        maxBlurFraction: Double? = null,
        clymatteAvailable: Boolean = false
    ): Boolean {
        val caps = clientCapabilities(clymatteAvailable)
        for (key in required) {
            if (caps[key] != true) return false
        }
        if (maxBlurFraction != null && maxBlurFraction > MOBILE_MAX_BLUR_FRACTION_OF_WIDTH + 1e-9) {
            return false
        }
        return true
    }

    /** True when the template JSON declares a v4 kinetic choreography document (`document.choreography`). */
    fun isKineticTemplate(rawJson: String?): Boolean {
        if (rawJson.isNullOrBlank()) return false
        val root = runCatching { JSONObject(rawJson) }.getOrNull() ?: return false
        val doc = root.optJSONObject("document") ?: return false
        return doc.has("choreography") && !doc.isNull("choreography")
    }

    /** Explicit user-visible notices for features gated on mobile (no silent degradation). */
    fun detectGatedNotices(rawJson: String?, controlsJson: String? = null): List<String> {
        val notices = mutableListOf<String>()
        if (rawJson.isNullOrBlank()) return notices
        val root = runCatching { JSONObject(rawJson) }.getOrNull() ?: return notices
        val doc = root.optJSONObject("document") ?: return notices

        var wantsBehindSubject = false
        val matteNeed = doc.optString("matteNeed", "none").trim()
        if (matteNeed.isNotEmpty() && matteNeed != "none" && matteNeed != "null") {
            wantsBehindSubject = true
        }
        fun arrayContains(arr: JSONArray?, target: String): Boolean {
            if (arr == null) return false
            for (i in 0 until arr.length()) {
                if (arr.optString(i) == target) return true
            }
            return false
        }
        if (arrayContains(doc.optJSONArray("optionalCapabilities"), "text.behindSubject.clymatte")) {
            wantsBehindSubject = true
        }
        if (arrayContains(doc.optJSONArray("requiredCapabilities"), "text.behindSubject.clymatte")) {
            wantsBehindSubject = true
        }
        if (!controlsJson.isNullOrBlank()) {
            val ctrl = runCatching { JSONObject(controlsJson) }.getOrNull()
            if (ctrl != null && (ctrl.optBoolean("behindSubjectEnabled", false) || ctrl.optBoolean("behindSubject", false))) {
                wantsBehindSubject = true
            }
        }
        if (wantsBehindSubject) {
            notices.add("Behind-subject unavailable on mobile")
        }
        val docMaxBlur = doc.optDouble("maxBlurFractionOfWidth", Double.NaN)
        val choreoMaxBlur = doc.optJSONObject("choreography")?.optDouble("maxBlurFractionOfWidth", Double.NaN) ?: Double.NaN
        val maxBlur = if (!docMaxBlur.isNaN()) docMaxBlur else choreoMaxBlur
        if (!maxBlur.isNaN() && maxBlur > MOBILE_MAX_BLUR_FRACTION_OF_WIDTH + 1e-9) {
            notices.add("Blur capped at 1.2% width on mobile")
        }
        return notices
    }

    /** Builds a single batched `solveAndEvaluateBatch` JSON request string for one clip. */
    fun buildBatchRequestJson(
        templateRawJson: String,
        controlsJson: String?,
        text: String,
        durationSec: Double,
        canvasWidth: Int,
        canvasHeight: Int,
        fps: Double = 30.0
    ): String? {
        val tplObj = runCatching { JSONObject(templateRawJson) }.getOrNull() ?: return null
        val req = JSONObject()
        req.put("template", tplObj)
        req.put("text", text)
        req.put("targetDurationTicks", (max(0.1, durationSec) * TICKS_PER_SECOND).roundToInt())
        req.put("canvasWidth", max(16, canvasWidth))
        req.put("canvasHeight", max(16, canvasHeight))
        req.put("fps", max(1.0, fps))
        req.put("behindSubjectEnabled", false)
        if (!controlsJson.isNullOrBlank()) {
            val ctrl = runCatching { JSONObject(controlsJson) }.getOrNull()
            if (ctrl != null) {
                for (key in listOf("fontFamily", "accentColor", "baseColor", "speed", "emphasisIntensity", "placementMode", "seed", "overrides")) {
                    if (ctrl.has(key) && !ctrl.isNull(key)) {
                        req.put(key, ctrl.opt(key))
                    }
                }
            }
        }
        return req.toString()
    }

    fun clampedBlurFraction(rawBlurFraction: Double): Double =
        rawBlurFraction.coerceIn(0.0, MOBILE_MAX_BLUR_FRACTION_OF_WIDTH)

    fun sigmaPx(blurFractionOfOutputWidth: Double, outputWidthPx: Double): Double =
        clampedBlurFraction(blurFractionOfOutputWidth) * max(1.0, outputWidthPx) * BLUR_SIGMA_PER_RADIUS

    /**
     * Exact inverse of Android `hwui`'s `Blur::convertRadiusToSigma(r) = r / sqrt(3) + 0.5`.
     * `RenderEffect.createBlurEffect(r, r, ...)` takes this radius, NOT raw Gaussian sigma.
     */
    fun androidRenderEffectRadiusPx(targetSigmaPx: Double): Double =
        if (targetSigmaPx <= 0.5) 0.0 else (targetSigmaPx - 0.5) * sqrt(3.0)

    /**
     * Peter Kovesi mixed-width separable box-blur half-widths approximating a true
     * Gaussian of standard deviation `targetSigmaPx` in `passes` iterations.
     * Measured `47.32–52.97 dB` (`maxA <= 9`) across `sigma = 1.50..8.64 px`.
     */
    fun kovesiBoxHalfWidths(targetSigmaPx: Double, passes: Int = 3): IntArray {
        val n = passes.coerceAtLeast(1)
        if (targetSigmaPx <= 0.05) return IntArray(n) { 0 }
        val wIdeal = sqrt((12.0 * targetSigmaPx * targetSigmaPx / n.toDouble()) + 1.0)
        var wl = floor(wIdeal).toInt()
        if (wl % 2 == 0) wl -= 1
        wl = wl.coerceAtLeast(1)
        val wu = wl + 2
        val mIdeal = (12.0 * targetSigmaPx * targetSigmaPx - n * wl * wl - 4 * n * wl - 3 * n) / (-4.0 * wl - 4.0)
        val m = mIdeal.roundToInt().coerceIn(0, n)
        return IntArray(n) { i -> max(0, ((if (i < m) wl else wu) - 1) / 2) }
    }

    fun requiredPaddingPx(maxBlurFractionOfOutputWidth: Double, outputWidthPx: Double): Int =
        ceil(clampedBlurFraction(maxBlurFractionOfOutputWidth) * max(1.0, outputWidthPx) * BLUR_PADDING_MULTIPLIER).toInt()

    data class FallbackBlurBlend(
        val lowerLevelIndex: Int,
        val upperLevelIndex: Int,
        val upperWeight: Double
    )

    /**
     * Resolves cross-fade indices and weight between the 4 pre-blurred bitmap levels
     * on Android API 24..30 (`PSNR = 48.37 dB` vs desktop separable Gaussian reference).
     * API 31+ uses `RenderEffect.createBlurEffect(sigmaPx, sigmaPx, Shader.TileMode.CLAMP)`.
     */
    fun resolveFallbackBlurBlend(
        blurFractionOfOutputWidth: Double,
        outputWidthPx: Double
    ): FallbackBlurBlend {
        val radiusPx = clampedBlurFraction(blurFractionOfOutputWidth) * max(1.0, outputWidthPx)
        val scale = max(1.0, outputWidthPx) / 1920.0
        val levels = FALLBACK_BLUR_LEVELS_1080P.map { it * scale }
        if (radiusPx <= levels.first()) return FallbackBlurBlend(0, 0, 0.0)
        if (radiusPx >= levels.last()) return FallbackBlurBlend(levels.lastIndex, levels.lastIndex, 0.0)
        for (i in 0 until levels.lastIndex) {
            val lo = levels[i]
            val hi = levels[i + 1]
            if (radiusPx in lo..hi) {
                val t = if (hi > lo) (radiusPx - lo) / (hi - lo) else 0.0
                return FallbackBlurBlend(i, i + 1, t.coerceIn(0.0, 1.0))
            }
        }
        return FallbackBlurBlend(0, 0, 0.0)
    }

    data class ClipRect(val x: Double, val y: Double, val w: Double, val h: Double)

    data class Transform(
        val translateX: Double,
        val translateY: Double,
        val rotateDeg: Double,
        val scaleX: Double,
        val scaleY: Double,
        val skewXDeg: Double,
        val skewYDeg: Double,
        val anchorX: Double,
        val anchorY: Double
    )

    data class SolverMeta(
        val layerPlaneIntent: String? = null,
        val fallbackReason: String? = null,
        val occlusionSource: String? = null,
        val minWordVisibleFraction: Double? = null,
        val emphasisWordVisibleFraction: Double? = null
    )

    data class BeatState(
        val beatId: String,
        val rasterKey: String,
        val phase: String,
        val phaseProgress: Double,
        val transform: Transform,
        val opacity: Double,
        val blurFractionOfOutputWidth: Double,
        val clipRect: ClipRect?,
        val layerPlane: String,
        val solverMeta: SolverMeta? = null
    )

    data class ResolvedBeat(
        val beatId: String,
        val rasterKey: String,
        val text: String,
        val layerPlane: String,
        val solverMeta: SolverMeta? = null,
        val rawJson: String
    )

    data class BatchPlanEnvelope(
        val rendererVersion: String,
        val fps: Double,
        val frameCount: Int,
        val beats: List<ResolvedBeat>,
        val frames: List<List<BeatState>>
    )

    fun decodeBatchJson(json: String): BatchPlanEnvelope? {
        val root = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val rendererVersion = root.optString("rendererVersion", BUNDLE_RENDERER_VERSION)
        val fps = root.optDouble("fps", 30.0)
        val frameCount = root.optInt("frameCount", 0)
        val beats = mutableListOf<ResolvedBeat>()
        root.optJSONObject("plan")?.optJSONArray("beats")?.let { arr ->
            for (i in 0 until arr.length()) {
                val b = arr.optJSONObject(i) ?: continue
                val beatId = b.optString("beatId", "")
                val rasterKey = b.optString("rasterKey", "")
                if (beatId.isEmpty() || rasterKey.isEmpty()) continue
                val smObj = b.optJSONObject("solverMeta")
                val solverMeta = smObj?.let { sm ->
                    SolverMeta(
                        layerPlaneIntent = sm.optString("layerPlaneIntent", "").takeIf { it.isNotEmpty() && it != "null" },
                        fallbackReason = sm.optString("fallbackReason", "").takeIf { it.isNotEmpty() && it != "null" },
                        occlusionSource = sm.optString("occlusionSource", "").takeIf { it.isNotEmpty() && it != "null" },
                        minWordVisibleFraction = sm.optDouble("minWordVisibleFraction", Double.NaN).takeIf { !it.isNaN() },
                        emphasisWordVisibleFraction = sm.optDouble("emphasisWordVisibleFraction", Double.NaN).takeIf { !it.isNaN() }
                    )
                }
                beats.add(
                    ResolvedBeat(
                        beatId = beatId,
                        rasterKey = rasterKey,
                        text = b.optString("text", ""),
                        layerPlane = b.optString("layerPlane", "front"),
                        solverMeta = solverMeta,
                        rawJson = b.toString()
                    )
                )
            }
        }
        val frames = mutableListOf<List<BeatState>>()
        root.optJSONArray("frames")?.let { fArr ->
            for (fi in 0 until fArr.length()) {
                val rowArr = fArr.optJSONArray(fi) ?: continue
                val row = mutableListOf<BeatState>()
                for (si in 0 until rowArr.length()) {
                    val s = rowArr.optJSONObject(si) ?: continue
                    val t = s.optJSONObject("transform") ?: continue
                    val clipObj = s.optJSONObject("clipRect")
                    val clip = if (clipObj != null) {
                        ClipRect(
                            clipObj.optDouble("x", 0.0),
                            clipObj.optDouble("y", 0.0),
                            clipObj.optDouble("w", 1.0),
                            clipObj.optDouble("h", 1.0)
                        )
                    } else null
                    val smStateObj = s.optJSONObject("solverMeta")
                    val stateSolverMeta = smStateObj?.let { sm ->
                        SolverMeta(
                            layerPlaneIntent = sm.optString("layerPlaneIntent", "").takeIf { it.isNotEmpty() && it != "null" },
                            fallbackReason = sm.optString("fallbackReason", "").takeIf { it.isNotEmpty() && it != "null" },
                            occlusionSource = sm.optString("occlusionSource", "").takeIf { it.isNotEmpty() && it != "null" },
                            minWordVisibleFraction = sm.optDouble("minWordVisibleFraction", Double.NaN).takeIf { !it.isNaN() },
                            emphasisWordVisibleFraction = sm.optDouble("emphasisWordVisibleFraction", Double.NaN).takeIf { !it.isNaN() }
                        )
                    }
                    row.add(
                        BeatState(
                            beatId = s.optString("beatId", ""),
                            rasterKey = s.optString("rasterKey", ""),
                            phase = s.optString("phase", "hold"),
                            phaseProgress = s.optDouble("phaseProgress", 0.0),
                            transform = Transform(
                                translateX = t.optDouble("translateX", 0.5),
                                translateY = t.optDouble("translateY", 0.5),
                                rotateDeg = t.optDouble("rotateDeg", 0.0),
                                scaleX = t.optDouble("scaleX", 1.0),
                                scaleY = t.optDouble("scaleY", 1.0),
                                skewXDeg = t.optDouble("skewXDeg", 0.0),
                                skewYDeg = t.optDouble("skewYDeg", 0.0),
                                anchorX = t.optDouble("anchorX", 0.5),
                                anchorY = t.optDouble("anchorY", 0.5)
                            ),
                            opacity = s.optDouble("opacity", 1.0),
                            blurFractionOfOutputWidth = s.optDouble("blurFractionOfOutputWidth", 0.0),
                            clipRect = clip,
                            layerPlane = s.optString("layerPlane", "front"),
                            solverMeta = stateSolverMeta
                        )
                    )
                }
                frames.add(row)
            }
        }
        return BatchPlanEnvelope(rendererVersion, fps, frameCount, beats, frames)
    }

    /** Deduplicates beats by `rasterKey` so each unique beat bitmap is rasterised ONCE. */
    fun uniqueBeats(envelope: BatchPlanEnvelope): List<ResolvedBeat> {
        val seen = LinkedHashSet<String>()
        return envelope.beats.filter { seen.add(it.rasterKey) }
    }

    fun states(envelope: BatchPlanEnvelope, frameIndex: Int): List<BeatState> {
        if (envelope.frames.isEmpty()) return emptyList()
        val idx = frameIndex.coerceIn(0, envelope.frames.lastIndex)
        return envelope.frames[idx]
    }

    fun statesAtTime(envelope: BatchPlanEnvelope, localTimeSec: Double): List<BeatState> {
        if (envelope.frames.isEmpty()) return emptyList()
        val idx = floor(max(0.0, localTimeSec) * max(1.0, envelope.fps)).toInt()
        return states(envelope, idx)
    }

    fun shouldUseRenderEffect(sdkInt: Int): Boolean = sdkInt >= 31
}

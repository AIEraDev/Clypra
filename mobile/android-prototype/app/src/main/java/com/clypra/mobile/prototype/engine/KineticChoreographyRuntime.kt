package com.clypra.mobile.prototype.engine

import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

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

    /** Pre-blurred fallback levels (in px @ 1080p ref width) for API 24..30 (no RenderEffect). */
    val FALLBACK_BLUR_LEVELS_1080P: DoubleArray = doubleArrayOf(0.0, 8.0, 16.0, 24.0)

    /** Mirrors desktop `getClientKineticCapabilities()` shape exactly. */
    fun clientCapabilities(): Map<String, Any> = mapOf(
        "text.retainedLayers" to true,
        "text.gpuBlur" to true,
        "text.behindSubject.clymatte" to false,
        "text.springBezier" to true,
        "text.graphemeTracking" to true,
        "text.spans" to true,
        "text.wordTimingsCanonical" to false,
        "maxBlurFractionOfWidth" to MOBILE_MAX_BLUR_FRACTION_OF_WIDTH
    )

    fun supportsRequiredCapabilities(
        required: List<String>,
        maxBlurFraction: Double? = null
    ): Boolean {
        val caps = clientCapabilities()
        for (key in required) {
            if (caps[key] != true) return false
        }
        if (maxBlurFraction != null && maxBlurFraction > MOBILE_MAX_BLUR_FRACTION_OF_WIDTH + 1e-9) {
            return false
        }
        return true
    }

    fun clampedBlurFraction(rawBlurFraction: Double): Double =
        rawBlurFraction.coerceIn(0.0, MOBILE_MAX_BLUR_FRACTION_OF_WIDTH)

    fun sigmaPx(blurFractionOfOutputWidth: Double, outputWidthPx: Double): Double =
        clampedBlurFraction(blurFractionOfOutputWidth) * max(1.0, outputWidthPx) * BLUR_SIGMA_PER_RADIUS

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

    data class BeatState(
        val beatId: String,
        val rasterKey: String,
        val phase: String,
        val phaseProgress: Double,
        val transform: Transform,
        val opacity: Double,
        val blurFractionOfOutputWidth: Double,
        val clipRect: ClipRect?,
        val layerPlane: String
    )

    fun shouldUseRenderEffect(sdkInt: Int): Boolean = sdkInt >= 31
}

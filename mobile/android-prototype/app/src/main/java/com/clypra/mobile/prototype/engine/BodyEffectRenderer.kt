package com.clypra.mobile.prototype.engine

import android.graphics.Bitmap
import android.graphics.Color
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.segmentation.Segmentation
import com.google.mlkit.vision.segmentation.Segmenter
import com.google.mlkit.vision.segmentation.selfie.SelfieSegmenterOptions
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Parsed body-effect parameters matching desktop/clypra-api manifest schema
 * (`body_outline`, `body_glow`, `body_particles`, `body_cutout`).
 */
data class BodyEffectSpec(
    val kind: Kind,
    val colorRgb: Int,
    val intensity: Float,
    val radius: Float
) {
    enum class Kind(val rendererId: String) {
        OUTLINE("body_outline"),
        GLOW("body_glow"),
        PARTICLES("body_particles"),
        CUTOUT("body_cutout")
    }

    companion object {
        fun resolve(nameOrId: String?, params: Map<String, Double> = emptyMap(), renderer: String? = null): BodyEffectSpec? {
            val raw = nameOrId?.trim().orEmpty()
            if (raw.isEmpty() || raw.equals("none", ignoreCase = true)) return null
            val key = (renderer ?: raw).lowercase(Locale.US)
            val kind = when {
                key.contains("outline") -> Kind.OUTLINE
                key.contains("particle") -> Kind.PARTICLES
                key.contains("cutout") || key.contains("isolation") -> Kind.CUTOUT
                key.contains("glow") || key.contains("aura") -> Kind.GLOW
                else -> return null
            }
            val intensity = when (kind) {
                Kind.OUTLINE -> (params["outlineIntensity"] ?: 0.85).toFloat().coerceIn(0f, 1f)
                Kind.GLOW -> (params["glowIntensity"] ?: 0.8).toFloat().coerceIn(0f, 1f)
                Kind.PARTICLES -> (params["particleIntensity"] ?: 0.9).toFloat().coerceIn(0f, 1f)
                Kind.CUTOUT -> (params["intensity"] ?: 1.0).toFloat().coerceIn(0f, 1f)
            }
            val radius = when (kind) {
                Kind.OUTLINE -> (params["outlineWidth"] ?: 6.0).toFloat().coerceIn(1f, 64f)
                Kind.GLOW -> (params["glowRadius"] ?: 22.0).toFloat().coerceIn(1f, 64f)
                Kind.PARTICLES -> (params["particleCount"] ?: 18.0).toFloat().coerceIn(1f, 40f)
                Kind.CUTOUT -> (params["feather"] ?: 3.0).toFloat().coerceIn(0.5f, 10f)
            }
            val colorRgb = if (kind == Kind.OUTLINE) 0xFFFFFF else 0x00FFFF
            return BodyEffectSpec(kind, colorRgb, intensity, radius)
        }
    }
}

/**
 * On-device offline selfie/person segmentation & body-effect renderer backed by
 * bundled Google ML Kit Selfie Segmentation (`minSdk 24`, zero network downloads).
 */
object BodyEffectRenderer {
    @Volatile
    private var segmenter: Segmenter? = null

    private fun getSegmenter(): Segmenter {
        segmenter?.let { return it }
        synchronized(this) {
            segmenter?.let { return it }
            val opts = SelfieSegmenterOptions.Builder()
                .setDetectorMode(SelfieSegmenterOptions.STREAM_MODE)
                .build()
            return Segmentation.getClient(opts).also { segmenter = it }
        }
    }

    /** Computes a float confidence mask [0..1] of size `maskW x maskH` aligned to `src`. */
    fun segmentMask(src: Bitmap): Triple<Int, Int, FloatArray>? {
        return try {
            val image = InputImage.fromBitmap(src, 0)
            val mask = Tasks.await(getSegmenter().process(image), 2, TimeUnit.SECONDS)
            val mw = mask.width
            val mh = mask.height
            if (mw <= 0 || mh <= 0) return null
            val buf = mask.buffer
            buf.rewind()
            val out = FloatArray(mw * mh)
            for (i in out.indices) {
                if (buf.remaining() < 4) break
                out[i] = buf.float.coerceIn(0f, 1f)
            }
            Triple(mw, mh, out)
        } catch (_: Throwable) {
            null
        }
    }

    /** Runs on-device ML Kit segmentation and builds an overlay/replacement ARGB_8888 bitmap. */
    fun renderOverlayBitmap(src: Bitmap, spec: BodyEffectSpec, timeSec: Double): Bitmap? {
        if (spec.intensity <= 0.001f) return null
        val (mw, mh, mask) = segmentMask(src) ?: return null
        val w = src.width
        val h = src.height
        val srcPixels = IntArray(w * h)
        src.getPixels(srcPixels, 0, w, 0, 0, w, h)
        val outPixels = applyEffectToPixels(srcPixels, w, h, mask, mw, mh, spec, timeSec)
        return Bitmap.createBitmap(outPixels, w, h, Bitmap.Config.ARGB_8888)
    }

    /**
     * Pure, JVM-unit-testable pixel compositor matching desktop `multi_track_blend.wgsl`.
     * For OUTLINE/GLOW/PARTICLES emits a transparent-background additive overlay bitmap
     * (drawn over the video frame with premultiplied alpha). For CUTOUT emits the isolated subject.
     */
    fun applyEffectToPixels(
        srcArgb: IntArray,
        width: Int,
        height: Int,
        maskAlpha: FloatArray,
        maskW: Int,
        maskH: Int,
        spec: BodyEffectSpec,
        timeSec: Double
    ): IntArray {
        val out = IntArray(width * height)
        if (width <= 0 || height <= 0 || maskW <= 0 || maskH <= 0) return out
        val cr = ((spec.colorRgb shr 16) and 0xFF) / 255f
        val cg = ((spec.colorRgb shr 8) and 0xFF) / 255f
        val cb = (spec.colorRgb and 0xFF) / 255f
        val intensity = spec.intensity.coerceIn(0f, 1f)

        fun sampleMask(x: Int, y: Int): Float {
            val mx = ((x.toFloat() / max(1, width - 1)) * (maskW - 1)).roundToInt().coerceIn(0, maskW - 1)
            val my = ((y.toFloat() / max(1, height - 1)) * (maskH - 1)).roundToInt().coerceIn(0, maskH - 1)
            return maskAlpha[my * maskW + mx].coerceIn(0f, 1f)
        }

        when (spec.kind) {
            BodyEffectSpec.Kind.CUTOUT -> {
                val feather = (spec.radius * 0.05f).coerceIn(0.001f, 0.49f)
                val edge0 = 0.5f - feather
                val edge1 = 0.5f + feather
                for (y in 0 until height) {
                    val row = y * width
                    for (x in 0 until width) {
                        val m = sampleMask(x, y)
                        val t = ((m - edge0) / max(0.0001f, edge1 - edge0)).coerceIn(0f, 1f)
                        val smooth = t * t * (3f - 2f * t)
                        val a = (smooth * intensity).coerceIn(0f, 1f)
                        val p = srcArgb[row + x]
                        val srcA = ((p ushr 24) and 0xFF) / 255f
                        val finalA = (a * srcA * 255f).roundToInt().coerceIn(0, 255)
                        val r = ((p shr 16) and 0xFF)
                        val g = ((p shr 8) and 0xFF)
                        val b = (p and 0xFF)
                        out[row + x] = Color.argb(finalA, r, g, b)
                    }
                }
            }
            BodyEffectSpec.Kind.OUTLINE, BodyEffectSpec.Kind.GLOW -> {
                val offset = max(1, (spec.radius * (if (spec.kind == BodyEffectSpec.Kind.GLOW) 0.55f else 0.5f)).roundToInt())
                for (y in 0 until height) {
                    val row = y * width
                    for (x in 0 until width) {
                        val c = sampleMask(x, y)
                        val strength = if (spec.kind == BodyEffectSpec.Kind.OUTLINE) {
                            var nMax = c
                            nMax = max(nMax, sampleMask(min(width - 1, x + offset), y))
                            nMax = max(nMax, sampleMask(max(0, x - offset), y))
                            nMax = max(nMax, sampleMask(x, min(height - 1, y + offset)))
                            nMax = max(nMax, sampleMask(x, max(0, y - offset)))
                            (nMax - c).coerceAtLeast(0f) * intensity
                        } else {
                            // Radial behind-subject halo: blur dilated neighborhood and suppress interior
                            // so skin tones stay natural while the cyan glow radiates around the silhouette.
                            val half = max(1, offset / 2)
                            var avg = sampleMask(x, y)
                            avg += sampleMask(min(width - 1, x + half), y)
                            avg += sampleMask(max(0, x - half), y)
                            avg += sampleMask(x, min(height - 1, y + half))
                            avg += sampleMask(x, max(0, y - half))
                            avg += sampleMask(min(width - 1, x + offset), y)
                            avg += sampleMask(max(0, x - offset), y)
                            avg += sampleMask(x, min(height - 1, y + offset))
                            avg += sampleMask(x, max(0, y - offset))
                            avg += sampleMask(min(width - 1, x + half), min(height - 1, y + half))
                            avg += sampleMask(max(0, x - half), min(height - 1, y + half))
                            avg += sampleMask(min(width - 1, x + half), max(0, y - half))
                            avg += sampleMask(max(0, x - half), max(0, y - half))
                            val blurred = (avg / 13f).coerceIn(0f, 1f)
                            val outside = (1f - c * 0.92f).coerceIn(0f, 1f)
                            (blurred * outside * 1.9f * intensity).coerceIn(0f, 1f)
                        }
                        if (strength > 0.004f) {
                            val a = (strength * 255f).roundToInt().coerceIn(0, 255)
                            val r = (cr * strength * 255f).roundToInt().coerceIn(0, 255)
                            val g = (cg * strength * 255f).roundToInt().coerceIn(0, 255)
                            val b = (cb * strength * 255f).roundToInt().coerceIn(0, 255)
                            out[row + x] = Color.argb(a, r, g, b)
                        }
                    }
                }
            }
            BodyEffectSpec.Kind.PARTICLES -> {
                val count = spec.radius.roundToInt().coerceIn(1, 40)
                val grid = max(2, ceil(sqrt(count.toDouble())).toInt())
                val cellW = width.toFloat() / grid
                val cellH = height.toFloat() / grid
                for (idx in 0 until count) {
                    val gx = idx % grid
                    val gy = idx / grid
                    val seedA = ((idx * 73 + 17) % 1000) / 1000.0
                    val seedB = ((idx * 41 + 91) % 1000) / 1000.0
                    val px = (gx + 0.5 + 0.36 * sin(timeSec * 0.9 + seedA * 6.28318)) * cellW
                    val py = (gy + 0.5 + 0.36 * cos(timeSec * 1.15 + seedB * 6.28318)) * cellH
                    val radius = max(3f, min(cellW, cellH) * (0.055f + 0.045f * seedA.toFloat()))
                    val cx = px.roundToInt().coerceIn(0, width - 1)
                    val cy = py.roundToInt().coerceIn(0, height - 1)
                    val maskVal = sampleMask(cx, cy)
                    if (maskVal < 0.25f) continue
                    val x0 = max(0, (px - radius).toInt())
                    val x1 = min(width - 1, (px + radius).toInt())
                    val y0 = max(0, (py - radius).toInt())
                    val y1 = min(height - 1, (py + radius).toInt())
                    for (y in y0..y1) {
                        val row = y * width
                        for (x in x0..x1) {
                            val d = hypot(x - px, y - py).toFloat()
                            if (d >= radius) continue
                            val falloff = (1f - d / radius)
                            val strength = (falloff * falloff * maskVal * intensity).coerceIn(0f, 1f)
                            val a = (strength * 255f).roundToInt().coerceIn(0, 255)
                            val r = (cr * strength * 255f).roundToInt().coerceIn(0, 255)
                            val g = (cg * strength * 255f).roundToInt().coerceIn(0, 255)
                            val b = (cb * strength * 255f).roundToInt().coerceIn(0, 255)
                            out[row + x] = Color.argb(a, r, g, b)
                        }
                    }
                }
            }
        }
        return out
    }
}

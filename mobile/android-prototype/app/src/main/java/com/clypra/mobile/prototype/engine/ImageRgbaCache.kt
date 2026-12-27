package com.clypra.mobile.prototype.engine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Decodes still images (.jpg/.jpeg/.png/.webp/.heic/.heif/.bmp) on a background thread
 * into cached downsampled raw `.rgba` sidecars matching `clypra-engine`'s binary contract:
 *   `[width: u32 LE][height: u32 LE][straight RGBA8 pixels]`
 *
 * Reasons:
 * - Bypasses FFmpeg `image2`/`mjpeg` decode failures (e.g. phone `yuvj420p`, HEIC, large JPEGs)
 *   without requiring a Rust/FFmpeg rebuild.
 * - Bakes EXIF orientation directly into pixel order.
 * - Bounds GPU upload size to `MAX_IMAGE_DIM` (1920px long edge).
 */
object ImageRgbaCache {
    private const val MAX_IMAGE_DIM = 1920
    private val SUPPORTED_EXTS = setOf("jpg", "jpeg", "png", "webp", "heic", "heif", "bmp")

    data class CachedImage(
        val rgbaPath: String,
        val width: Int,
        val height: Int
    )

    private val executor = Executors.newFixedThreadPool(2) { r ->
        Thread(r, "clypra-image-rgba-cache").apply {
            isDaemon = true
            priority = Thread.NORM_PRIORITY - 1
        }
    }
    private val mainHandler = Handler(Looper.getMainLooper())
    private val memoryCache = ConcurrentHashMap<String, CachedImage>()
    private val inFlight = ConcurrentHashMap.newKeySet<String>()
    private val failed = ConcurrentHashMap.newKeySet<String>()

    /** Observable bump incremented whenever a new `.rgba` image sidecar completes. */
    var revision by mutableIntStateOf(0)
        private set

    @Volatile private var appContext: Context? = null

    fun init(context: Context) {
        appContext = context.applicationContext
    }

    fun isSupportedImagePath(path: String): Boolean {
        if (!path.startsWith("/")) return false
        val dot = path.lastIndexOf('.')
        if (dot < 0 || dot == path.length - 1) return false
        val ext = path.substring(dot + 1).lowercase(Locale.US)
        return ext in SUPPORTED_EXTS
    }

    private fun cacheDir(context: Context): File =
        File(context.filesDir, "image_rgba_cache").apply { mkdirs() }

    private fun cacheKey(path: String): String {
        val f = File(path)
        val sig = "$path|${if (f.exists()) f.length() else 0L}|${if (f.exists()) f.lastModified() else 0L}|$MAX_IMAGE_DIM"
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest(sig.toByteArray(Charsets.UTF_8)).take(8).joinToString("") { "%02x".format(it) }
    }

    /**
     * Fast zero-decode lookup for `SceneJsonBuilder`.
     * Reads from memory map first, or validates an existing `.rgba` file header on disk.
     */
    fun getCached(originalPath: String): CachedImage? {
        if (!isSupportedImagePath(originalPath)) return null
        val key = cacheKey(originalPath)
        memoryCache[key]?.let { cached ->
            if (File(cached.rgbaPath).exists()) return cached
            memoryCache.remove(key)
        }
        val ctx = appContext ?: return null
        val outFile = File(cacheDir(ctx), "$key.rgba")
        val parsed = readHeaderIfValid(outFile) ?: return null
        memoryCache[key] = parsed
        return parsed
    }

    /**
     * Triggers background `.rgba` generation for all still-image clips in [project].
     * Never blocks the UI thread.
     */
    fun ensureCachedForProject(context: Context, project: Project) {
        init(context)
        val paths = project.clips
            .asSequence()
            .filter { it.kind == ClipKind.IMAGE }
            .mapNotNull { it.mediaAssetId }
            .filter { isSupportedImagePath(it) }
            .distinct()
            .toList()
        for (path in paths) {
            enqueue(context.applicationContext, path)
        }
    }

    fun enqueue(context: Context, originalPath: String) {
        if (!isSupportedImagePath(originalPath)) return
        val key = cacheKey(originalPath)
        if (failed.contains(key) || inFlight.contains(key)) return
        if (getCached(originalPath) != null) return
        if (!inFlight.add(key)) return

        executor.execute {
            try {
                val srcFile = File(originalPath)
                if (!srcFile.exists() || srcFile.length() == 0L) {
                    failed.add(key)
                    return@execute
                }
                val dir = cacheDir(context)
                val outFile = File(dir, "$key.rgba")
                readHeaderIfValid(outFile)?.let {
                    memoryCache[key] = it
                    bumpRevision()
                    return@execute
                }

                val result = decodeToRgbaSidecar(originalPath, outFile)
                if (result != null) {
                    memoryCache[key] = result
                    bumpRevision()
                } else {
                    failed.add(key)
                }
            } catch (_: Throwable) {
                failed.add(key)
            } finally {
                inFlight.remove(key)
            }
        }
    }

    private fun bumpRevision() {
        mainHandler.post { revision++ }
    }

    private fun readHeaderIfValid(file: File): CachedImage? {
        if (!file.exists() || file.length() < 12L) return null
        return try {
            RandomAccessFile(file, "r").use { raf ->
                val header = ByteArray(8)
                raf.readFully(header)
                val bb = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
                val w = bb.int
                val h = bb.int
                if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return null
                val expected = 8L + w.toLong() * h.toLong() * 4L
                if (file.length() < expected) return null
                CachedImage(file.absolutePath, w, h)
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun decodeToRgbaSidecar(srcPath: String, outFile: File): CachedImage? {
        // Step 1: Read bounds only
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(srcPath, boundsOpts)
        val rawW = boundsOpts.outWidth
        val rawH = boundsOpts.outHeight
        if (rawW <= 0 || rawH <= 0) return null

        // Step 2: Power-of-two sample size to keep decoded memory bounded
        var sampleSize = 1
        while (max(rawW / sampleSize, rawH / sampleSize) > MAX_IMAGE_DIM * 2) {
            sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = sampleSize
            inPreferredConfig = Bitmap.Config.ARGB_8888
            inPremultiplied = true
        }
        val decoded = BitmapFactory.decodeFile(srcPath, decodeOpts) ?: return null
        var oriented: Bitmap = decoded
        try {
            val matrix = Matrix()
            val orientation = try {
                ExifInterface(srcPath).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL
                )
            } catch (_: Throwable) {
                ExifInterface.ORIENTATION_NORMAL
            }

            when (orientation) {
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
                ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
                ExifInterface.ORIENTATION_TRANSPOSE -> {
                    matrix.postRotate(90f)
                    matrix.postScale(-1f, 1f)
                }
                ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
                ExifInterface.ORIENTATION_TRANSVERSE -> {
                    matrix.postRotate(-90f)
                    matrix.postScale(-1f, 1f)
                }
                ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            }

            val longEdge = max(decoded.width, decoded.height)
            if (longEdge > MAX_IMAGE_DIM) {
                val scale = MAX_IMAGE_DIM.toFloat() / longEdge.toFloat()
                matrix.postScale(scale, scale)
            }

            if (!matrix.isIdentity) {
                val transformed = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
                if (transformed !== decoded) {
                    decoded.recycle()
                }
                oriented = transformed
            }

            val outW = oriented.width
            val outH = oriented.height
            if (outW <= 0 || outH <= 0) return null

            val pixelByteCount = outW * outH * 4
            val buffer = ByteBuffer.allocateDirect(pixelByteCount)
            oriented.copyPixelsToBuffer(buffer)
            val bytes = ByteArray(pixelByteCount)
            buffer.rewind()
            buffer.get(bytes)

            // Convert premultiplied RGBA -> straight RGBA for clypra-engine (`is_premultiplied: false`)
            if (oriented.hasAlpha()) {
                var i = 0
                while (i < bytes.size) {
                    val a = bytes[i + 3].toInt() and 0xFF
                    if (a in 1..254) {
                        val half = a / 2
                        bytes[i] = (((bytes[i].toInt() and 0xFF) * 255 + half) / a).coerceIn(0, 255).toByte()
                        bytes[i + 1] = (((bytes[i + 1].toInt() and 0xFF) * 255 + half) / a).coerceIn(0, 255).toByte()
                        bytes[i + 2] = (((bytes[i + 2].toInt() and 0xFF) * 255 + half) / a).coerceIn(0, 255).toByte()
                    }
                    i += 4
                }
            }

            // Ensure even dimensions aren't strictly required, just exact header match
            val tmpFile = File(outFile.parentFile, "${outFile.name}.${Thread.currentThread().id}.tmp")
            val header = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
            header.putInt(outW)
            header.putInt(outH)
            FileOutputStream(tmpFile).use { fos ->
                fos.write(header.array())
                fos.write(bytes)
                fos.fd.sync()
            }
            if (!tmpFile.renameTo(outFile)) {
                tmpFile.copyTo(outFile, overwrite = true)
                tmpFile.delete()
            }
            return CachedImage(outFile.absolutePath, outW, outH)
        } finally {
            oriented.recycle()
        }
    }

    /** Exact port of `clypra-engine::decode::resolve_conform` for `.rgba` still images. */
    fun resolveConformRect(
        fitMode: String,
        srcWidth: Float,
        srcHeight: Float,
        canvasWidth: Float,
        canvasHeight: Float,
        userScale: Float,
        offsetXNorm: Float,
        offsetYNorm: Float
    ): FloatArray {
        val scale = if (userScale.isFinite() && userScale > 0f) userScale else 1f
        val mode = fitMode.trim().lowercase(Locale.US)
        val w: Float
        val h: Float
        if (mode == "stretch") {
            w = canvasWidth * scale
            h = canvasHeight * scale
        } else {
            val baseScale = when (mode) {
                "fill", "cover", "smart" -> max(canvasWidth / srcWidth, canvasHeight / srcHeight)
                "none", "original" -> 1f
                else -> minOf(canvasWidth / srcWidth, canvasHeight / srcHeight)
            }
            val finalScale = baseScale * scale
            w = srcWidth * finalScale
            h = srcHeight * finalScale
        }
        val x = canvasWidth * (0.5f + offsetXNorm) - w * 0.5f
        val y = canvasHeight * (0.5f + offsetYNorm) - h * 0.5f
        return floatArrayOf(x, y, w, h)
    }

    @Suppress("unused")
    fun clearAll(context: Context) {
        memoryCache.clear()
        failed.clear()
        cacheDir(context).listFiles()?.forEach { it.delete() }
        bumpRevision()
    }
}

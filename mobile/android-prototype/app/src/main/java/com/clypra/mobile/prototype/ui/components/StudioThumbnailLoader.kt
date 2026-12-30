package com.clypra.mobile.prototype.ui.components

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.media.ExifInterface
import android.util.LruCache
import android.util.Xml
import androidx.core.graphics.PathParser
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.xmlpull.v1.XmlPullParser
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Unified remote thumbnail cache + zero-dependency SVG rasterizer + EXIF-upright local image loader.
 * Fixes:
 * 1. 20/20 Studio Lottie sticker thumbnails return `Content-Type: image/svg+xml` on `.thumb.png` URLs,
 *    which `BitmapFactory.decodeStream` cannot decode.
 * 2. Duplicate uncached `StickerThumbCache` / `TextThumbCache` lacked disk cache, in-flight dedupe,
 *    and `X-Clypra-Client`.
 * 3. `decodeSampledBitmap` ignored EXIF orientation on camera-roll portrait photos.
 */
object StudioThumbnailLoader {
    private val memoryCache = object : LruCache<String, Bitmap>(24 * 1024) { // 24 MB
        override fun sizeOf(key: String, value: Bitmap): Int = (value.byteCount / 1024).coerceAtLeast(1)
    }

    private val localImageCache = object : LruCache<String, Bitmap>(16 * 1024) { // 16 MB
        override fun sizeOf(key: String, value: Bitmap): Int = (value.byteCount / 1024).coerceAtLeast(1)
    }

    private val inFlight = mutableMapOf<String, CompletableDeferred<Bitmap?>>()

    @Volatile
    private var diskCacheDir: File? = null

    fun init(context: Context) {
        if (diskCacheDir == null) {
            diskCacheDir = File(context.cacheDir, "thumb_cache").apply { mkdirs() }
        }
    }

    fun getCached(url: String): Bitmap? = memoryCache.get(url)

    fun getCachedLocal(path: String, maxDim: Int): Bitmap? = localImageCache.get("$path#$maxDim")

    /** Downsampled, EXIF-upright local image decoder (JPEG, PNG, WebP, HEIC on API 28+). */
    fun loadDownsampledLocalImage(path: String, maxDim: Int = 256): Bitmap? {
        val key = "$path#$maxDim"
        localImageCache.get(key)?.let { return it }
        val raw = runCatching {
            val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(path, opts)
            var sample = 1
            while (opts.outWidth / sample > maxDim * 2 || opts.outHeight / sample > maxDim * 2) {
                sample *= 2
            }
            BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
        }.getOrNull() ?: return null

        val upright = applyExifOrientation(path, raw)
        localImageCache.put(key, upright)
        return upright
    }

    private fun applyExifOrientation(path: String, bitmap: Bitmap): Bitmap {
        val orientation = runCatching {
            ExifInterface(path).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)

        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
            else -> return bitmap
        }
        return runCatching {
            Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true).also {
                if (it !== bitmap) bitmap.recycle()
            }
        }.getOrDefault(bitmap)
    }

    suspend fun load(url: String, context: Context? = null): Bitmap? {
        if (context != null) init(context)
        memoryCache.get(url)?.let { return it }

        val existing: CompletableDeferred<Bitmap?>?
        val created: CompletableDeferred<Bitmap?>
        synchronized(inFlight) {
            existing = inFlight[url]
            if (existing != null) {
                created = existing
            } else {
                created = CompletableDeferred()
                inFlight[url] = created
            }
        }
        if (existing != null) return existing.await()

        val result = withContext(Dispatchers.IO) {
            try {
                readDiskCache(url)?.also { bmp ->
                    memoryCache.put(url, bmp)
                    return@withContext bmp
                }

                var conn: HttpURLConnection? = null
                try {
                    conn = (URL(url).openConnection() as HttpURLConnection).apply {
                        instanceFollowRedirects = true
                        connectTimeout = 8000
                        readTimeout = 10000
                        setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                        setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
                        setRequestProperty("Accept", "image/*,*/*;q=0.8")
                    }
                    if (conn.responseCode in 200..299) {
                        val ct = (conn.contentType ?: "").lowercase()
                        val bytes = conn.inputStream.use { it.readBytes() }
                        if (bytes.isNotEmpty()) {
                            val svg = isSvgPayload(bytes, ct)
                            val bmp = decodeImageBytes(bytes, ct)
                            if (bmp != null) {
                                memoryCache.put(url, bmp)
                                writeDiskCache(url, bytes, svg)
                            }
                            bmp
                        } else null
                    } else null
                } catch (_: Throwable) {
                    null
                } finally {
                    conn?.disconnect()
                }
            } finally {
                // deferred completed below
            }
        }
        synchronized(inFlight) { inFlight.remove(url) }
        created.complete(result)
        return result
    }

    fun clearCache() {
        memoryCache.evictAll()
        localImageCache.evictAll()
        diskCacheDir?.let { dir ->
            dir.listFiles()?.forEach { it.delete() }
        }
    }

    private fun hashKey(url: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest(url.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    private fun readDiskCache(url: String): Bitmap? {
        val dir = diskCacheDir ?: return null
        val h = hashKey(url)
        val svgFile = File(dir, "$h.svg")
        val imgFile = File(dir, "$h.img")
        val target = when {
            svgFile.exists() -> svgFile to "image/svg+xml"
            imgFile.exists() -> imgFile to ""
            else -> return null
        }
        val bytes = runCatching { target.first.readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() } ?: return null
        return decodeImageBytes(bytes, target.second)
    }

    private fun writeDiskCache(url: String, bytes: ByteArray, isSvg: Boolean) {
        val dir = diskCacheDir ?: return
        dir.mkdirs()
        val dest = File(dir, "${hashKey(url)}.${if (isSvg) "svg" else "img"}")
        val tmp = File(dir, "${dest.name}.tmp")
        runCatching {
            tmp.writeBytes(bytes)
            if (dest.exists()) dest.delete()
            tmp.renameTo(dest)
        }.onFailure { tmp.delete() }
    }

    private fun isSvgPayload(bytes: ByteArray, contentType: String): Boolean {
        if (contentType.contains("svg")) return true
        val headLen = bytes.size.coerceAtMost(256)
        val prefix = String(bytes, 0, headLen, Charsets.UTF_8).trimStart().lowercase()
        return prefix.startsWith("<svg") || (prefix.startsWith("<?xml") && prefix.contains("<svg"))
    }

    private fun decodeImageBytes(bytes: ByteArray, contentType: String): Bitmap? {
        return if (isSvgPayload(bytes, contentType)) {
            MiniSvgRenderer.render(bytes, 192)
        } else {
            runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }.getOrNull()
        }
    }
}

/**
 * Compact zero-dependency SVG rasterizer supporting all Studio sticker primitives:
 * `<svg viewBox>`, `<circle>`, `<ellipse>`, `<rect>`, `<line>`, `<polyline>`, `<polygon>`, `<path>`.
 */
internal object MiniSvgRenderer {
    fun render(bytes: ByteArray, size: Int = 192): Bitmap? {
        var vbX = 0f
        var vbY = 0f
        var vbW = 100f
        var vbH = 100f

        data class DrawOp(
            val path: Path,
            val fill: Int?,
            val stroke: Int?,
            val strokeWidth: Float,
            val cap: Paint.Cap,
            val join: Paint.Join
        )

        val ops = mutableListOf<DrawOp>()
        try {
            val parser = Xml.newPullParser()
            parser.setInput(bytes.inputStream(), "UTF-8")
            var event = parser.eventType
            while (event != XmlPullParser.END_DOCUMENT) {
                if (event == XmlPullParser.START_TAG) {
                    val tag = parser.name.lowercase()
                    fun attr(name: String): String? =
                        parser.getAttributeValue(null, name) ?: parser.getAttributeValue(null, name.lowercase())

                    if (tag == "svg") {
                        val vb = attr("viewBox")
                        if (!vb.isNullOrBlank()) {
                            val nums = parseNumbers(vb)
                            if (nums.size == 4 && nums[2] > 0f && nums[3] > 0f) {
                                vbX = nums[0]; vbY = nums[1]; vbW = nums[2]; vbH = nums[3]
                            }
                        } else {
                            val w = attr("width")?.toFloatOrNull() ?: 0f
                            val h = attr("height")?.toFloatOrNull() ?: 0f
                            if (w > 0f && h > 0f) { vbW = w; vbH = h }
                        }
                    } else {
                        val path: Path? = when (tag) {
                            "circle" -> {
                                val cx = num(attr("cx")); val cy = num(attr("cy")); val r = num(attr("r"))
                                if (r > 0f) Path().apply { addCircle(cx, cy, r, Path.Direction.CW) } else null
                            }
                            "ellipse" -> {
                                val cx = num(attr("cx")); val cy = num(attr("cy"))
                                val rx = num(attr("rx")); val ry = num(attr("ry"))
                                if (rx > 0f && ry > 0f) Path().apply {
                                    addOval(RectF(cx - rx, cy - ry, cx + rx, cy + ry), Path.Direction.CW)
                                } else null
                            }
                            "rect" -> {
                                val x = num(attr("x")); val y = num(attr("y"))
                                val w = num(attr("width")); val h = num(attr("height"))
                                val rx = num(attr("rx") ?: attr("ry")).coerceIn(0f, w / 2f)
                                val ry = num(attr("ry") ?: attr("rx")).coerceIn(0f, h / 2f)
                                if (w > 0f && h > 0f) Path().apply {
                                    if (rx > 0f || ry > 0f) addRoundRect(RectF(x, y, x + w, y + h), rx, ry, Path.Direction.CW)
                                    else addRect(x, y, x + w, y + h, Path.Direction.CW)
                                } else null
                            }
                            "line" -> Path().apply {
                                moveTo(num(attr("x1")), num(attr("y1")))
                                lineTo(num(attr("x2")), num(attr("y2")))
                            }
                            "polyline", "polygon" -> {
                                val nums = parseNumbers(attr("points").orEmpty())
                                if (nums.size >= 4) Path().apply {
                                    moveTo(nums[0], nums[1])
                                    var i = 2
                                    while (i + 1 < nums.size) {
                                        lineTo(nums[i], nums[i + 1])
                                        i += 2
                                    }
                                    if (tag == "polygon") close()
                                } else null
                            }
                            "path" -> {
                                val d = attr("d").orEmpty()
                                if (d.isNotBlank()) runCatching { PathParser.createPathFromPathData(d) }.getOrNull() else null
                            }
                            else -> null
                        }

                        if (path != null) {
                            val rawFill = attr("fill")
                            val fill = when {
                                rawFill == null -> if (tag == "line" || tag == "polyline") null else Color.BLACK
                                rawFill.equals("none", ignoreCase = true) -> null
                                else -> parseColor(rawFill)
                            }
                            val rawStroke = attr("stroke")
                            val stroke = if (rawStroke.isNullOrBlank() || rawStroke.equals("none", ignoreCase = true)) null else parseColor(rawStroke)
                            val strokeWidth = attr("stroke-width")?.toFloatOrNull()?.coerceAtLeast(0f) ?: 1f
                            val cap = when (attr("stroke-linecap")?.lowercase()) {
                                "round" -> Paint.Cap.ROUND
                                "square" -> Paint.Cap.SQUARE
                                else -> Paint.Cap.BUTT
                            }
                            val join = when (attr("stroke-linejoin")?.lowercase()) {
                                "round" -> Paint.Join.ROUND
                                "bevel" -> Paint.Join.BEVEL
                                else -> Paint.Join.MITER
                            }
                            ops.add(DrawOp(path, fill, stroke, strokeWidth, cap, join))
                        }
                    }
                }
                event = parser.next()
            }
        } catch (_: Throwable) {
            return null
        }

        if (ops.isEmpty()) return null
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val scale = minOf(size / vbW.coerceAtLeast(1f), size / vbH.coerceAtLeast(1f))
        val dx = (size - vbW * scale) * 0.5f - vbX * scale
        val dy = (size - vbH * scale) * 0.5f - vbY * scale
        canvas.translate(dx, dy)
        canvas.scale(scale, scale)

        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        for (op in ops) {
            if (op.fill != null) {
                paint.style = Paint.Style.FILL
                paint.color = op.fill
                canvas.drawPath(op.path, paint)
            }
            if (op.stroke != null && op.strokeWidth > 0f) {
                paint.style = Paint.Style.STROKE
                paint.color = op.stroke
                paint.strokeWidth = op.strokeWidth
                paint.strokeCap = op.cap
                paint.strokeJoin = op.join
                canvas.drawPath(op.path, paint)
            }
        }
        return bmp
    }

    private fun num(raw: String?): Float = raw?.trim()?.toFloatOrNull() ?: 0f

    private fun parseNumbers(s: String): List<Float> {
        val out = mutableListOf<Float>()
        val re = Regex("""[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?""")
        re.findAll(s).forEach { m -> m.value.toFloatOrNull()?.let(out::add) }
        return out
    }

    private fun parseColor(raw: String): Int? {
        val s = raw.trim().lowercase()
        return runCatching {
            when {
                s == "none" || s == "transparent" -> null
                s == "white" -> Color.WHITE
                s == "black" -> Color.BLACK
                s.startsWith("#") && s.length == 4 -> {
                    val r = s[1]; val g = s[2]; val b = s[3]
                    Color.parseColor("#$r$r$g$g$b$b")
                }
                s.startsWith("#") -> Color.parseColor(s)
                else -> null
            }
        }.getOrNull()
    }
}

package com.clypra.mobile.prototype.engine

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.LruCache
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Headless offscreen `@clypra-studio/engine` rasterizer (Android WebView).
 * Executes desktop's exact `renderTextEffectToCanvas()` — including Google Fonts
 * (e.g. Bangers), radial gradients, double sticker strokes, bevels, extrusions,
 * neon multi-glow, shadows, bristles, drips, and skew — into trimmed transparent PNGs
 * cached in both RAM and disk.
 */
object StudioTextEffectRenderer {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ramCache = LruCache<String, Bitmap>(64)
    private val inFlight = ConcurrentHashMap<String, MutableList<(Bitmap?) -> Unit>>()
    private val pendingQueue = mutableListOf<PendingRender>()
    private val pendingCallbacks = ConcurrentHashMap<Int, Pair<String, File?>>()
    private val reqSeq = AtomicInteger(1)

    @Volatile private var webView: WebView? = null
    @Volatile private var isReady = false
    @Volatile private var appContext: Context? = null

    private data class PendingRender(
        val reqId: Int,
        val cacheKey: String,
        val rawJson: String,
        val text: String,
        val width: Int,
        val height: Int
    )

    private fun cacheDir(ctx: Context): File = File(ctx.filesDir, "text_fx_cache").apply { mkdirs() }

    private fun shaKey(rawJson: String, text: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        val bytes = md.digest("v3-bundled||$text||$rawJson".toByteArray(Charsets.UTF_8))
        return bytes.take(16).joinToString("") { "%02x".format(it) }
    }

    /** Pre-warms the offscreen WebView + all 21 local bundled fonts when the Editor opens. */
    fun prewarm(context: Context) {
        val ctx = context.applicationContext
        appContext = ctx
        mainHandler.post { ensureWebView(ctx) }
    }

    fun getCached(context: Context, rawJson: String, text: String): Bitmap? {
        val key = shaKey(rawJson, text)
        ramCache.get(key)?.let { return it }
        val file = File(cacheDir(context), "$key.png")
        if (file.exists()) {
            val bmp = runCatching { BitmapFactory.decodeFile(file.absolutePath) }.getOrNull()
            if (bmp != null) {
                ramCache.put(key, bmp)
                return bmp
            }
        }
        return null
    }

    fun render(
        context: Context,
        rawJson: String,
        text: String,
        width: Int = 1280,
        height: Int = 720,
        onComplete: (Bitmap?) -> Unit
    ) {
        val ctx = context.applicationContext
        appContext = ctx
        val key = shaKey(rawJson, text)

        getCached(ctx, rawJson, text)?.let {
            mainHandler.post { onComplete(it) }
            return
        }

        val list = inFlight.getOrPut(key) { mutableListOf() }
        synchronized(list) {
            list.add(onComplete)
            if (list.size > 1) return
        }

        val reqId = reqSeq.getAndIncrement()
        val diskFile = File(cacheDir(ctx), "$key.png")
        pendingCallbacks[reqId] = key to diskFile

        mainHandler.post {
            ensureWebView(ctx)
            val job = PendingRender(reqId, key, rawJson, text, width, height)
            if (isReady) {
                dispatchJs(job)
            } else {
                synchronized(pendingQueue) { pendingQueue.add(job) }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebView(ctx: Context) {
        if (webView != null) return
        val wv = WebView(ctx).apply {
            setBackgroundColor(android.graphics.Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            addJavascriptInterface(JsBridge(), "ClypraHost")
            layout(0, 0, 1280, 720)
            loadUrl("file:///android_asset/text-effect-engine/engine-host.html")
        }
        webView = wv
    }

    private fun dispatchJs(job: PendingRender) {
        val wv = webView ?: return
        val qJson = JSONObject.quote(job.rawJson)
        val qText = JSONObject.quote(job.text)
        val script = "window.renderClypraEffect && window.renderClypraEffect(${job.reqId}, $qJson, $qText, ${job.width}, ${job.height});"
        wv.evaluateJavascript(script, null)
    }

    private class JsBridge {
        @JavascriptInterface
        fun onReady() {
            mainHandler.post {
                isReady = true
                val toFlush = synchronized(pendingQueue) {
                    pendingQueue.toList().also { pendingQueue.clear() }
                }
                toFlush.forEach { dispatchJs(it) }
            }
        }

        @JavascriptInterface
        fun onRendered(reqId: Int, dataUrl: String, width: Int, height: Int, error: String) {
            val meta = pendingCallbacks.remove(reqId) ?: return
            val (key, diskFile) = meta
            val bmp: Bitmap? = if (error.isEmpty() && dataUrl.startsWith("data:image/png;base64,")) {
                runCatching {
                    val b64 = dataUrl.substringAfter("base64,")
                    val bytes = Base64.decode(b64, Base64.DEFAULT)
                    if (diskFile != null) {
                        val tmp = File(diskFile.parentFile, "${diskFile.name}.tmp")
                        tmp.writeBytes(bytes)
                        tmp.renameTo(diskFile)
                    }
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.also {
                        ramCache.put(key, it)
                    }
                }.getOrNull()
            } else {
                android.util.Log.w("StudioTextFx", "Render error req=$reqId: $error")
                null
            }

            val callbacks = inFlight.remove(key) ?: return
            val copy = synchronized(callbacks) { callbacks.toList() }
            mainHandler.post {
                copy.forEach { it(bmp) }
            }
        }
    }
}

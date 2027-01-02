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
    private val tplRamCache = LruCache<String, Bitmap>(120)
    private val capRamCache = object : LruCache<String, Bitmap>(32 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount.coerceAtLeast(1)
    }
    private val inFlight = ConcurrentHashMap<String, MutableList<(Bitmap?) -> Unit>>()
    private val pendingQueue = mutableListOf<PendingRender>()
    private val pendingCallbacks = ConcurrentHashMap<Int, PendingMeta>()
    private val reqSeq = AtomicInteger(1)

    @Volatile private var webView: WebView? = null
    @Volatile private var isReady = false
    @Volatile private var isOffline = false
    @Volatile private var appContext: Context? = null

    // Separate dedicated WebView hosting frozen `studio-text-engine-1.7.0.js` (`kinetic-host.html`).
    // Legacy `< 1.7.0` templates continue running exclusively in `engine-host.html` (1.6.0).
    @Volatile private var kineticWebView: WebView? = null
    @Volatile private var isKineticReady = false
    private val kineticQueue = mutableListOf<Pair<Int, String>>()
    private val kineticBatchCache = ConcurrentHashMap<String, KineticChoreographyRuntime.BatchPlanEnvelope>()
    private val kineticBatchInFlight = ConcurrentHashMap<String, MutableList<(KineticChoreographyRuntime.BatchPlanEnvelope?) -> Unit>>()
    private val kineticBatchPending = ConcurrentHashMap<Int, String>()
    private val kineticTemplatePending = ConcurrentHashMap<Int, (String?) -> Unit>()
    private val kineticBeatCache = LruCache<String, Bitmap>(64)
    private val kineticBeatInFlight = ConcurrentHashMap<String, MutableList<(Bitmap?) -> Unit>>()
    private val kineticBeatPending = ConcurrentHashMap<Int, String>()
    @Volatile var kineticBatchSolveCount: Int = 0
        private set
    @Volatile var kineticBeatRasterCount: Int = 0
        private set

    fun setOffline(offline: Boolean) {
        isOffline = offline
        mainHandler.post {
            webView?.let { wv ->
                wv.settings.blockNetworkLoads = offline
                wv.evaluateJavascript("window.__clypraOffline = ${if (offline) "true" else "false"};", null)
            }
        }
    }

    private data class PendingMeta(val key: String, val diskFile: File?, val kindTag: Int) // 0=fx, 1=tpl, 2=caption

    private sealed class PendingRender(val reqId: Int, val cacheKey: String) {
        class Effect(reqId: Int, cacheKey: String, val rawJson: String, val text: String, val width: Int, val height: Int) : PendingRender(reqId, cacheKey)
        class TemplateFrame(
            reqId: Int,
            cacheKey: String,
            val rawJson: String,
            val controlsJson: String,
            val timeSec: Double,
            val clipDurationSec: Double,
            val maxW: Int,
            val maxH: Int
        ) : PendingRender(reqId, cacheKey)
        class CaptionFrame(
            reqId: Int,
            cacheKey: String,
            val text: String,
            val styleJson: String,
            val activeWordIdx: Int,
            val durationMs: Double,
            val maxW: Int,
            val maxH: Int
        ) : PendingRender(reqId, cacheKey)
    }

    private fun captionFrameKey(text: String, styleJson: String, activeWordIdx: Int, maxW: Int, maxH: Int): String {
        val payload = "cap-v7||$activeWordIdx||${maxW}x${maxH}||$text||$styleJson"
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest(payload.toByteArray(Charsets.UTF_8)).take(16).joinToString("") { "%02x".format(it) }
    }

    private fun touchForLru(file: File) {
        val now = System.currentTimeMillis()
        if (now - file.lastModified() > 600_000L) {
            runCatching { file.setLastModified(now) }
        }
    }

    fun getCachedCaptionFrame(
        context: Context,
        text: String,
        styleJson: String,
        activeWordIdx: Int,
        maxW: Int = 760,
        maxH: Int = 240
    ): Bitmap? {
        val key = captionFrameKey(text, styleJson, activeWordIdx, maxW, maxH)
        capRamCache.get(key)?.let { return it }
        val file = File(cacheDir(context), "cap_$key.png")
        if (file.exists()) {
            val bmp = runCatching { BitmapFactory.decodeFile(file.absolutePath) }.getOrNull()
            if (bmp != null) {
                touchForLru(file)
                capRamCache.put(key, bmp)
                return bmp
            } else {
                // Quarantine corrupt cached PNG immediately instead of waiting for startup cleanup.
                runCatching { file.delete() }
            }
        }
        return null
    }

    fun renderCaptionFrame(
        context: Context,
        text: String,
        styleJson: String,
        activeWordIdx: Int,
        durationMs: Double,
        maxW: Int = 760,
        maxH: Int = 240,
        persistToDisk: Boolean = false,
        onComplete: (Bitmap?) -> Unit
    ) {
        val ctx = context.applicationContext
        appContext = ctx
        val key = captionFrameKey(text, styleJson, activeWordIdx, maxW, maxH)
        capRamCache.get(key)?.let {
            mainHandler.post { onComplete(it) }
            return
        }
        val diskFile = File(cacheDir(ctx), "cap_$key.png")
        if (diskFile.exists()) {
            val bmp = runCatching { BitmapFactory.decodeFile(diskFile.absolutePath) }.getOrNull()
            if (bmp != null) {
                touchForLru(diskFile)
                capRamCache.put(key, bmp)
                mainHandler.post { onComplete(bmp) }
                return
            } else {
                runCatching { diskFile.delete() }
            }
        }
        val list = inFlight.getOrPut(key) { mutableListOf() }
        synchronized(list) {
            list.add(onComplete)
            if (list.size > 1) return
        }
        val reqId = reqSeq.getAndIncrement()
        pendingCallbacks[reqId] = PendingMeta(key, if (persistToDisk) diskFile else null, kindTag = 2)
        mainHandler.post {
            ensureWebView(ctx)
            val job = PendingRender.CaptionFrame(reqId, key, text, styleJson, activeWordIdx, durationMs.coerceAtLeast(300.0), maxW, maxH)
            if (isReady) dispatchJs(job) else synchronized(pendingQueue) { pendingQueue.add(job) }
        }
    }

    /** Quantizes clip-local template time to 20 fps (50 ms) buckets for smooth playback & cache hits. */
    fun quantizeTemplateTime(timeSec: Double, durationSec: Double): Double {
        val clamped = timeSec.coerceIn(0.0, durationSec.coerceAtLeast(0.1))
        return kotlin.math.round(clamped * 20.0) / 20.0
    }

    private fun templateFrameKey(rawJson: String, controlsJson: String, qTime: Double, durationSec: Double, maxW: Int, maxH: Int): String {
        val qDur = kotlin.math.round(durationSec.coerceAtLeast(0.1) * 10.0) / 10.0
        val payload = "tpl-v2||%.2f||%.1f||%dx%d||%s||%s".format(java.util.Locale.US, qTime, qDur, maxW, maxH, controlsJson, rawJson)
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest(payload.toByteArray(Charsets.UTF_8)).take(16).joinToString("") { "%02x".format(it) }
    }

    fun clearTemplateFrameCache() {
        tplRamCache.evictAll()
    }

    fun clearAllRamCaches() {
        ramCache.evictAll()
        tplRamCache.evictAll()
        capRamCache.evictAll()
        kineticBatchCache.clear()
        kineticBeatCache.evictAll()
    }

    private fun kineticRequestKey(requestJson: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest("kin-batch-170||$requestJson".toByteArray(Charsets.UTF_8))
            .take(16).joinToString("") { "%02x".format(it) }
    }

    private fun kineticBeatCacheKey(rasterKey: String, outputWidthPx: Int, outputHeightPx: Int): String =
        "kbeat-170||$rasterKey||${outputWidthPx}x${outputHeightPx}"

    fun getCachedKineticBatch(requestJson: String): KineticChoreographyRuntime.BatchPlanEnvelope? =
        kineticBatchCache[kineticRequestKey(requestJson)]

    fun exportIntroPopTemplate(context: Context, completion: (String?) -> Unit) {
        val reqId = reqSeq.getAndIncrement()
        kineticTemplatePending[reqId] = completion
        ensureKineticWebView(context)
        val script = "window.exportClypraIntroPopTemplate && window.exportClypraIntroPopTemplate($reqId);"
        mainHandler.post {
            if (isKineticReady) kineticWebView?.evaluateJavascript(script, null)
            else synchronized(kineticQueue) { kineticQueue.add(reqId to script) }
        }
    }

    fun getCachedKineticBeat(rasterKey: String, outputWidthPx: Int, outputHeightPx: Int): Bitmap? =
        kineticBeatCache.get(kineticBeatCacheKey(rasterKey, outputWidthPx, outputHeightPx))

    fun solveKineticBatch(
        context: Context,
        requestJson: String,
        onComplete: (KineticChoreographyRuntime.BatchPlanEnvelope?) -> Unit
    ) {
        val ctx = context.applicationContext
        appContext = ctx
        val key = kineticRequestKey(requestJson)
        kineticBatchCache[key]?.let {
            mainHandler.post { onComplete(it) }
            return
        }
        val list = kineticBatchInFlight.getOrPut(key) { mutableListOf() }
        synchronized(list) {
            list.add(onComplete)
            if (list.size > 1) return
        }
        kineticBatchSolveCount += 1
        val reqId = reqSeq.getAndIncrement()
        kineticBatchPending[reqId] = key
        mainHandler.post {
            ensureKineticWebView(ctx)
            val script = "window.solveClypraKineticBatch && window.solveClypraKineticBatch($reqId, ${JSONObject.quote(requestJson)});"
            if (isKineticReady) {
                kineticWebView?.evaluateJavascript(script, null)
            } else {
                synchronized(kineticQueue) { kineticQueue.add(reqId to script) }
            }
        }
    }

    fun renderKineticBeat(
        context: Context,
        beatJson: String,
        rasterKey: String,
        outputWidthPx: Int,
        outputHeightPx: Int,
        onComplete: (Bitmap?) -> Unit
    ) {
        val ctx = context.applicationContext
        appContext = ctx
        val key = kineticBeatCacheKey(rasterKey, outputWidthPx, outputHeightPx)
        kineticBeatCache.get(key)?.let {
            mainHandler.post { onComplete(it) }
            return
        }
        val list = kineticBeatInFlight.getOrPut(key) { mutableListOf() }
        synchronized(list) {
            list.add(onComplete)
            if (list.size > 1) return
        }
        kineticBeatRasterCount += 1
        val reqId = reqSeq.getAndIncrement()
        kineticBeatPending[reqId] = key
        mainHandler.post {
            ensureKineticWebView(ctx)
            val script = "window.renderClypraKineticBeat && window.renderClypraKineticBeat($reqId, ${JSONObject.quote(beatJson)}, $outputWidthPx, $outputHeightPx);"
            if (isKineticReady) {
                kineticWebView?.evaluateJavascript(script, null)
            } else {
                synchronized(kineticQueue) { kineticQueue.add(reqId to script) }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureKineticWebView(ctx: Context) {
        if (kineticWebView != null) return
        val wv = WebView(ctx).apply {
            setBackgroundColor(android.graphics.Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.blockNetworkLoads = isOffline
            addJavascriptInterface(KineticJsBridge(), "ClypraKineticHost")
            webViewClient = object : android.webkit.WebViewClient() {
                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: android.webkit.RenderProcessGoneDetail?
                ): Boolean {
                    mainHandler.post {
                        isKineticReady = false
                        val stale = kineticWebView
                        kineticWebView = null
                        runCatching { stale?.destroy() }
                        synchronized(kineticQueue) { kineticQueue.clear() }
                        kineticBatchPending.clear()
                        kineticBeatPending.clear()
                        kineticBatchInFlight.keys.toList().forEach { k ->
                            kineticBatchInFlight.remove(k)?.let { cbs ->
                                synchronized(cbs) { cbs.forEach { it(null) } }
                            }
                        }
                        kineticBeatInFlight.keys.toList().forEach { k ->
                            kineticBeatInFlight.remove(k)?.let { cbs ->
                                synchronized(cbs) { cbs.forEach { it(null) } }
                            }
                        }
                    }
                    return true
                }
            }
            layout(0, 0, 1280, 720)
            loadUrl("file:///android_asset/text-effect-engine/kinetic-host.html")
        }
        kineticWebView = wv
    }

    private class KineticJsBridge {
        @JavascriptInterface
        fun onReady() {
            mainHandler.post {
                isKineticReady = true
                val toFlush = synchronized(kineticQueue) {
                    kineticQueue.toList().also { kineticQueue.clear() }
                }
                toFlush.forEach { (_, script) ->
                    kineticWebView?.evaluateJavascript(script, null)
                }
            }
        }

        @JavascriptInterface
        fun onBatchSolved(reqId: Int, payloadJson: String, error: String) {
            val key = kineticBatchPending.remove(reqId) ?: return
            val parsed = if (error.isEmpty() && payloadJson.isNotEmpty()) {
                KineticChoreographyRuntime.decodeBatchJson(payloadJson)?.also {
                    kineticBatchCache[key] = it
                }
            } else {
                android.util.Log.w("StudioTextFx", "Kinetic batch error req=$reqId: $error")
                null
            }
            val cbs = kineticBatchInFlight.remove(key) ?: return
            val copy = synchronized(cbs) { cbs.toList() }
            mainHandler.post { copy.forEach { it(parsed) } }
        }

        @JavascriptInterface
        fun onTemplateExported(reqId: Int, payloadJson: String, error: String) {
            val callback = kineticTemplatePending.remove(reqId) ?: return
            mainHandler.post { callback(payloadJson.takeIf { error.isEmpty() && it.isNotEmpty() }) }
        }

        @JavascriptInterface
        fun onBeatRendered(
            reqId: Int,
            dataUrl: String,
            width: Int,
            height: Int,
            padPx: Int,
            boxW: Int,
            boxH: Int,
            rasterKey: String,
            error: String
        ) {
            val key = kineticBeatPending.remove(reqId) ?: return
            val bmp = if (error.isEmpty() && dataUrl.startsWith("data:image/png;base64,")) {
                runCatching {
                    val bytes = Base64.decode(dataUrl.substringAfter("base64,"), Base64.DEFAULT)
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.also {
                        kineticBeatCache.put(key, it)
                    }
                }.getOrNull()
            } else {
                android.util.Log.w("StudioTextFx", "Kinetic beat error req=$reqId: $error")
                null
            }
            val cbs = kineticBeatInFlight.remove(key) ?: return
            val copy = synchronized(cbs) { cbs.toList() }
            mainHandler.post { copy.forEach { it(bmp) } }
        }
    }

    fun getCachedTemplateFrame(
        context: Context,
        rawJson: String,
        controlsJson: String,
        timeSec: Double,
        durationSec: Double,
        maxW: Int = 720,
        maxH: Int = 405
    ): Bitmap? {
        val qTime = quantizeTemplateTime(timeSec, durationSec)
        val key = templateFrameKey(rawJson, controlsJson, qTime, durationSec, maxW, maxH)
        tplRamCache.get(key)?.let { return it }
        val file = File(cacheDir(context), "tpl_$key.png")
        if (file.exists()) {
            val bmp = runCatching { BitmapFactory.decodeFile(file.absolutePath) }.getOrNull()
            if (bmp != null) {
                touchForLru(file)
                tplRamCache.put(key, bmp)
                return bmp
            } else {
                runCatching { file.delete() }
            }
        }
        return null
    }

    fun renderTemplateFrame(
        context: Context,
        rawJson: String,
        controlsJson: String,
        timeSec: Double,
        durationSec: Double,
        maxW: Int = 720,
        maxH: Int = 405,
        persistToDisk: Boolean = false,
        onComplete: (Bitmap?) -> Unit
    ) {
        val ctx = context.applicationContext
        appContext = ctx
        val qTime = quantizeTemplateTime(timeSec, durationSec)
        val key = templateFrameKey(rawJson, controlsJson, qTime, durationSec, maxW, maxH)

        tplRamCache.get(key)?.let {
            mainHandler.post { onComplete(it) }
            return
        }
        val diskFile = File(cacheDir(ctx), "tpl_$key.png")
        if (diskFile.exists()) {
            val bmp = runCatching { BitmapFactory.decodeFile(diskFile.absolutePath) }.getOrNull()
            if (bmp != null) {
                touchForLru(diskFile)
                tplRamCache.put(key, bmp)
                mainHandler.post { onComplete(bmp) }
                return
            } else {
                runCatching { diskFile.delete() }
            }
        }

        val list = inFlight.getOrPut(key) { mutableListOf() }
        synchronized(list) {
            list.add(onComplete)
            if (list.size > 1) return
        }

        val reqId = reqSeq.getAndIncrement()
        pendingCallbacks[reqId] = PendingMeta(key, if (persistToDisk) diskFile else null, kindTag = 1)

        mainHandler.post {
            ensureWebView(ctx)
            val job = PendingRender.TemplateFrame(reqId, key, rawJson, controlsJson, qTime, durationSec.coerceAtLeast(0.5), maxW, maxH)
            if (isReady) dispatchJs(job) else synchronized(pendingQueue) { pendingQueue.add(job) }
        }
    }

    /** Warms upcoming template frames ahead of playhead for jitter-free animated playback. */
    fun prefetchTemplateFrames(
        context: Context,
        rawJson: String,
        controlsJson: String,
        fromTime: Double,
        durationSec: Double,
        stepSec: Double = 0.05,
        count: Int = 5,
        maxW: Int = 720,
        maxH: Int = 405
    ) {
        val dur = durationSec.coerceAtLeast(0.5)
        for (i in 1..count.coerceAtLeast(1)) {
            val t = fromTime + i * stepSec
            if (t > dur) break
            if (getCachedTemplateFrame(context, rawJson, controlsJson, t, dur, maxW, maxH) != null) continue
            if (inFlight.size >= 8) break
            renderTemplateFrame(context, rawJson, controlsJson, t, dur, maxW, maxH, persistToDisk = false) {}
        }
    }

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
                touchForLru(file)
                ramCache.put(key, bmp)
                return bmp
            } else {
                runCatching { file.delete() }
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
        pendingCallbacks[reqId] = PendingMeta(key, diskFile, kindTag = 0)

        mainHandler.post {
            ensureWebView(ctx)
            val job = PendingRender.Effect(reqId, key, rawJson, text, width, height)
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
            settings.blockNetworkLoads = isOffline
            addJavascriptInterface(JsBridge(), "ClypraHost")
            webViewClient = object : android.webkit.WebViewClient() {
                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: android.webkit.RenderProcessGoneDetail?
                ): Boolean {
                    // Recover cleanly from OS renderer kill under video memory pressure.
                    mainHandler.post {
                        isReady = false
                        val stale = webView
                        webView = null
                        runCatching { stale?.destroy() }
                        synchronized(pendingQueue) { pendingQueue.clear() }
                        pendingCallbacks.clear()
                        val keys = inFlight.keys.toList()
                        for (k in keys) {
                            val cbs = inFlight.remove(k) ?: continue
                            synchronized(cbs) { cbs.forEach { it(null) } }
                        }
                    }
                    return true
                }
            }
            layout(0, 0, 1280, 720)
            loadUrl("file:///android_asset/text-effect-engine/engine-host.html")
        }
        webView = wv
    }

    private fun dispatchJs(job: PendingRender) {
        val wv = webView ?: return
        val script = when (job) {
            is PendingRender.Effect -> {
                val qJson = JSONObject.quote(job.rawJson)
                val qText = JSONObject.quote(job.text)
                "window.renderClypraEffect && window.renderClypraEffect(${job.reqId}, $qJson, $qText, ${job.width}, ${job.height});"
            }
            is PendingRender.TemplateFrame -> {
                val qJson = JSONObject.quote(job.rawJson)
                val qCtrl = JSONObject.quote(job.controlsJson)
                String.format(
                    java.util.Locale.US,
                    "window.renderClypraTemplateFrame && window.renderClypraTemplateFrame(%d, %s, %s, %.4f, %.4f, %d, %d);",
                    job.reqId, qJson, qCtrl, job.timeSec, job.clipDurationSec, job.maxW, job.maxH
                )
            }
            is PendingRender.CaptionFrame -> {
                val qText = JSONObject.quote(job.text)
                val qStyle = JSONObject.quote(job.styleJson)
                String.format(
                    java.util.Locale.US,
                    "window.renderClypraCaptionFrame && window.renderClypraCaptionFrame(%d, %s, %s, %d, %.1f, %d, %d);",
                    job.reqId, qText, qStyle, job.activeWordIdx, job.durationMs, job.maxW, job.maxH
                )
            }
        }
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
            val bmp: Bitmap? = if (error.isEmpty() && dataUrl.startsWith("data:image/png;base64,")) {
                runCatching {
                    val b64 = dataUrl.substringAfter("base64,")
                    val bytes = Base64.decode(b64, Base64.DEFAULT)
                    val diskFile = meta.diskFile
                    if (diskFile != null) {
                        val tmp = File(diskFile.parentFile, "${diskFile.name}.tmp")
                        tmp.writeBytes(bytes)
                        tmp.renameTo(diskFile)
                    }
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.also {
                        when (meta.kindTag) {
                            2 -> capRamCache.put(meta.key, it)
                            1 -> tplRamCache.put(meta.key, it)
                            else -> ramCache.put(meta.key, it)
                        }
                    }
                }.getOrNull()
            } else {
                android.util.Log.w("StudioTextFx", "Render error req=$reqId: $error")
                null
            }

            val callbacks = inFlight.remove(meta.key) ?: return
            val copy = synchronized(callbacks) { callbacks.toList() }
            mainHandler.post {
                copy.forEach { it(bmp) }
            }
        }
    }
}

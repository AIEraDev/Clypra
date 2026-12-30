package com.clypra.mobile.prototype.engine

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.*
import android.opengl.*
import android.os.Handler
import android.os.Looper
import android.view.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.setValue
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Project
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Hardware-accelerated mobile Proxy Manager (desktop `qos/proxy_manager.rs` parity).
 *
 * Transcodes heavy source videos (>= 50 MB, >= 1280px, or MKV) to lightweight 540p H.264
 * short-GOP (`I-frame = 1s`) `.mp4` proxies under `files/proxies/<hash>.mp4` on a background
 * thread using Android's native `MediaCodec` + EGL surface-to-surface pipeline.
 *
 * Invariant: Export ALWAYS reads the original source path; proxies are strictly preview-only.
 */
object ProxyManager {
    private const val MAX_PROXY_LONG_EDGE = 960
    private const val PROXY_BITRATE = 1_200_000 // ~1.2 Mbps crisp 540p editing proxy
    private const val HEAVY_FILE_BYTES = 50L * 1024L * 1024L

    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "clypra-proxy-transcoder").apply {
            isDaemon = true
            priority = Thread.NORM_PRIORITY - 1
        }
    }
    private val engine by lazy { ClypraEngine() }
    private val inFlight = ConcurrentHashMap.newKeySet<String>()
    private val failed = ConcurrentHashMap.newKeySet<String>()

    /** Observable bump incremented whenever a proxy completes or is cleared. */
    var revision by mutableIntStateOf(0)
        private set

    /** Active transcode progress map: originalPath -> 0..100%. */
    val activeProgress = mutableStateMapOf<String, Int>()

    @Volatile private var appContext: Context? = null

    fun init(context: Context) {
        appContext = context.applicationContext
    }

    private fun proxyDir(context: Context): File =
        File(context.filesDir, "proxies").apply { mkdirs() }

    private fun hashKey(path: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        val f = File(path)
        val sig = "$path|${if (f.exists()) f.length() else 0L}|${if (f.exists()) f.lastModified() else 0L}"
        return md.digest(sig.toByteArray(Charsets.UTF_8)).take(8).joinToString("") { "%02x".format(it) }
    }

    fun proxyFileFor(context: Context, originalPath: String): File =
        File(proxyDir(context), "${hashKey(originalPath)}.mp4")

    fun shouldProxy(originalPath: String): Boolean {
        if (!originalPath.startsWith("/")) return false
        val f = File(originalPath)
        if (!f.exists()) return false
        if (f.extension.equals("mkv", ignoreCase = true)) return true
        if (f.length() >= HEAVY_FILE_BYTES) return true
        return false
    }

    /** Returns ready proxy path if [proxyEnabled] and proxy exists on disk; otherwise [originalPath]. */
    fun resolvePlaybackPath(originalPath: String, proxyEnabled: Boolean): String {
        if (!proxyEnabled || !originalPath.startsWith("/")) return originalPath
        val ctx = appContext ?: return originalPath
        val pf = proxyFileFor(ctx, originalPath)
        return if (pf.exists() && pf.length() > 8192L) pf.absolutePath else originalPath
    }

    fun isProxyActiveForProject(project: Project, proxyEnabled: Boolean): Boolean {
        if (!proxyEnabled) return false
        val ctx = appContext ?: return false
        return project.clips.any { c ->
            c.kind == ClipKind.VIDEO && c.mediaAssetId?.let { p ->
                val pf = proxyFileFor(ctx, p)
                pf.exists() && pf.length() > 8192L
            } == true
        }
    }

    fun totalProxyBytes(context: Context): Long =
        proxyDir(context).listFiles()?.sumOf { if (it.isFile) it.length() else 0L } ?: 0L

    fun clearAll(context: Context) {
        failed.clear()
        proxyDir(context).listFiles()?.forEach { runCatching { it.delete() } }
        revision++
    }

    fun ensureProxiesForProject(context: Context, project: Project, proxyEnabled: Boolean) {
        val ctx = context.applicationContext
        appContext = ctx
        if (!proxyEnabled) return
        project.clips
            .filter { it.kind == ClipKind.VIDEO }
            .mapNotNull { it.mediaAssetId }
            .distinct()
            .filter { shouldProxy(it) }
            .forEach { src -> enqueueProxy(ctx, src) }
    }

    fun enqueueProxy(context: Context, originalPath: String) {
        val ctx = context.applicationContext
        appContext = ctx
        if (!originalPath.startsWith("/") || failed.contains(originalPath)) return
        val dest = proxyFileFor(ctx, originalPath)
        if (dest.exists() && dest.length() > 8192L) return
        if (!inFlight.add(originalPath)) return

        activeProgress[originalPath] = 0
        executor.execute {
            val startedMs = System.nanoTime()
            val srcBytes = File(originalPath).length()
            val tmp = File(dest.parentFile, "${dest.name}.tmp")
            engine.devLog(
                "proxy", "info", "proxy_started",
                String.format(Locale.US, "{\"src_mb\":%.1f}", srcBytes / 1_048_576.0)
            )
            val ok = runCatching {
                transcodeVideoProxy(originalPath, tmp) { pct ->
                    val clamped = pct.coerceIn(0, 99)
                    mainHandler.post { activeProgress[originalPath] = clamped }
                }
            }.getOrElse { err ->
                engine.devLog(
                    "proxy", "warn", "proxy_failed",
                    """{"reason":"${err.message.orEmpty().replace("\"", "'").take(140)}"}"""
                )
                false
            }

            if (ok && tmp.exists() && tmp.length() > 8192L) {
                if (dest.exists()) dest.delete()
                tmp.renameTo(dest)
                val ms = (System.nanoTime() - startedMs) / 1_000_000.0
                engine.devLog(
                    "proxy", "info", "proxy_completed",
                    String.format(
                        Locale.US,
                        "{\"src_mb\":%.1f,\"dst_mb\":%.1f,\"ms\":%.0f}",
                        srcBytes / 1_048_576.0, dest.length() / 1_048_576.0, ms
                    )
                )
                inFlight.remove(originalPath)
                mainHandler.post {
                    activeProgress.remove(originalPath)
                    revision++
                }
            } else {
                runCatching { tmp.delete() }
                failed.add(originalPath)
                inFlight.remove(originalPath)
                mainHandler.post {
                    activeProgress.remove(originalPath)
                }
            }
        }
    }

    /**
     * Hardware surface-to-surface H.264 proxy transcode (<= 960px long edge, 1s GOP).
     * Audio tracks are ignored in the proxy because `AudioPlaybackEngine` reads directly
     * from the original source file via FFmpeg.
     */
    private fun transcodeVideoProxy(srcPath: String, dstFile: File, onProgress: (Int) -> Unit): Boolean {
        val extractor = MediaExtractor()
        var decoder: MediaCodec? = null
        var encoder: MediaCodec? = null
        var muxer: MediaMuxer? = null
        var inputSurface: CodecInputSurface? = null
        var outputSurface: CodecOutputSurface? = null
        var muxerStarted = false

        try {
            extractor.setDataSource(srcPath)
            var videoTrack = -1
            var inFormat: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val fmt = extractor.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME) ?: continue
                if (mime.startsWith("video/")) {
                    videoTrack = i
                    inFormat = fmt
                    break
                }
            }
            if (videoTrack < 0 || inFormat == null) return false
            extractor.selectTrack(videoTrack)

            val mime = inFormat.getString(MediaFormat.KEY_MIME) ?: return false
            val srcW = inFormat.getInteger(MediaFormat.KEY_WIDTH).coerceAtLeast(16)
            val srcH = inFormat.getInteger(MediaFormat.KEY_HEIGHT).coerceAtLeast(16)
            val rotation = if (inFormat.containsKey(MediaFormat.KEY_ROTATION)) inFormat.getInteger(MediaFormat.KEY_ROTATION) else 0
            val durationUs = if (inFormat.containsKey(MediaFormat.KEY_DURATION)) inFormat.getLong(MediaFormat.KEY_DURATION) else 0L
            val fps = if (inFormat.containsKey(MediaFormat.KEY_FRAME_RATE)) inFormat.getInteger(MediaFormat.KEY_FRAME_RATE).coerceIn(15, 30) else 30

            val longEdge = maxOf(srcW, srcH)
            val scale = if (longEdge > MAX_PROXY_LONG_EDGE) MAX_PROXY_LONG_EDGE.toFloat() / longEdge else 1f
            val outW = ((srcW * scale).toInt().coerceAtLeast(16)) and 1.inv()
            val outH = ((srcH * scale).toInt().coerceAtLeast(16)) and 1.inv()

            val encFormat = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, outW, outH).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                setInteger(MediaFormat.KEY_BIT_RATE, PROXY_BITRATE)
                setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR)
                setInteger(MediaFormat.KEY_FRAME_RATE, fps)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1) // 1s keyframes = instant scrubbing
            }

            encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
            encoder.configure(encFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            inputSurface = CodecInputSurface(encoder.createInputSurface())
            encoder.start()
            inputSurface.makeCurrent()

            outputSurface = CodecOutputSurface()
            decoder = MediaCodec.createDecoderByType(mime)
            decoder.configure(inFormat, outputSurface.surface, null, 0)
            decoder.start()

            muxer = MediaMuxer(dstFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            if (rotation != 0) muxer.setOrientationHint(rotation)

            val decInfo = MediaCodec.BufferInfo()
            val encInfo = MediaCodec.BufferInfo()
            var outTrack = -1
            var inputDone = false
            var decodeDone = false
            var encodeDone = false
            var lastPct = -1

            while (!encodeDone) {
                if (!inputDone) {
                    val inIdx = decoder.dequeueInputBuffer(10_000)
                    if (inIdx >= 0) {
                        val buf = decoder.getInputBuffer(inIdx)!!
                        val size = extractor.readSampleData(buf, 0)
                        if (size < 0) {
                            decoder.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            val pts = extractor.sampleTime
                            decoder.queueInputBuffer(inIdx, 0, size, pts, 0)
                            extractor.advance()
                            if (durationUs > 0) {
                                val pct = ((pts * 100L) / durationUs).toInt().coerceIn(0, 99)
                                if (pct != lastPct && pct % 2 == 0) {
                                    lastPct = pct
                                    onProgress(pct)
                                }
                            }
                        }
                    }
                }

                // Drain encoder
                while (true) {
                    val encIdx = encoder.dequeueOutputBuffer(encInfo, 0)
                    if (encIdx == MediaCodec.INFO_TRY_AGAIN_LATER) break
                    if (encIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        if (!muxerStarted) {
                            outTrack = muxer.addTrack(encoder.outputFormat)
                            muxer.start()
                            muxerStarted = true
                        }
                    } else if (encIdx >= 0) {
                        val outBuf = encoder.getOutputBuffer(encIdx)!!
                        if ((encInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                            encInfo.size = 0
                        }
                        if (encInfo.size > 0 && muxerStarted) {
                            outBuf.position(encInfo.offset)
                            outBuf.limit(encInfo.offset + encInfo.size)
                            muxer.writeSampleData(outTrack, outBuf, encInfo)
                        }
                        encoder.releaseOutputBuffer(encIdx, false)
                        if ((encInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            encodeDone = true
                            break
                        }
                    }
                }

                if (!decodeDone) {
                    val decIdx = decoder.dequeueOutputBuffer(decInfo, 10_000)
                    if (decIdx >= 0) {
                        val doRender = decInfo.size != 0
                        decoder.releaseOutputBuffer(decIdx, doRender)
                        if (doRender) {
                            outputSurface.awaitNewImage()
                            outputSurface.drawImage()
                            inputSurface.setPresentationTime(decInfo.presentationTimeUs * 1000L)
                            inputSurface.swapBuffers()
                        }
                        if ((decInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            encoder.signalEndOfInputStream()
                            decodeDone = true
                        }
                    }
                }
            }
            return muxerStarted
        } finally {
            runCatching { decoder?.stop(); decoder?.release() }
            runCatching { outputSurface?.release() }
            runCatching { encoder?.stop(); encoder?.release() }
            runCatching { inputSurface?.release() }
            runCatching { if (muxerStarted) muxer?.stop() }
            runCatching { muxer?.release() }
            runCatching { extractor.release() }
        }
    }

    private class CodecInputSurface(private var surface: Surface?) {
        private var eglDisplay = EGL14.EGL_NO_DISPLAY
        private var eglContext = EGL14.EGL_NO_CONTEXT
        private var eglSurface = EGL14.EGL_NO_SURFACE

        init {
            eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
            val version = IntArray(2)
            EGL14.eglInitialize(eglDisplay, version, 0, version, 1)
            val attribList = intArrayOf(
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
                EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                0x3142, 1, EGL14.EGL_NONE
            )
            val configs = arrayOfNulls<EGLConfig>(1)
            val numConfigs = IntArray(1)
            EGL14.eglChooseConfig(eglDisplay, attribList, 0, configs, 0, 1, numConfigs, 0)
            eglContext = EGL14.eglCreateContext(eglDisplay, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
            eglSurface = EGL14.eglCreateWindowSurface(eglDisplay, configs[0], surface, intArrayOf(EGL14.EGL_NONE), 0)
        }

        fun makeCurrent() {
            EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)
        }

        fun setPresentationTime(nsecs: Long) {
            EGLExt.eglPresentationTimeANDROID(eglDisplay, eglSurface, nsecs)
        }

        fun swapBuffers() {
            EGL14.eglSwapBuffers(eglDisplay, eglSurface)
        }

        fun release() {
            if (eglDisplay !== EGL14.EGL_NO_DISPLAY) {
                EGL14.eglMakeCurrent(eglDisplay, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
                EGL14.eglDestroySurface(eglDisplay, eglSurface)
                EGL14.eglDestroyContext(eglDisplay, eglContext)
                EGL14.eglReleaseThread()
                EGL14.eglTerminate(eglDisplay)
            }
            surface?.release()
            surface = null
            eglDisplay = EGL14.EGL_NO_DISPLAY
            eglContext = EGL14.EGL_NO_CONTEXT
            eglSurface = EGL14.EGL_NO_SURFACE
        }
    }

    private class CodecOutputSurface : SurfaceTexture.OnFrameAvailableListener {
        private val frameSync = Object()
        private val frameAvailable = AtomicBoolean(false)
        private val texId: Int
        private val st: SurfaceTexture
        val surface: Surface
        private val program: Int
        private val muSTMatrixHandle: Int
        private val maPositionHandle: Int
        private val maTextureHandle: Int
        private val stMatrix = FloatArray(16)
        private val quadBuf: FloatBuffer = ByteBuffer.allocateDirect(QUAD.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
            put(QUAD); position(0)
        }

        init {
            val textures = IntArray(1)
            GLES20.glGenTextures(1, textures, 0)
            texId = textures[0]
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texId)
            GLES20.glTexParameterf(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR.toFloat())
            GLES20.glTexParameterf(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR.toFloat())
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)

            val vs = compileShader(GLES20.GL_VERTEX_SHADER, VERTEX_SHADER)
            val fs = compileShader(GLES20.GL_FRAGMENT_SHADER, FRAGMENT_SHADER)
            program = GLES20.glCreateProgram().also {
                GLES20.glAttachShader(it, vs)
                GLES20.glAttachShader(it, fs)
                GLES20.glLinkProgram(it)
            }
            maPositionHandle = GLES20.glGetAttribLocation(program, "aPosition")
            maTextureHandle = GLES20.glGetAttribLocation(program, "aTextureCoord")
            muSTMatrixHandle = GLES20.glGetUniformLocation(program, "uSTMatrix")

            st = SurfaceTexture(texId).apply { setOnFrameAvailableListener(this@CodecOutputSurface) }
            surface = Surface(st)
        }

        override fun onFrameAvailable(surfaceTexture: SurfaceTexture) {
            synchronized(frameSync) {
                frameAvailable.set(true)
                frameSync.notifyAll()
            }
        }

        fun awaitNewImage() {
            synchronized(frameSync) {
                if (!frameAvailable.get()) {
                    runCatching { frameSync.wait(2500L) }
                }
                frameAvailable.set(false)
            }
            st.updateTexImage()
            st.getTransformMatrix(stMatrix)
        }

        fun drawImage() {
            GLES20.glUseProgram(program)
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texId)
            quadBuf.position(0)
            GLES20.glVertexAttribPointer(maPositionHandle, 3, GLES20.GL_FLOAT, false, 20, quadBuf)
            GLES20.glEnableVertexAttribArray(maPositionHandle)
            quadBuf.position(3)
            GLES20.glVertexAttribPointer(maTextureHandle, 2, GLES20.GL_FLOAT, false, 20, quadBuf)
            GLES20.glEnableVertexAttribArray(maTextureHandle)
            GLES20.glUniformMatrix4fv(muSTMatrixHandle, 1, false, stMatrix, 0)
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        }

        fun release() {
            runCatching { surface.release() }
            runCatching { st.release() }
            runCatching { GLES20.glDeleteProgram(program) }
            runCatching { GLES20.glDeleteTextures(1, intArrayOf(texId), 0) }
        }

        private fun compileShader(type: Int, src: String): Int =
            GLES20.glCreateShader(type).also {
                GLES20.glShaderSource(it, src)
                GLES20.glCompileShader(it)
            }

        companion object {
            private val QUAD = floatArrayOf(
                -1f, -1f, 0f, 0f, 0f,
                1f, -1f, 0f, 1f, 0f,
                -1f, 1f, 0f, 0f, 1f,
                1f, 1f, 0f, 1f, 1f
            )
            private const val VERTEX_SHADER = """
                attribute vec4 aPosition;
                attribute vec4 aTextureCoord;
                uniform mat4 uSTMatrix;
                varying vec2 vTextureCoord;
                void main() {
                    gl_Position = aPosition;
                    vTextureCoord = (uSTMatrix * aTextureCoord).xy;
                }
            """
            private const val FRAGMENT_SHADER = """
                #extension GL_OES_EGL_image_external : require
                precision mediump float;
                varying vec2 vTextureCoord;
                uniform samplerExternalOES sTexture;
                void main() {
                    gl_FragColor = texture2D(sTexture, vTextureCoord);
                }
            """
        }
    }
}

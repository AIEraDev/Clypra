package com.clypra.mobile.app

import android.view.Surface

/**
 * Direct JNI binding matching exported symbols in mobile/android-app/jni/clypra_android_jni.c
 * (Java_com_clypra_mobile_app_ClypraEngine_*).
 */
class ClypraEngine {
    val isLoaded: Boolean = try {
        System.loadLibrary("clypra_engine_ffi")
        System.loadLibrary("clypra_android_jni")
        true
    } catch (_: UnsatisfiedLinkError) {
        false
    }

    private external fun nativeApiVersion(): Int
    private external fun nativeCreate(configJson: String?): Long
    private external fun nativeDestroy(handle: Long)
    private external fun nativeAttachSurface(handle: Long, surface: Surface, width: Int, height: Int): String
    private external fun nativeResizeSurface(handle: Long, width: Int, height: Int): String
    private external fun nativeSurfaceLost(handle: Long): String
    private external fun nativeLoadScene(handle: Long, sceneJson: String): String
    private external fun nativeRenderToSurface(handle: Long): String
    private external fun nativeSuspend(handle: Long): String
    private external fun nativeResume(handle: Long): String
    private external fun nativeTelemetryJson(handle: Long): String
    private external fun nativeExtractThumbnailRgba(videoPath: String, timeSecs: Double, maxHeight: Int): ByteArray?
    private external fun nativeDevLogInit(rootDir: String): Int
    private external fun nativeDevLogWrite(cat: String, lvl: String, msg: String, fieldsJson: String)
    private external fun nativeDecodeAudioF32(
        mediaPath: String,
        startSecs: Double,
        durationSecs: Double,
        sampleRate: Int,
        channels: Int
    ): FloatArray?
    private external fun nativeTranscribeJson(
        modelPath: String,
        mediaPath: String,
        startSecs: Double,
        durationSecs: Double,
        language: String?
    ): String?
    private external fun nativeCancelTranscribe()
    private external fun nativeLoadLutRgba8(lutKey: String): ByteArray?

    private var handle: Long = 0L

    fun apiVersion(): Int = if (isLoaded) nativeApiVersion() else -1

    fun create(): Boolean {
        if (!isLoaded) return false
        if (handle == 0L) handle = nativeCreate(null)
        return handle != 0L
    }

    fun attachSurface(surface: Surface, width: Int, height: Int): String =
        if (!isLoaded || handle == 0L) "ERR: unavailable" else nativeAttachSurface(handle, surface, width, height)

    fun resizeSurface(width: Int, height: Int): String =
        if (!isLoaded || handle == 0L) "ERR: unavailable" else nativeResizeSurface(handle, width, height)

    fun surfaceLost(): String =
        if (!isLoaded || handle == 0L) "ERR: unavailable" else nativeSurfaceLost(handle)

    fun loadScene(sceneJson: String): String =
        if (!isLoaded || handle == 0L) "ERR: unavailable" else nativeLoadScene(handle, sceneJson)

    fun renderToSurface(): String =
        if (!isLoaded || handle == 0L) "ERR: unavailable" else nativeRenderToSurface(handle)

    fun suspend(): String =
        if (!isLoaded || handle == 0L) "ERR: unavailable" else nativeSuspend(handle)

    fun resume(): String =
        if (!isLoaded || handle == 0L) "ERR: unavailable" else nativeResume(handle)

    fun telemetryJson(): String =
        if (!isLoaded || handle == 0L) "{}" else nativeTelemetryJson(handle)

    fun extractThumbnailRgba(videoPath: String, timeSecs: Double, maxHeight: Int = 96): Triple<Int, Int, ByteArray>? {
        if (!isLoaded) return null
        val raw = nativeExtractThumbnailRgba(videoPath, timeSecs, maxHeight) ?: return null
        if (raw.size <= 8) return null
        val w = (raw[0].toInt() and 0xFF) or
            ((raw[1].toInt() and 0xFF) shl 8) or
            ((raw[2].toInt() and 0xFF) shl 16) or
            ((raw[3].toInt() and 0xFF) shl 24)
        val h = (raw[4].toInt() and 0xFF) or
            ((raw[5].toInt() and 0xFF) shl 8) or
            ((raw[6].toInt() and 0xFF) shl 16) or
            ((raw[7].toInt() and 0xFF) shl 24)
        if (w <= 0 || h <= 0 || raw.size < 8 + w * h * 4) return null
        return Triple(w, h, raw.copyOfRange(8, 8 + w * h * 4))
    }

    fun initDevLog(rootDir: String): Boolean = if (isLoaded) nativeDevLogInit(rootDir) == 0 else false

    fun devLog(cat: String, lvl: String, msg: String, fieldsJson: String = "{}") {
        if (isLoaded) nativeDevLogWrite(cat, lvl, msg, fieldsJson)
    }

    fun decodeAudioF32(
        mediaPath: String,
        startSecs: Double,
        durationSecs: Double,
        sampleRate: Int = 48_000,
        channels: Int = 2
    ): FloatArray? {
        if (!isLoaded) return null
        return nativeDecodeAudioF32(mediaPath, startSecs, durationSecs, sampleRate, channels)
    }

    /**
     * Runs on-device Whisper transcription via the shared Rust engine.
     * Returns JSON array `[{"startSec":...,"endSec":...,"text":"..."}]` or an error message string.
     */
    fun transcribeJson(
        modelPath: String,
        mediaPath: String,
        startSecs: Double,
        durationSecs: Double,
        language: String? = null
    ): String? {
        if (!isLoaded) return null
        return nativeTranscribeJson(modelPath, mediaPath, startSecs, durationSecs, language)
    }

    fun cancelTranscribe() {
        if (isLoaded) nativeCancelTranscribe()
    }

    /**
     * Resolves a `"builtin:<id>"` preset or `.cube` file path via Rust `ParsedLut3D`.
     * Returns `(size, rgba8Bytes)` where `rgba8Bytes.size == size * size * size * 4`.
     */
    fun loadLutRgba8(lutKey: String): Pair<Int, ByteArray>? {
        if (!isLoaded || lutKey.isBlank()) return null
        val packed = nativeLoadLutRgba8(lutKey) ?: return null
        if (packed.size < 8) return null
        val size = (packed[0].toInt() and 0xFF) or
            ((packed[1].toInt() and 0xFF) shl 8) or
            ((packed[2].toInt() and 0xFF) shl 16) or
            ((packed[3].toInt() and 0xFF) shl 24)
        if (size < 2 || packed.size != 4 + size * size * size * 4) return null
        return size to packed.copyOfRange(4, packed.size)
    }

    fun destroy() {
        if (isLoaded && handle != 0L) {
            nativeDestroy(handle)
            handle = 0L
        }
    }
}

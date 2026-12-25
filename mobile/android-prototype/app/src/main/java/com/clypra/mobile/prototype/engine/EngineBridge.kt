package com.clypra.mobile.prototype.engine

import android.view.Surface

/**
 * Kotlin bridge to mobile/crates/clypra-engine-ffi via clypra_android_jni.
 * Gracefully degrades to dummy-data preview when native .so libs are not bundled.
 */
class ClypraEngineBridge {
    val isNativeAvailable: Boolean = try {
        System.loadLibrary("clypra_engine_ffi")
        System.loadLibrary("clypra_android_jni")
        true
    } catch (_: UnsatisfiedLinkError) {
        false
    }

    private var handle: Long = 0L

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

    fun create(): Boolean {
        if (!isNativeAvailable) return false
        if (handle == 0L) handle = nativeCreate(null)
        return handle != 0L
    }

    fun attachSurface(surface: Surface, width: Int, height: Int): String =
        if (!isNativeAvailable || handle == 0L) "FALLBACK: dummy preview" else nativeAttachSurface(handle, surface, width, height)

    fun resizeSurface(width: Int, height: Int): String =
        if (!isNativeAvailable || handle == 0L) "FALLBACK" else nativeResizeSurface(handle, width, height)

    fun loadAndRender(sceneJson: String): String {
        if (!isNativeAvailable || handle == 0L) return "FALLBACK: dummy preview"
        val load = nativeLoadScene(handle, sceneJson)
        if (load != "OK") return load
        return nativeRenderToSurface(handle)
    }

    fun suspendEngine(): String =
        if (!isNativeAvailable || handle == 0L) "FALLBACK" else nativeSuspend(handle)

    fun resumeEngine(): String =
        if (!isNativeAvailable || handle == 0L) "FALLBACK" else nativeResume(handle)

    fun destroy() {
        if (isNativeAvailable && handle != 0L) {
            nativeDestroy(handle)
            handle = 0L
        }
    }
}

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

    fun destroy() {
        if (isLoaded && handle != 0L) {
            nativeDestroy(handle)
            handle = 0L
        }
    }
}

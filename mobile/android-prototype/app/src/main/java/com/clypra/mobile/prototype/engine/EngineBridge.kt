package com.clypra.mobile.prototype.engine

import android.view.Surface
import com.clypra.mobile.app.ClypraEngine

/**
 * Facade delegating to com.clypra.mobile.app.ClypraEngine (matching real clypra_android_jni.so symbols).
 * Gracefully degrades to dummy-data preview if native libraries are absent.
 */
class ClypraEngineBridge {
    private val native = ClypraEngine()

    val isNativeAvailable: Boolean
        get() = native.isLoaded

    fun create(): Boolean = native.create()

    fun attachSurface(surface: Surface, width: Int, height: Int): String =
        if (!native.isLoaded) "FALLBACK: dummy preview" else native.attachSurface(surface, width, height)

    fun resizeSurface(width: Int, height: Int): String =
        if (!native.isLoaded) "FALLBACK" else native.resizeSurface(width, height)

    fun loadAndRender(sceneJson: String): String {
        if (!native.isLoaded) return "FALLBACK: dummy preview"
        val load = native.loadScene(sceneJson)
        if (load != "OK") return load
        return native.renderToSurface()
    }

    fun suspendEngine(): String = if (!native.isLoaded) "FALLBACK" else native.suspend()
    fun resumeEngine(): String = if (!native.isLoaded) "FALLBACK" else native.resume()
    fun telemetryJson(): String = native.telemetryJson()
    fun destroy() = native.destroy()
}

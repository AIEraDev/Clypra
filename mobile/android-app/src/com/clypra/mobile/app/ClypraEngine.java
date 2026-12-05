package com.clypra.mobile.app;

import android.view.Surface;

public final class ClypraEngine {
    static {
        System.loadLibrary("clypra_engine_ffi");
        System.loadLibrary("clypra_android_jni");
    }

    private long handle = 0L;

    private native int nativeApiVersion();
    private native long nativeCreate(String configJson);
    private native void nativeDestroy(long handle);
    private native String nativeAttachSurface(long handle, Surface surface, int width, int height);
    private native String nativeResizeSurface(long handle, int width, int height);
    private native String nativeSurfaceLost(long handle);
    private native String nativeLoadScene(long handle, String sceneJson);
    private native String nativeRenderToSurface(long handle);
    private native String nativeSuspend(long handle);
    private native String nativeResume(long handle);
    private native String nativeTelemetryJson(long handle);

    public int apiVersion() {
        return nativeApiVersion();
    }

    public boolean create() {
        if (handle == 0L) {
            handle = nativeCreate(null);
        }
        return handle != 0L;
    }

    public void destroy() {
        if (handle != 0L) {
            nativeDestroy(handle);
            handle = 0L;
        }
    }

    public String attachSurface(Surface surface, int width, int height) {
        return handle == 0L ? "ERR: not created" : nativeAttachSurface(handle, surface, width, height);
    }

    public String resizeSurface(int width, int height) {
        return handle == 0L ? "ERR: not created" : nativeResizeSurface(handle, width, height);
    }

    public String surfaceLost() {
        return handle == 0L ? "ERR: not created" : nativeSurfaceLost(handle);
    }

    public String loadScene(String sceneJson) {
        return handle == 0L ? "ERR: not created" : nativeLoadScene(handle, sceneJson);
    }

    public String renderToSurface() {
        return handle == 0L ? "ERR: not created" : nativeRenderToSurface(handle);
    }

    public String suspend() {
        return handle == 0L ? "ERR: not created" : nativeSuspend(handle);
    }

    public String resume() {
        return handle == 0L ? "ERR: not created" : nativeResume(handle);
    }

    public String telemetryJson() {
        return handle == 0L ? "{}" : nativeTelemetryJson(handle);
    }
}

#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <android/native_window.h>
#include <android/native_window_jni.h>
#include "clypra_engine.h"

static ANativeWindow *g_window = NULL;

static jstring make_result_string(JNIEnv *env, const char *ok_prefix, char *err_ptr) {
    if (err_ptr != NULL) {
        jstring res = (*env)->NewStringUTF(env, err_ptr);
        clypra_engine_free_string(err_ptr);
        return res;
    }
    return (*env)->NewStringUTF(env, ok_prefix);
}

JNIEXPORT jint JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeApiVersion(JNIEnv *env, jobject thiz) {
    (void)env;
    (void)thiz;
    ClypraApiVersion v = clypra_engine_api_version();
    return (jint)v.major;
}

JNIEXPORT jlong JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeCreate(JNIEnv *env, jobject thiz, jstring config_json) {
    (void)thiz;
    const char *cfg = config_json ? (*env)->GetStringUTFChars(env, config_json, NULL) : NULL;
    char *err = NULL;
    ClypraEngineHandle *handle = clypra_engine_create(cfg, NULL, NULL, &err);
    if (cfg) {
        (*env)->ReleaseStringUTFChars(env, config_json, cfg);
    }
    if (err != NULL) {
        clypra_engine_free_string(err);
    }
    return (jlong)(uintptr_t)handle;
}

JNIEXPORT void JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeDestroy(JNIEnv *env, jobject thiz, jlong handle_ptr) {
    (void)env;
    (void)thiz;
    if (g_window != NULL) {
        ANativeWindow_release(g_window);
        g_window = NULL;
    }
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle != NULL) {
        clypra_engine_destroy(handle);
    }
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeAttachSurface(
    JNIEnv *env, jobject thiz, jlong handle_ptr, jobject surface, jint width, jint height
) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL || surface == NULL) {
        return (*env)->NewStringUTF(env, "ERR: null handle or surface");
    }
    if (g_window != NULL) {
        ANativeWindow_release(g_window);
        g_window = NULL;
    }
    g_window = ANativeWindow_fromSurface(env, surface);
    if (g_window == NULL) {
        return (*env)->NewStringUTF(env, "ERR: ANativeWindow_fromSurface returned NULL");
    }
    char *err = NULL;
    int32_t rc = clypra_engine_attach_android_window(
        handle, (void *)g_window, (uint32_t)width, (uint32_t)height, &err
    );
    return make_result_string(env, rc == 0 ? "OK" : "ERR", err);
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeResizeSurface(
    JNIEnv *env, jobject thiz, jlong handle_ptr, jint width, jint height
) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL) {
        return (*env)->NewStringUTF(env, "ERR: null handle");
    }
    char *err = NULL;
    int32_t rc = clypra_engine_resize_surface(handle, (uint32_t)width, (uint32_t)height, &err);
    return make_result_string(env, rc == 0 ? "OK" : "ERR", err);
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeSurfaceLost(JNIEnv *env, jobject thiz, jlong handle_ptr) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL) {
        return (*env)->NewStringUTF(env, "ERR: null handle");
    }
    char *err = NULL;
    int32_t rc = clypra_engine_surface_lost(handle, &err);
    if (g_window != NULL) {
        ANativeWindow_release(g_window);
        g_window = NULL;
    }
    return make_result_string(env, rc == 0 ? "OK" : "ERR", err);
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeLoadScene(
    JNIEnv *env, jobject thiz, jlong handle_ptr, jstring scene_json
) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL || scene_json == NULL) {
        return (*env)->NewStringUTF(env, "ERR: null handle or scene");
    }
    const char *json = (*env)->GetStringUTFChars(env, scene_json, NULL);
    char *err = NULL;
    int32_t rc = clypra_engine_load_scene_json(handle, json, &err);
    (*env)->ReleaseStringUTFChars(env, scene_json, json);
    return make_result_string(env, rc == 0 ? "OK" : "ERR", err);
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeRenderToSurface(
    JNIEnv *env, jobject thiz, jlong handle_ptr, jdouble timestamp_sec
) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL) {
        return (*env)->NewStringUTF(env, "ERR: null handle");
    }
    (void)timestamp_sec;
    char *err = NULL;
    int32_t rc = clypra_engine_render_to_surface(handle, &err);
    return make_result_string(env, rc == 0 ? "OK" : "ERR", err);
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeSuspend(JNIEnv *env, jobject thiz, jlong handle_ptr) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL) {
        return (*env)->NewStringUTF(env, "ERR: null handle");
    }
    char *err = NULL;
    int32_t rc = clypra_engine_suspend(handle, &err);
    return make_result_string(env, rc == 0 ? "OK" : "ERR", err);
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeResume(JNIEnv *env, jobject thiz, jlong handle_ptr) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL) {
        return (*env)->NewStringUTF(env, "ERR: null handle");
    }
    char *err = NULL;
    int32_t rc = clypra_engine_resume(handle, &err);
    return make_result_string(env, rc == 0 ? "OK" : "ERR", err);
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_spike_MainActivity_nativeTelemetryJson(JNIEnv *env, jobject thiz, jlong handle_ptr) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL) {
        return (*env)->NewStringUTF(env, "{}");
    }
    char *err = NULL;
    char *json = NULL;
    clypra_engine_telemetry_json(handle, &json, &err);
    if (err != NULL) {
        clypra_engine_free_string(err);
    }
    if (json == NULL) {
        return (*env)->NewStringUTF(env, "{}");
    }
    jstring res = (*env)->NewStringUTF(env, json);
    clypra_engine_free_string(json);
    return res;
}

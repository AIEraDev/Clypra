#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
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
Java_com_clypra_mobile_app_ClypraEngine_nativeApiVersion(JNIEnv *env, jobject thiz) {
    (void)env;
    (void)thiz;
    ClypraApiVersion v = clypra_engine_api_version();
    return (jint)v.major;
}

JNIEXPORT jlong JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeCreate(JNIEnv *env, jobject thiz, jstring config_json) {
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
Java_com_clypra_mobile_app_ClypraEngine_nativeDestroy(JNIEnv *env, jobject thiz, jlong handle_ptr) {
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
Java_com_clypra_mobile_app_ClypraEngine_nativeAttachSurface(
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
Java_com_clypra_mobile_app_ClypraEngine_nativeResizeSurface(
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
Java_com_clypra_mobile_app_ClypraEngine_nativeSurfaceLost(JNIEnv *env, jobject thiz, jlong handle_ptr) {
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
Java_com_clypra_mobile_app_ClypraEngine_nativeLoadScene(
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
Java_com_clypra_mobile_app_ClypraEngine_nativeRenderToSurface(
    JNIEnv *env, jobject thiz, jlong handle_ptr
) {
    (void)thiz;
    ClypraEngineHandle *handle = (ClypraEngineHandle *)(uintptr_t)handle_ptr;
    if (handle == NULL) {
        return (*env)->NewStringUTF(env, "ERR: null handle");
    }
    char *err = NULL;
    int32_t rc = clypra_engine_render_to_surface(handle, &err);
    return make_result_string(env, rc == 0 ? "OK" : "ERR", err);
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeSuspend(JNIEnv *env, jobject thiz, jlong handle_ptr) {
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
Java_com_clypra_mobile_app_ClypraEngine_nativeResume(JNIEnv *env, jobject thiz, jlong handle_ptr) {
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
Java_com_clypra_mobile_app_ClypraEngine_nativeTelemetryJson(JNIEnv *env, jobject thiz, jlong handle_ptr) {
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

JNIEXPORT jbyteArray JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeExtractThumbnailRgba(
    JNIEnv *env, jobject thiz, jstring video_path, jdouble time_secs, jint max_height
) {
    (void)thiz;
    if (video_path == NULL) {
        return NULL;
    }
    const char *path = (*env)->GetStringUTFChars(env, video_path, NULL);
    if (path == NULL) {
        return NULL;
    }
    uint8_t *rgba = NULL;
    uint32_t len = 0;
    uint32_t w = 0;
    uint32_t h = 0;
    char *err = NULL;
    int32_t rc = clypra_engine_extract_thumbnail_rgba(
        path, (double)time_secs, (uint32_t)(max_height > 0 ? max_height : 96),
        &rgba, &len, &w, &h, &err
    );
    (*env)->ReleaseStringUTFChars(env, video_path, path);
    if (err != NULL) {
        clypra_engine_free_string(err);
    }
    if (rc != 0 || rgba == NULL || len == 0 || w == 0 || h == 0) {
        if (rgba != NULL && len > 0) {
            clypra_engine_free_buffer(rgba, len);
        }
        return NULL;
    }
    jbyteArray out = (*env)->NewByteArray(env, (jsize)(8 + len));
    if (out != NULL) {
        uint8_t header[8] = {
            (uint8_t)(w & 0xFF), (uint8_t)((w >> 8) & 0xFF),
            (uint8_t)((w >> 16) & 0xFF), (uint8_t)((w >> 24) & 0xFF),
            (uint8_t)(h & 0xFF), (uint8_t)((h >> 8) & 0xFF),
            (uint8_t)((h >> 16) & 0xFF), (uint8_t)((h >> 24) & 0xFF)
        };
        (*env)->SetByteArrayRegion(env, out, 0, 8, (const jbyte *)header);
        (*env)->SetByteArrayRegion(env, out, 8, (jsize)len, (const jbyte *)rgba);
    }
    clypra_engine_free_buffer(rgba, len);
    return out;
}

JNIEXPORT jint JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeDevLogInit(
    JNIEnv *env, jobject thiz, jstring root_dir
) {
    (void)thiz;
    if (root_dir == NULL) return -1;
    const char *dir = (*env)->GetStringUTFChars(env, root_dir, NULL);
    char *err = NULL;
    int32_t rc = clypra_engine_devlog_init(dir, &err);
    (*env)->ReleaseStringUTFChars(env, root_dir, dir);
    if (err != NULL) clypra_engine_free_string(err);
    return (jint)rc;
}

JNIEXPORT void JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeDevLogWrite(
    JNIEnv *env, jobject thiz, jstring cat, jstring lvl, jstring msg, jstring fields_json
) {
    (void)thiz;
    const char *c_cat = cat ? (*env)->GetStringUTFChars(env, cat, NULL) : "app";
    const char *c_lvl = lvl ? (*env)->GetStringUTFChars(env, lvl, NULL) : "info";
    const char *c_msg = msg ? (*env)->GetStringUTFChars(env, msg, NULL) : "";
    const char *c_fld = fields_json ? (*env)->GetStringUTFChars(env, fields_json, NULL) : "{}";
    clypra_engine_devlog_write(c_cat, c_lvl, c_msg, c_fld);
    if (cat) (*env)->ReleaseStringUTFChars(env, cat, c_cat);
    if (lvl) (*env)->ReleaseStringUTFChars(env, lvl, c_lvl);
    if (msg) (*env)->ReleaseStringUTFChars(env, msg, c_msg);
    if (fields_json) (*env)->ReleaseStringUTFChars(env, fields_json, c_fld);
}

JNIEXPORT jfloatArray JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeDecodeAudioF32(
    JNIEnv *env, jobject thiz, jstring media_path, jdouble start_secs, jdouble duration_secs,
    jint sample_rate, jint channels
) {
    (void)thiz;
    if (media_path == NULL) return NULL;
    const char *path = (*env)->GetStringUTFChars(env, media_path, NULL);
    if (path == NULL) return NULL;
    float *pcm = NULL;
    uint32_t count = 0;
    char *err = NULL;
    int32_t rc = clypra_engine_decode_audio_f32(
        path,
        (double)start_secs,
        (double)duration_secs,
        (uint32_t)(sample_rate > 0 ? sample_rate : 48000),
        (uint16_t)(channels > 0 ? channels : 2),
        &pcm,
        &count,
        &err
    );
    (*env)->ReleaseStringUTFChars(env, media_path, path);
    if (err != NULL) clypra_engine_free_string(err);
    if (rc != 0 || pcm == NULL || count == 0) {
        if (pcm != NULL && count > 0) {
            clypra_engine_free_buffer((uint8_t *)pcm, count * 4);
        }
        return NULL;
    }
    jfloatArray out = (*env)->NewFloatArray(env, (jsize)count);
    if (out != NULL) {
        (*env)->SetFloatArrayRegion(env, out, 0, (jsize)count, (const jfloat *)pcm);
    }
    clypra_engine_free_buffer((uint8_t *)pcm, count * 4);
    return out;
}

JNIEXPORT jstring JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeTranscribeJson(
    JNIEnv *env, jobject thiz, jstring model_path, jstring media_path,
    jdouble start_secs, jdouble duration_secs, jstring language
) {
    (void)thiz;
    if (model_path == NULL || media_path == NULL) return NULL;
    const char *c_model = (*env)->GetStringUTFChars(env, model_path, NULL);
    const char *c_media = (*env)->GetStringUTFChars(env, media_path, NULL);
    const char *c_lang = language ? (*env)->GetStringUTFChars(env, language, NULL) : NULL;
    char *json = NULL;
    char *err = NULL;
    int32_t rc = clypra_engine_transcribe_json(
        c_model, c_media, (double)start_secs, (double)duration_secs, c_lang, &json, &err
    );
    if (c_model) (*env)->ReleaseStringUTFChars(env, model_path, c_model);
    if (c_media) (*env)->ReleaseStringUTFChars(env, media_path, c_media);
    if (c_lang) (*env)->ReleaseStringUTFChars(env, language, c_lang);
    if (rc != 0 || json == NULL) {
        if (json != NULL) clypra_engine_free_string(json);
        if (err != NULL) {
            // Return diagnostic error text directly; Kotlin checks `!raw.startsWith("[")`.
            jstring prefix_err = (*env)->NewStringUTF(env, err);
            clypra_engine_free_string(err);
            return prefix_err;
        }
        return NULL;
    }
    if (err != NULL) clypra_engine_free_string(err);
    jstring out = (*env)->NewStringUTF(env, json);
    clypra_engine_free_string(json);
    return out;
}

JNIEXPORT void JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeCancelTranscribe(JNIEnv *env, jobject thiz) {
    (void)env;
    (void)thiz;
    clypra_engine_cancel_transcribe();
}

JNIEXPORT jbyteArray JNICALL
Java_com_clypra_mobile_app_ClypraEngine_nativeLoadLutRgba8(
    JNIEnv *env, jobject thiz, jstring lut_key
) {
    (void)thiz;
    if (lut_key == NULL) return NULL;
    const char *c_key = (*env)->GetStringUTFChars(env, lut_key, NULL);
    if (c_key == NULL) return NULL;
    uint8_t *rgba = NULL;
    uint32_t len = 0;
    uint32_t size = 0;
    char *err = NULL;
    int32_t rc = clypra_engine_lut_rgba8(c_key, &rgba, &len, &size, &err);
    (*env)->ReleaseStringUTFChars(env, lut_key, c_key);
    if (err != NULL) clypra_engine_free_string(err);
    if (rc != 0 || rgba == NULL || len == 0 || size < 2) {
        if (rgba != NULL && len > 0) clypra_engine_free_buffer(rgba, len);
        return NULL;
    }
    // Prepend 4-byte LE cube size so Kotlin receives (size, rgba8) atomically in one JNI call.
    jbyteArray out = (*env)->NewByteArray(env, (jsize)(len + 4));
    if (out != NULL) {
        jbyte hdr[4] = {
            (jbyte)(size & 0xFF),
            (jbyte)((size >> 8) & 0xFF),
            (jbyte)((size >> 16) & 0xFF),
            (jbyte)((size >> 24) & 0xFF)
        };
        (*env)->SetByteArrayRegion(env, out, 0, 4, hdr);
        (*env)->SetByteArrayRegion(env, out, 4, (jsize)len, (const jbyte *)rgba);
    }
    clypra_engine_free_buffer(rgba, len);
    return out;
}

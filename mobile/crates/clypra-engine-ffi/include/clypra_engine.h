#ifndef CLYPRA_ENGINE_H
#define CLYPRA_ENGINE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct ClypraEngineHandle ClypraEngineHandle;

typedef struct ClypraApiVersion {
    uint16_t major;
    uint16_t minor;
} ClypraApiVersion;

/**
 * Callback invoked from engine worker or caller threads with serialized JSON
 * matching `EngineEvent`. Must not block or call back re-entrantly into the
 * same lock-holding API.
 */
typedef void (*ClypraEventCallback)(const char *event_json, void *user_data);

/** Returns the semantic API version of this FFI build for host handshake. */
ClypraApiVersion clypra_engine_api_version(void);

/**
 * Creates a new `Engine` instance. Pass NULL for `config_json` to use
 * `EngineConfig::mobile_default()`. Returns NULL on error and writes a caller-owned
 * error string to `out_error` (free via `clypra_engine_free_string`).
 */
ClypraEngineHandle *clypra_engine_create(
    const char *config_json,
    ClypraEventCallback callback,
    void *user_data,
    char **out_error
);

/** Destroys and frees `handle`. Safe to pass NULL. */
void clypra_engine_destroy(ClypraEngineHandle *handle);

/** Attaches a `CAMetalLayer *` pointer (passUnretained/toOpaque in Swift). Returns 0 on success. */
int32_t clypra_engine_attach_metal_layer(
    ClypraEngineHandle *handle,
    void *layer_ptr,
    uint32_t width,
    uint32_t height,
    char **out_error
);

/** Configures an attached native surface. iOS callers must call on the main thread. */
int32_t clypra_engine_prepare_surface(
    ClypraEngineHandle *handle,
    uint32_t width,
    uint32_t height,
    char **out_error
);

/** Attaches an Android `ANativeWindow *` pointer. Returns 0 on success. */
int32_t clypra_engine_attach_android_window(
    ClypraEngineHandle *handle,
    void *window_ptr,
    uint32_t width,
    uint32_t height,
    char **out_error
);

/** Attaches a headless offscreen surface (for tests/CLI). Returns 0 on success. */
int32_t clypra_engine_attach_headless(
    ClypraEngineHandle *handle,
    uint32_t width,
    uint32_t height,
    char **out_error
);

int32_t clypra_engine_resize_surface(
    ClypraEngineHandle *handle,
    uint32_t width,
    uint32_t height,
    char **out_error
);

int32_t clypra_engine_surface_lost(ClypraEngineHandle *handle, char **out_error);
int32_t clypra_engine_suspend(ClypraEngineHandle *handle, char **out_error);
int32_t clypra_engine_resume(ClypraEngineHandle *handle, char **out_error);

int32_t clypra_engine_load_scene_json(
    ClypraEngineHandle *handle,
    const char *scene_json,
    char **out_error
);

int32_t clypra_engine_dispatch_json(
    ClypraEngineHandle *handle,
    const char *command_json,
    char **out_error
);

/** Renders and presents one frame directly to the attached native swapchain surface. */
int32_t clypra_engine_render_to_surface(ClypraEngineHandle *handle, char **out_error);

/** Serializes current `EngineTelemetrySnapshot` JSON to `out_json` (free via `clypra_engine_free_string`). */
int32_t clypra_engine_telemetry_json(
    ClypraEngineHandle *handle,
    char **out_json,
    char **out_error
);

/** Serializes current `PlaybackStateSnapshot` JSON to `out_json` (free via `clypra_engine_free_string`). */
int32_t clypra_engine_state_json(
    ClypraEngineHandle *handle,
    char **out_json,
    char **out_error
);

/**
 * Extracts a single upright, scaled RGBA thumbnail frame (matching desktop's
 * `filmstrip_engine::decoder::decode_frame` contract). Free `out_rgba` via
 * `clypra_engine_free_buffer(ptr, len)`.
 */
int32_t clypra_engine_extract_thumbnail_rgba(
    const char *video_path,
    double time_secs,
    uint32_t max_height,
    uint8_t **out_rgba,
    uint32_t *out_len,
    uint32_t *out_width,
    uint32_t *out_height,
    char **out_error
);

/** Initializes structured JSONL `dev_logs` under `<root_dir>/dev_logs/<session>/events.jsonl`. */
int32_t clypra_engine_devlog_init(const char *root_dir, char **out_error);

/** Appends one redacted JSONL event into the active `dev_logs` session. */
void clypra_engine_devlog_write(
    const char *category,
    const char *level,
    const char *msg,
    const char *fields_json
);

/**
 * Decodes an audio window from `media_path` into packed interleaved `f32` PCM
 * (ported from desktop `audio/decoder/ffmpeg_backend.rs`). Returns 0 with
 * `out_samples == 0` if the file has no audio stream. Free `out_pcm` via
 * `clypra_engine_free_buffer((uint8_t *)out_pcm, out_samples * 4)`.
 */
int32_t clypra_engine_decode_audio_f32(
    const char *media_path,
    double source_start_secs,
    double duration_secs,
    uint32_t target_sample_rate,
    uint16_t target_channels,
    float **out_pcm,
    uint32_t *out_samples,
    char **out_error
);

/**
 * Transcribes a media file window using a local GGML Whisper model and writes JSON segments
 * (`[{"startSec":0.0,"endSec":1.5,"text":"..."}]`) to `out_json`.
 * Free `out_json` and `out_error` via `clypra_engine_free_string`.
 */
int32_t clypra_engine_transcribe_json(
    const char *model_path,
    const char *media_path,
    double source_start_secs,
    double duration_secs,
    const char *language,
    char **out_json,
    char **out_error
);

/** Requests immediate cancellation of any in-flight Whisper transcription. */
void clypra_engine_cancel_transcribe(void);

/**
 * Resolves a `"builtin:<id>"` preset or custom `.cube` file path (<= 8 MB) into packed
 * RGBA8 3D LUT bytes (`size * size * size * 4`, R-fastest, G-mid, B-slowest).
 * Free `out_rgba` via `clypra_engine_free_buffer(ptr, len)`.
 */
int32_t clypra_engine_lut_rgba8(
    const char *lut_key,
    uint8_t **out_rgba,
    uint32_t *out_len,
    uint32_t *out_size,
    char **out_error
);

/** Frees a byte buffer allocated by this library (`out_rgba`). Safe for NULL. */
void clypra_engine_free_buffer(uint8_t *ptr, uint32_t len);

/** Frees any string allocated by this library (`out_error`, `out_json`). Safe for NULL. */
void clypra_engine_free_string(char *ptr);

#ifdef __cplusplus
}
#endif

#endif /* CLYPRA_ENGINE_H */

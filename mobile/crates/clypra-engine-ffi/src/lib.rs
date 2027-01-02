//! Panic-safe C ABI bindings over `clypra-engine` and `clypra-engine-api`
//! for Swift (iOS) and C/JNI/Kotlin (Android).
//!
//! All entry points catch Rust panics across `extern "C"`, validate pointers,
//! redact filesystem user prefixes in error messages (Invariant 14), and expose
//! a version handshake (`clypra_engine_api_version`).

#![allow(clippy::missing_safety_doc)]

use clypra_engine::Engine;
use clypra_engine_api::{
    redact_paths, EngineApiVersion, EngineCommand, EngineConfig, EngineError, EngineErrorCode,
    EngineEvent, EventSink, FrameRequest, PlatformServices, RawSurfaceHandle, RenderTargetId,
    SurfaceHost, SurfaceSize,
};
use parking_lot::Mutex;
use std::ffi::{c_char, c_void, CStr, CString};
use std::panic::{self, AssertUnwindSafe};
use std::ptr;
use std::sync::Arc;

pub const FFI_CONTRACT_VERSION: u32 = 1;

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClypraApiVersion {
    pub major: u16,
    pub minor: u16,
}

pub type ClypraEventCallback =
    Option<unsafe extern "C" fn(event_json: *const c_char, user_data: *mut c_void)>;

pub struct ClypraEngineHandle {
    engine: Engine,
    surface: Mutex<Option<Arc<FfiSurfaceHost>>>,
}

struct FfiEventSink {
    callback: ClypraEventCallback,
    user_data: usize,
}

impl EventSink for FfiEventSink {
    fn emit(&self, event: EngineEvent) {
        let Some(cb) = self.callback else {
            return;
        };
        if let Ok(json) = serde_json::to_string(&event) {
            let redacted = redact_paths(&json);
            if let Ok(cstr) = CString::new(redacted) {
                unsafe { cb(cstr.as_ptr(), self.user_data as *mut c_void) };
            }
        }
    }
}

struct FfiSurfaceHost {
    handle: RawSurfaceHandle,
    size: Mutex<SurfaceSize>,
}

impl FfiSurfaceHost {
    fn new(handle: RawSurfaceHandle, width: u32, height: u32) -> Self {
        Self {
            handle,
            size: Mutex::new(SurfaceSize::new(width.max(1), height.max(1))),
        }
    }
}

impl SurfaceHost for FfiSurfaceHost {
    fn target_id(&self) -> RenderTargetId {
        RenderTargetId::PROGRAM
    }

    fn size(&self) -> SurfaceSize {
        *self.size.lock()
    }

    fn raw_handle(&self) -> Result<RawSurfaceHandle, EngineError> {
        Ok(self.handle)
    }

    fn resize(&self, size: SurfaceSize) -> Result<(), EngineError> {
        *self.size.lock() = SurfaceSize::new(size.width.max(1), size.height.max(1));
        Ok(())
    }
}

#[no_mangle]
pub extern "C" fn clypra_engine_api_version() -> ClypraApiVersion {
    ClypraApiVersion {
        major: EngineApiVersion::CURRENT.major,
        minor: EngineApiVersion::CURRENT.minor,
    }
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_create(
    config_json: *const c_char,
    callback: ClypraEventCallback,
    user_data: *mut c_void,
    out_error: *mut *mut c_char,
) -> *mut ClypraEngineHandle {
    clear_out_ptr(out_error);
    let user_data_usize = user_data as usize;
    let res = panic::catch_unwind(AssertUnwindSafe(|| -> Result<*mut ClypraEngineHandle, EngineError> {
        let config = if config_json.is_null() {
            EngineConfig::mobile_default()
        } else {
            let raw = read_cstr(config_json, "config_json")?;
            serde_json::from_str::<EngineConfig>(&raw).map_err(|e| {
                EngineError::new(
                    EngineErrorCode::InvalidContract,
                    format!("Invalid EngineConfig JSON: {e}"),
                )
            })?
        };

        let sink: Arc<dyn EventSink> = Arc::new(FfiEventSink {
            callback,
            user_data: user_data_usize,
        });
        let engine = Engine::new(config, PlatformServices::with_event_sink(sink))?;
        let boxed = Box::new(ClypraEngineHandle {
            engine,
            surface: Mutex::new(None),
        });
        Ok(Box::into_raw(boxed))
    }));

    match res {
        Ok(Ok(ptr)) => ptr,
        Ok(Err(err)) => {
            write_error(out_error, &err.to_string());
            ptr::null_mut()
        }
        Err(_) => {
            write_error(
                out_error,
                &EngineError::non_recoverable(
                    EngineErrorCode::InternalPanic,
                    "Panic in clypra_engine_create",
                )
                .to_string(),
            );
            ptr::null_mut()
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_destroy(handle: *mut ClypraEngineHandle) {
    if handle.is_null() {
        return;
    }
    let _ = panic::catch_unwind(AssertUnwindSafe(|| {
        let boxed = Box::from_raw(handle);
        let _ = boxed.engine.destroy();
    }));
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_attach_metal_layer(
    handle: *mut ClypraEngineHandle,
    layer_ptr: *mut c_void,
    width: u32,
    height: u32,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| {
        if layer_ptr.is_null() {
            return Err(EngineError::new(
                EngineErrorCode::SurfaceUnavailable,
                "layer_ptr must not be null",
            ));
        }
        attach_surface_impl(
            h,
            RawSurfaceHandle::MetalLayer {
                layer_ptr: layer_ptr as usize,
            },
            width,
            height,
        )
    })
}

/// Configures an attached native surface. On iOS callers must invoke this on
/// the main thread because wgpu mutates the backing CAMetalLayer during configure.
#[no_mangle]
pub unsafe extern "C" fn clypra_engine_prepare_surface(
    handle: *mut ClypraEngineHandle,
    width: u32,
    height: u32,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| {
        h.engine
            .prepare_surface(SurfaceSize::new(width.max(1), height.max(1)))
    })
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_attach_android_window(
    handle: *mut ClypraEngineHandle,
    window_ptr: *mut c_void,
    width: u32,
    height: u32,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| {
        if window_ptr.is_null() {
            return Err(EngineError::new(
                EngineErrorCode::SurfaceUnavailable,
                "window_ptr must not be null",
            ));
        }
        attach_surface_impl(
            h,
            RawSurfaceHandle::AndroidNativeWindow {
                window_ptr: window_ptr as usize,
            },
            width,
            height,
        )
    })
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_attach_headless(
    handle: *mut ClypraEngineHandle,
    width: u32,
    height: u32,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| {
        attach_surface_impl(
            h,
            RawSurfaceHandle::Headless {
                width: width.max(1),
                height: height.max(1),
            },
            width,
            height,
        )
    })
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_resize_surface(
    handle: *mut ClypraEngineHandle,
    width: u32,
    height: u32,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| {
        h.engine
            .resize_surface(SurfaceSize::new(width.max(1), height.max(1)))
    })
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_surface_lost(
    handle: *mut ClypraEngineHandle,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| h.engine.surface_lost())
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_suspend(
    handle: *mut ClypraEngineHandle,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| h.engine.suspend())
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_resume(
    handle: *mut ClypraEngineHandle,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| h.engine.resume())
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_load_scene_json(
    handle: *mut ClypraEngineHandle,
    scene_json: *const c_char,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| {
        let raw = read_cstr(scene_json, "scene_json")?;
        let req = serde_json::from_str::<FrameRequest>(&raw).map_err(|e| {
            EngineError::new(
                EngineErrorCode::InvalidContract,
                format!("Invalid FrameRequest JSON: {e}"),
            )
        })?;
        h.engine.load_scene(req)
    })
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_dispatch_json(
    handle: *mut ClypraEngineHandle,
    command_json: *const c_char,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| {
        let raw = read_cstr(command_json, "command_json")?;
        let cmd = serde_json::from_str::<EngineCommand>(&raw).map_err(|e| {
            EngineError::new(
                EngineErrorCode::InvalidContract,
                format!("Invalid EngineCommand JSON: {e}"),
            )
        })?;
        h.engine.dispatch(cmd)
    })
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_render_to_surface(
    handle: *mut ClypraEngineHandle,
    out_error: *mut *mut c_char,
) -> i32 {
    guard_ffi(handle, out_error, |h| h.engine.render_to_surface())
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_telemetry_json(
    handle: *mut ClypraEngineHandle,
    out_json: *mut *mut c_char,
    out_error: *mut *mut c_char,
) -> i32 {
    clear_out_ptr(out_json);
    guard_ffi(handle, out_error, |h| {
        let json = serde_json::to_string(&h.engine.telemetry_snapshot()).map_err(|e| {
            EngineError::new(
                EngineErrorCode::InvalidContract,
                format!("Failed to serialize telemetry: {e}"),
            )
        })?;
        write_cstr(out_json, &redact_paths(&json))
    })
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_state_json(
    handle: *mut ClypraEngineHandle,
    out_json: *mut *mut c_char,
    out_error: *mut *mut c_char,
) -> i32 {
    clear_out_ptr(out_json);
    guard_ffi(handle, out_error, |h| {
        let json = serde_json::to_string(&h.engine.state_snapshot()).map_err(|e| {
            EngineError::new(
                EngineErrorCode::InvalidContract,
                format!("Failed to serialize playback state: {e}"),
            )
        })?;
        write_cstr(out_json, &redact_paths(&json))
    })
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_free_string(ptr: *mut c_char) {
    if !ptr.is_null() {
        let _ = CString::from_raw(ptr);
    }
}

fn attach_surface_impl(
    handle: &ClypraEngineHandle,
    raw: RawSurfaceHandle,
    width: u32,
    height: u32,
) -> Result<(), EngineError> {
    let host = Arc::new(FfiSurfaceHost::new(raw, width, height));
    handle.engine.attach_surface(host.clone())?;
    *handle.surface.lock() = Some(host);
    Ok(())
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_extract_thumbnail_rgba(
    video_path: *const c_char,
    time_secs: f64,
    max_height: u32,
    out_rgba: *mut *mut u8,
    out_len: *mut u32,
    out_width: *mut u32,
    out_height: *mut u32,
    out_error: *mut *mut c_char,
) -> i32 {
    clear_out_ptr(out_error);
    if !out_rgba.is_null() {
        *out_rgba = ptr::null_mut();
    }
    if !out_len.is_null() {
        *out_len = 0;
    }
    if !out_width.is_null() {
        *out_width = 0;
    }
    if !out_height.is_null() {
        *out_height = 0;
    }
    if out_rgba.is_null() || out_len.is_null() || out_width.is_null() || out_height.is_null() {
        write_error(out_error, "Thumbnail output pointers must not be null");
        return EngineErrorCode::InvalidContract as i32;
    }

    let res = panic::catch_unwind(AssertUnwindSafe(|| {
        let path = read_cstr(video_path, "video_path")?;
        clypra_engine::decode::decode_thumbnail_rgba(&path, time_secs, max_height)
    }));

    match res {
        Ok(Ok((mut rgba, w, h))) => {
            let len = rgba.len() as u32;
            rgba.shrink_to_fit();
            let ptr = rgba.as_mut_ptr();
            std::mem::forget(rgba);
            *out_rgba = ptr;
            *out_len = len;
            *out_width = w;
            *out_height = h;
            0
        }
        Ok(Err(err)) => {
            write_error(out_error, &err.to_string());
            err.code as i32
        }
        Err(_) => {
            write_error(out_error, "Panic crossed FFI boundary");
            EngineErrorCode::InternalPanic as i32
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_devlog_init(
    root_dir: *const c_char,
    out_error: *mut *mut c_char,
) -> i32 {
    clear_out_ptr(out_error);
    let res = panic::catch_unwind(AssertUnwindSafe(|| {
        let dir = read_cstr(root_dir, "root_dir")?;
        clypra_engine::devlog::init_devlog(&dir)
            .map(|_| ())
            .map_err(|e| EngineError::new(EngineErrorCode::InvalidState, e))
    }));
    match res {
        Ok(Ok(())) => 0,
        Ok(Err(err)) => {
            write_error(out_error, &err.to_string());
            err.code as i32
        }
        Err(_) => {
            write_error(out_error, "Panic crossed FFI boundary");
            EngineErrorCode::InternalPanic as i32
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_devlog_write(
    category: *const c_char,
    level: *const c_char,
    msg: *const c_char,
    fields_json: *const c_char,
) {
    let _ = panic::catch_unwind(AssertUnwindSafe(|| {
        let cat = if category.is_null() { "app" } else { CStr::from_ptr(category).to_str().unwrap_or("app") };
        let lvl = if level.is_null() { "info" } else { CStr::from_ptr(level).to_str().unwrap_or("info") };
        let message = if msg.is_null() { "" } else { CStr::from_ptr(msg).to_str().unwrap_or("") };
        let fields = if fields_json.is_null() { "{}" } else { CStr::from_ptr(fields_json).to_str().unwrap_or("{}") };
        clypra_engine::devlog::log_json(cat, lvl, message, fields);
    }));
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_decode_audio_f32(
    media_path: *const c_char,
    source_start_secs: f64,
    duration_secs: f64,
    target_sample_rate: u32,
    target_channels: u16,
    out_pcm: *mut *mut f32,
    out_samples: *mut u32,
    out_error: *mut *mut c_char,
) -> i32 {
    clear_out_ptr(out_error);
    if !out_pcm.is_null() {
        *out_pcm = ptr::null_mut();
    }
    if !out_samples.is_null() {
        *out_samples = 0;
    }
    if out_pcm.is_null() || out_samples.is_null() {
        write_error(out_error, "Audio output pointers must not be null");
        return EngineErrorCode::InvalidContract as i32;
    }

    let res = panic::catch_unwind(AssertUnwindSafe(|| {
        let path = read_cstr(media_path, "media_path")?;
        clypra_engine::audio::decode_audio_pcm_f32(
            &path,
            source_start_secs,
            duration_secs,
            target_sample_rate,
            target_channels,
        )
    }));

    match res {
        Ok(Ok(mut samples)) => {
            if samples.is_empty() {
                return 0;
            }
            let count = samples.len() as u32;
            samples.shrink_to_fit();
            let ptr = samples.as_mut_ptr();
            std::mem::forget(samples);
            *out_pcm = ptr;
            *out_samples = count;
            0
        }
        Ok(Err(err)) => {
            write_error(out_error, &err.to_string());
            err.code as i32
        }
        Err(_) => {
            write_error(out_error, "Panic crossed FFI boundary");
            EngineErrorCode::InternalPanic as i32
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn clypra_engine_free_buffer(ptr: *mut u8, len: u32) {
    if !ptr.is_null() && len > 0 {
        let _ = Vec::from_raw_parts(ptr, len as usize, len as usize);
    }
}

unsafe fn guard_ffi<F>(
    handle: *mut ClypraEngineHandle,
    out_error: *mut *mut c_char,
    f: F,
) -> i32
where
    F: FnOnce(&ClypraEngineHandle) -> Result<(), EngineError>,
{
    clear_out_ptr(out_error);
    if handle.is_null() {
        write_error(
            out_error,
            &EngineError::new(EngineErrorCode::InvalidState, "Engine handle is null").to_string(),
        );
        return EngineErrorCode::InvalidState as i32;
    }

    let handle_ref = &*handle;
    match panic::catch_unwind(AssertUnwindSafe(|| f(handle_ref))) {
        Ok(Ok(())) => 0,
        Ok(Err(err)) => {
            write_error(out_error, &err.to_string());
            err.code as i32
        }
        Err(_) => {
            let err = EngineError::non_recoverable(
                EngineErrorCode::InternalPanic,
                "Panic crossed FFI boundary",
            );
            write_error(out_error, &err.to_string());
            err.code as i32
        }
    }
}

unsafe fn read_cstr(ptr: *const c_char, field: &str) -> Result<String, EngineError> {
    if ptr.is_null() {
        return Err(EngineError::new(
            EngineErrorCode::InvalidContract,
            format!("{field} must not be null"),
        ));
    }
    CStr::from_ptr(ptr)
        .to_str()
        .map(|s| s.to_string())
        .map_err(|e| {
            EngineError::new(
                EngineErrorCode::InvalidContract,
                format!("{field} is not valid UTF-8: {e}"),
            )
        })
}

/// Transcribes a media file window using a local GGML Whisper model and writes JSON segments
/// (`[{"startSec":0.0,"endSec":1.5,"text":"..."}]`) to `out_json`.
/// Free `out_json` and `out_error` with `clypra_engine_free_string`.
#[no_mangle]
pub unsafe extern "C" fn clypra_engine_transcribe_json(
    model_path: *const c_char,
    media_path: *const c_char,
    source_start_secs: f64,
    duration_secs: f64,
    language: *const c_char,
    out_json: *mut *mut c_char,
    out_error: *mut *mut c_char,
) -> i32 {
    clypra_engine_transcribe_json_with_prompt(
        model_path,
        media_path,
        source_start_secs,
        duration_secs,
        language,
        std::ptr::null(),
        out_json,
        out_error,
    )
}

/// Requests immediate cancellation of any in-flight mobile Whisper transcription.
#[no_mangle]
pub extern "C" fn clypra_engine_cancel_transcribe() {
    clypra_engine::transcribe::cancel_transcription();
}

/// Same as `clypra_engine_transcribe_json`, with optional `initial_prompt` glossary hints.
/// Free `out_json` and `out_error` with `clypra_engine_free_string`.
#[no_mangle]
pub unsafe extern "C" fn clypra_engine_transcribe_json_with_prompt(
    model_path: *const c_char,
    media_path: *const c_char,
    source_start_secs: f64,
    duration_secs: f64,
    language: *const c_char,
    initial_prompt: *const c_char,
    out_json: *mut *mut c_char,
    out_error: *mut *mut c_char,
) -> i32 {
    clear_out_ptr(out_json);
    clear_out_ptr(out_error);
    if model_path.is_null() || media_path.is_null() || out_json.is_null() {
        write_error(out_error, "model_path, media_path, and out_json must be non-null");
        return EngineErrorCode::InvalidContract as i32;
    }

    let res = panic::catch_unwind(AssertUnwindSafe(|| {
        let model = read_cstr(model_path, "model_path")?;
        let media = read_cstr(media_path, "media_path")?;
        let lang = if language.is_null() {
            None
        } else {
            let s = read_cstr(language, "language")?;
            if s.trim().is_empty() { None } else { Some(s) }
        };
        let prompt = if initial_prompt.is_null() {
            None
        } else {
            let s = read_cstr(initial_prompt, "initial_prompt")?;
            if s.trim().is_empty() { None } else { Some(s) }
        };
        let segs = clypra_engine::transcribe::transcribe_media_file_with_prompt(
            &model,
            &media,
            source_start_secs,
            duration_secs,
            lang.as_deref(),
            prompt.as_deref(),
        )?;
        let json = serde_json::to_string(&segs).map_err(|e| {
            EngineError::new(
                EngineErrorCode::InvalidContract,
                format!("Failed to serialize whisper segments: {e}"),
            )
        })?;
        write_cstr(out_json, &json)
    }));

    match res {
        Ok(Ok(())) => 0,
        Ok(Err(err)) => {
            write_error(out_error, &err.to_string());
            err.code as i32
        }
        Err(_) => {
            write_error(out_error, "Panic in clypra_engine_transcribe_json_with_prompt");
            EngineErrorCode::InternalPanic as i32
        }
    }
}

/// Resolves a `"builtin:<id>"` preset or custom `.cube` file path (<= 8 MB) into packed
/// RGBA8 3D LUT bytes (`size * size * size * 4`, R-fastest, G-mid, B-slowest) so iOS CoreImage
/// and Android GLES20 exporters achieve bit-exact 1:1 parity with the live wgpu preview.
/// Free `out_rgba` via `clypra_engine_free_buffer(ptr, len)`.
#[no_mangle]
pub unsafe extern "C" fn clypra_engine_lut_rgba8(
    lut_key: *const c_char,
    out_rgba: *mut *mut u8,
    out_len: *mut u32,
    out_size: *mut u32,
    out_error: *mut *mut c_char,
) -> i32 {
    if !out_rgba.is_null() {
        *out_rgba = ptr::null_mut();
    }
    if !out_len.is_null() {
        *out_len = 0;
    }
    if !out_size.is_null() {
        *out_size = 0;
    }
    clear_out_ptr(out_error);
    if lut_key.is_null() || out_rgba.is_null() || out_len.is_null() || out_size.is_null() {
        write_error(out_error, "lut_key and output pointers must be non-null");
        return EngineErrorCode::InvalidContract as i32;
    }

    let res = panic::catch_unwind(AssertUnwindSafe(|| {
        let key = read_cstr(lut_key, "lut_key")?;
        let trimmed = key.trim();
        let parsed = if let Some(id) = trimmed.strip_prefix("builtin:") {
            clypra_engine::compositor::ParsedLut3D::builtin(id).ok_or_else(|| {
                EngineError::new(
                    EngineErrorCode::InvalidContract,
                    format!("Unknown built-in LUT id: {id}"),
                )
            })?
        } else {
            let meta = std::fs::metadata(trimmed).map_err(|e| {
                EngineError::new(
                    EngineErrorCode::InvalidContract,
                    format!("Cannot access LUT file: {e}"),
                )
            })?;
            if meta.len() == 0 || meta.len() > 8 * 1024 * 1024 {
                return Err(EngineError::new(
                    EngineErrorCode::InvalidContract,
                    "LUT file must be between 1 byte and 8 MB",
                ));
            }
            let text = std::fs::read_to_string(trimmed).map_err(|e| {
                EngineError::new(
                    EngineErrorCode::InvalidContract,
                    format!("Failed to read LUT file: {e}"),
                )
            })?;
            clypra_engine::compositor::ParsedLut3D::parse_cube_str(&text)
                .map_err(|e| EngineError::new(EngineErrorCode::InvalidContract, e))?
        };
        let mut bytes = parsed.rgba8_data.into_boxed_slice();
        let len = bytes.len() as u32;
        let ptr = bytes.as_mut_ptr();
        std::mem::forget(bytes);
        *out_rgba = ptr;
        *out_len = len;
        *out_size = parsed.size;
        Ok(())
    }));

    match res {
        Ok(Ok(())) => 0,
        Ok(Err(err)) => {
            write_error(out_error, &err.to_string());
            err.code as i32
        }
        Err(_) => {
            write_error(out_error, "Panic in clypra_engine_lut_rgba8");
            EngineErrorCode::InternalPanic as i32
        }
    }
}

unsafe fn write_cstr(out: *mut *mut c_char, text: &str) -> Result<(), EngineError> {
    if out.is_null() {
        return Err(EngineError::new(
            EngineErrorCode::InvalidContract,
            "Output string pointer is null",
        ));
    }
    let cstr = CString::new(text).map_err(|e| {
        EngineError::new(
            EngineErrorCode::InvalidContract,
            format!("Output string contains interior NUL byte: {e}"),
        )
    })?;
    *out = cstr.into_raw();
    Ok(())
}

unsafe fn clear_out_ptr(out: *mut *mut c_char) {
    if !out.is_null() {
        *out = ptr::null_mut();
    }
}

unsafe fn write_error(out: *mut *mut c_char, msg: &str) {
    if out.is_null() {
        return;
    }
    let safe = redact_paths(msg).replace('\0', " ");
    if let Ok(cstr) = CString::new(safe) {
        *out = cstr.into_raw();
    }
}

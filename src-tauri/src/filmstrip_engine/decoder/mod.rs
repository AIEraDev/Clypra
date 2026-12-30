//! Native FFmpeg decoder with hardware acceleration.
//!
//! Features:
//! - Reusable decoder pool (one per video file)
//! - Hardware decode (VideoToolbox/D3D11VA/VAAPI)
//! - Sequential decoding optimization (avoids seeking during scrubbing)
//! - Display-aware geometry (respects SAR/DAR/rotation)

use crate::engine::telemetry::DecodeIncidentKind;
use crate::native_core::{performance::ServedFrom, QualityTier};
use ffmpeg_next as ffmpeg;
use std::collections::{HashMap, VecDeque};
use std::ffi::CStr;
use std::hash::{Hash, Hasher};
use std::os::raw::{c_char, c_int, c_void};
use std::sync::{Arc, Mutex, Once, OnceLock};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, serde::Serialize)]
pub struct SequentialDecodeFailure {
    pub kind: &'static str,
    pub subkind: &'static str,
    pub status_code: Option<i32>,
    pub stage: &'static str,
    pub pts: Option<i64>,
    pub decoder: &'static str,
}

fn classify_sequential_error(error: &str) -> &'static str {
    if error.contains("HW frame transfer") {
        "hardware_transfer"
    } else if error.contains("invalid dimensions") || error.contains("pixel format") {
        "invalid_frame"
    } else if error.contains("scale") || error.contains("RGBA") {
        "pixel_conversion"
    } else {
        "decode_error"
    }
}

fn parse_status_code(error: &str) -> Option<i32> {
    let marker = "ret=";
    let start = error.find(marker)? + marker.len();
    let value = error[start..]
        .split(|character: char| !character.is_ascii_digit() && character != '-')
        .next()?;
    value.parse().ok()
}

pub mod geometry;
pub mod metadata;
pub mod pixel_ops;
pub mod pool;
pub mod seek_planner;

#[cfg(test)]
mod tests;

pub use crate::engine::types::{AlphaMode, PixelFormat};
pub use crate::filmstrip_engine::decoder::geometry::*;
pub use crate::filmstrip_engine::decoder::metadata::*;
pub use crate::filmstrip_engine::decoder::pixel_ops::*;
pub use crate::filmstrip_engine::decoder::pool::*;
pub use crate::filmstrip_engine::decoder::seek_planner::*;

#[derive(Debug, Clone, Copy, Default)]
struct HardwareDecodeFacts {
    default_device_retry: bool,
    decode_adapter_vendor_id: Option<u32>,
    decode_adapter_device_id: Option<u32>,
}

#[derive(Clone)]
struct FfmpegLogContext {
    stream_key: Option<String>,
    request_id: Option<String>,
}

#[derive(Default)]
struct FfmpegIncidentRateLimiter {
    last_emitted_epoch_ms: [u64; 3],
}

static FFMPEG_LOG_CALLBACK_INSTALLED: Once = Once::new();
static FFMPEG_LOG_CONTEXTS: OnceLock<Mutex<HashMap<usize, FfmpegLogContext>>> = OnceLock::new();
static FFMPEG_INCIDENT_RATE_LIMITER: OnceLock<Mutex<FfmpegIncidentRateLimiter>> = OnceLock::new();
static FFMPEG_CALLBACK_VERIFIED: OnceLock<bool> = OnceLock::new();

fn ffmpeg_log_contexts() -> &'static Mutex<HashMap<usize, FfmpegLogContext>> {
    FFMPEG_LOG_CONTEXTS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn ffmpeg_incident_rate_limiter() -> &'static Mutex<FfmpegIncidentRateLimiter> {
    FFMPEG_INCIDENT_RATE_LIMITER.get_or_init(|| Mutex::new(FfmpegIncidentRateLimiter::default()))
}

#[allow(dead_code)]
fn sanitize_ffmpeg_context_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if !trimmed.is_empty()
        && trimmed.len() <= 128
        && trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | ':'))
    {
        return Some(trimmed.to_string());
    }

    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    trimmed.hash(&mut hasher);
    Some(format!("id-{:#x}", hasher.finish()))
}

fn classify_ffmpeg_decode_log(message: &str, level: c_int) -> Option<DecodeIncidentKind> {
    let normalized = message.to_ascii_lowercase();
    // FFmpeg emits HEVC reference-chain diagnostics at warning level on some
    // builds and error level on others. Keep ordinary warnings out of the
    // incident stream, but always classify these two known-corruption signals.
    let is_reference_diagnostic = normalized.contains("could not find ref with poc")
        || normalized.contains("reference picture missing")
        || normalized.contains("error constructing the frame rps")
        || normalized.contains("frame rps");
    if level > ffmpeg::ffi::AV_LOG_ERROR as c_int && !is_reference_diagnostic {
        return None;
    }
    if normalized.contains("could not find ref with poc")
        || normalized.contains("reference picture missing")
    {
        Some(DecodeIncidentKind::Poc)
    } else if normalized.contains("error constructing the frame rps")
        || normalized.contains("frame rps")
    {
        Some(DecodeIncidentKind::Rps)
    } else {
        Some(DecodeIncidentKind::Other)
    }
}

fn incident_slot(kind: DecodeIncidentKind) -> usize {
    match kind {
        DecodeIncidentKind::Poc => 0,
        DecodeIncidentKind::Rps => 1,
        DecodeIncidentKind::Other => 2,
    }
}

fn should_emit_ffmpeg_incident(kind: DecodeIncidentKind, now_epoch_ms: u64) -> bool {
    let Ok(mut limiter) = ffmpeg_incident_rate_limiter().lock() else {
        return false;
    };
    let slot = incident_slot(kind);
    let last = limiter.last_emitted_epoch_ms[slot];
    if last != 0 && now_epoch_ms.saturating_sub(last) < 1_000 {
        return false;
    }
    limiter.last_emitted_epoch_ms[slot] = now_epoch_ms;
    true
}

fn ffmpeg_incident_message(kind: DecodeIncidentKind) -> &'static str {
    match kind {
        DecodeIncidentKind::Poc => "FFmpeg HEVC reference error: missing picture reference (POC)",
        DecodeIncidentKind::Rps => {
            "FFmpeg HEVC reference error: could not construct frame reference set (RPS)"
        }
        DecodeIncidentKind::Other => "FFmpeg decoder error",
    }
}

// On x86_64 Linux and macOS, C's va_list parameter decays to a pointer to the
// generated `__va_list_tag` struct. Other supported targets expose the
// ABI-specific `va_list` binding directly (aarch64 Linux uses an opaque array
// value).
#[cfg(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "macos", target_arch = "x86_64"),
))]
type FfmpegVaList = *mut ffmpeg::ffi::__va_list_tag;

#[cfg(not(any(
    all(target_os = "linux", target_arch = "x86_64"),
    all(target_os = "macos", target_arch = "x86_64"),
)))]
type FfmpegVaList = ffmpeg::ffi::va_list;

unsafe extern "C" fn ffmpeg_log_callback(
    avcl: *mut c_void,
    level: c_int,
    fmt: *const c_char,
    vl: FfmpegVaList,
) {
    if fmt.is_null() {
        return;
    }

    let mut line = [0 as c_char; 2048];
    let mut print_prefix = 1;
    let formatted = ffmpeg::ffi::av_log_format_line2(
        avcl,
        level,
        fmt,
        vl,
        line.as_mut_ptr(),
        line.len() as c_int,
        &mut print_prefix,
    );
    if formatted < 0 {
        return;
    }

    let message = CStr::from_ptr(line.as_ptr()).to_string_lossy();
    let Some(kind) = classify_ffmpeg_decode_log(&message, level) else {
        return;
    };
    crate::engine::ENGINE_TELEMETRY.record_decode_incident(kind);

    let now_epoch_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0);
    if !should_emit_ffmpeg_incident(kind, now_epoch_ms) {
        crate::engine::ENGINE_TELEMETRY.record_decode_incident_suppressed();
        return;
    }

    let context = ffmpeg_log_contexts()
        .lock()
        .ok()
        .and_then(|contexts| contexts.get(&(avcl as usize)).cloned());
    if context
        .as_ref()
        .map(|value| value.stream_key.is_none() || value.request_id.is_none())
        .unwrap_or(true)
    {
        crate::engine::ENGINE_TELEMETRY.record_decode_incident_untagged();
    }
    crate::diagnostics::report_decode_incident(
        kind.as_str(),
        ffmpeg_incident_message(kind),
        context.as_ref().and_then(|value| value.stream_key.clone()),
        context.as_ref().and_then(|value| value.request_id.clone()),
    );
}

fn install_ffmpeg_log_callback() {
    FFMPEG_LOG_CALLBACK_INSTALLED.call_once(|| unsafe {
        ffmpeg::ffi::av_log_set_callback(Some(ffmpeg_log_callback));
    });
}

/// Run the software-decoder positive control once for a perf-driver process.
/// The control starts feeding the long-GOP fixture after its first video
/// packet (the fixture is encoded with a key packet first); a real decoder
/// must report a missing-reference incident. The fixture is explicit so a
/// packaged app never guesses at a media path.
pub fn run_ffmpeg_callback_positive_control() -> bool {
    *FFMPEG_CALLBACK_VERIFIED.get_or_init(|| {
        let Some(path) = std::env::var_os("CLYPRA_FFMPEG_CALLBACK_FIXTURE") else {
            return false;
        };
        if !std::path::Path::new(&path).is_file() || ffmpeg::init().is_err() {
            return false;
        }
        ffmpeg::util::log::set_level(configured_ffmpeg_log_level());
        install_ffmpeg_log_callback();
        let Ok(mut input) = ffmpeg::format::input(&path) else {
            return false;
        };
        let Some(stream) = input.streams().best(ffmpeg::media::Type::Video) else {
            return false;
        };
        let stream_index = stream.index();
        let Ok(codec_context) =
            ffmpeg::codec::context::Context::from_parameters(stream.parameters())
        else {
            return false;
        };
        let Ok(mut decoder) = codec_context.decoder().video() else {
            return false;
        };
        let decoder_key = unsafe { decoder.as_ptr() as usize };
        let previous = ffmpeg_log_contexts().lock().ok().and_then(|mut contexts| {
            contexts.insert(
                decoder_key,
                FfmpegLogContext {
                    stream_key: Some("positive-control".to_string()),
                    request_id: Some("positive-control".to_string()),
                },
            )
        });

        let before = crate::engine::ENGINE_TELEMETRY.snapshot().decode_incidents;
        let mut skipped_key_packet = false;
        let mut fed_packets = 0usize;
        let mut frame = ffmpeg::util::frame::video::Video::empty();
        for (packet_stream, packet) in input.packets() {
            if packet_stream.index() != stream_index {
                continue;
            }
            if !skipped_key_packet && packet.is_key() {
                skipped_key_packet = true;
                continue;
            }
            if !skipped_key_packet {
                continue;
            }
            let _ = decoder.send_packet(&packet);
            while decoder.receive_frame(&mut frame).is_ok() {}
            fed_packets += 1;
            if fed_packets >= 120 {
                break;
            }
        }
        let _ = decoder.send_eof();
        while decoder.receive_frame(&mut frame).is_ok() {}

        if let Ok(mut contexts) = ffmpeg_log_contexts().lock() {
            if let Some(previous) = previous {
                contexts.insert(decoder_key, previous);
            } else {
                contexts.remove(&decoder_key);
            }
        }

        let after = crate::engine::ENGINE_TELEMETRY.snapshot().decode_incidents;
        after.poc_errors > before.poc_errors || after.rps_errors > before.rps_errors
    })
}

pub fn ffmpeg_callback_verified() -> bool {
    FFMPEG_CALLBACK_VERIFIED.get().copied().unwrap_or(false)
}

fn configured_ffmpeg_log_level() -> ffmpeg::util::log::Level {
    match std::env::var("CLYPRA_FFMPEG_LOG_LEVEL")
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "warning" | "warn" => ffmpeg::util::log::Level::Warning,
        "info" => ffmpeg::util::log::Level::Info,
        "debug" => ffmpeg::util::log::Level::Debug,
        "trace" => ffmpeg::util::log::Level::Trace,
        _ => ffmpeg::util::log::Level::Error,
    }
}

#[allow(dead_code)]
pub(crate) struct FfmpegLogContextGuard {
    decoder_key: usize,
    previous: Option<FfmpegLogContext>,
}

impl Drop for FfmpegLogContextGuard {
    fn drop(&mut self) {
        let Ok(mut contexts) = ffmpeg_log_contexts().lock() else {
            return;
        };
        if let Some(previous) = self.previous.take() {
            contexts.insert(self.decoder_key, previous);
        } else {
            contexts.remove(&self.decoder_key);
        }
    }
}

fn ffmpeg_pixel_format_name(code: i32) -> String {
    let format = unsafe { std::mem::transmute::<i32, ffmpeg::ffi::AVPixelFormat>(code) };
    unsafe {
        let name = ffmpeg::ffi::av_get_pix_fmt_name(format);
        if name.is_null() {
            format!("unknown({code})")
        } else {
            CStr::from_ptr(name).to_string_lossy().into_owned()
        }
    }
}

fn ffmpeg_codec_profile_name(codec_id: ffmpeg::ffi::AVCodecID, profile: i32) -> String {
    unsafe {
        let name = ffmpeg::ffi::avcodec_profile_name(codec_id, profile);
        if name.is_null() {
            format!("profile-{profile}")
        } else {
            CStr::from_ptr(name).to_string_lossy().into_owned()
        }
    }
}

/// Mathematically exact conversion of straight RGBA8 pixels to premultiplied RGBA8.
///
/// In straight alpha, color components are independent of alpha:
///   R_straight, G_straight, B_straight in [0, 255]
/// In premultiplied alpha, color components are pre-scaled by alpha:
///   R_premul = round(R_straight * A / 255.0)
///
/// Invariants:
/// - Transparent pixels (A = 0) yield exactly RGB = (0, 0, 0), eliminating color bleeding.
/// - Opaque pixels (A = 255) leave RGB unchanged.
/// - Semitransparent pixels are scaled via rounded integer arithmetic: (C * A + 127) / 255.
pub fn convert_straight_to_premultiplied(rgba: &mut [u8]) {
    for pixel in rgba.as_chunks_mut::<4>().0 {
        let a = pixel[3] as u32;
        if a == 255 {
            continue;
        }
        if a == 0 {
            pixel[0] = 0;
            pixel[1] = 0;
            pixel[2] = 0;
            continue;
        }
        pixel[0] = ((pixel[0] as u32 * a + 127) / 255) as u8;
        pixel[1] = ((pixel[1] as u32 * a + 127) / 255) as u8;
        pixel[2] = ((pixel[2] as u32 * a + 127) / 255) as u8;
    }
}

/// Dynamically inspects an FFmpeg pixel format to determine whether it has an alpha plane or channel.
/// Queries FFmpeg's format descriptor table for the AV_PIX_FMT_FLAG_ALPHA flag.
pub fn ffmpeg_pixel_format_has_alpha(format: ffmpeg::format::Pixel) -> bool {
    if let Some(desc) = format.descriptor() {
        unsafe { ((*desc.as_ptr()).flags & (ffmpeg::ffi::AV_PIX_FMT_FLAG_ALPHA as u64)) != 0 }
    } else {
        false
    }
}

/// Canonical decoded video frame produced by VideoDecoder.
/// Contains tightly packed 8-bit RGBA pixel data, geometry, presentation timestamp,
/// time base, pixel format metadata, and explicit alpha mode contract.
#[derive(Debug, Clone)]
pub struct DecodedVideoFrame {
    pub width: u32,
    pub height: u32,
    pub pts: i64,
    pub time_base: (i32, i32),
    pub pixel_format: PixelFormat,
    pub alpha_mode: AlphaMode,
    pub source_pixel_format: String,
    pub color_metadata: VideoColorMetadata,
    pub data: Vec<u8>,
}

impl DecodedVideoFrame {
    /// Sample a pixel at (x, y) coordinates as [R, G, B, A].
    #[inline]
    pub fn get_pixel(&self, x: u32, y: u32) -> [u8; 4] {
        if x >= self.width || y >= self.height {
            return [0, 0, 0, 0];
        }
        let offset = ((y * self.width + x) * 4) as usize;
        if offset + 4 <= self.data.len() {
            [
                self.data[offset],
                self.data[offset + 1],
                self.data[offset + 2],
                self.data[offset + 3],
            ]
        } else {
            [0, 0, 0, 0]
        }
    }

    /// Converts this frame's pixel data in-place to Premultiplied Alpha if it is Straight Alpha.
    /// If the frame is already Premultiplied or Opaque, this is a safe no-op (prevents double premultiplication).
    pub fn to_premultiplied(&mut self) {
        if self.alpha_mode == AlphaMode::Straight {
            convert_straight_to_premultiplied(&mut self.data);
            self.alpha_mode = AlphaMode::Premultiplied;
        }
    }

    /// Consumes the frame and returns it in Premultiplied Alpha mode.
    pub fn into_premultiplied(mut self) -> Self {
        self.to_premultiplied();
        self
    }

    #[inline]
    pub fn is_premultiplied(&self) -> bool {
        self.alpha_mode == AlphaMode::Premultiplied
    }

    #[inline]
    pub fn has_alpha(&self) -> bool {
        self.alpha_mode != AlphaMode::Opaque
    }
}

/// Port of FFmpeg's av_display_rotation_get from libavutil/display.h.
unsafe fn av_display_rotation_get(matrix: *const i32) -> f64 {
    let s0 = *matrix.add(0) as f64; // matrix[0]
    let s1 = *matrix.add(1) as f64; // matrix[1]
    let s3 = *matrix.add(3) as f64; // matrix[3]
    let s4 = *matrix.add(4) as f64; // matrix[4]

    // scale[0] = hypot(matrix[0], matrix[3])
    // scale[1] = hypot(matrix[1], matrix[4])
    let scale0 = s0.hypot(s3);
    let scale1 = s1.hypot(s4);

    if scale0 == 0.0 || scale1 == 0.0 {
        return 0.0;
    }

    // rotation = atan2(matrix[1] / scale[1], matrix[0] / scale[0]) in degrees
    let angle = (s1 / scale1).atan2(s0 / scale0) * 180.0 / std::f64::consts::PI;
    -angle
}

/// Decoder state for sequential frame optimization.
#[derive(Debug, Clone)]
struct DecoderState {
    current_pts: i64,
    last_requested_pts: i64,
    gop_start_pts: i64,
    sequential_hits: u32,
    position: DecoderPosition,
}

/// Whether the decoder's reference chain is safe to continue forward.
///
/// A cancellation can stop packet feeding in the middle of a GOP. In that
/// case `current_pts` is not sufficient evidence that the decoder is usable:
/// the next request must seek back to a keyframe and rebuild the DPB.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DecoderPosition {
    #[allow(dead_code)]
    Positioned,
    Dirty,
}

/// Per-request facts retained by the long-lived decoder. These are deliberately
/// request-scoped rather than cumulative so a performance sample can identify
/// re-seeking and GOP amplification without guessing from elapsed time.
#[derive(Debug, Clone, Copy)]
struct DecodeActivity {
    seek_count: u32,
    seek_time_us: u32,
    frames_decoded: u32,
    hardware_frame_download_us: Option<u64>,
    scale_colorspace_us: u64,
    hardware_frames_downloaded: u32,
    /// How the last request was satisfied. Defaults to `DecodedInRequest` so
    /// pre-existing paths that don't explicitly set a value are not silently
    /// misclassified as cache hits.
    served_from: ServedFrom,
    hw_device_type: Option<&'static str>,
}

impl Default for DecodeActivity {
    fn default() -> Self {
        Self {
            seek_count: 0,
            seek_time_us: 0,
            frames_decoded: 0,
            hardware_frame_download_us: None,
            scale_colorspace_us: 0,
            hardware_frames_downloaded: 0,
            served_from: ServedFrom::DecodedInRequest,
            hw_device_type: None,
        }
    }
}

/// True when a high-speed (keyframe-approximate) playback request has fallen
/// further behind its target than sequential decode can recover. The caller
/// must then snap to a keyframe rather than decode every intermediate frame,
/// otherwise decode time grows with the gap and the preview freezes.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn playback_catchup_exceeded(
    is_playback: bool,
    allow_keyframe_approx: bool,
    is_backward: bool,
    current_pts: i64,
    target_pts: i64,
    window_pts: i64,
) -> bool {
    is_playback
        && allow_keyframe_approx
        && !is_backward
        && current_pts >= 0
        && target_pts - current_pts > window_pts
}

/// Canonical frame-selection acceptance rule shared by scrub, playback,
/// export, and sequential bake.
#[inline]
pub(crate) fn canonical_frame_accepted(frame_ts: f64, requested_ts: f64) -> bool {
    frame_ts >= requested_ts - (1.0 / 60.0)
}

/// Choose FFmpeg's `AVCodecContext::skip_frame` mode for a decode request.
///
/// During high-speed forward shuttle (`is_playback && allow_keyframe_approx && !is_backward`),
/// skipping non-reference (B) frames (`AVDISCARD_NONREF`) cuts raw 4K decode work by
/// 30–60% immediately on first-time open—before any edit proxy finishes caching—while
/// preserving all reference frames so GOP dependencies never corrupt.
/// For 1x playback, paused frames, or reverse decode, always restore `AVDISCARD_DEFAULT`.
pub(crate) fn select_decoder_skip_frame_mode(
    is_playback: bool,
    allow_keyframe_approx: bool,
    is_backward: bool,
) -> ffmpeg::ffi::AVDiscard {
    if is_playback && allow_keyframe_approx && !is_backward {
        ffmpeg::ffi::AVDiscard::AVDISCARD_NONREF
    } else {
        ffmpeg::ffi::AVDiscard::AVDISCARD_DEFAULT
    }
}

impl DecoderState {
    fn new() -> Self {
        Self {
            current_pts: -1,
            last_requested_pts: -1,
            gop_start_pts: -1,
            sequential_hits: 0,
            position: DecoderPosition::Dirty,
        }
    }

    #[allow(dead_code)]
    fn is_dirty(&self) -> bool {
        self.position == DecoderPosition::Dirty
    }

    fn mark_dirty(&mut self) {
        self.position = DecoderPosition::Dirty;
        self.current_pts = -1;
        self.gop_start_pts = -1;
        self.sequential_hits = 0;
    }

    #[allow(dead_code)]
    fn mark_positioned(&mut self) {
        self.position = DecoderPosition::Positioned;
    }

    fn can_decode_forward(&self, target_pts: i64, sequential_window: i64) -> bool {
        if target_pts <= self.current_pts {
            return false;
        }

        let distance = target_pts - self.current_pts;
        let max_distance = if self.sequential_hits >= 3 {
            sequential_window * 2
        } else {
            sequential_window
        };

        distance <= max_distance
    }

    fn update_sequential(&mut self, target_pts: i64) {
        if target_pts > self.last_requested_pts {
            self.sequential_hits += 1;
        } else {
            self.sequential_hits = 0;
        }
        self.last_requested_pts = target_pts;
    }
}

/// The legacy RGBA bake path may receive a decoded PTS a fraction of a frame
/// ahead of the requested timestamp. Treat that bounded backward delta as
/// sequential rather than seeking back to a keyframe. Larger backward jumps
/// still seek so paused scrubbing and explicit timeline seeks remain exact.
pub(crate) fn should_seek_scaled_frame(
    current_pts: i64,
    target_pts: i64,
    pts_tolerance: i64,
    sequential_window: i64,
) -> bool {
    if current_pts < 0 {
        return true;
    }
    if target_pts <= current_pts {
        return current_pts.saturating_sub(target_pts) > pts_tolerance;
    }
    target_pts.saturating_sub(current_pts) > sequential_window
}

#[cfg(target_os = "macos")]
struct CachedMetalFrame {
    pts: i64,
    shared: crate::wgpu_compositor::metal_import::MetalSharedFrame,
    width: u32,
    height: u32,
    color: VideoColorMetadata,
    quality: QualityTier,
    is_approximate: bool,
}

#[cfg(target_os = "windows")]
struct CachedDxgiFrame {
    pts: i64,
    shared: crate::wgpu_compositor::dxgi_import::D3d11SharedFrame,
    width: u32,
    height: u32,
    color: VideoColorMetadata,
    quality: QualityTier,
    is_approximate: bool,
}

/// One decoder per video file — stays alive between frame requests
pub struct VideoDecoder {
    input_ctx: ffmpeg::format::context::Input,
    decoder: ffmpeg::codec::decoder::Video,
    stream_index: usize,
    time_base: ffmpeg::Rational,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    /// Sample Aspect Ratio (pixel shape)
    sar: (i32, i32),
    /// Rotation from container metadata (0, 90, 180, 270)
    rotation: u32,
    /// Stream metadata retained for the native preview/render contract.
    stream_metadata: VideoStreamMetadata,
    /// Decoder state for sequential optimization
    state: DecoderState,
    /// The visible preview often renders the same first frame once while the
    /// session is stopped and again when audio playback starts. Retain only
    /// the last raw frame so that boundary does not force a second FFmpeg
    /// seek/decode before playback has even begun.
    last_raw_nv12: Option<(
        i64,
        Arc<[u8]>,
        Arc<[u8]>,
        u32,
        u32,
        VideoColorMetadata,
        QualityTier,
        bool,
    )>,
    raw_nv12_cache: VecDeque<CachedNv12Frame>,
    /// Retained latest scaled RGBA frame so repeated calls to
    /// `decode_video_frame_scaled` / `decode_frame` at the same timestamp
    /// return identical bytes instead of advancing to the next packet.
    last_scaled_frame: Option<(i64, i64, u32, u32, DecodedVideoFrame)>,
    /// Retained latest zero-copy VideoToolbox frame so repeated paused demands
    /// (e.g., dragging or resizing overlays at a static frame) duplicate the
    /// retained CVPixelBuffer instead of flushing and re-decoding the GOP.
    #[cfg(target_os = "macos")]
    last_metal_frame: Option<CachedMetalFrame>,
    /// Bounded zero-copy GOP backward cache for smooth macOS reverse shuttle
    /// (`J`) and backward scrubbing without re-decoding from the keyframe on
    /// every frame.
    #[cfg(target_os = "macos")]
    metal_gop_cache: VecDeque<CachedMetalFrame>,
    /// Bounded cache of decoded keyframes for instant keyframe-approx shuttle
    /// (`J` -2x/-4x, `L` 2x/4x) without flushing VideoToolbox on repeated hits
    /// to the same GOP.
    #[cfg(target_os = "macos")]
    keyframe_metal_cache: VecDeque<CachedMetalFrame>,
    /// Retained latest zero-copy D3D11VA/DXGI frame for Windows parity.
    #[cfg(target_os = "windows")]
    last_dxgi_frame: Option<CachedDxgiFrame>,
    /// Accumulated microsecond duration spent demuxing packets from container I/O during the last decode request.
    last_demux_us: u32,
    last_decode_activity: DecodeActivity,
    /// Reason the most recent scaled decode request sought, if it sought.
    /// This is bake diagnostics only; it does not alter decode semantics.
    last_scaled_seek_reason: &'static str,
    /// Forward-only reader state owned by background matte bakes.
    sequential_reader_active: bool,
    sequential_reader_started: bool,
    sequential_reader_needs_rewind: bool,
    sequential_reader_cursor_pts: i64,
    sequential_reader_initial_seek: bool,
    /// Frames returned after the first frame from a packet must be retained;
    /// FFmpeg can emit multiple presentation frames for one packet.
    sequential_pending_frames: VecDeque<ffmpeg::frame::Video>,
    /// Most recent decoded frame returned by `next_frame_at_or_after`, keyed
    /// by requested `(out_width, out_height)`. Allows constant-cadence bake
    /// loops (e.g. 30 fps requests over a 25 fps source) to reuse the current
    /// presentation frame whenever `sequential_reader_cursor_pts >= target_pts`
    /// instead of advancing past it or triggering a backward seek.
    last_sequential_frame: Option<(Vec<u8>, u32, u32, u32, u32)>,
    sequential_failure: Option<SequentialDecodeFailure>,
    backward_seek_samples: Vec<(i64, i64, i64)>,
    transfer_site: crate::engine::benchmark::types::HwframeTransferSite,
    /// Debug-only A/B switch. The default preserves the safe dirty recovery;
    /// disabling it is intentionally observable in the session header.
    dirty_recovery_enabled: bool,
}

impl VideoDecoder {
    pub fn is_last_frame_approximate(&self) -> bool {
        self.last_raw_nv12.as_ref().map(|f| f.7).unwrap_or(false)
    }

    pub fn container_format(&self) -> &str {
        &self.stream_metadata.container_format
    }

    pub fn codec_name(&self) -> &str {
        &self.stream_metadata.codec_name
    }

    pub fn is_hardware_accelerated(&self) -> bool {
        self.stream_metadata.is_hardware_accelerated
    }

    pub fn hw_device_type(&self) -> Option<&'static str> {
        self.last_decode_activity.hw_device_type.or_else(|| {
            self.stream_metadata.is_hardware_accelerated.then_some({
                #[cfg(target_os = "windows")]
                {
                    "d3d11va"
                }
                #[cfg(target_os = "macos")]
                {
                    "videotoolbox"
                }
                #[cfg(target_os = "linux")]
                {
                    "vaapi"
                }
                #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
                {
                    "unknown"
                }
            })
        })
    }

    pub fn last_demux_us(&self) -> u32 {
        self.last_demux_us
    }

    pub fn last_scaled_seek_reason(&self) -> &'static str {
        self.last_scaled_seek_reason
    }

    /// Start the isolated bake reader. This performs one cold-start seek and
    /// then consumes presentation frames through `next_frame`.
    pub fn begin_sequential_reader(&mut self, timestamp_secs: f64) -> Result<(), String> {
        let ts = self.clamp_timestamp(timestamp_secs);
        let target_pts = (ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        let did_seek = target_pts > 0 || self.sequential_reader_needs_rewind;
        if did_seek {
            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    target_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret < 0 {
                    return Err(format!("Sequential reader seek failed at {ts}s"));
                }
            }
        }
        self.decoder.flush();
        self.state.current_pts = -1;
        self.state.gop_start_pts = target_pts;
        self.sequential_reader_active = true;
        self.sequential_reader_started = true;
        self.sequential_reader_needs_rewind = false;
        self.sequential_reader_cursor_pts = -1;
        self.sequential_reader_initial_seek = did_seek;
        self.sequential_pending_frames.clear();
        self.last_sequential_frame = None;
        self.sequential_failure = None;
        self.last_decode_activity = DecodeActivity {
            seek_count: u32::from(did_seek),
            served_from: ServedFrom::DecodedInRequest,
            ..DecodeActivity::default()
        };
        self.last_scaled_seek_reason = if did_seek {
            "cold_start_or_dirty"
        } else {
            "none"
        };
        Ok(())
    }

    /// Resume after an explicit interruption. This is the only post-start
    /// operation that may seek in the forward-only bake path.
    pub fn resume_sequential_reader(&mut self) -> Result<(), String> {
        let timestamp_secs = if self.sequential_reader_cursor_pts >= 0 {
            self.sequential_reader_cursor_pts as f64 * self.time_base.0 as f64
                / self.time_base.1 as f64
        } else {
            0.0
        };
        self.begin_sequential_reader(timestamp_secs)
    }

    /// Return the next presentation frame without a timestamp lookup.
    pub fn next_frame(
        &mut self,
        out_width: u32,
        out_height: u32,
    ) -> Result<Option<(Vec<u8>, u32, u32)>, String> {
        if !self.sequential_reader_active || !self.sequential_reader_started {
            self.begin_sequential_reader(0.0)?;
        }

        let mut selected = self.sequential_pending_frames.pop_front();
        if selected.is_none() {
            let decoder_backend = self.decoder_backend_name();
            'packet_loop: for (stream, packet) in self.input_ctx.packets() {
                if stream.index() != self.stream_index {
                    continue;
                }
                if let Err(error) = self.decoder.send_packet(&packet) {
                    let status_code = i32::from(error);
                    self.sequential_failure = Some(SequentialDecodeFailure {
                        kind: "decoder",
                        subkind: "send_packet",
                        status_code: Some(status_code),
                        stage: "decode",
                        pts: Some(self.sequential_reader_cursor_pts),
                        decoder: decoder_backend,
                    });
                    continue;
                }
                let mut frame = ffmpeg::frame::Video::empty();
                while self.decoder.receive_frame(&mut frame).is_ok() {
                    // Preserve every frame returned by this packet. Dropping
                    // frames here makes a sequential reader reach EOF early.
                    // Move `frame` directly instead of calling `frame.clone()`:
                    // ffmpeg-next's `Video::clone()` allocates a fresh frame via
                    // `av_frame_get_buffer` and calls `av_frame_copy`, which
                    // strips hardware surfaces (`hw_frames_ctx` / CVPixelBuffer)
                    // and makes `av_hwframe_transfer_data` fail with EINVAL (-22).
                    if selected.is_none() {
                        selected = Some(frame);
                    } else {
                        self.sequential_pending_frames.push_back(frame);
                    }
                    frame = ffmpeg::frame::Video::empty();
                }
                if selected.is_some() {
                    break 'packet_loop;
                }
            }

            // Encoders with B-frames can hold the final presentation frames
            // until EOF is signalled. Drain that delayed output before
            // declaring the sequential reader exhausted.
            if selected.is_none() && self.decoder.send_eof().is_ok() {
                let mut frame = ffmpeg::frame::Video::empty();
                while self.decoder.receive_frame(&mut frame).is_ok() {
                    if selected.is_none() {
                        selected = Some(frame);
                    } else {
                        self.sequential_pending_frames.push_back(frame);
                    }
                    frame = ffmpeg::frame::Video::empty();
                }
            }
        }

        if let Some(frame) = selected.as_ref() {
            let was_cold = self.sequential_reader_cursor_pts < 0;
            let counted_seek = was_cold && self.sequential_reader_initial_seek;
            let pts = frame.pts().unwrap_or(self.sequential_reader_cursor_pts.max(0));
            self.sequential_reader_cursor_pts = pts;
            self.sequential_reader_initial_seek = false;
            self.state.current_pts = pts;
            self.last_decode_activity = DecodeActivity {
                seek_count: u32::from(counted_seek),
                frames_decoded: 1,
                served_from: ServedFrom::DecodedInRequest,
                ..DecodeActivity::default()
            };
        }

        let Some(frame) = selected else {
            self.sequential_reader_active = false;
            self.sequential_reader_needs_rewind = true;
            if self.sequential_failure.is_none() {
                self.sequential_failure = Some(SequentialDecodeFailure {
                    kind: "decoder",
                    subkind: "eof_before_frame",
                    status_code: Some(ffmpeg::ffi::AVERROR_EOF),
                    stage: "decode",
                    pts: Some(self.sequential_reader_cursor_pts),
                    decoder: self.decoder_backend_name(),
                });
            }
            return Ok(None);
        };
        let hardware_download_started = std::time::Instant::now();
        let cpu_frame = match self.to_cpu_frame(frame) {
            Ok(frame) => frame,
            Err(error) => {
                self.sequential_failure = Some(SequentialDecodeFailure {
                    kind: "decoder",
                    subkind: classify_sequential_error(&error),
                    status_code: parse_status_code(&error),
                    stage: if error.contains("transfer") {
                        "readback"
                    } else {
                        "convert"
                    },
                    pts: Some(self.sequential_reader_cursor_pts),
                    decoder: self.decoder_backend_name(),
                });
                return Err(error);
            }
        };
        if self.stream_metadata.is_hardware_accelerated {
            self.last_decode_activity.hardware_frame_download_us = Some(
                hardware_download_started
                    .elapsed()
                    .as_micros()
                    .min(u64::MAX as u128) as u64,
            );
            self.last_decode_activity.hardware_frames_downloaded = 1;
            self.last_decode_activity.hw_device_type = self.hw_device_type();
        }
        let (display_w, display_h) = self.display_dimensions();
        let (target_w, target_h) = if out_width > 0 && out_height > 0 {
            let display_aspect = display_w as f64 / display_h as f64;
            let target_aspect = out_width as f64 / out_height as f64;
            if (display_aspect - target_aspect).abs() < 0.01 {
                (out_width, out_height)
            } else {
                let scale = (out_width as f64 / display_w as f64)
                    .min(out_height as f64 / display_h as f64);
                let w = (display_w as f64 * scale).round() as u32;
                let h = (display_h as f64 * scale).round() as u32;
                (w.max(1), h.max(1))
            }
        } else {
            (display_w, display_h)
        };
        let (scale_w, scale_h) = if self.rotation == 90 || self.rotation == 270 {
            (target_h, target_w)
        } else {
            (target_w, target_h)
        };
        let convert_started = std::time::Instant::now();
        let scaled = self.scale_to_rgba_explicit(&cpu_frame, scale_w, scale_h)?;
        self.last_decode_activity.scale_colorspace_us = convert_started
            .elapsed()
            .as_micros()
            .min(u64::MAX as u128) as u64;
        let rgba = if self.rotation != 0 {
            Self::rotate_rgba(&scaled, scale_w, scale_h, self.rotation)
        } else {
            scaled
        };
        Ok(Some((rgba, target_w, target_h)))
    }

    /// Consume forward frames until the first presentation frame matching the
    /// exact preview/legacy acceptance rule (`frame_ts >= ts - 1/60`). This
    /// keeps sequential bake frame selection identical to preview (`decode_frame`,
    /// `decode_frame_metal_macos`, `decode_frame_raw_nv12`, `decode_frame_dxgi_windows`)
    /// without seeking between adjacent requests. When the current presentation
    /// frame already satisfies `frame_ts >= ts - 1/60`, reuse the cached frame
    /// instead of advancing past it. On EOF, reuse the final cached frame so
    /// lower-fps clips do not trigger a legacy fallback on their last tick.
    pub fn next_frame_at_or_after(
        &mut self,
        timestamp_secs: f64,
        out_width: u32,
        out_height: u32,
    ) -> Result<Option<(Vec<u8>, u32, u32)>, String> {
        let ts = self.clamp_timestamp(timestamp_secs);
        let frame_ts = self.sequential_reader_cursor_pts as f64 * self.time_base.0 as f64
            / self.time_base.1 as f64;
        if self.sequential_reader_active
            && self.sequential_reader_started
            && self.sequential_reader_cursor_pts >= 0
            && canonical_frame_accepted(frame_ts, ts)
        {
            if let Some((rgba, w, h, req_w, req_h)) = self.last_sequential_frame.as_ref() {
                if *req_w == out_width && *req_h == out_height {
                    self.last_decode_activity = DecodeActivity {
                        seek_count: 0,
                        frames_decoded: 0,
                        served_from: ServedFrom::ReusedCurrent,
                        ..DecodeActivity::default()
                    };
                    return Ok(Some((rgba.clone(), *w, *h)));
                }
            }
        }
        let mut decoded_count = 0u32;
        let mut total_seek_count = 0u32;
        let mut total_hw_downloads = 0u32;
        let mut total_hw_download_us = 0u64;
        let mut total_scale_colorspace_us = 0u64;
        let mut had_hw_download = false;
        let mut hw_device_type = None;
        loop {
            let frame = self.next_frame(out_width, out_height)?;
            total_seek_count = total_seek_count.saturating_add(self.last_decode_activity.seek_count);
            total_hw_downloads =
                total_hw_downloads.saturating_add(self.last_decode_activity.hardware_frames_downloaded);
            total_scale_colorspace_us = total_scale_colorspace_us
                .saturating_add(self.last_decode_activity.scale_colorspace_us);
            if let Some(us) = self.last_decode_activity.hardware_frame_download_us {
                had_hw_download = true;
                total_hw_download_us = total_hw_download_us.saturating_add(us);
            }
            if hw_device_type.is_none() {
                hw_device_type = self.last_decode_activity.hw_device_type;
            }
            if frame.is_some() {
                decoded_count = decoded_count.saturating_add(1);
            } else if let Some((rgba, w, h, req_w, req_h)) = self.last_sequential_frame.as_ref() {
                if *req_w == out_width && *req_h == out_height {
                    // Container/timeline end fell slightly past the final PTS;
                    // match `decode_frame`'s last-available-frame behavior and
                    // keep the sequential reader clean instead of falling back.
                    self.sequential_failure = None;
                    self.last_decode_activity = DecodeActivity {
                        seek_count: total_seek_count,
                        frames_decoded: decoded_count,
                        hardware_frames_downloaded: total_hw_downloads,
                        hardware_frame_download_us: had_hw_download.then_some(total_hw_download_us),
                        scale_colorspace_us: total_scale_colorspace_us,
                        served_from: ServedFrom::ReusedCurrent,
                        hw_device_type,
                        ..DecodeActivity::default()
                    };
                    return Ok(Some((rgba.clone(), *w, *h)));
                }
            }
            let frame_ts = self.sequential_reader_cursor_pts as f64 * self.time_base.0 as f64
                / self.time_base.1 as f64;
            if frame.is_none() || canonical_frame_accepted(frame_ts, ts) {
                if let Some((ref rgba, w, h)) = frame {
                    self.last_sequential_frame =
                        Some((rgba.clone(), w, h, out_width, out_height));
                }
                self.last_decode_activity.seek_count = total_seek_count;
                self.last_decode_activity.frames_decoded = decoded_count;
                self.last_decode_activity.hardware_frames_downloaded = total_hw_downloads;
                self.last_decode_activity.hardware_frame_download_us =
                    had_hw_download.then_some(total_hw_download_us);
                self.last_decode_activity.scale_colorspace_us = total_scale_colorspace_us;
                self.last_decode_activity.hw_device_type = hw_device_type;
                return Ok(frame);
            }
        }
    }

    pub fn backward_seek_samples(&self) -> Vec<(i64, i64, i64)> {
        self.backward_seek_samples.clone()
    }

    pub fn take_sequential_failure(&mut self) -> Option<SequentialDecodeFailure> {
        self.sequential_failure.take()
    }

    pub fn reset_sequential_reader_for_legacy_fallback(&mut self) {
        self.sequential_reader_active = false;
        self.sequential_reader_started = false;
        self.sequential_reader_needs_rewind = true;
        self.sequential_pending_frames.clear();
        self.last_sequential_frame = None;
        self.sequential_reader_cursor_pts = -1;
        self.sequential_reader_initial_seek = false;
        self.decoder.flush();
        self.state.mark_dirty();
    }

    pub fn decoder_backend_name(&self) -> &'static str {
        if self.stream_metadata.is_hardware_accelerated {
            self.hw_device_type().unwrap_or("hardware")
        } else {
            "software"
        }
    }

    pub fn last_decode_activity(
        &self,
    ) -> (
        u32,
        u32,
        u32,
        Option<u64>,
        u64,
        u32,
        ServedFrom,
        Option<&'static str>,
    ) {
        let activity = self.last_decode_activity;
        (
            activity.seek_count,
            activity.seek_time_us,
            activity.frames_decoded,
            activity.hardware_frame_download_us,
            activity.scale_colorspace_us,
            activity.hardware_frames_downloaded,
            activity.served_from,
            activity.hw_device_type,
        )
    }

    fn clamp_timestamp(&self, timestamp_secs: f64) -> f64 {
        let timestamp_secs = timestamp_secs.max(0.0);
        // Still-image demuxers commonly report an unknown/zero container
        // duration. They still expose one decodable video packet, so do not
        // clamp a valid request to a negative timestamp in that case.
        if self.duration > 0.001 {
            timestamp_secs.min(self.duration - 0.001)
        } else {
            timestamp_secs
        }
    }

    fn cancellation_error(&mut self) -> String {
        if self.dirty_recovery_enabled {
            self.state.mark_dirty();
            #[cfg(target_os = "macos")]
            {
                self.last_metal_frame = None;
            }
            #[cfg(target_os = "windows")]
            {
                self.last_dxgi_frame = None;
            }
            crate::engine::ENGINE_TELEMETRY.record_dirty_recovery();
        }
        "Native preview request cancelled".to_string()
    }

    /// Open a general-purpose CPU decoder. Background and legacy callers use
    /// this safe default because they need CPU-readable frames.
    pub fn open(path: &str) -> Result<Self, String> {
        Self::open_internal(path, false, None)
    }

    /// Open a background thumbnail decoder. Filmstrip extraction needs a
    /// stable CPU frame for batch scaling; some VideoToolbox frame surfaces do
    /// not support the transfer formats required by that path (EINVAL/-22).
    pub fn open_software(path: &str) -> Result<Self, String> {
        Self::open_internal(path, false, Some("filmstrip"))
    }

    /// Open an interactive decoder with platform hardware acceleration.
    pub fn open_hardware(path: &str) -> Result<Self, String> {
        Self::open_internal(path, true, Some("preview"))
    }

    /// Open a decoder with an explicit cold-start purpose tag.
    pub fn open_with_purpose(
        path: &str,
        prefer_hardware: bool,
        purpose: Option<&'static str>,
    ) -> Result<Self, String> {
        Self::open_internal(path, prefer_hardware, purpose)
    }

    fn open_internal(
        path: &str,
        prefer_hardware: bool,
        purpose: Option<&'static str>,
    ) -> Result<Self, String> {
        ffmpeg::init().map_err(|e| e.to_string())?;
        ffmpeg::util::log::set_level(configured_ffmpeg_log_level());
        install_ffmpeg_log_callback();

        let mut probe_guard = crate::cold_start::SpanGuard::start("c2_container_open_probe");
        if let Some(p) = purpose {
            probe_guard.set_purpose(p);
        }
        // Bound FFmpeg stream-info probing on preview/filmstrip opens so cold
        // 4K MP4s and 1-hour MKVs do not scan 5 MB / 5s of packets before the
        // first frame. Fall back to default probing if a container needs more
        // bytes to expose its video stream.
        let mut fast_opts = ffmpeg::Dictionary::new();
        fast_opts.set("probesize", "1048576");
        fast_opts.set("analyzeduration", "500000");
        let input_ctx = match ffmpeg::format::input_with_dictionary(&path, fast_opts) {
            Ok(ctx) if ctx.streams().best(ffmpeg::media::Type::Video).is_some() => ctx,
            _ => match ffmpeg::format::input(&path) {
                Ok(ctx) => ctx,
                Err(e) => {
                    probe_guard.set_ok(false);
                    return Err(format!("Cannot open: {}", e));
                }
            },
        };
        let file_size = std::fs::metadata(path).ok().map(|m| m.len());
        let media_loc = crate::cold_start::classify_media_location(std::path::Path::new(path));
        let clip_idx = crate::cold_start::next_clip_index();
        probe_guard.set_clip_info(
            clip_idx,
            Some(input_ctx.format().name().to_string()),
            file_size,
            Some(media_loc),
        );
        probe_guard.finish_ok();

        let stream = input_ctx
            .streams()
            .best(ffmpeg::media::Type::Video)
            .ok_or("No video stream")?;

        let stream_index = stream.index();
        let time_base = stream.time_base();
        let nominal_frame_rate = stream.rate();
        let average_frame_rate = stream.avg_frame_rate();

        let sar = unsafe {
            let codecpar = (*stream.as_ptr()).codecpar;
            if !codecpar.is_null() {
                let sar_num = (*codecpar).sample_aspect_ratio.num;
                let sar_den = (*codecpar).sample_aspect_ratio.den;
                if sar_den > 0 && sar_num > 0 {
                    (sar_num, sar_den)
                } else {
                    (1, 1) // Square pixels
                }
            } else {
                (1, 1)
            }
        };

        let (pixel_format_code, bits_per_raw_sample, color, codec_profile, pixel_format) = unsafe {
            let codecpar = (*stream.as_ptr()).codecpar;
            if codecpar.is_null() {
                (
                    0,
                    0,
                    VideoColorMetadata::default(),
                    "unknown".to_string(),
                    "unknown".to_string(),
                )
            } else {
                (
                    (*codecpar).format,
                    (*codecpar).bits_per_raw_sample.clamp(0, u8::MAX as i32) as u8,
                    color_metadata(
                        (*codecpar).color_range,
                        (*codecpar).color_space,
                        (*codecpar).color_primaries,
                        (*codecpar).color_trc,
                        (*codecpar).chroma_location,
                    ),
                    ffmpeg_codec_profile_name((*codecpar).codec_id, (*codecpar).profile),
                    ffmpeg_pixel_format_name((*codecpar).format),
                )
            }
        };

        let rotation = {
            let mut rot = 0i32;

            for (key, value) in stream.metadata().iter() {
                if key.eq_ignore_ascii_case("rotate") {
                    rot = value.parse::<i32>().unwrap_or(0);
                    break;
                }
            }

            if rot == 0 {
                unsafe {
                    let stream_ptr = stream.as_ptr();
                    let codecpar = (*stream_ptr).codecpar;
                    if !codecpar.is_null() {
                        let nb_sd = (*codecpar).nb_coded_side_data as usize;
                        let sd_arr = (*codecpar).coded_side_data;
                        if !sd_arr.is_null() {
                            for i in 0..nb_sd {
                                let sd = &*sd_arr.add(i);
                                if sd.type_
                                    == ffmpeg::ffi::AVPacketSideDataType::AV_PKT_DATA_DISPLAYMATRIX
                                {
                                    let matrix = sd.data as *const i32;
                                    rot = -(av_display_rotation_get(matrix) as i32);
                                    break;
                                }
                            }
                        }
                    }
                }
            }

            let abs_rot = ((rot % 360) + 360) as u32 % 360;
            match abs_rot {
                r if r > 45 && r <= 135 => 90,
                r if r > 135 && r <= 225 => 180,
                r if r > 225 && r <= 315 => 270,
                _ => 0,
            }
        };

        let duration = input_ctx.duration() as f64 / ffmpeg::ffi::AV_TIME_BASE as f64;
        let codec_name = stream.parameters().id().name().to_string();
        let codec_ctx = ffmpeg::codec::context::Context::from_parameters(stream.parameters())
            .map_err(|e| e.to_string())?;

        // Option 3: Stream Discard Optimization
        // Discard all non-video streams at the demuxer layer so libavformat skips
        // audio, subtitle, and data packets at the lowest C demuxing layer.
        let mut input_ctx = input_ctx;
        crate::filmstrip_engine::demuxer::configure_stream_discard(&mut input_ctx, stream_index);

        let container_format = input_ctx.format().name().to_string();

        let mut codec_guard = crate::cold_start::SpanGuard::start("c2_codec_open");
        if let Some(p) = purpose {
            codec_guard.set_purpose(p);
        }
        let (decoder, width, height, is_hardware_accelerated, hardware_facts) = if prefer_hardware {
            match Self::open_with_hw(codec_ctx, purpose) {
                Ok(res) => res,
                Err(e) => {
                    codec_guard.set_ok(false);
                    return Err(e);
                }
            }
        } else {
            match Self::open_software_codec(codec_ctx) {
                Ok((dec, w, h)) => (dec, w, h, false, HardwareDecodeFacts::default()),
                Err(e) => {
                    codec_guard.set_ok(false);
                    return Err(e);
                }
            }
        };
        codec_guard.finish_ok();

        let stream_metadata = VideoStreamMetadata {
            width,
            height,
            duration_seconds: duration.max(0.0),
            time_base_num: time_base.numerator(),
            time_base_den: time_base.denominator(),
            nominal_frame_rate_num: nominal_frame_rate.numerator(),
            nominal_frame_rate_den: nominal_frame_rate.denominator(),
            average_frame_rate_num: average_frame_rate.numerator(),
            average_frame_rate_den: average_frame_rate.denominator(),
            pixel_format_code,
            bits_per_raw_sample,
            sample_aspect_ratio_num: sar.0,
            sample_aspect_ratio_den: sar.1,
            rotation,
            color,
            container_format,
            codec_name,
            codec_profile,
            pixel_format,
            is_hardware_accelerated,
            default_device_retry: hardware_facts.default_device_retry,
            decode_adapter_vendor_id: hardware_facts.decode_adapter_vendor_id,
            decode_adapter_device_id: hardware_facts.decode_adapter_device_id,
        };

        Ok(Self {
            input_ctx,
            decoder,
            stream_index,
            time_base,
            duration,
            width,
            height,
            sar,
            rotation,
            stream_metadata,
            state: DecoderState::new(),
            last_raw_nv12: None,
            raw_nv12_cache: VecDeque::with_capacity(MAX_RAW_NV12_CACHE_ENTRIES),
            last_scaled_frame: None,
            #[cfg(target_os = "macos")]
            last_metal_frame: None,
            #[cfg(target_os = "macos")]
            metal_gop_cache: VecDeque::with_capacity(12),
            #[cfg(target_os = "macos")]
            keyframe_metal_cache: VecDeque::with_capacity(16),
            #[cfg(target_os = "windows")]
            last_dxgi_frame: None,
            last_demux_us: 0,
            last_decode_activity: DecodeActivity::default(),
            last_scaled_seek_reason: "none",
            sequential_reader_active: false,
            sequential_reader_started: false,
            sequential_reader_needs_rewind: false,
            sequential_reader_cursor_pts: -1,
            sequential_reader_initial_seek: false,
            sequential_pending_frames: VecDeque::new(),
            last_sequential_frame: None,
            sequential_failure: None,
            backward_seek_samples: Vec::with_capacity(10),
            // A decoder request without an explicit playback/lookahead label
            // is a user-driven seek by default. Keeping a concrete site here
            // prevents hardware downloads from disappearing into an unknown
            // telemetry bucket.
            transfer_site: crate::engine::benchmark::types::HwframeTransferSite::Seek,
            dirty_recovery_enabled: crate::runtime_profile::resolve_runtime_flag_profile()
                .dirty_recovery_enabled(),
        })
    }

    /// Return the stream-level metadata used to configure native rendering.
    pub fn metadata(&self) -> VideoStreamMetadata {
        self.stream_metadata.clone()
    }

    pub fn set_transfer_site(
        &mut self,
        site: crate::engine::benchmark::types::HwframeTransferSite,
    ) {
        self.transfer_site = site;
    }

    /// Associates FFmpeg callback messages with the active preview request.
    /// The map is keyed by the AVCodecContext pointer passed to FFmpeg's log
    /// callback, so codec worker-thread messages retain their provenance even
    /// when decoding is performed asynchronously.
    #[allow(dead_code)]
    pub(crate) fn enter_ffmpeg_log_context(
        &self,
        stream_key: &str,
        request_id: &str,
    ) -> FfmpegLogContextGuard {
        let decoder_key = unsafe { self.decoder.as_ptr() as usize };
        let context = FfmpegLogContext {
            stream_key: sanitize_ffmpeg_context_id(stream_key),
            request_id: sanitize_ffmpeg_context_id(request_id),
        };
        let previous = ffmpeg_log_contexts()
            .lock()
            .ok()
            .and_then(|mut contexts| contexts.insert(decoder_key, context));
        FfmpegLogContextGuard {
            decoder_key,
            previous,
        }
    }

    /// Estimated duration in seconds of a single video frame.
    pub fn frame_duration_secs(&self) -> f64 {
        let stream_fps = if self.stream_metadata.average_frame_rate_den > 0
            && self.stream_metadata.average_frame_rate_num > 0
        {
            self.stream_metadata.average_frame_rate_num as f64
                / self.stream_metadata.average_frame_rate_den as f64
        } else if self.stream_metadata.nominal_frame_rate_den > 0
            && self.stream_metadata.nominal_frame_rate_num > 0
        {
            self.stream_metadata.nominal_frame_rate_num as f64
                / self.stream_metadata.nominal_frame_rate_den as f64
        } else {
            30.0
        };
        (1.0f64 / stream_fps.max(1.0f64)).min(0.2f64)
    }

    /// Current sequential decoder PTS position.
    pub fn sequential_position(&self) -> i64 {
        self.state.current_pts
    }

    /// Describe the actual decoded frame, rather than only the encoded stream.
    pub fn frame_metadata(&self, frame: &ffmpeg::frame::Video) -> DecodedFrameMetadata {
        let raw = unsafe { &*frame.as_ptr() };
        let pts = frame.pts();
        let best_effort_pts = if raw.best_effort_timestamp >= 0 {
            Some(raw.best_effort_timestamp)
        } else {
            None
        };
        let pts_seconds = best_effort_pts.or(pts).map(|value| {
            value as f64 * self.time_base.numerator() as f64 / self.time_base.denominator() as f64
        });

        DecodedFrameMetadata {
            pts,
            best_effort_pts,
            pts_seconds,
            width: frame.width(),
            height: frame.height(),
            pixel_format: pixel_format_name(frame),
            linesize_y: if frame.planes() > 0 {
                frame.stride(0).min(i32::MAX as usize) as i32
            } else {
                0
            },
            // RGB/still-image frames can have one packed plane. UV stride is
            // only meaningful for planar YUV formats.
            linesize_uv: if frame.planes() > 1 {
                frame.stride(1).min(i32::MAX as usize) as i32
            } else {
                0
            },
            sample_aspect_ratio_num: raw.sample_aspect_ratio.num,
            sample_aspect_ratio_den: raw.sample_aspect_ratio.den,
            color: color_metadata(
                raw.color_range,
                raw.colorspace,
                raw.color_primaries,
                raw.color_trc,
                raw.chroma_location,
            ),
        }
    }

    pub fn display_dimensions(&self) -> (u32, u32) {
        let geom = DisplayGeometry::from_encoded(self.width, self.height, self.sar, self.rotation);
        (geom.display_width, geom.display_height)
    }

    pub fn sar(&self) -> (i32, i32) {
        self.sar
    }

    pub fn rotation(&self) -> u32 {
        self.rotation
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn fps(&self) -> f64 {
        let average = self.stream_metadata.average_frame_rate_num as f64
            / self.stream_metadata.average_frame_rate_den as f64;
        if average.is_finite() && average > 0.0 {
            return average;
        }

        let nominal = self.stream_metadata.nominal_frame_rate_num as f64
            / self.stream_metadata.nominal_frame_rate_den as f64;
        if nominal.is_finite() && nominal > 0.0 {
            return nominal;
        }

        // VFR streams may not expose a usable rate. Keep the legacy fallback
        // for callers that require a display rate, but do not derive FPS from
        // the timestamp time base.
        30.0
    }

    /// Select the only hardware frame type backed by the device attached to
    /// this process. A codec can offer several hardware types; choosing an
    /// arbitrary one produces frames with no compatible device context.
    fn platform_hw_pixel_format() -> Option<ffmpeg::ffi::AVPixelFormat> {
        #[cfg(target_os = "macos")]
        {
            Some(ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_VIDEOTOOLBOX)
        }
        #[cfg(target_os = "windows")]
        {
            Some(ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_D3D11)
        }
        #[cfg(target_os = "linux")]
        {
            Some(ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_VAAPI)
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
        {
            None
        }
    }

    fn is_hwaccel_format(format: ffmpeg::ffi::AVPixelFormat) -> bool {
        unsafe {
            let desc = ffmpeg::ffi::av_pix_fmt_desc_get(format);
            if desc.is_null() {
                return false;
            }
            ((*desc).flags & ffmpeg::ffi::AV_PIX_FMT_FLAG_HWACCEL as u64) != 0
        }
    }

    /// FFmpeg's get_format callback must always return one of the formats it
    /// was offered. Returning AV_PIX_FMT_NONE means "no format", not "use
    /// software", and can leave a decoder producing an invalid AVFrame.
    fn select_decoder_pixel_format(
        offered: &[ffmpeg::ffi::AVPixelFormat],
        preferred_hardware_format: Option<ffmpeg::ffi::AVPixelFormat>,
    ) -> ffmpeg::ffi::AVPixelFormat {
        if let Some(preferred) = preferred_hardware_format {
            if offered.contains(&preferred) {
                return preferred;
            }
        }

        // When hardware acceleration is not preferred or not supported,
        // we MUST select a software pixel format and reject any hardware formats
        // (such as AV_PIX_FMT_VIDEOTOOLBOX) that FFmpeg might place first in `offered`.
        offered
            .iter()
            .copied()
            .find(|format| {
                *format != ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE
                    && !Self::is_hwaccel_format(*format)
            })
            .or_else(|| {
                offered
                    .iter()
                    .copied()
                    .find(|format| *format != ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE)
            })
            .unwrap_or(ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE)
    }

    #[cfg(target_os = "windows")]
    unsafe fn d3d11va_adapter_ids(
        device_ref: *mut ffmpeg::ffi::AVBufferRef,
    ) -> (Option<u32>, Option<u32>) {
        use windows::core::Interface;
        use windows::Win32::Graphics::Direct3D11::ID3D11Device;
        use windows::Win32::Graphics::Dxgi::IDXGIDevice;

        #[repr(C)]
        struct AVD3D11VADeviceContext {
            device: *mut std::ffi::c_void,
            _device_context: *mut std::ffi::c_void,
            _video_device: *mut std::ffi::c_void,
            _video_context: *mut std::ffi::c_void,
            _lock: Option<unsafe extern "C" fn(*mut std::ffi::c_void)>,
            _unlock: Option<unsafe extern "C" fn(*mut std::ffi::c_void)>,
            _lock_ctx: *mut std::ffi::c_void,
        }

        if device_ref.is_null() || (*device_ref).data.is_null() {
            return (None, None);
        }
        let device_context = (*((*device_ref).data as *mut ffmpeg::ffi::AVHWDeviceContext)).hwctx
            as *mut AVD3D11VADeviceContext;
        if device_context.is_null() || (*device_context).device.is_null() {
            return (None, None);
        }

        let raw_device = (*device_context).device;
        let Some(device) = <ID3D11Device as Interface>::from_raw_borrowed(&raw_device) else {
            return (None, None);
        };
        let Ok(dxgi_device) = device.cast::<IDXGIDevice>() else {
            return (None, None);
        };
        let Ok(adapter) = dxgi_device.GetAdapter() else {
            return (None, None);
        };
        let Ok(desc) = adapter.GetDesc() else {
            return (None, None);
        };
        (Some(desc.VendorId), Some(desc.DeviceId))
    }

    #[cfg(target_os = "windows")]
    unsafe fn configure_d3d11va_shared_frames(
        ctx: *mut ffmpeg::ffi::AVCodecContext,
        chosen: ffmpeg::ffi::AVPixelFormat,
    ) {
        #[repr(C)]
        struct AVD3D11VAFramesContext {
            texture: *mut std::ffi::c_void,
            bind_flags: u32,
            misc_flags: u32,
        }

        if ctx.is_null() || (*ctx).hw_device_ctx.is_null() {
            return;
        }

        if !(*ctx).hw_frames_ctx.is_null() {
            ffmpeg::ffi::av_buffer_unref(&mut (*ctx).hw_frames_ctx);
        }

        let mut frames_ref = std::ptr::null_mut();
        let ret = ffmpeg::ffi::avcodec_get_hw_frames_parameters(
            ctx,
            (*ctx).hw_device_ctx,
            chosen,
            &mut frames_ref,
        );
        if ret < 0 || frames_ref.is_null() {
            log::debug!(
                "[VideoDecoder] avcodec_get_hw_frames_parameters returned {ret}; using default hw frames"
            );
            return;
        }

        let frames_ctx = (*frames_ref).data as *mut ffmpeg::ffi::AVHWFramesContext;
        if frames_ctx.is_null() {
            ffmpeg::ffi::av_buffer_unref(&mut frames_ref);
            return;
        }

        let hwctx = (*frames_ctx).hwctx as *mut AVD3D11VAFramesContext;
        // On dual-GPU Windows laptops (NVIDIA Optimus / AMD Switchable), if D3D11VA
        // fell back to a different physical adapter than wgpu DX12, do not request
        // SHARED_NTHANDLE (cross-adapter shared handles fail on import).
        let (decode_vendor, decode_device) = Self::d3d11va_adapter_ids((*ctx).hw_device_ctx);
        let adapter_matches_wgpu = match (decode_vendor, decode_device) {
            (Some(v), Some(d)) => {
                crate::wgpu_compositor::adapter_selector::is_selected_adapter_match(v, d)
            }
            _ => true,
        };
        if !adapter_matches_wgpu {
            log::warn!(
                "[VideoDecoder] D3D11VA adapter ({:?}:{:?}) differs from wgpu DX12 adapter; skipping SHARED_NTHANDLE to avoid cross-adapter DXGI failures",
                decode_vendor,
                decode_device
            );
            ffmpeg::ffi::av_buffer_unref(&mut frames_ref);
            return;
        }
        if !hwctx.is_null() {
            // D3D11_RESOURCE_MISC_SHARED (0x2) | D3D11_RESOURCE_MISC_SHARED_NTHANDLE (0x800)
            (*hwctx).misc_flags |= 0x802;
            // D3D11_BIND_DECODER (0x200) | D3D11_BIND_SHADER_RESOURCE (0x8)
            (*hwctx).bind_flags |= 0x208;
        }

        let init_ret = ffmpeg::ffi::av_hwframe_ctx_init(frames_ref);
        if init_ret >= 0 {
            (*ctx).hw_frames_ctx = frames_ref;
            log::info!(
                "[VideoDecoder] D3D11VA hw_frames_ctx configured with SHARED_NTHANDLE (0x802)"
            );
        } else {
            log::warn!(
                "[VideoDecoder] av_hwframe_ctx_init failed ({init_ret}); falling back to default FFmpeg frames"
            );
            ffmpeg::ffi::av_buffer_unref(&mut frames_ref);
        }
    }

    #[cfg(target_os = "macos")]
    pub fn macos_supports_hw_av1() -> bool {
        #[link(name = "VideoToolbox", kind = "framework")]
        extern "C" {
            fn VTIsHardwareDecodeSupported(codec_type: u32) -> bool;
        }
        // kCMVideoCodecType_AV1 = 'av01' = 0x61763031
        const K_CM_VIDEO_CODEC_TYPE_AV1: u32 = u32::from_be_bytes(*b"av01");
        unsafe { VTIsHardwareDecodeSupported(K_CM_VIDEO_CODEC_TYPE_AV1) }
    }

    unsafe extern "C" fn get_hw_format(
        #[allow(unused_variables)] ctx: *mut ffmpeg::ffi::AVCodecContext,
        pix_fmts: *const ffmpeg::ffi::AVPixelFormat,
    ) -> ffmpeg::ffi::AVPixelFormat {
        if pix_fmts.is_null() {
            return ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE;
        }

        // FFmpeg guarantees a NONE-terminated list. Materialize it before
        // selection so the policy is independently testable and never falls
        // through to an invalid format.
        let mut offered = Vec::new();
        let mut current = pix_fmts;
        while *current != ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE {
            offered.push(*current);
            current = current.add(1);
        }

        #[cfg(target_os = "macos")]
        let preferred_hw = if !ctx.is_null()
            && (*ctx).codec_id == ffmpeg::ffi::AVCodecID::AV_CODEC_ID_AV1
            && !Self::macos_supports_hw_av1()
        {
            None
        } else {
            Self::platform_hw_pixel_format()
        };

        #[cfg(not(target_os = "macos"))]
        let preferred_hw = Self::platform_hw_pixel_format();

        let chosen = Self::select_decoder_pixel_format(&offered, preferred_hw);
        #[cfg(target_os = "windows")]
        if chosen == ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_D3D11 {
            Self::configure_d3d11va_shared_frames(ctx, chosen);
        }
        chosen
    }

    /// A hardware device is attached only when the selected codec explicitly
    /// supports that device through AVCodecContext::hw_device_ctx.
    fn codec_supports_hw_device(
        ctx: &ffmpeg::codec::context::Context,
        hw_type: ffmpeg::ffi::AVHWDeviceType,
    ) -> bool {
        unsafe {
            let raw_ctx = ctx.as_ptr();
            let mut codec = (*raw_ctx).codec;
            if codec.is_null() {
                codec = ffmpeg::ffi::avcodec_find_decoder((*raw_ctx).codec_id);
            }
            if codec.is_null() {
                return false;
            }

            #[cfg(target_os = "macos")]
            if hw_type == ffmpeg::ffi::AVHWDeviceType::AV_HWDEVICE_TYPE_VIDEOTOOLBOX
                && (*raw_ctx).codec_id == ffmpeg::ffi::AVCodecID::AV_CODEC_ID_AV1
                && !Self::macos_supports_hw_av1()
            {
                log::info!(
                    "[VideoDecoder] VideoToolbox AV1 hardware decode not supported on this Mac; using software decode (dav1d)"
                );
                return false;
            }

            let required_method = ffmpeg::ffi::AV_CODEC_HW_CONFIG_METHOD_HW_DEVICE_CTX as i32;
            let mut index = 0;
            loop {
                let config = ffmpeg::ffi::avcodec_get_hw_config(codec, index);
                if config.is_null() {
                    return false;
                }
                if (*config).device_type == hw_type && ((*config).methods & required_method) != 0 {
                    return true;
                }
                index += 1;
            }
        }
    }

    unsafe extern "C" fn get_sw_format(
        _ctx: *mut ffmpeg::ffi::AVCodecContext,
        pix_fmts: *const ffmpeg::ffi::AVPixelFormat,
    ) -> ffmpeg::ffi::AVPixelFormat {
        if pix_fmts.is_null() {
            return ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE;
        }

        let mut offered = Vec::new();
        let mut current = pix_fmts;
        while *current != ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE {
            offered.push(*current);
            current = current.add(1);
        }

        Self::select_decoder_pixel_format(&offered, None)
    }

    fn open_software_codec(
        mut ctx: ffmpeg::codec::context::Context,
    ) -> Result<(ffmpeg::codec::decoder::Video, u32, u32), String> {
        let thread_count = std::thread::available_parallelism()
            .map(|p| p.get())
            .unwrap_or(4)
            .clamp(2, 8) as i32;

        unsafe {
            if !ctx.as_mut_ptr().is_null() {
                (*ctx.as_mut_ptr()).get_format = Some(Self::get_sw_format);
                (*ctx.as_mut_ptr()).thread_count = thread_count;
                (*ctx.as_mut_ptr()).thread_type =
                    ffmpeg::ffi::FF_THREAD_FRAME | ffmpeg::ffi::FF_THREAD_SLICE;
            }
        }

        let is_av1 = unsafe {
            !ctx.as_ptr().is_null()
                && (*ctx.as_ptr()).codec_id == ffmpeg::ffi::AVCodecID::AV_CODEC_ID_AV1
        };

        let mut decoder = if is_av1 {
            if let Some(dav1d) = ffmpeg::codec::decoder::find_by_name("libdav1d") {
                log::debug!("[VideoDecoder] Found libdav1d software decoder for AV1");
                ctx.decoder().open_as(dav1d).and_then(|c| c.video())
            } else {
                ctx.decoder().video()
            }
        } else {
            ctx.decoder().video()
        }
        .map_err(|e| e.to_string())?;

        unsafe {
            if !decoder.as_ptr().is_null() {
                (*decoder.as_mut_ptr()).get_format = Some(Self::get_sw_format);
            }
        }

        let w = decoder.width();
        let h = decoder.height();
        Ok((decoder, w, h))
    }

    fn open_with_hw(
        mut ctx: ffmpeg::codec::context::Context,
        purpose: Option<&'static str>,
    ) -> Result<
        (
            ffmpeg::codec::decoder::Video,
            u32,
            u32,
            bool,
            HardwareDecodeFacts,
        ),
        String,
    > {
        #[cfg(target_os = "macos")]
        let hw_types: &[ffmpeg::ffi::AVHWDeviceType] =
            &[ffmpeg::ffi::AVHWDeviceType::AV_HWDEVICE_TYPE_VIDEOTOOLBOX];
        #[cfg(target_os = "windows")]
        let hw_types: &[ffmpeg::ffi::AVHWDeviceType] =
            &[ffmpeg::ffi::AVHWDeviceType::AV_HWDEVICE_TYPE_D3D11VA];
        #[cfg(target_os = "linux")]
        let hw_types: &[ffmpeg::ffi::AVHWDeviceType] =
            &[ffmpeg::ffi::AVHWDeviceType::AV_HWDEVICE_TYPE_VAAPI];
        #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
        let hw_types: &[ffmpeg::ffi::AVHWDeviceType] = &[];

        let mut hardware_facts = HardwareDecodeFacts::default();
        for &hw_type in hw_types {
            if !Self::codec_supports_hw_device(&ctx, hw_type) {
                log::debug!(
                    "[VideoDecoder] codec has no compatible hardware-device configuration for {hw_type:?}; using software decode"
                );
                continue;
            }
            unsafe {
                #[cfg(target_os = "windows")]
                let device_arg = if hw_type == ffmpeg::ffi::AVHWDeviceType::AV_HWDEVICE_TYPE_D3D11VA
                {
                    crate::wgpu_compositor::adapter_selector::get_selected_dxgi_adapter_index()
                        .and_then(|idx| std::ffi::CString::new(idx.to_string()).ok())
                } else {
                    None
                };
                #[cfg(not(target_os = "windows"))]
                let device_arg: Option<std::ffi::CString> = None;

                let device_ptr = device_arg
                    .as_ref()
                    .map(|s| s.as_ptr())
                    .unwrap_or(std::ptr::null());

                let mut hw_ctx = std::ptr::null_mut();
                let mut hw_guard = crate::cold_start::SpanGuard::start("c2_hw_device_create");
                if let Some(p) = purpose {
                    hw_guard.set_purpose(p);
                }
                let mut ret = ffmpeg::ffi::av_hwdevice_ctx_create(
                    &mut hw_ctx,
                    hw_type,
                    device_ptr,
                    std::ptr::null_mut(),
                    0,
                );

                if ret < 0 && !device_ptr.is_null() {
                    log::warn!(
                        "[VideoDecoder] av_hwdevice_ctx_create failed with DXGI adapter {:?}; retrying with default device",
                        device_arg
                    );
                    ret = ffmpeg::ffi::av_hwdevice_ctx_create(
                        &mut hw_ctx,
                        hw_type,
                        std::ptr::null(),
                        std::ptr::null_mut(),
                        0,
                    );
                    hardware_facts.default_device_retry = true;
                }

                if ret >= 0 && !hw_ctx.is_null() {
                    hw_guard.finish_ok();
                    (*ctx.as_mut_ptr()).hw_device_ctx = ffmpeg::ffi::av_buffer_ref(hw_ctx);
                    ffmpeg::ffi::av_buffer_unref(&mut hw_ctx);
                    (*ctx.as_mut_ptr()).get_format = Some(Self::get_hw_format);
                    let thread_count = std::thread::available_parallelism()
                        .map(|p| p.get())
                        .unwrap_or(4)
                        .clamp(2, 8) as i32;
                    (*ctx.as_mut_ptr()).thread_count = thread_count;
                    (*ctx.as_mut_ptr()).thread_type =
                        ffmpeg::ffi::FF_THREAD_FRAME | ffmpeg::ffi::FF_THREAD_SLICE;
                    #[cfg(target_os = "windows")]
                    let hw_device_ctx = (*ctx.as_mut_ptr()).hw_device_ctx;
                    let decoder = ctx.decoder().video().map_err(|e| e.to_string())?;
                    let w = decoder.width();
                    let h = decoder.height();
                    #[cfg(target_os = "windows")]
                    if hw_type == ffmpeg::ffi::AVHWDeviceType::AV_HWDEVICE_TYPE_D3D11VA {
                        let (vendor_id, device_id) = Self::d3d11va_adapter_ids(hw_device_ctx);
                        hardware_facts.decode_adapter_vendor_id = vendor_id;
                        hardware_facts.decode_adapter_device_id = device_id;
                    }
                    return Ok((decoder, w, h, true, hardware_facts));
                } else {
                    hw_guard.set_ok(false);
                }
            }
        }

        // No compatible device is an expected capability outcome, not a
        // partially initialized decoder. Re-open using the normal software
        // format negotiation path.
        Self::open_software_codec(ctx).map(|(d, w, h)| (d, w, h, false, hardware_facts))
    }

    /// Decode a single frame at full display resolution (no thumbnail scaling).
    ///
    /// Used by the pyramid pipeline: decode once at full res → pass to
    /// `downsample_pyramid()` which produces L0–L3 in parallel via LANCZOS.
    ///
    /// Returns raw RGBA bytes scaled to fit within `(max_w, max_h)` while preserving
    /// aspect ratio (or full display resolution if `max_w == 0 || max_h == 0`).
    pub fn decode_frame_scaled(
        &mut self,
        timestamp_secs: f64,
        max_w: u32,
        max_h: u32,
    ) -> Result<(Vec<u8>, u32, u32), String> {
        let ts = self.clamp_timestamp(timestamp_secs);
        let target_pts = (ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        let sequential_window = (2.0 * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        self.state.update_sequential(target_pts);

        let needs_seek = self.state.current_pts < 0
            || target_pts < self.state.current_pts
            || !self.state.can_decode_forward(target_pts, sequential_window);

        if needs_seek {
            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    target_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret < 0 {
                    return Err(format!("Seek failed at {}s", ts));
                }
            }
            self.decoder.flush();
            self.state.current_pts = -1;
            self.state.gop_start_pts = target_pts;
        }

        let mut best_frame = ffmpeg::frame::Video::empty();
        let mut found = false;

        'decode: for (stream, packet) in self.input_ctx.packets() {
            if stream.index() != self.stream_index {
                continue;
            }
            if self.decoder.send_packet(&packet).is_err() {
                continue;
            }
            let mut frame = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut frame).is_ok() {
                let pts = frame.pts().unwrap_or(0);
                self.state.current_pts = pts;
                let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                if canonical_frame_accepted(frame_ts, ts) {
                    best_frame = frame;
                    found = true;
                    break 'decode;
                }
                best_frame = frame;
                frame = ffmpeg::frame::Video::empty();
            }
        }

        if !found && best_frame.width() == 0 {
            return Err(format!("No frame found at {}s", ts));
        }

        let cpu_frame = self.to_cpu_frame(best_frame)?;
        let (display_w, display_h) = self.display_dimensions();

        let (target_w, target_h) =
            if max_w > 0 && max_h > 0 && (display_w > max_w || display_h > max_h) {
                let scale = (max_w as f64 / display_w as f64).min(max_h as f64 / display_h as f64);
                let w = (((display_w as f64 * scale).round() as u32).max(1) + 1) & !1;
                let h = (((display_h as f64 * scale).round() as u32).max(1) + 1) & !1;
                (w, h)
            } else {
                (display_w, display_h)
            };

        // Account for rotation when choosing scale target
        let (scale_w, scale_h) = if self.rotation == 90 || self.rotation == 270 {
            (target_h, target_w)
        } else {
            (target_w, target_h)
        };

        // Scale YUV → RGBA
        let scaled = self.scale_to_rgba_explicit(&cpu_frame, scale_w, scale_h)?;

        let rgba = if self.rotation != 0 {
            Self::rotate_rgba(&scaled, scale_w, scale_h, self.rotation)
        } else {
            scaled
        };

        Ok((rgba, target_w, target_h))
    }

    /// Returns raw RGBA bytes at `(display_w, display_h)` after SAR correction
    /// and rotation. No downsampling is applied here.
    pub fn decode_frame_full_res(
        &mut self,
        timestamp_secs: f64,
    ) -> Result<(Vec<u8>, u32, u32), String> {
        self.decode_frame_scaled(timestamp_secs, 0, 0)
    }

    /// Decode multiple frames in a single forward pass, scaled to fit within
    /// `(max_w, max_h)` to prevent allocating multi-gigabyte uncompressed RGBA buffers
    /// for 4K/8K timeline filmstrip generation.
    pub fn decode_frames_batch_scaled(
        &mut self,
        target_timestamps_secs: &[f64],
        max_w: u32,
        max_h: u32,
    ) -> Result<BatchDecodeResult, String> {
        if target_timestamps_secs.is_empty() {
            return Ok(BatchDecodeResult {
                frames: Vec::new(),
                seek_elapsed: Duration::ZERO,
                decode_elapsed: Duration::ZERO,
            });
        }

        let first_ts = self.clamp_timestamp(target_timestamps_secs[0]);
        let first_target_pts =
            (first_ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        let sequential_window = (2.0 * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        self.state.update_sequential(first_target_pts);

        let needs_seek = self.state.current_pts < 0
            || first_target_pts < self.state.current_pts
            || !self
                .state
                .can_decode_forward(first_target_pts, sequential_window);

        let seek_elapsed = if needs_seek {
            let seek_start = Instant::now();
            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    first_target_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret < 0 {
                    return Err(format!("Seek failed at {}s", first_ts));
                }
            }
            self.decoder.flush();
            self.state.current_pts = -1;
            self.state.gop_start_pts = first_target_pts;
            seek_start.elapsed()
        } else {
            Duration::ZERO
        };

        let (display_w, display_h) = self.display_dimensions();
        let (target_w, target_h) =
            if max_w > 0 && max_h > 0 && (display_w > max_w || display_h > max_h) {
                let scale = (max_w as f64 / display_w as f64).min(max_h as f64 / display_h as f64);
                let w = (((display_w as f64 * scale).round() as u32).max(1) + 1) & !1;
                let h = (((display_h as f64 * scale).round() as u32).max(1) + 1) & !1;
                (w, h)
            } else {
                (display_w, display_h)
            };

        let (scale_w, scale_h) = if self.rotation == 90 || self.rotation == 270 {
            (target_h, target_w)
        } else {
            (target_w, target_h)
        };

        let mut cpu_frames = Vec::with_capacity(target_timestamps_secs.len());
        let mut next_target_idx = 0;

        let decode_start = Instant::now();
        'packet_loop: for (stream, packet) in self.input_ctx.packets() {
            if stream.index() != self.stream_index {
                continue;
            }
            if self.decoder.send_packet(&packet).is_err() {
                continue;
            }
            let mut frame = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut frame).is_ok() {
                let pts = frame.pts().unwrap_or(0);
                self.state.current_pts = pts;
                let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;

                let mut transferred_cpu_frame: Option<ffmpeg::frame::Video> = None;

                while next_target_idx < target_timestamps_secs.len() {
                    let target_ts = target_timestamps_secs[next_target_idx];
                    if frame_ts >= target_ts - (1.0 / 60.0) {
                        let cpu_frame = match &transferred_cpu_frame {
                            Some(cached) => cached.clone(),
                            None => {
                                let cpu = Self::hw_to_cpu_frame(
                                    frame.clone(),
                                    crate::engine::benchmark::types::HwframeTransferSite::Filmstrip,
                                )?;
                                transferred_cpu_frame = Some(cpu.clone());
                                cpu
                            }
                        };
                        cpu_frames.push((target_ts, cpu_frame));
                        next_target_idx += 1;
                    } else {
                        break;
                    }
                }

                if next_target_idx >= target_timestamps_secs.len() {
                    break 'packet_loop;
                }
                frame = ffmpeg::frame::Video::empty();
            }
        }
        let decode_elapsed = decode_start.elapsed();

        let mut results = Vec::with_capacity(cpu_frames.len());
        for (target_ts, cpu_frame) in cpu_frames {
            let convert_start = Instant::now();
            let (scaled, conversion_fast_path) =
                self.scale_to_rgba_explicit_with_path(&cpu_frame, scale_w, scale_h)?;
            let convert_elapsed = convert_start.elapsed();
            let rgba = if self.rotation != 0 {
                Self::rotate_rgba(&scaled, scale_w, scale_h, self.rotation)
            } else {
                scaled
            };
            results.push(BatchDecodedFrame {
                target_ts_secs: target_ts,
                rgba,
                width: target_w,
                height: target_h,
                convert_elapsed,
                conversion_fast_path,
            });
        }

        Ok(BatchDecodeResult {
            frames: results,
            seek_elapsed,
            decode_elapsed,
        })
    }

    /// Decode multiple frames in a single forward pass under one lock hold.
    ///
    /// The input `target_timestamps_secs` should be sorted ascending.
    /// Performs a single seek before the first timestamp, then streams packets
    /// forward continuously through the GOP without repeated seeking or decoder resets.
    ///
    /// Returns `(target_ts, rgba, display_w, display_h)` for each satisfied target.
    pub fn decode_frames_batch_full_res(
        &mut self,
        target_timestamps_secs: &[f64],
    ) -> Result<BatchDecodeResult, String> {
        self.decode_frames_batch_scaled(target_timestamps_secs, 0, 0)
    }

    /// Fast keyframe decode for poster frames / library thumbnails.
    ///
    /// Seeks to the nearest keyframe at or before target_time and immediately returns
    /// the first decoded frame without walking intermediate GOP packets.
    /// This completes in ~5-15ms (1 packet decode) regardless of GOP length.
    pub fn decode_keyframe_frame(
        &mut self,
        timestamp_secs: f64,
        out_width: u32,
        out_height: u32,
    ) -> Result<Vec<u8>, String> {
        let _start = std::time::Instant::now();
        let ts = self.clamp_timestamp(timestamp_secs);
        let target_pts = (ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;

        let seek_start = std::time::Instant::now();
        unsafe {
            let ret = ffmpeg::ffi::av_seek_frame(
                self.input_ctx.as_mut_ptr(),
                self.stream_index as i32,
                target_pts,
                ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
            );
            if ret < 0 {
                return self.decode_frame(timestamp_secs, out_width, out_height);
            }
        }
        self.decoder.flush();
        self.state.current_pts = -1;
        self.state.gop_start_pts = target_pts;
        let _seek_elapsed = seek_start.elapsed();

        let mut best_frame = ffmpeg::frame::Video::empty();
        let mut _packets_decoded = 0u32;

        'decode_kf: for (stream, packet) in self.input_ctx.packets() {
            if stream.index() != self.stream_index {
                continue;
            }
            if self.decoder.send_packet(&packet).is_err() {
                continue;
            }
            _packets_decoded += 1;

            let mut frame = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut frame).is_ok() {
                if frame.width() > 0 && frame.height() > 0 {
                    best_frame = frame;
                    break 'decode_kf;
                }
            }
        }

        if best_frame.width() == 0 || best_frame.height() == 0 {
            return self.decode_frame(timestamp_secs, out_width, out_height);
        }

        let cpu_frame = self.to_cpu_frame(best_frame)?;
        let (display_w, display_h) = self.display_dimensions();
        let display_aspect = display_w as f64 / display_h as f64;
        let target_aspect = out_width as f64 / out_height as f64;

        let (fit_w, fit_h) = if (display_aspect - target_aspect).abs() < 0.01 {
            (out_width, out_height)
        } else {
            let scale =
                (out_width as f64 / display_w as f64).min(out_height as f64 / display_h as f64);
            let w = (display_w as f64 * scale).round() as u32;
            let h = (display_h as f64 * scale).round() as u32;
            (w.max(1), h.max(1))
        };

        let (scale_w, scale_h) = if self.rotation == 90 || self.rotation == 270 {
            (fit_h, fit_w)
        } else {
            (fit_w, fit_h)
        };

        let scaled = self.scale_to_rgba_explicit(&cpu_frame, scale_w, scale_h)?;

        let rgba = if self.rotation != 0 {
            Self::rotate_rgba(&scaled, scale_w, scale_h, self.rotation)
        } else {
            scaled
        };

        Ok(rgba)
    }

    /// Returns true if this video decoder's stream has an alpha channel.
    pub fn has_alpha(&self) -> bool {
        ffmpeg_pixel_format_has_alpha(self.decoder.format())
    }

    /// Seek and decode a single frame at native display resolution as a canonical `DecodedVideoFrame`.
    pub fn decode_video_frame(&mut self, timestamp_secs: f64) -> Result<DecodedVideoFrame, String> {
        let (display_w, display_h) = self.display_dimensions();
        self.decode_video_frame_scaled(timestamp_secs, display_w, display_h)
    }

    /// Seek and decode a single frame. Optimized for sequential timeline scrubbing.
    /// Preserves complete backward compatibility for callers expecting a raw RGBA Vec<u8>.
    pub fn decode_frame(
        &mut self,
        timestamp_secs: f64,
        out_width: u32,
        out_height: u32,
    ) -> Result<Vec<u8>, String> {
        self.decode_video_frame_scaled(timestamp_secs, out_width, out_height)
            .map(|frame| frame.data)
    }

    /// Seek and decode a single frame scaled to target dimensions, returning a canonical `DecodedVideoFrame`.
    pub fn decode_video_frame_scaled(
        &mut self,
        timestamp_secs: f64,
        out_width: u32,
        out_height: u32,
    ) -> Result<DecodedVideoFrame, String> {
        let decode_started = std::time::Instant::now();

        // Clamp to video bounds
        let ts = self.clamp_timestamp(timestamp_secs);

        // Convert seconds to stream time base units
        let target_pts = (ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;

        // Sequential window: 2 seconds worth of frames (adjusts based on time_base)
        let sequential_window = (2.0 * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;

        // Update sequential tracking
        self.state.update_sequential(target_pts);

        // Decide: seek or decode forward?
        let frame_duration_pts = (self.time_base.1 as f64 / self.time_base.0 as f64
            / self.stream_metadata.nominal_frame_rate_num.max(1) as f64
            * self.stream_metadata.nominal_frame_rate_den.max(1) as f64)
            .round()
            .max(1.0) as i64;
        // Output bakes may sample a 25 fps source on a 30 fps timeline. In
        // that case the decoded source frame can legitimately be almost one
        // source-frame ahead of the requested output timestamp. A 2/3-frame
        // tolerance caused periodic backward re-seeks at that cadence. Keep
        // the full source-frame tolerance so repeated output frames reuse the
        // current decoded frame; larger jumps still seek below.
        let pts_tolerance = frame_duration_pts.max(1);
        if let Some((cached_target_pts, cached_actual_pts, cached_w, cached_h, ref cached_frame)) =
            self.last_scaled_frame
        {
            let cached_ts =
                cached_actual_pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
            let exact_same_request = cached_target_pts == target_pts;
            let covered_by_current = target_pts <= cached_actual_pts
                && cached_actual_pts.saturating_sub(target_pts) <= pts_tolerance
                && canonical_frame_accepted(cached_ts, ts);
            if cached_w == out_width
                && cached_h == out_height
                && (exact_same_request || covered_by_current)
                && self.state.current_pts == cached_actual_pts
            {
                let hw_device_type = self.hw_device_type();
                self.last_demux_us = 0;
                self.last_scaled_seek_reason = "cache_hit";
                self.last_decode_activity = DecodeActivity {
                    served_from: ServedFrom::ReadyCache,
                    hw_device_type,
                    ..DecodeActivity::default()
                };
                return Ok(cached_frame.clone());
            }
        }
        let same_frame_size_miss = matches!(
            self.last_scaled_frame,
            Some((cached_target_pts, cached_actual_pts, cached_w, cached_h, _))
                if (cached_target_pts == target_pts
                    || (target_pts <= cached_actual_pts
                        && cached_actual_pts.saturating_sub(target_pts) <= pts_tolerance))
                    && (cached_w != out_width || cached_h != out_height)
                    && self.state.current_pts == cached_actual_pts
        );
        self.last_scaled_seek_reason = if self.state.current_pts < 0 {
            "cold_start_or_dirty"
        } else if target_pts <= self.state.current_pts
            && self.state.current_pts.saturating_sub(target_pts) > pts_tolerance
        {
            "backward_tolerance_exceeded"
        } else if target_pts > self.state.current_pts
            && target_pts.saturating_sub(self.state.current_pts) > sequential_window
        {
            "forward_window_exceeded"
        } else {
            "none"
        };
        if self.last_scaled_seek_reason == "backward_tolerance_exceeded"
            && self.backward_seek_samples.len() < 10
        {
            self.backward_seek_samples.push((
                target_pts,
                self.state.current_pts,
                self.state.current_pts.saturating_sub(target_pts),
            ));
        }
        let needs_seek = same_frame_size_miss
            || should_seek_scaled_frame(
                self.state.current_pts,
                target_pts,
                pts_tolerance,
                sequential_window,
            );

        let mut seek_time_us = 0u32;
        let mut frames_decoded = 0u32;

        if needs_seek {
            let seek_start = std::time::Instant::now();

            // Seek to nearest keyframe at or before target
            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    target_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret < 0 {
                    return Err(format!("Seek failed at {}s", ts));
                }
            }

            self.decoder.flush();
            self.state.current_pts = -1; // Reset position after seek
            self.state.gop_start_pts = target_pts; // Approximate GOP start

            seek_time_us = seek_start.elapsed().as_micros().min(u32::MAX as u128) as u32;
        }

        // Decode forward until we reach or pass the target timestamp
        let mut best_frame = ffmpeg::frame::Video::empty();
        let mut found = false;

        'decode: for (stream, packet) in self.input_ctx.packets() {
            if stream.index() != self.stream_index {
                continue;
            }

            if self.decoder.send_packet(&packet).is_err() {
                continue;
            }
            let mut frame = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut frame).is_ok() {
                frames_decoded = frames_decoded.saturating_add(1);
                let frame_pts = frame.pts().unwrap_or(0);
                let frame_ts = frame_pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;

                // Update decoder position
                self.state.current_pts = frame_pts;

                // Accept this frame if it's at or just past target
                if canonical_frame_accepted(frame_ts, ts) {
                    best_frame = frame;
                    found = true;
                    break 'decode;
                }

                // Keep this frame as best candidate so far
                best_frame = frame;
                frame = ffmpeg::frame::Video::empty();
            }
        }

        // Some containers report a duration slightly beyond the last packet,
        // and some codecs hold the final decoded frame until EOF is signalled.
        // Retry from an earlier keyframe before giving up so a late timeline
        // request resolves to the last available frame instead of a black
        // preview.
        if !found && best_frame.width() == 0 {
            let retry_ts = (ts - 1.0).max(0.0);
            let retry_pts = (retry_ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;

            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    retry_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret >= 0 {
                    self.decoder.flush();
                    self.state.current_pts = -1;
                    self.state.gop_start_pts = retry_pts;

                    'retry_decode: for (stream, packet) in self.input_ctx.packets() {
                        if stream.index() != self.stream_index {
                            continue;
                        }
                        if self.decoder.send_packet(&packet).is_err() {
                            continue;
                        }
                        let mut frame = ffmpeg::frame::Video::empty();
                        while self.decoder.receive_frame(&mut frame).is_ok() {
                            frames_decoded = frames_decoded.saturating_add(1);
                            let pts = frame.pts().unwrap_or(0);
                            self.state.current_pts = pts;
                            let frame_ts =
                                pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                            best_frame = frame;
                            if canonical_frame_accepted(frame_ts, ts) {
                                found = true;
                                break 'retry_decode;
                            }
                            frame = ffmpeg::frame::Video::empty();
                        }
                    }
                }
            }
        }

        // Drain delayed codec output after packet iteration. If this path is
        // used, force the next request to seek because the decoder is at EOF.
        if !found && self.decoder.send_eof().is_ok() {
            let mut frame = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut frame).is_ok() {
                frames_decoded = frames_decoded.saturating_add(1);
                let pts = frame.pts().unwrap_or(0);
                self.state.current_pts = pts;
                best_frame = frame;
                frame = ffmpeg::frame::Video::empty();
            }
            if !found {
                self.state.current_pts = -1;
            }
        }

        if !found && best_frame.width() == 0 {
            return Err(format!("No frame found at {}s", ts));
        }

        let actual_pts = best_frame.pts().unwrap_or(target_pts);

        // Handle hardware frames (copy back from GPU to CPU if needed). Keep
        // this separate from the FFmpeg packet/decode time: this is the
        // VideoToolbox/D3D11VA readback boundary.
        let hardware_download_started = std::time::Instant::now();
        let cpu_frame = self.to_cpu_frame(best_frame)?;
        let hardware_frame_download_us = self.stream_metadata.is_hardware_accelerated.then(|| {
            hardware_download_started
                .elapsed()
                .as_micros()
                .min(u64::MAX as u128) as u64
        });

        // Dynamic inspection of decoded pixel format
        let source_format = cpu_frame.format();
        let source_format_str = source_format
            .descriptor()
            .map(|d| d.name().to_string())
            .unwrap_or_else(|| format!("{:?}", source_format));
        let has_alpha = ffmpeg_pixel_format_has_alpha(source_format);
        let alpha_mode = if has_alpha {
            AlphaMode::Straight
        } else {
            AlphaMode::Opaque
        };

        // Explicit display geometry calculation (prevents accidental SAR handling)
        let (display_w, display_h) = self.display_dimensions();

        // Calculate target dimensions maintaining display aspect ratio
        let display_aspect = display_w as f64 / display_h as f64;
        let target_aspect = out_width as f64 / out_height as f64;

        let (fit_w, fit_h) = if (display_aspect - target_aspect).abs() < 0.01 {
            (out_width, out_height)
        } else {
            let scale =
                (out_width as f64 / display_w as f64).min(out_height as f64 / display_h as f64);
            let w = (display_w as f64 * scale).round() as u32;
            let h = (display_h as f64 * scale).round() as u32;
            (w.max(1), h.max(1))
        };

        // Account for rotation when determining scale target
        let (scale_target_w, scale_target_h) = if self.rotation == 90 || self.rotation == 270 {
            (fit_h, fit_w)
        } else {
            (fit_w, fit_h)
        };

        // Single-pass YUV→RGBA scale with display-aware dimensions (preserves alpha)
        let convert_started = std::time::Instant::now();
        let scaled_rgba =
            self.scale_to_rgba_explicit(&cpu_frame, scale_target_w, scale_target_h)?;
        let scale_colorspace_us = convert_started.elapsed().as_micros().min(u64::MAX as u128) as u64;

        // Rotate if needed
        let rgba = if self.rotation != 0 {
            Self::rotate_rgba(&scaled_rgba, scale_target_w, scale_target_h, self.rotation)
        } else {
            scaled_rgba
        };

        let total_decode_us = decode_started.elapsed().as_micros().min(u64::MAX as u128) as u64;
        let readback_us = hardware_frame_download_us.unwrap_or(0);
        let _decoder_core_us = total_decode_us
            .saturating_sub(u64::from(seek_time_us))
            .saturating_sub(readback_us)
            .saturating_sub(scale_colorspace_us);
        let hw_device_type = self.hw_device_type();
        self.last_demux_us = seek_time_us;
        self.last_decode_activity = DecodeActivity {
            seek_count: u32::from(needs_seek),
            seek_time_us,
            frames_decoded,
            hardware_frame_download_us,
            scale_colorspace_us,
            hardware_frames_downloaded: u32::from(self.stream_metadata.is_hardware_accelerated),
            served_from: ServedFrom::DecodedInRequest,
            hw_device_type,
        };

        // Validate RGBA buffer size matches expected dimensions
        // RGBA format = 4 bytes per pixel
        let expected_size = (fit_w * fit_h * 4) as usize;
        let actual_size = rgba.len();

        if actual_size != expected_size {
            return Err(format!(
                "Frame buffer size mismatch: expected {} bytes ({}x{}x4), got {} bytes",
                expected_size, fit_w, fit_h, actual_size
            ));
        }

        let decoded_frame = DecodedVideoFrame {
            width: fit_w,
            height: fit_h,
            pts: actual_pts,
            time_base: (self.time_base.0, self.time_base.1),
            pixel_format: PixelFormat::Rgba8,
            alpha_mode,
            source_pixel_format: source_format_str,
            color_metadata: self.stream_metadata.color.clone(),
            data: rgba,
        };
        if self.state.current_pts == actual_pts {
            self.last_scaled_frame = Some((
                target_pts,
                actual_pts,
                out_width,
                out_height,
                decoded_frame.clone(),
            ));
        } else {
            self.last_scaled_frame = None;
        }
        Ok(decoded_frame)
    }

    /// Validate the native frame before any safe-wrapper code hands it to
    /// libswscale. FFmpeg asserts (and on Windows terminates the process) when
    /// asked to scale AV_PIX_FMT_NONE or a hardware surface directly.
    fn validate_software_frame(frame: &ffmpeg::frame::Video) -> Result<(), String> {
        let raw = unsafe { &*frame.as_ptr() };
        if raw.width <= 0 || raw.height <= 0 {
            return Err(format!(
                "Decoded frame has invalid dimensions {}x{}",
                raw.width, raw.height
            ));
        }
        if raw.width as u32 > MAX_DISPLAY_DIMENSION || raw.height as u32 > MAX_DISPLAY_DIMENSION {
            return Err(format!(
                "Decoded frame dimensions {}x{} exceed the supported limit",
                raw.width, raw.height
            ));
        }
        if raw.format == ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE as i32 {
            return Err("Decoder produced AV_PIX_FMT_NONE instead of a software frame".to_string());
        }

        let descriptor = frame
            .format()
            .descriptor()
            .ok_or_else(|| format!("Decoder produced unknown pixel format {}", raw.format))?;
        if unsafe {
            ((*descriptor.as_ptr()).flags & ffmpeg::ffi::AV_PIX_FMT_FLAG_HWACCEL as u64) != 0
        } {
            return Err("Hardware frame reached the software conversion boundary".to_string());
        }
        if raw.data[0].is_null() || raw.linesize[0] == 0 {
            return Err("Decoded software frame has no primary image plane".to_string());
        }
        Ok(())
    }

    fn hw_to_cpu_frame(
        frame: ffmpeg::frame::Video,
        transfer_site: crate::engine::benchmark::types::HwframeTransferSite,
    ) -> Result<ffmpeg::frame::Video, String> {
        let source_format = unsafe { (*frame.as_ptr()).format };
        let cpu_frame = if source_format
            == ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_VIDEOTOOLBOX as i32
            || source_format == ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_D3D11 as i32
            || source_format == ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_VAAPI as i32
        {
            log::debug!(
                "[VideoDecoder] Transferring hardware frame ({:?}, {}x{}) to host CPU memory",
                frame.format(),
                frame.width(),
                frame.height()
            );
            let mut cpu_frame = ffmpeg::frame::Video::empty();
            unsafe {
                // VideoToolbox/D3D11 require explicit destination pixel format
                (*cpu_frame.as_mut_ptr()).format =
                    ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NV12 as i32;
                let mut ret = ffmpeg::ffi::av_hwframe_transfer_data(
                    cpu_frame.as_mut_ptr(),
                    frame.as_ptr(),
                    0,
                );
                crate::engine::ENGINE_TELEMETRY.record_hwframe_transfer_at(
                    transfer_site,
                    if ret >= 0 {
                        Self::software_frame_storage_bytes(&cpu_frame)
                    } else {
                        0
                    },
                );
                if ret < 0 {
                    log::debug!(
                        "[VideoDecoder] NV12 HW transfer failed (ret={}), falling back to YUV420P",
                        ret
                    );
                    (*cpu_frame.as_mut_ptr()).format =
                        ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_YUV420P as i32;
                    ret = ffmpeg::ffi::av_hwframe_transfer_data(
                        cpu_frame.as_mut_ptr(),
                        frame.as_ptr(),
                        0,
                    );
                    crate::engine::ENGINE_TELEMETRY.record_hwframe_transfer_at(
                        transfer_site,
                        if ret >= 0 {
                            Self::software_frame_storage_bytes(&cpu_frame)
                        } else {
                            0
                        },
                    );
                }
                if ret < 0 {
                    log::error!(
                        "[VideoDecoder] Hardware frame transfer failed completely with ret={}",
                        ret
                    );
                    return Err(format!("HW frame transfer failed (ret={})", ret));
                }
            }
            log::debug!(
                "[VideoDecoder] Hardware frame successfully transferred to CPU (format={:?}, planes={})",
                cpu_frame.format(),
                cpu_frame.planes()
            );
            cpu_frame
        } else {
            frame
        };
        Self::validate_software_frame(&cpu_frame)?;
        Ok(cpu_frame)
    }

    /// Estimate the bytes written into the software destination by a
    /// successful `av_hwframe_transfer_data` call. The estimate follows the
    /// destination strides, including allocator padding, so it measures the
    /// actual upload/readback footprint rather than only visible pixels.
    fn software_frame_storage_bytes(frame: &ffmpeg::frame::Video) -> usize {
        let raw = unsafe { &*frame.as_ptr() };
        let height = raw.height.max(0) as usize;
        let format = raw.format;
        let mut total = 0usize;
        for (plane, linesize) in raw.linesize.iter().enumerate().take(4) {
            let stride = linesize.unsigned_abs() as usize;
            if stride == 0 {
                continue;
            }
            let plane_height = match format {
                x if x == ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NV12 as i32
                    || x == ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_P010LE as i32 =>
                {
                    if plane == 0 {
                        height
                    } else {
                        height.div_ceil(2)
                    }
                }
                x if x == ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_YUV420P as i32 => {
                    if plane == 0 {
                        height
                    } else {
                        height.div_ceil(2)
                    }
                }
                _ => height,
            };
            total = total.saturating_add(stride.saturating_mul(plane_height));
        }
        total
    }

    fn to_cpu_frame(&self, frame: ffmpeg::frame::Video) -> Result<ffmpeg::frame::Video, String> {
        Self::hw_to_cpu_frame(frame, self.transfer_site)
    }

    /// Attempt to extract a DXGI NT shared handle from a D3D11VA hardware frame
    /// **without copying data to CPU RAM** (Phase 2 zero-copy path).
    ///
    /// Returns `Some(handle)` when:
    ///   1. We are on Windows (`cfg!(target_os = "windows")`).
    ///   2. The frame pixel format is `D3D11` (hardware surface, not yet transferred).
    ///   3. The `IDXGIResource1::CreateSharedHandle` call succeeds.
    ///
    /// Returns `None` in all other cases; the caller must fall back to the
    /// standard `to_cpu_frame` + `extract_nv12_planes` path.
    ///
    /// The returned `D3d11SharedFrame.nt_handle` is an NT kernel handle that
    /// **must be closed** (via `wgpu_compositor::dxgi_import::import_into_wgpu`,
    /// which closes it internally) before the next frame is decoded.
    #[cfg(target_os = "windows")]
    pub fn try_extract_dxgi_shared_handle(
        frame: &ffmpeg::frame::Video,
    ) -> Option<crate::wgpu_compositor::dxgi_import::D3d11SharedFrame> {
        if frame.format() != ffmpeg::format::Pixel::D3D11 {
            return None;
        }
        // `frame.as_ptr()` is a valid, non-null AVFrame* and the
        // hardware context is still live because the frame is in scope.
        unsafe { crate::wgpu_compositor::dxgi_import::extract_shared_handle(frame.as_ptr()) }
    }

    /// Attempt to extract a Metal CVPixelBuffer from a VideoToolbox hardware frame
    /// **without copying data to CPU RAM** (macOS zero-copy path).
    #[cfg(target_os = "macos")]
    pub fn try_extract_metal_shared_frame(
        frame: &ffmpeg::frame::Video,
    ) -> Option<crate::wgpu_compositor::metal_import::MetalSharedFrame> {
        if frame.format() != ffmpeg::format::Pixel::VIDEOTOOLBOX {
            return None;
        }
        unsafe { crate::wgpu_compositor::metal_import::extract_shared_frame(frame.as_ptr()) }
    }

    /// Extract raw NV12 planes (Y plane + interleaved UV plane) directly from a decoded frame without CPU sws_scale.
    pub fn extract_nv12_planes(
        &self,
        frame: &ffmpeg::frame::Video,
    ) -> Option<(Vec<u8>, Vec<u8>, u32, u32)> {
        let width = frame.width() as usize;
        let height = frame.height() as usize;
        // Sanity-check dimensions before any plane access.
        if width == 0 || height == 0 {
            return None;
        }

        if frame.format() == ffmpeg::format::Pixel::NV12 {
            // Guard: NV12 needs exactly 2 planes (Y + interleaved UV).
            // av_hwframe_transfer_data can produce a frame whose format is
            // reported as NV12 but whose linesize[1] is 0 (UV plane absent),
            // which would panic in ffmpeg-next's stride() bounds check.
            if frame.planes() < 2 {
                return None;
            }
            let y_stride = frame.stride(0);
            let uv_stride = frame.stride(1);
            let y_data = frame.data(0);
            let uv_data = frame.data(1);

            let mut y_plane = Vec::with_capacity(width * height);
            for y in 0..height {
                let row_start = y * y_stride;
                let row_end = row_start + width;
                if row_end > y_data.len() {
                    return None;
                }
                y_plane.extend_from_slice(&y_data[row_start..row_end]);
            }

            let uv_height = height.div_ceil(2);
            let uv_width = width.div_ceil(2);
            let uv_packed_stride = uv_width * 2;
            let mut uv_plane = Vec::with_capacity(uv_packed_stride * uv_height);
            for y in 0..uv_height {
                let row_start = y * uv_stride;
                let copy_len = width.min(uv_packed_stride);
                let row_end = row_start + copy_len;
                if row_end > uv_data.len() {
                    return None;
                }
                uv_plane.extend_from_slice(&uv_data[row_start..row_end]);
                if copy_len < uv_packed_stride {
                    uv_plane.extend(std::iter::repeat_n(0u8, uv_packed_stride - copy_len));
                }
            }

            Some((y_plane, uv_plane, width as u32, height as u32))
        } else if frame.format() == ffmpeg::format::Pixel::YUV420P {
            // Direct zero-swscale conversion: interleave planar U and V into NV12 directly.
            // Guard: YUV420P needs 3 planes (Y, U, V).
            if frame.planes() < 3 {
                return None;
            }
            let y_stride = frame.stride(0);
            let u_stride = frame.stride(1);
            let v_stride = frame.stride(2);
            let y_data = frame.data(0);
            let u_data = frame.data(1);
            let v_data = frame.data(2);

            let mut y_plane = Vec::with_capacity(width * height);
            for y in 0..height {
                let row_start = y * y_stride;
                let row_end = row_start + width;
                if row_end > y_data.len() {
                    return None;
                }
                y_plane.extend_from_slice(&y_data[row_start..row_end]);
            }

            let uv_height = height.div_ceil(2);
            let uv_width = width.div_ceil(2);
            let uv_packed_stride = uv_width * 2;
            let mut uv_plane = Vec::with_capacity(uv_packed_stride * uv_height);

            for y in 0..uv_height {
                let u_row = y * u_stride;
                let v_row = y * v_stride;
                if u_row + uv_width > u_data.len() || v_row + uv_width > v_data.len() {
                    return None;
                }
                for x in 0..uv_width {
                    uv_plane.push(u_data[u_row + x]);
                    uv_plane.push(v_data[v_row + x]);
                }
            }

            Some((y_plane, uv_plane, width as u32, height as u32))
        } else {
            None
        }
    }

    /// Decode a single frame and return raw NV12 planes plus the color metadata
    /// attached to the actual decoded frame for GPU shader consumption.
    #[allow(clippy::type_complexity)]
    fn apply_skip_frame_mode(&mut self, mode: ffmpeg::ffi::AVDiscard) {
        unsafe {
            let ctx = self.decoder.as_mut_ptr();
            if !ctx.is_null() && (*ctx).skip_frame != mode {
                (*ctx).skip_frame = mode;
            }
        }
    }

    pub fn decode_frame_raw_nv12(
        &mut self,
        timestamp_secs: f64,
    ) -> Result<(Arc<[u8]>, Arc<[u8]>, u32, u32, VideoColorMetadata), String> {
        self.decode_frame_raw_nv12_with_cancel(timestamp_secs, || false)
    }

    /// Optimized decoding: decodes directly to NV12 without CPU sws_scale RGBA conversion.
    /// Returns (y_plane, uv_plane, width, height, color).
    /// Used for zero-copy GPU shader-based YUV conversion via wgpu_compositor.
    pub fn decode_frame_raw_nv12_with_cancel<F: Fn() -> bool>(
        &mut self,
        timestamp_secs: f64,
        is_cancelled: F,
    ) -> Result<(Arc<[u8]>, Arc<[u8]>, u32, u32, VideoColorMetadata), String> {
        self.decode_frame_raw_nv12_with_options(
            timestamp_secs,
            DecodeFrameOptions::default(),
            is_cancelled,
        )
    }

    /// Optimized decoding: decodes directly to NV12 without CPU sws_scale RGBA conversion.
    /// Returns (y_plane, uv_plane, width, height, color).
    /// Used for zero-copy GPU shader-based YUV conversion via wgpu_compositor.
    pub fn decode_frame_raw_nv12_with_options<F: Fn() -> bool>(
        &mut self,
        timestamp_secs: f64,
        options: DecodeFrameOptions,
        is_cancelled: F,
    ) -> Result<(Arc<[u8]>, Arc<[u8]>, u32, u32, VideoColorMetadata), String> {
        if is_cancelled() {
            return Err(self.cancellation_error());
        }
        let ts = self.clamp_timestamp(timestamp_secs);
        let target_pts = (ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        let stream_fps = if self.stream_metadata.average_frame_rate_den > 0
            && self.stream_metadata.average_frame_rate_num > 0
        {
            self.stream_metadata.average_frame_rate_num as f64
                / self.stream_metadata.average_frame_rate_den as f64
        } else if self.stream_metadata.nominal_frame_rate_den > 0
            && self.stream_metadata.nominal_frame_rate_num > 0
        {
            self.stream_metadata.nominal_frame_rate_num as f64
                / self.stream_metadata.nominal_frame_rate_den as f64
        } else {
            30.0
        };
        let frame_duration_secs = (1.0f64 / stream_fps.max(1.0f64)).min(0.2f64);
        // Exact (non-playback) cache hits must stay strictly sub-frame. The
        // previous `0.95 * frame_duration` rounded with `.max(1.0)` became a
        // full 1-frame tolerance on `tb = 1/30` clips, causing real 15 fps
        // judder (`0, 0, 2, 2, 4, 4, ...`).
        let pts_tolerance = ((frame_duration_secs * 0.45) * self.time_base.1 as f64
            / self.time_base.0 as f64)
            .floor() as i64;

        // Allow a ready-frame cache to cover requests that are at most 1–1.5 frames
        // behind the cached PTS. Using 1.5× frame duration for continuous playback
        // prevents spurious backward GOP flushes due to minor VFR timing jitter,
        // while exact seeks maintain strict sub-frame tolerance.
        let backward_jitter_threshold = if options.is_playback {
            ((frame_duration_secs * 1.5) * self.time_base.1 as f64 / self.time_base.0 as f64)
                .round()
                .max(1.0) as i64
        } else {
            pts_tolerance
        };

        // Canonical frame-selection cache check shared across scrub, playback,
        // export, and sequential bake: a cached frame is valid only if it
        // satisfies `canonical_frame_accepted(cached_ts, ts)` and is within
        // one source frame ahead of `ts` (no stale-frame hold or 15 fps judder).
        let cached_matches_canonical = |cached_pts: i64| -> bool {
            let cached_ts = cached_pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
            canonical_frame_accepted(cached_ts, ts) && (cached_ts - ts) <= frame_duration_secs - (1.0 / 60.0) + 1e-6
        };

        // 1. Check LRU ring-buffer cache for recently decoded frames
        if let Some((pos, _)) = self
            .raw_nv12_cache
            .iter()
            .enumerate()
            .filter(|(_, cached)| {
                cached.quality == options.quality
                    && (!cached.is_approximate || options.allow_keyframe_approx)
                    && cached_matches_canonical(cached.pts)
            })
            .min_by_key(|(_, cached)| cached.pts)
        {
            let cached = self.raw_nv12_cache.remove(pos).unwrap();
            let y_clone = Arc::clone(&cached.y_plane);
            let uv_clone = Arc::clone(&cached.uv_plane);
            let width = cached.width;
            let height = cached.height;
            let color = cached.color.clone();
            let matched_pts = cached.pts;
            self.raw_nv12_cache.push_back(cached);
            self.state.current_pts = matched_pts;
            self.last_decode_activity = DecodeActivity {
                served_from: ServedFrom::ReadyCache,
                ..DecodeActivity::default()
            };
            return Ok((y_clone, uv_clone, width, height, color));
        }

        if let Some((cached_pts, y, uv, width, height, color, quality, is_approx)) =
            &self.last_raw_nv12
        {
            let is_hit = *quality == options.quality
                && (!*is_approx || options.allow_keyframe_approx)
                && cached_matches_canonical(*cached_pts);
            if is_hit {
                self.state.current_pts = *cached_pts;
                self.last_decode_activity = DecodeActivity {
                    served_from: ServedFrom::ReadyCache,
                    ..DecodeActivity::default()
                };
                return Ok((
                    Arc::clone(y),
                    Arc::clone(uv),
                    *width,
                    *height,
                    color.clone(),
                ));
            }
        }
        let sequential_window = (2.0 * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        self.state.update_sequential(target_pts);
        let forward_window = if self.state.sequential_hits >= 3 {
            sequential_window * 2
        } else {
            sequential_window
        };

        let action = decide_decoder_action(
            options.is_playback,
            self.state.current_pts,
            target_pts,
            pts_tolerance,
            forward_window,
            backward_jitter_threshold,
            false,
        );

        if action == DecoderSeekAction::ReuseCurrent {
            if let Some((cached_pts, y, uv, width, height, color, _, _)) = &self.last_raw_nv12 {
                if cached_matches_canonical(*cached_pts) {
                    self.state.current_pts = *cached_pts;
                    self.last_decode_activity = DecodeActivity {
                        served_from: ServedFrom::ReusedCurrent,
                        ..DecodeActivity::default()
                    };
                    return Ok((
                        Arc::clone(y),
                        Arc::clone(uv),
                        *width,
                        *height,
                        color.clone(),
                    ));
                }
            }
        }

        let needs_seek = matches!(action, DecoderSeekAction::Seek);
        let is_backward = self.state.current_pts >= 0 && target_pts < self.state.current_pts;

        let mut demux_time_us = 0u32;
        let mut frames_decoded = 0u32;
        let mut seek_time_us = 0u32;

        if needs_seek {
            if is_cancelled() {
                return Err("Native preview request cancelled".to_string());
            }
            let seek_t0 = Instant::now();
            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    target_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret < 0 {
                    return Err(format!("Seek failed at {}s", ts));
                }
            }
            seek_time_us = seek_t0.elapsed().as_micros().min(u32::MAX as u128) as u32;
            demux_time_us = demux_time_us.saturating_add(seek_time_us);
            self.decoder.flush();
            self.state.current_pts = -1;
            self.state.gop_start_pts = target_pts;
        }

        self.apply_skip_frame_mode(select_decoder_skip_frame_mode(
            options.is_playback,
            options.allow_keyframe_approx,
            is_backward,
        ));

        let mut best_frame = ffmpeg::frame::Video::empty();
        let mut found = false;

        // Fast path for scrubbing / keyframe-only approximation:
        // When allow_keyframe_approx is requested, seek directly to the prior keyframe and return
        // the immediate I-frame without decoding subsequent P/B delta frames forward to target.
        if options.allow_keyframe_approx && needs_seek {
            'keyframe_decode: for (stream, packet) in self.input_ctx.packets() {
                if is_cancelled() {
                    return Err("Native preview request cancelled".to_string());
                }
                if stream.index() != self.stream_index {
                    continue;
                }
                if self.decoder.send_packet(&packet).is_err() {
                    continue;
                }
                let mut frame = ffmpeg::frame::Video::empty();
                if self.decoder.receive_frame(&mut frame).is_ok() {
                    frames_decoded = frames_decoded.saturating_add(1);
                    if is_cancelled() {
                        return Err("Native preview request cancelled".to_string());
                    }
                    let pts = frame.pts().unwrap_or(0);
                    self.state.current_pts = pts;
                    best_frame = frame;
                    found = true;
                    break 'keyframe_decode;
                }
            }
        }

        // Drain any frame already buffered in the codec DPB before reading new packets from container
        if !found {
            let mut buffered = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut buffered).is_ok() {
                frames_decoded = frames_decoded.saturating_add(1);
                if is_cancelled() {
                    return Err("Native preview request cancelled".to_string());
                }
                let pts = buffered.pts().unwrap_or(0);
                self.state.current_pts = pts;
                let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                if frame_ts >= ts - (1.0 / 60.0) {
                    best_frame = buffered;
                    found = true;
                    break;
                }
                best_frame = buffered;
                buffered = ffmpeg::frame::Video::empty();
            }
        }

        // Budget: 3 s maximum scan per seek. On constrained iGPUs (Intel HD 520)
        // HEVC GOPs can span 2–4 s of packets. Without a budget, a single
        // backward seek blocks the decode thread for 7–14 s (measured in
        // session `launch-1790401877377-4m5myb`). When the budget is reached
        // we return the best partial frame decoded so far (a nearby keyframe)
        // as a stale-ok approximation rather than failing with `Err("No frame
        // found")`, which would force a full pipeline restart.
        const SEEK_SCAN_BUDGET: Duration = Duration::from_secs(3);

        let cache_gop_frames = needs_seek
            && is_backward
            && !options.allow_keyframe_approx
            && !options.skip_hw_download
            && options.quality == QualityTier::Proxy;
        let mut gop_intermediate_frames: Vec<(i64, ffmpeg::frame::Video)> = Vec::new();

        if !found {
            let scan_deadline = Instant::now();
            'decode: for (stream, packet) in self.input_ctx.packets() {
                if is_cancelled() {
                    return Err("Native preview request cancelled".to_string());
                }
                if stream.index() != self.stream_index {
                    continue;
                }
                if self.decoder.send_packet(&packet).is_err() {
                    continue;
                }
                let mut frame = ffmpeg::frame::Video::empty();
                while self.decoder.receive_frame(&mut frame).is_ok() {
                    frames_decoded = frames_decoded.saturating_add(1);
                    if is_cancelled() {
                        return Err("Native preview request cancelled".to_string());
                    }
                    let pts = frame.pts().unwrap_or(0);
                    self.state.current_pts = pts;
                    let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                    if frame_ts >= ts - (1.0 / 60.0) {
                        best_frame = frame;
                        found = true;
                        break 'decode;
                    }
                    if cache_gop_frames && best_frame.width() > 0 {
                        let prev_pts = best_frame.pts().unwrap_or(0);
                        gop_intermediate_frames.push((prev_pts, best_frame));
                        if gop_intermediate_frames.len() > 24 {
                            gop_intermediate_frames.remove(0);
                        }
                    }
                    best_frame = frame;
                    frame = ffmpeg::frame::Video::empty();
                }
                // Bail out after the budget to prevent multi-second stalls on
                // long-GOP HEVC files. `best_frame` holds the most recent
                // keyframe decoded so far — close enough for interactive preview.
                if scan_deadline.elapsed() > SEEK_SCAN_BUDGET {
                    break 'decode;
                }
            }
        }

        if !found && best_frame.width() == 0 && self.decoder.send_eof().is_ok() {
            let mut frame = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut frame).is_ok() {
                frames_decoded = frames_decoded.saturating_add(1);
                if is_cancelled() {
                    return Err("Native preview request cancelled".to_string());
                }
                let pts = frame.pts().unwrap_or(0);
                let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                self.state.current_pts = pts;
                best_frame = frame;
                if canonical_frame_accepted(frame_ts, ts) {
                    found = true;
                    break;
                }
                frame = ffmpeg::frame::Video::empty();
            }
            if !found {
                self.state.current_pts = -1;
            }
        }

        // A late timestamp can be past the last packet even when it is still
        // inside the container duration. Retry from an earlier keyframe so the
        // preview can use the last available decoded frame.
        if !found && best_frame.width() == 0 {
            if options.is_playback {
                if let Some((_, y, uv, width, height, color, _, _)) = &self.last_raw_nv12 {
                    return Ok((
                        Arc::clone(y),
                        Arc::clone(uv),
                        *width,
                        *height,
                        color.clone(),
                    ));
                }
            }
            let retry_ts = (ts - 1.0).max(0.0);
            let retry_pts = (retry_ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;

            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    retry_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret >= 0 {
                    self.decoder.flush();
                    self.state.current_pts = -1;
                    self.state.gop_start_pts = retry_pts;

                    let retry_scan_deadline = Instant::now();
                    'retry_decode: for (stream, packet) in self.input_ctx.packets() {
                        if is_cancelled() {
                            return Err("Native preview request cancelled".to_string());
                        }
                        if stream.index() != self.stream_index {
                            continue;
                        }
                        if self.decoder.send_packet(&packet).is_err() {
                            continue;
                        }
                        let mut frame = ffmpeg::frame::Video::empty();
                        while self.decoder.receive_frame(&mut frame).is_ok() {
                            frames_decoded = frames_decoded.saturating_add(1);
                            if is_cancelled() {
                                return Err("Native preview request cancelled".to_string());
                            }
                            let pts = frame.pts().unwrap_or(0);
                            self.state.current_pts = pts;
                            let frame_ts =
                                pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                            best_frame = frame;
                            if canonical_frame_accepted(frame_ts, ts) {
                                found = true;
                                break 'retry_decode;
                            }
                            frame = ffmpeg::frame::Video::empty();
                        }
                        if retry_scan_deadline.elapsed() > SEEK_SCAN_BUDGET {
                            break 'retry_decode;
                        }
                    }
                }
            }
        }

        // Drain delayed codec output after packet iteration. The decoder is at
        // EOF after this path, so force the next request to seek.
        if !found && best_frame.width() == 0 {
            return Err(format!("No frame found at {}s", ts));
        }
        let decoded_best_pts = best_frame.pts().unwrap_or(self.state.current_pts.max(0));

        if options.skip_hw_download && self.stream_metadata.is_hardware_accelerated {
            let width = best_frame.width();
            let height = best_frame.height();
            self.last_decode_activity = DecodeActivity {
                seek_count: self.last_decode_activity.seek_count,
                seek_time_us: self.last_decode_activity.seek_time_us,
                frames_decoded,
                hardware_frame_download_us: None,
                scale_colorspace_us: 0,
                hardware_frames_downloaded: 0,
                served_from: ServedFrom::DecodedInRequest,
                hw_device_type: self.stream_metadata.is_hardware_accelerated.then_some({
                    #[cfg(target_os = "windows")]
                    {
                        "d3d11va"
                    }
                    #[cfg(target_os = "macos")]
                    {
                        "videotoolbox"
                    }
                    #[cfg(target_os = "linux")]
                    {
                        "vaapi"
                    }
                    #[cfg(not(any(
                        target_os = "windows",
                        target_os = "macos",
                        target_os = "linux"
                    )))]
                    {
                        "hardware"
                    }
                }),
            };
            let dummy_y = Arc::from(vec![0u8; 4]);
            let dummy_uv = Arc::from(vec![128u8; 2]);
            return Ok((
                dummy_y,
                dummy_uv,
                width,
                height,
                VideoColorMetadata::default(),
            ));
        }

        if cache_gop_frames && !gop_intermediate_frames.is_empty() {
            let gop_cache_started = Instant::now();
            for (inter_pts, inter_frame) in gop_intermediate_frames {
                if is_cancelled() || gop_cache_started.elapsed() > Duration::from_millis(250) {
                    break;
                }
                if let Ok(cpu_inter) = self.to_cpu_frame(inter_frame) {
                    let inter_color = self.frame_metadata(&cpu_inter).color;
                    let (iw, ih) = options.target_dimensions.unwrap_or_else(|| {
                        nv12_dimensions_for_quality(
                            cpu_inter.width(),
                            cpu_inter.height(),
                            options.quality,
                        )
                    });
                    let inter_res = if iw == cpu_inter.width() && ih == cpu_inter.height() {
                        if let Some(nv12) = self.extract_nv12_planes(&cpu_inter) {
                            Ok((
                                nv12.0,
                                nv12.1,
                                nv12.2,
                                nv12.3,
                                normalize_converted_nv12_color(inter_color),
                            ))
                        } else {
                            scale_frame_to_nv12(&cpu_inter, iw, ih, inter_color)
                        }
                    } else {
                        scale_frame_to_nv12(&cpu_inter, iw, ih, inter_color)
                    };
                    if let Ok((iy, iuv, iw_out, ih_out, icolor)) = inter_res {
                        if self.raw_nv12_cache.len() >= MAX_RAW_NV12_CACHE_ENTRIES {
                            self.raw_nv12_cache.pop_front();
                        }
                        self.raw_nv12_cache.push_back(CachedNv12Frame {
                            pts: inter_pts,
                            y_plane: Arc::from(iy),
                            uv_plane: Arc::from(iuv),
                            width: iw_out,
                            height: ih_out,
                            color: icolor,
                            quality: options.quality,
                            is_approximate: false,
                        });
                    }
                }
            }
        }

        let hardware_download_started = Instant::now();
        let cpu_frame = self.to_cpu_frame(best_frame)?;
        let hardware_frame_download_us = self.stream_metadata.is_hardware_accelerated.then(|| {
            hardware_download_started
                .elapsed()
                .as_micros()
                .min(u64::MAX as u128) as u64
        });
        let frame_color = self.frame_metadata(&cpu_frame).color;
        let (target_width, target_height) = options.target_dimensions.unwrap_or_else(|| {
            nv12_dimensions_for_quality(cpu_frame.width(), cpu_frame.height(), options.quality)
        });
        // QualityTier must change actual decoded-plane dimensions, not merely
        // cache labels or output geometry. Before this, a `proxy` CPU fallback
        // still uploaded/composited the source 4K NV12 surface, which is the
        // exact failure mode observed on the Intel HD 520 beta session.
        let scale_started = Instant::now();
        let result = if target_width == cpu_frame.width() && target_height == cpu_frame.height() {
            if let Some(nv12) = self.extract_nv12_planes(&cpu_frame) {
                Ok((
                    nv12.0,
                    nv12.1,
                    nv12.2,
                    nv12.3,
                    normalize_converted_nv12_color(frame_color),
                ))
            } else {
                scale_frame_to_nv12(&cpu_frame, target_width, target_height, frame_color.clone())
            }
        } else {
            scale_frame_to_nv12(&cpu_frame, target_width, target_height, frame_color.clone())
        }?;
        let scale_colorspace_us = scale_started.elapsed().as_micros().min(u64::MAX as u128) as u64;
        let y_arc: Arc<[u8]> = Arc::from(result.0);
        let uv_arc: Arc<[u8]> = Arc::from(result.1);
        let is_approx = options.allow_keyframe_approx
            && (self.state.current_pts - target_pts).abs() > pts_tolerance;
        let cached_actual_pts = decoded_best_pts;
        self.last_raw_nv12 = Some((
            cached_actual_pts,
            Arc::clone(&y_arc),
            Arc::clone(&uv_arc),
            result.2,
            result.3,
            result.4.clone(),
            options.quality,
            is_approx,
        ));
        if self.raw_nv12_cache.len() >= MAX_RAW_NV12_CACHE_ENTRIES {
            self.raw_nv12_cache.pop_front();
        }
        self.raw_nv12_cache.push_back(CachedNv12Frame {
            pts: cached_actual_pts,
            y_plane: Arc::clone(&y_arc),
            uv_plane: Arc::clone(&uv_arc),
            width: result.2,
            height: result.3,
            color: result.4.clone(),
            quality: options.quality,
            is_approximate: is_approx,
        });
        self.last_demux_us = demux_time_us;
        let hardware_frames_downloaded = if self.stream_metadata.is_hardware_accelerated {
            1
        } else {
            0
        };
        self.last_decode_activity = DecodeActivity {
            seek_count: u32::from(needs_seek),
            seek_time_us,
            frames_decoded,
            hardware_frame_download_us,
            scale_colorspace_us,
            hardware_frames_downloaded,
            served_from: ServedFrom::DecodedInRequest,
            hw_device_type: if self.stream_metadata.is_hardware_accelerated {
                #[cfg(target_os = "windows")]
                {
                    Some("d3d11va")
                }
                #[cfg(target_os = "macos")]
                {
                    Some("videotoolbox")
                }
                #[cfg(target_os = "linux")]
                {
                    Some("vaapi")
                }
                #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
                {
                    None
                }
            } else {
                Some("software")
            },
        };
        Ok((y_arc, uv_arc, result.2, result.3, result.4))
    }

    /// Windows-only: attempt to decode the frame at `timestamp_secs` and return
    /// a zero-copy DXGI shared handle instead of copying NV12 data to CPU RAM.
    ///
    /// Returns:
    ///   * `Ok(Some(handle))` — D3D11VA frame successfully extracted; the caller
    ///     must pass the handle to `dxgi_import::import_into_wgpu` and then
    ///     call `session.render_nv12_from_imported_texture`.
    ///   * `Ok(None)` — frame is not D3D11VA (software decode, VAAPI, etc.);
    ///     caller must fall back to `decode_frame_raw_nv12_with_options`.
    ///   * `Err(e)` — seek or decode failed.
    ///
    /// Important: this method holds the `best_frame` alive through the DXGI
    /// extraction.  The NT handle is closed by `import_into_wgpu`; the caller
    /// must not free the decoder between extraction and import.
    #[cfg(target_os = "windows")]
    pub fn decode_frame_dxgi_windows<F: Fn() -> bool>(
        &mut self,
        timestamp_secs: f64,
        options: DecodeFrameOptions,
        is_cancelled: F,
        out_color: &mut VideoColorMetadata,
        out_width: &mut u32,
        out_height: &mut u32,
    ) -> Result<Option<crate::wgpu_compositor::dxgi_import::D3d11SharedFrame>, String> {
        if is_cancelled() {
            return Err("Native preview request cancelled".to_string());
        }
        let ts = self.clamp_timestamp(timestamp_secs);
        let target_pts = (ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        let stream_fps = if self.stream_metadata.average_frame_rate_den > 0
            && self.stream_metadata.average_frame_rate_num > 0
        {
            self.stream_metadata.average_frame_rate_num as f64
                / self.stream_metadata.average_frame_rate_den as f64
        } else {
            30.0
        };
        let frame_duration_secs = (1.0f64 / stream_fps.max(1.0f64)).min(0.2f64);
        // Exact (non-playback) cache hits must stay strictly sub-frame. The
        // previous `0.95 * frame_duration` rounded with `.max(1.0)` became a
        // full 1-frame tolerance on `tb = 1/30` clips, causing real 15 fps
        // judder (`0, 0, 2, 2, 4, 4, ...`).
        let pts_tolerance = ((frame_duration_secs * 0.45) * self.time_base.1 as f64
            / self.time_base.0 as f64)
            .floor() as i64;
        let backward_jitter_threshold = if options.is_playback {
            ((frame_duration_secs * 1.5) * self.time_base.1 as f64 / self.time_base.0 as f64)
                .round()
                .max(1.0) as i64
        } else {
            pts_tolerance
        };

        if let Some(cached) = &self.last_dxgi_frame {
            let is_hit = if options.is_playback {
                cached.quality == options.quality
                    && (!cached.is_approximate || options.allow_keyframe_approx)
                    && cached.pts <= target_pts
                    && target_pts.saturating_sub(cached.pts) <= backward_jitter_threshold
            } else {
                cached.quality == options.quality
                    && (!cached.is_approximate || options.allow_keyframe_approx)
                    && (cached.pts - target_pts).abs() <= pts_tolerance
            };
            if is_hit {
                if let Some(dup) = cached.shared.duplicate() {
                    *out_color = cached.color.clone();
                    *out_width = cached.width;
                    *out_height = cached.height;
                    self.last_demux_us = 0;
                    self.last_decode_activity = DecodeActivity {
                        served_from: ServedFrom::ReadyCache,
                        hw_device_type: Some("videotoolbox"),
                        ..DecodeActivity::default()
                    };
                    return Ok(Some(dup));
                }
            }
        }

        let sequential_window = (2.0 * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        self.state.update_sequential(target_pts);

        let backward_distance = self.state.current_pts - target_pts;
        let is_backward = target_pts < self.state.current_pts;
        let scrub_sequential_window = (frame_duration_secs * 4.0 * self.time_base.1 as f64
            / self.time_base.0 as f64)
            .round()
            .max(1.0) as i64;
        let non_playback_window = if options.allow_keyframe_approx {
            scrub_sequential_window
        } else {
            sequential_window
        };
        let needs_seek = if options.is_playback {
            self.state.is_dirty()
                || self.state.current_pts < 0
                || (!is_backward
                    && !self
                        .state
                        .can_decode_forward(target_pts, sequential_window * 2))
        } else {
            self.state.is_dirty()
                || self.state.current_pts < 0
                || (is_backward && backward_distance > pts_tolerance)
                || (!is_backward
                    && !self
                        .state
                        .can_decode_forward(target_pts, non_playback_window))
        };

        let mut demux_time_us = 0u32;

        if needs_seek {
            if is_cancelled() {
                return Err(self.cancellation_error());
            }
            let seek_t0 = Instant::now();
            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    target_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret < 0 {
                    self.state.mark_dirty();
                    return Err(format!("Seek failed at {}s", ts));
                }
            }
            demux_time_us = demux_time_us
                .saturating_add(seek_t0.elapsed().as_micros().min(u32::MAX as u128) as u32);
            self.decoder.flush();
            self.state.current_pts = -1;
            self.state.gop_start_pts = target_pts;
        }

        self.apply_skip_frame_mode(select_decoder_skip_frame_mode(
            options.is_playback,
            options.allow_keyframe_approx,
            is_backward,
        ));

        let mut best_frame = ffmpeg::frame::Video::empty();
        let mut found = false;

        // Keyframe-only fast path (scrubbing)
        if options.allow_keyframe_approx && needs_seek {
            'kf: for (stream, packet) in self.input_ctx.packets() {
                if is_cancelled() {
                    return Err(self.cancellation_error());
                }
                if stream.index() != self.stream_index {
                    continue;
                }
                if self.decoder.send_packet(&packet).is_err() {
                    continue;
                }
                let mut frame = ffmpeg::frame::Video::empty();
                if self.decoder.receive_frame(&mut frame).is_ok() {
                    if is_cancelled() {
                        return Err(self.cancellation_error());
                    }
                    let pts = frame.pts().unwrap_or(0);
                    self.state.current_pts = pts;
                    best_frame = frame;
                    found = true;
                    break 'kf;
                }
            }
        }

        // Drain DPB
        if !found {
            let mut buffered = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut buffered).is_ok() {
                if is_cancelled() {
                    return Err(self.cancellation_error());
                }
                let pts = buffered.pts().unwrap_or(0);
                self.state.current_pts = pts;
                let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                if frame_ts >= ts - (1.0 / 60.0) {
                    best_frame = buffered;
                    found = true;
                    break;
                }
                best_frame = buffered;
                buffered = ffmpeg::frame::Video::empty();
            }
        }

        if !found {
            'dec: for (stream, packet) in self.input_ctx.packets() {
                if is_cancelled() {
                    return Err(self.cancellation_error());
                }
                if stream.index() != self.stream_index {
                    continue;
                }
                if self.decoder.send_packet(&packet).is_err() {
                    continue;
                }
                let mut frame = ffmpeg::frame::Video::empty();
                while self.decoder.receive_frame(&mut frame).is_ok() {
                    if is_cancelled() {
                        return Err(self.cancellation_error());
                    }
                    let pts = frame.pts().unwrap_or(0);
                    self.state.current_pts = pts;
                    let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                    best_frame = frame;
                    if frame_ts >= ts - (1.0 / 60.0) {
                        found = true;
                        break 'dec;
                    }
                    frame = ffmpeg::frame::Video::empty();
                }
            }
        }

        // Drain delayed codec output after packet iteration. If this path is
        // used, force the next request to seek because the decoder is at EOF.
        if !found && self.decoder.send_eof().is_ok() {
            let mut frame = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut frame).is_ok() {
                if is_cancelled() {
                    return Err(self.cancellation_error());
                }
                let pts = frame.pts().unwrap_or(0);
                self.state.current_pts = pts;
                let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                best_frame = frame;
                if frame_ts >= ts - (1.0 / 60.0) {
                    found = true;
                    break;
                }
                frame = ffmpeg::frame::Video::empty();
            }
            if !found {
                self.state.current_pts = -1;
            }
        }

        // Some containers report a duration slightly beyond the last packet,
        // and some codecs hold the final decoded frame until EOF is signalled.
        // Retry from an earlier keyframe before giving up so a late timeline
        // request resolves to the last available frame instead of an error.
        if !found && best_frame.width() == 0 {
            let retry_ts = (ts - 1.0).max(0.0);
            let retry_pts = (retry_ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;

            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    retry_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret >= 0 {
                    self.decoder.flush();
                    self.state.current_pts = -1;
                    self.state.gop_start_pts = retry_pts;

                    'retry_dxgi: for (stream, packet) in self.input_ctx.packets() {
                        if is_cancelled() {
                            return Err("Native preview request cancelled".to_string());
                        }
                        if stream.index() != self.stream_index {
                            continue;
                        }
                        if self.decoder.send_packet(&packet).is_err() {
                            continue;
                        }
                        let mut frame = ffmpeg::frame::Video::empty();
                        while self.decoder.receive_frame(&mut frame).is_ok() {
                            if is_cancelled() {
                                return Err("Native preview request cancelled".to_string());
                            }
                            let pts = frame.pts().unwrap_or(0);
                            self.state.current_pts = pts;
                            let frame_ts =
                                pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                            best_frame = frame;
                            if frame_ts >= ts - (1.0 / 60.0) {
                                found = true;
                                break 'retry_dxgi;
                            }
                            frame = ffmpeg::frame::Video::empty();
                        }
                    }

                    if !found && self.decoder.send_eof().is_ok() {
                        let mut frame = ffmpeg::frame::Video::empty();
                        while self.decoder.receive_frame(&mut frame).is_ok() {
                            if is_cancelled() {
                                return Err("Native preview request cancelled".to_string());
                            }
                            let pts = frame.pts().unwrap_or(0);
                            self.state.current_pts = pts;
                            let frame_ts =
                                pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                            best_frame = frame;
                            if frame_ts >= ts - (1.0 / 60.0) {
                                found = true;
                                break;
                            }
                            frame = ffmpeg::frame::Video::empty();
                        }
                    }
                }
            }
        }

        if !found && best_frame.width() == 0 {
            self.state.mark_dirty();
            return Err(format!("No frame found at {}s", ts));
        }

        // Check if this is a D3D11VA hardware frame — if so, try zero-copy.
        if best_frame.format() == ffmpeg::format::Pixel::D3D11 {
            // Capture color metadata before potentially consuming the frame.
            let meta = self.frame_metadata(&best_frame);
            *out_color = normalize_converted_nv12_color(meta.color);
            *out_width = best_frame.width();
            *out_height = best_frame.height();

            if let Some(shared) = Self::try_extract_dxgi_shared_handle(&best_frame) {
                // Zero-copy succeeded — return the handle without touching CPU.
                log::debug!(
                    "[VideoDecoder] D3D11VA zero-copy shared handle extracted successfully for {}x{}",
                    *out_width,
                    *out_height
                );
                if let Some(cached_dup) = shared.duplicate() {
                    let cached_pts = best_frame.pts().unwrap_or(target_pts);
                    self.last_dxgi_frame = Some(CachedDxgiFrame {
                        pts: cached_pts,
                        shared: cached_dup,
                        width: *out_width,
                        height: *out_height,
                        color: out_color.clone(),
                        quality: options.quality,
                        is_approximate: options.allow_keyframe_approx && needs_seek,
                    });
                }
                self.last_demux_us = demux_time_us;
                self.state.mark_positioned();
                return Ok(Some(shared));
            }
            log::warn!(
                "[VideoDecoder] D3D11VA zero-copy handle extraction returned None; falling back to CPU copy"
            );
            // If CreateSharedHandle failed (e.g., Optimus with cross-adapter),
            // fall through to the CPU copy path below.
        }

        // CPU fallback: populate raw NV12 cache so caller does NOT need to re-seek or re-decode.
        if let Ok(cpu_frame) = self.to_cpu_frame(best_frame) {
            let frame_color = self.frame_metadata(&cpu_frame).color;
            let (target_width, target_height) =
                nv12_dimensions_for_quality(cpu_frame.width(), cpu_frame.height(), options.quality);
            if let Ok(result) = if target_width == cpu_frame.width()
                && target_height == cpu_frame.height()
            {
                if let Some(nv12) = self.extract_nv12_planes(&cpu_frame) {
                    Ok((
                        nv12.0,
                        nv12.1,
                        nv12.2,
                        nv12.3,
                        normalize_converted_nv12_color(frame_color),
                    ))
                } else {
                    scale_frame_to_nv12(
                        &cpu_frame,
                        target_width,
                        target_height,
                        frame_color.clone(),
                    )
                }
            } else {
                scale_frame_to_nv12(&cpu_frame, target_width, target_height, frame_color.clone())
            } {
                let y_arc: Arc<[u8]> = Arc::from(result.0);
                let uv_arc: Arc<[u8]> = Arc::from(result.1);
                let is_approx = options.allow_keyframe_approx
                    && (self.state.current_pts - target_pts).abs() > pts_tolerance;
                let cached_actual_pts = if self.state.current_pts >= 0 {
                    self.state.current_pts
                } else {
                    target_pts
                };
                self.last_raw_nv12 = Some((
                    cached_actual_pts,
                    Arc::clone(&y_arc),
                    Arc::clone(&uv_arc),
                    result.2,
                    result.3,
                    result.4.clone(),
                    options.quality,
                    is_approx,
                ));
                if self.raw_nv12_cache.len() >= MAX_RAW_NV12_CACHE_ENTRIES {
                    self.raw_nv12_cache.pop_front();
                }
                self.raw_nv12_cache.push_back(CachedNv12Frame {
                    pts: cached_actual_pts,
                    y_plane: Arc::clone(&y_arc),
                    uv_plane: Arc::clone(&uv_arc),
                    width: result.2,
                    height: result.3,
                    color: result.4,
                    quality: options.quality,
                    is_approximate: is_approx,
                });
            }
        }
        self.state.mark_positioned();
        self.last_demux_us = demux_time_us;
        Ok(None)
    }

    /// macOS-only: attempt to decode the frame at `timestamp_secs` and return
    /// a zero-copy Metal shared frame (wrapping CVPixelBufferRef) instead of copying NV12 data to CPU RAM.
    #[cfg(target_os = "macos")]
    pub fn decode_frame_metal_macos<F: Fn() -> bool>(
        &mut self,
        timestamp_secs: f64,
        options: DecodeFrameOptions,
        is_cancelled: F,
        out_color: &mut VideoColorMetadata,
        out_width: &mut u32,
        out_height: &mut u32,
    ) -> Result<Option<crate::wgpu_compositor::metal_import::MetalSharedFrame>, String> {
        if is_cancelled() {
            return Err(self.cancellation_error());
        }
        let ts = self.clamp_timestamp(timestamp_secs);
        let target_pts = (ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        let stream_fps = if self.stream_metadata.average_frame_rate_den > 0
            && self.stream_metadata.average_frame_rate_num > 0
        {
            self.stream_metadata.average_frame_rate_num as f64
                / self.stream_metadata.average_frame_rate_den as f64
        } else {
            30.0
        };
        let frame_duration_secs = (1.0f64 / stream_fps.max(1.0f64)).min(0.2f64);
        // Exact (non-playback) cache hits must stay strictly sub-frame. The
        // previous `0.95 * frame_duration` rounded with `.max(1.0)` became a
        // full 1-frame tolerance on `tb = 1/30` clips, causing real 15 fps
        // judder (`0, 0, 2, 2, 4, 4, ...`).
        let pts_tolerance = ((frame_duration_secs * 0.45) * self.time_base.1 as f64
            / self.time_base.0 as f64)
            .floor() as i64;
        let backward_jitter_threshold = if options.is_playback {
            ((frame_duration_secs * 1.5) * self.time_base.1 as f64 / self.time_base.0 as f64)
                .round()
                .max(1.0) as i64
        } else {
            pts_tolerance
        };

        if let Some(cached) = &self.last_metal_frame {
            let cached_ts =
                cached.pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
            let is_hit = if options.is_playback {
                cached.quality == options.quality
                    && (!cached.is_approximate || options.allow_keyframe_approx)
                    && canonical_frame_accepted(cached_ts, ts)
                    && cached.pts <= target_pts
                    && target_pts.saturating_sub(cached.pts) <= backward_jitter_threshold
            } else {
                cached.quality == options.quality
                    && (!cached.is_approximate || options.allow_keyframe_approx)
                    && canonical_frame_accepted(cached_ts, ts)
                    && (cached.pts - target_pts).abs() <= pts_tolerance
            };
            if is_hit {
                if let Some(dup) = cached.shared.duplicate() {
                    *out_color = cached.color.clone();
                    *out_width = cached.width;
                    *out_height = cached.height;
                    self.last_demux_us = 0;
                    self.last_decode_activity = DecodeActivity {
                        served_from: ServedFrom::ReadyCache,
                        hw_device_type: Some("videotoolbox"),
                        ..DecodeActivity::default()
                    };
                    return Ok(Some(dup));
                }
            }
        }
        if !options.is_playback {
            for cached in self.metal_gop_cache.iter().rev() {
                let cached_ts =
                    cached.pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                let is_hit = cached.quality == options.quality
                    && (!cached.is_approximate || options.allow_keyframe_approx)
                    && canonical_frame_accepted(cached_ts, ts)
                    && (cached.pts - target_pts).abs() <= pts_tolerance;
                if is_hit {
                    if let Some(dup) = cached.shared.duplicate() {
                        *out_color = cached.color.clone();
                        *out_width = cached.width;
                        *out_height = cached.height;
                        self.last_demux_us = 0;
                        self.last_decode_activity = DecodeActivity {
                            served_from: ServedFrom::ReadyCache,
                            hw_device_type: Some("videotoolbox"),
                            ..DecodeActivity::default()
                        };
                        return Ok(Some(dup));
                    }
                }
            }
        }

        let sequential_window = (2.0 * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;
        self.state.update_sequential(target_pts);

        let backward_distance = self.state.current_pts - target_pts;
        let is_backward = target_pts < self.state.current_pts;
        let scrub_sequential_window = (frame_duration_secs * 4.0 * self.time_base.1 as f64
            / self.time_base.0 as f64)
            .round()
            .max(1.0) as i64;
        let non_playback_window = if options.allow_keyframe_approx {
            scrub_sequential_window
        } else {
            sequential_window
        };
        // High-speed shuttle (>=2x) asks for keyframe approximation during
        // playback. Sequential forward decode cannot keep up with a playhead
        // that advances faster than the decoder, so the gap (and every
        // decode's duration) grows without bound and the preview freezes.
        // Bound the catch-up in two ways: (1) every high-speed decode runs
        // under a small time budget and presents the furthest frame reached,
        // so motion stays continuous at whatever rate the decoder sustains;
        // (2) once the decoder is more than ~1s behind, jump to the GOP
        // keyframe near the target and resume from there.
        let playback_catchup_window = (1.0f64 * self.time_base.1 as f64 / self.time_base.0 as f64)
            .round()
            .max(1.0) as i64;
        let playback_budgeted_decode = options.is_playback && options.allow_keyframe_approx;
        // Keyframe-only shortcuts are for paused scrubs and seeks. During
        // playback they would pin the preview to a keyframe slideshow.
        let keyframe_only = options.allow_keyframe_approx && !options.is_playback;
        let budget_started = Instant::now();
        const PLAYBACK_DECODE_BUDGET: Duration = Duration::from_millis(40);
        let playback_catchup_exceeded = playback_catchup_exceeded(
            options.is_playback,
            options.allow_keyframe_approx,
            is_backward,
            self.state.current_pts,
            target_pts,
            playback_catchup_window,
        );
        let needs_seek = if options.is_playback {
            self.state.is_dirty()
                || self.state.current_pts < 0
                || playback_catchup_exceeded
                || (!is_backward
                    && !self
                        .state
                        .can_decode_forward(target_pts, sequential_window * 2))
        } else {
            self.state.is_dirty()
                || self.state.current_pts < 0
                || (is_backward && backward_distance > pts_tolerance)
                || (!is_backward
                    && !self
                        .state
                        .can_decode_forward(target_pts, non_playback_window))
        };

        let mut demux_time_us = 0u32;
        let mut first_kf_packet: Option<ffmpeg::Packet> = None;
        let mut flushed_for_seek = false;

        if needs_seek {
            if is_cancelled() {
                return Err(self.cancellation_error());
            }
            let seek_t0 = Instant::now();
            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    target_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret < 0 {
                    self.state.mark_dirty();
                    return Err(format!("Seek failed at {}s", ts));
                }
            }
            demux_time_us = demux_time_us
                .saturating_add(seek_t0.elapsed().as_micros().min(u32::MAX as u128) as u32);
            if keyframe_only {
                let mut cached_hit: Option<(
                    i64,
                    crate::wgpu_compositor::metal_import::MetalSharedFrame,
                    u32,
                    u32,
                    VideoColorMetadata,
                )> = None;
                for (stream, packet) in self.input_ctx.packets() {
                    if is_cancelled() {
                        return Err(self.cancellation_error());
                    }
                    if stream.index() != self.stream_index {
                        continue;
                    }
                    if let Some(pkt_pts) = packet.pts().or_else(|| packet.dts()) {
                        for cached in self.keyframe_metal_cache.iter().rev() {
                            if cached.quality == options.quality
                                && (cached.pts - pkt_pts).abs() <= pts_tolerance
                            {
                                if let Some(dup) = cached.shared.duplicate() {
                                    cached_hit = Some((
                                        cached.pts,
                                        dup,
                                        cached.width,
                                        cached.height,
                                        cached.color.clone(),
                                    ));
                                    break;
                                }
                            }
                        }
                    }
                    if cached_hit.is_none() {
                        first_kf_packet = Some(packet);
                    }
                    break;
                }
                if let Some((c_pts, dup, w, h, color)) = cached_hit {
                    self.state.current_pts = c_pts;
                    self.state.gop_start_pts = target_pts;
                    self.state.mark_positioned();
                    *out_color = color;
                    *out_width = w;
                    *out_height = h;
                    self.last_demux_us = demux_time_us;
                    self.last_decode_activity = DecodeActivity {
                        seek_count: 1,
                        seek_time_us: demux_time_us,
                        served_from: ServedFrom::ReadyCache,
                        hw_device_type: Some("videotoolbox"),
                        ..DecodeActivity::default()
                    };
                    return Ok(Some(dup));
                }
            }
            self.decoder.flush();
            flushed_for_seek = true;
            self.state.current_pts = -1;
            self.state.gop_start_pts = target_pts;
        }

        self.apply_skip_frame_mode(select_decoder_skip_frame_mode(
            options.is_playback,
            options.allow_keyframe_approx,
            is_backward,
        ));

        let mut best_frame = ffmpeg::frame::Video::empty();
        let mut found = false;
        let cache_metal_gop_intermediates =
            needs_seek && is_backward && !options.allow_keyframe_approx;
        const MAX_METAL_GOP_CACHE_ENTRIES: usize = 12;
        const MAX_KEYFRAME_METAL_CACHE_ENTRIES: usize = 16;

        // Keyframe-only fast path (scrubbing / >=2x shuttle)
        if keyframe_only && needs_seek {
            if let Some(packet) = first_kf_packet.take() {
                if self.decoder.send_packet(&packet).is_ok() {
                    let mut frame = ffmpeg::frame::Video::empty();
                    if self.decoder.receive_frame(&mut frame).is_ok() {
                        let pts = frame.pts().unwrap_or(0);
                        self.state.current_pts = pts;
                        best_frame = frame;
                        found = true;
                    }
                }
            }
            if !found {
                'kf: for (stream, packet) in self.input_ctx.packets() {
                    if is_cancelled() {
                        return Err(self.cancellation_error());
                    }
                    if stream.index() != self.stream_index {
                        continue;
                    }
                    if self.decoder.send_packet(&packet).is_err() {
                        continue;
                    }
                    let mut frame = ffmpeg::frame::Video::empty();
                    if self.decoder.receive_frame(&mut frame).is_ok() {
                        if is_cancelled() {
                            return Err(self.cancellation_error());
                        }
                        let pts = frame.pts().unwrap_or(0);
                        self.state.current_pts = pts;
                        best_frame = frame;
                        found = true;
                        break 'kf;
                    }
                }
            }
            if found && best_frame.format() == ffmpeg::format::Pixel::VIDEOTOOLBOX {
                if let Some(shared) = Self::try_extract_metal_shared_frame(&best_frame) {
                    let kf_color =
                        normalize_converted_nv12_color(self.frame_metadata(&best_frame).color);
                    if self.keyframe_metal_cache.len() >= MAX_KEYFRAME_METAL_CACHE_ENTRIES {
                        self.keyframe_metal_cache.pop_front();
                    }
                    self.keyframe_metal_cache.push_back(CachedMetalFrame {
                        pts: best_frame.pts().unwrap_or(target_pts),
                        shared,
                        width: best_frame.width(),
                        height: best_frame.height(),
                        color: kf_color,
                        quality: options.quality,
                        is_approximate: true,
                    });
                }
            }
            let _ = flushed_for_seek;
        }

        // Drain DPB
        if !found {
            let mut buffered = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut buffered).is_ok() {
                if is_cancelled() {
                    return Err(self.cancellation_error());
                }
                let pts = buffered.pts().unwrap_or(0);
                self.state.current_pts = pts;
                let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                if frame_ts >= ts - (1.0 / 60.0) {
                    best_frame = buffered;
                    found = true;
                    break;
                }
                best_frame = buffered;
                buffered = ffmpeg::frame::Video::empty();
            }
        }

        let mut metal_gop_intermediates: VecDeque<(
            i64,
            crate::wgpu_compositor::metal_import::MetalSharedFrame,
            u32,
            u32,
        )> = VecDeque::new();
        if !found {
            'dec: for (stream, packet) in self.input_ctx.packets() {
                if is_cancelled() {
                    return Err(self.cancellation_error());
                }
                if stream.index() != self.stream_index {
                    continue;
                }
                if self.decoder.send_packet(&packet).is_err() {
                    continue;
                }
                let mut frame = ffmpeg::frame::Video::empty();
                while self.decoder.receive_frame(&mut frame).is_ok() {
                    if is_cancelled() {
                        return Err(self.cancellation_error());
                    }
                    let pts = frame.pts().unwrap_or(0);
                    self.state.current_pts = pts;
                    let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                    if frame_ts >= ts - (1.0 / 60.0) {
                        best_frame = frame;
                        found = true;
                        break 'dec;
                    }
                    if cache_metal_gop_intermediates
                        && frame.format() == ffmpeg::format::Pixel::VIDEOTOOLBOX
                    {
                        if let Some(shared) = Self::try_extract_metal_shared_frame(&frame) {
                            if metal_gop_intermediates.len() >= MAX_METAL_GOP_CACHE_ENTRIES {
                                metal_gop_intermediates.pop_front();
                            }
                            metal_gop_intermediates.push_back((
                                pts,
                                shared,
                                frame.width(),
                                frame.height(),
                            ));
                        }
                    }
                    best_frame = frame;
                    frame = ffmpeg::frame::Video::empty();
                    if playback_budgeted_decode
                        && best_frame.width() > 0
                        && budget_started.elapsed() > PLAYBACK_DECODE_BUDGET
                    {
                        // Present the furthest frame decoded within budget;
                        // the decoder stays positioned here for the next tick.
                        found = true;
                        break 'dec;
                    }
                }
            }
        }
        if !metal_gop_intermediates.is_empty() && best_frame.width() > 0 {
            let shared_color =
                normalize_converted_nv12_color(self.frame_metadata(&best_frame).color);
            for (pts, shared, w, h) in metal_gop_intermediates {
                if self.metal_gop_cache.len() >= MAX_METAL_GOP_CACHE_ENTRIES {
                    self.metal_gop_cache.pop_front();
                }
                self.metal_gop_cache.push_back(CachedMetalFrame {
                    pts,
                    shared,
                    width: w,
                    height: h,
                    color: shared_color.clone(),
                    quality: options.quality,
                    is_approximate: false,
                });
            }
        }

        if !found && self.decoder.send_eof().is_ok() {
            let mut frame = ffmpeg::frame::Video::empty();
            while self.decoder.receive_frame(&mut frame).is_ok() {
                if is_cancelled() {
                    return Err(self.cancellation_error());
                }
                let pts = frame.pts().unwrap_or(0);
                self.state.current_pts = pts;
                let frame_ts = pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                best_frame = frame;
                if frame_ts >= ts - (1.0 / 60.0) {
                    found = true;
                    break;
                }
                frame = ffmpeg::frame::Video::empty();
            }
            if !found {
                self.state.current_pts = -1;
            }
        }

        if !found && best_frame.width() == 0 {
            let retry_ts = (ts - 1.0).max(0.0);
            let retry_pts = (retry_ts * self.time_base.1 as f64 / self.time_base.0 as f64) as i64;

            unsafe {
                let ret = ffmpeg::ffi::av_seek_frame(
                    self.input_ctx.as_mut_ptr(),
                    self.stream_index as i32,
                    retry_pts,
                    ffmpeg::ffi::AVSEEK_FLAG_BACKWARD,
                );
                if ret >= 0 {
                    self.decoder.flush();
                    self.state.current_pts = -1;
                    self.state.gop_start_pts = retry_pts;

                    'retry_metal: for (stream, packet) in self.input_ctx.packets() {
                        if is_cancelled() {
                            return Err(self.cancellation_error());
                        }
                        if stream.index() != self.stream_index {
                            continue;
                        }
                        if self.decoder.send_packet(&packet).is_err() {
                            continue;
                        }
                        let mut frame = ffmpeg::frame::Video::empty();
                        while self.decoder.receive_frame(&mut frame).is_ok() {
                            if is_cancelled() {
                                return Err(self.cancellation_error());
                            }
                            let pts = frame.pts().unwrap_or(0);
                            self.state.current_pts = pts;
                            let frame_ts =
                                pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                            best_frame = frame;
                            if frame_ts >= ts - (1.0 / 60.0) {
                                found = true;
                                break 'retry_metal;
                            }
                            frame = ffmpeg::frame::Video::empty();
                        }
                    }

                    if !found && self.decoder.send_eof().is_ok() {
                        let mut frame = ffmpeg::frame::Video::empty();
                        while self.decoder.receive_frame(&mut frame).is_ok() {
                            if is_cancelled() {
                                return Err(self.cancellation_error());
                            }
                            let pts = frame.pts().unwrap_or(0);
                            self.state.current_pts = pts;
                            let frame_ts =
                                pts as f64 * self.time_base.0 as f64 / self.time_base.1 as f64;
                            best_frame = frame;
                            if frame_ts >= ts - (1.0 / 60.0) {
                                found = true;
                                break;
                            }
                            frame = ffmpeg::frame::Video::empty();
                        }
                    }
                }
            }
        }

        if !found && best_frame.width() == 0 {
            self.state.mark_dirty();
            self.last_metal_frame = None;
            return Err(format!("No frame found at {}s", ts));
        }

        // Check if this is a VideoToolbox hardware frame — if so, try zero-copy.
        if best_frame.format() == ffmpeg::format::Pixel::VIDEOTOOLBOX {
            let meta = self.frame_metadata(&best_frame);
            *out_color = normalize_converted_nv12_color(meta.color);
            *out_width = best_frame.width();
            *out_height = best_frame.height();

            if let Some(shared) = Self::try_extract_metal_shared_frame(&best_frame) {
                log::debug!(
                    "[VideoDecoder] VideoToolbox zero-copy Metal shared frame extracted successfully for {}x{}",
                    *out_width,
                    *out_height
                );
                let is_approx = options.allow_keyframe_approx
                    && (self.state.current_pts - target_pts).abs() > pts_tolerance;
                if let Some(cached_shared) = shared.duplicate() {
                    self.last_metal_frame = Some(CachedMetalFrame {
                        pts: self.state.current_pts,
                        shared: cached_shared,
                        width: *out_width,
                        height: *out_height,
                        color: out_color.clone(),
                        quality: options.quality,
                        is_approximate: is_approx,
                    });
                }
                self.last_demux_us = demux_time_us;
                self.last_decode_activity = DecodeActivity {
                    seek_count: u32::from(needs_seek),
                    seek_time_us: demux_time_us,
                    frames_decoded: 1,
                    served_from: ServedFrom::DecodedInRequest,
                    hw_device_type: Some("videotoolbox"),
                    ..DecodeActivity::default()
                };
                self.state.mark_positioned();
                return Ok(Some(shared));
            }
            log::warn!(
                "[VideoDecoder] VideoToolbox zero-copy handle extraction returned None; falling back to CPU copy"
            );
        }

        // CPU fallback: populate raw NV12 cache so caller does NOT need to re-seek or re-decode.
        if let Ok(cpu_frame) = self.to_cpu_frame(best_frame) {
            let frame_color = self.frame_metadata(&cpu_frame).color;
            let (target_width, target_height) =
                nv12_dimensions_for_quality(cpu_frame.width(), cpu_frame.height(), options.quality);
            if let Ok(result) = if target_width == cpu_frame.width()
                && target_height == cpu_frame.height()
            {
                if let Some(nv12) = self.extract_nv12_planes(&cpu_frame) {
                    Ok((
                        nv12.0,
                        nv12.1,
                        nv12.2,
                        nv12.3,
                        normalize_converted_nv12_color(frame_color),
                    ))
                } else {
                    scale_frame_to_nv12(
                        &cpu_frame,
                        target_width,
                        target_height,
                        frame_color.clone(),
                    )
                }
            } else {
                scale_frame_to_nv12(&cpu_frame, target_width, target_height, frame_color.clone())
            } {
                let y_arc: Arc<[u8]> = Arc::from(result.0);
                let uv_arc: Arc<[u8]> = Arc::from(result.1);
                let is_approx = options.allow_keyframe_approx
                    && (self.state.current_pts - target_pts).abs() > pts_tolerance;
                let cached_actual_pts = if self.state.current_pts >= 0 {
                    self.state.current_pts
                } else {
                    target_pts
                };
                self.last_raw_nv12 = Some((
                    cached_actual_pts,
                    Arc::clone(&y_arc),
                    Arc::clone(&uv_arc),
                    result.2,
                    result.3,
                    result.4.clone(),
                    options.quality,
                    is_approx,
                ));
                if self.raw_nv12_cache.len() >= MAX_RAW_NV12_CACHE_ENTRIES {
                    self.raw_nv12_cache.pop_front();
                }
                self.raw_nv12_cache.push_back(CachedNv12Frame {
                    pts: cached_actual_pts,
                    y_plane: Arc::clone(&y_arc),
                    uv_plane: Arc::clone(&uv_arc),
                    width: result.2,
                    height: result.3,
                    color: result.4,
                    quality: options.quality,
                    is_approximate: is_approx,
                });
            }
        }
        self.state.mark_positioned();
        self.last_demux_us = demux_time_us;
        Ok(None)
    }

    /// Scale YUV frame to RGBA
    ///
    /// Uses raw pixel dimensions to prevent double SAR application.
    /// SAR correction is handled by caller through geometry calculation.
    fn scale_to_rgba_explicit(
        &self,
        frame: &ffmpeg::frame::Video,
        out_w: u32,
        out_h: u32,
    ) -> Result<Vec<u8>, String> {
        self.scale_to_rgba_explicit_with_path(frame, out_w, out_h)
            .map(|(rgba, _)| rgba)
    }

    fn scale_to_rgba_explicit_with_path(
        &self,
        frame: &ffmpeg::frame::Video,
        out_w: u32,
        out_h: u32,
    ) -> Result<(Vec<u8>, bool), String> {
        use ffmpeg_next::software::scaling::{context::Context, flag::Flags};

        // For 1:1 format conversion (YUV420P → RGBA at native resolution), use FAST_BILINEAR
        // to enable SIMD vector colorspace matrices (NEON/AVX2) without filter overhead.
        // For spatial downscaling/upscaling, use LANCZOS for high-order anti-aliasing.
        let conversion_fast_path = frame.width() == out_w && frame.height() == out_h;
        let flags = if conversion_fast_path {
            Flags::FAST_BILINEAR
        } else {
            Flags::LANCZOS
        };

        let mut scaler = Context::get(
            frame.format(),
            frame.width(),
            frame.height(),
            ffmpeg::format::Pixel::RGBA,
            out_w,
            out_h,
            flags,
        )
        .map_err(|e| e.to_string())?;

        // Preserve Rec.709/BT.2020 color characteristics and range
        unsafe {
            let mut inv_table: *mut libc::c_int = std::ptr::null_mut();
            let mut table: *mut libc::c_int = std::ptr::null_mut();
            let mut src_range: libc::c_int = 0;
            let mut dst_range: libc::c_int = 0;
            let mut brightness: libc::c_int = 0;
            let mut contrast: libc::c_int = 0;
            let mut saturation: libc::c_int = 0;

            let sws_ctx = scaler.as_mut_ptr();
            let ret = ffmpeg::ffi::sws_getColorspaceDetails(
                sws_ctx,
                &mut inv_table,
                &mut src_range,
                &mut table,
                &mut dst_range,
                &mut brightness,
                &mut contrast,
                &mut saturation,
            );
            if ret >= 0 {
                let target_cs = match frame.color_space() {
                    ffmpeg::color::Space::BT709 => ffmpeg::ffi::SWS_CS_ITU709,
                    ffmpeg::color::Space::BT2020CL | ffmpeg::color::Space::BT2020NCL => {
                        ffmpeg::ffi::SWS_CS_BT2020
                    }
                    ffmpeg::color::Space::SMPTE170M | ffmpeg::color::Space::BT470BG => {
                        ffmpeg::ffi::SWS_CS_ITU601
                    }
                    _ => {
                        let matrix = &self.stream_metadata.color.matrix;
                        if matrix.contains("709") {
                            ffmpeg::ffi::SWS_CS_ITU709
                        } else if matrix.contains("2020") {
                            ffmpeg::ffi::SWS_CS_BT2020
                        } else {
                            ffmpeg::ffi::SWS_CS_DEFAULT
                        }
                    }
                };
                let coeff = ffmpeg::ffi::sws_getCoefficients(target_cs);
                let input_range = match frame.color_range() {
                    ffmpeg::color::Range::JPEG => 1,
                    ffmpeg::color::Range::MPEG => 0,
                    _ => {
                        if self
                            .stream_metadata
                            .color
                            .range
                            .to_lowercase()
                            .contains("full")
                            || self
                                .stream_metadata
                                .color
                                .range
                                .to_lowercase()
                                .contains("pc")
                        {
                            1
                        } else {
                            src_range
                        }
                    }
                };
                ffmpeg::ffi::sws_setColorspaceDetails(
                    sws_ctx,
                    coeff,
                    input_range,
                    table,
                    1, // dstRange = full range for RGBA
                    brightness,
                    contrast,
                    saturation,
                );
            }
        }

        let mut out = ffmpeg::frame::Video::empty();
        scaler.run(frame, &mut out).map_err(|e| e.to_string())?;

        if out.planes() == 0 {
            return Err("Scaled RGBA output has no image planes".to_string());
        }

        // FFmpeg frame data may have stride padding - copy tightly packed RGBA
        let stride = out.stride(0);
        let width = out.width() as usize;
        let height = out.height() as usize;
        let src_data = out.data(0);

        // Copy row by row to handle stride
        let mut rgba = Vec::with_capacity(width * height * 4);
        for y in 0..height {
            let row_start = y * stride;
            if row_start + (width * 4) > src_data.len() {
                return Err("Scaled RGBA buffer smaller than expected".to_string());
            }
            let row_pixels = &src_data[row_start..row_start + (width * 4)];
            rgba.extend_from_slice(row_pixels);
        }

        Ok((rgba, conversion_fast_path))
    }

    /// Scale an RGBA buffer to new dimensions
    /// Used after rotation to scale display-oriented frames
    pub fn scale_rgba_buffer(
        &self,
        rgba: &[u8],
        src_w: u32,
        src_h: u32,
        dst_w: u32,
        dst_h: u32,
    ) -> Result<Vec<u8>, String> {
        use ffmpeg_next::software::scaling::{context::Context, flag::Flags};

        // Create a temporary frame from RGBA buffer
        let mut src_frame = ffmpeg::frame::Video::new(ffmpeg::format::Pixel::RGBA, src_w, src_h);
        if src_frame.planes() == 0 {
            return Err("Failed to allocate src_frame for scale_rgba_buffer".to_string());
        }

        // Copy RGBA data into frame (row-by-row to handle stride alignment)
        let stride = src_frame.stride(0);
        let width = src_w as usize;
        let height = src_h as usize;
        let src_data = src_frame.data_mut(0);
        for y in 0..height {
            let row_start = y * stride;
            let src_row_start = y * width * 4;
            if src_row_start + (width * 4) > rgba.len() || row_start + (width * 4) > src_data.len()
            {
                return Err("Source buffer smaller than expected in scale_rgba_buffer".to_string());
            }
            src_data[row_start..row_start + (width * 4)]
                .copy_from_slice(&rgba[src_row_start..src_row_start + (width * 4)]);
        }

        // Scale to destination size
        let mut scaler = Context::get(
            ffmpeg::format::Pixel::RGBA,
            src_w,
            src_h,
            ffmpeg::format::Pixel::RGBA,
            dst_w,
            dst_h,
            Flags::LANCZOS,
        )
        .map_err(|e| e.to_string())?;

        let mut dst_frame = ffmpeg::frame::Video::empty();
        scaler
            .run(&src_frame, &mut dst_frame)
            .map_err(|e| e.to_string())?;

        if dst_frame.planes() == 0 {
            return Err("Scaled dst_frame has no image planes in scale_rgba_buffer".to_string());
        }

        // Extract tightly packed RGBA
        let stride = dst_frame.stride(0);
        let width = dst_frame.width() as usize;
        let height = dst_frame.height() as usize;
        let dst_data = dst_frame.data(0);

        let mut result = Vec::with_capacity(width * height * 4);
        for y in 0..height {
            let row_start = y * stride;
            if row_start + (width * 4) > dst_data.len() {
                return Err(
                    "Scaled dst_data buffer smaller than expected in scale_rgba_buffer".to_string(),
                );
            }
            let row_pixels = &dst_data[row_start..row_start + (width * 4)];
            result.extend_from_slice(row_pixels);
        }

        Ok(result)
    }

    /// Rotate an RGBA buffer by 90, 180, or 270 degrees.
    /// For 90/270 the output dimensions are swapped (W×H → H×W).
    fn rotate_rgba(src: &[u8], w: u32, h: u32, rotation: u32) -> Vec<u8> {
        let w = w as usize;
        let h = h as usize;

        match rotation {
            90 => {
                // 90° CW: output is h×w
                let mut dst = vec![0u8; w * h * 4];
                for y in 0..h {
                    for x in 0..w {
                        let src_off = (y * w + x) * 4;
                        // new position: col=h-1-y, row=x → offset = x * h + (h-1-y)
                        let dst_off = (x * h + (h - 1 - y)) * 4;
                        dst[dst_off..dst_off + 4].copy_from_slice(&src[src_off..src_off + 4]);
                    }
                }
                dst
            }
            180 => {
                // 180°: same dimensions, reverse pixel order
                let mut dst = vec![0u8; w * h * 4];
                let total = w * h;
                for i in 0..total {
                    let src_off = i * 4;
                    let dst_off = (total - 1 - i) * 4;
                    dst[dst_off..dst_off + 4].copy_from_slice(&src[src_off..src_off + 4]);
                }
                dst
            }
            270 => {
                // 270° CW (= 90° CCW): output is h×w
                let mut dst = vec![0u8; w * h * 4];
                for y in 0..h {
                    for x in 0..w {
                        let src_off = (y * w + x) * 4;
                        // new position: col=y, row=w-1-x → offset = (w-1-x) * h + y
                        let dst_off = ((w - 1 - x) * h + y) * 4;
                        dst[dst_off..dst_off + 4].copy_from_slice(&src[src_off..src_off + 4]);
                    }
                }
                dst
            }
            _ => src.to_vec(),
        }
    }
}

#[cfg(test)]
mod frame_selection_parity_tests {
    use super::VideoDecoder;

    #[test]
    fn decoder_frame_selection_parity_table() {
        let home = match std::env::var("HOME") {
            Ok(home) => std::path::PathBuf::from(home),
            Err(_) => return,
        };
        let clips = [
            ("25->30", home.join("Downloads/slap-green.mp4"), None),
            ("24->30", home.join("Downloads/green-1.mp4"), None),
            ("30->30", home.join("Downloads/green-screen.mp4"), None),
            // Cap 60->30 software full-clip sweep to first 30s (900 frames) so test completes in ~20s.
            ("60->30", home.join("Downloads/clypra-testing.mp4"), Some(900usize)),
        ];
        for (label, path, max_frames) in clips {
            if !path.exists() {
                eprintln!("SKIP {label}: missing {}", path.display());
                continue;
            }
            let path_str = path.to_string_lossy().to_string();
            let mut scrub = VideoDecoder::open_software(&path_str).expect("scrub");
            let mut playback = VideoDecoder::open_software(&path_str).expect("playback");
            let mut legacy = VideoDecoder::open_software(&path_str).expect("legacy");
            let mut sequential = VideoDecoder::open_software(&path_str).expect("sequential");
            sequential.begin_sequential_reader(0.0).expect("begin sequential");
            #[cfg(target_os = "macos")]
            let mut metal_hw = VideoDecoder::open_hardware(&path_str).ok();

            let total_frames = ((scrub.duration * 30.0).floor() as usize).max(1);
            let checked_frames = max_frames.map_or(total_frames, |cap| total_frames.min(cap));
            let mut scrub_seq_diffs = 0usize;
            let mut playback_seq_diffs = 0usize;
            #[cfg(target_os = "macos")]
            let mut metal_seq_diffs = 0usize;
            #[cfg(target_os = "macos")]
            let mut metal_checked = 0usize;
            let mut legacy_backward_jumps = 0usize;
            let mut prev_legacy_pts = -1i64;
            let mut sample_rows = Vec::new();
            let pb_opts = super::DecodeFrameOptions {
                is_playback: true,
                allow_keyframe_approx: false,
                ..Default::default()
            };
            let scrub_opts = super::DecodeFrameOptions {
                is_playback: false,
                allow_keyframe_approx: false,
                ..Default::default()
            };

            for i in 0..checked_frames {
                let ts = i as f64 / 30.0;
                let _ = scrub.decode_frame_raw_nv12_with_options(ts, scrub_opts, || false).expect("scrub");
                let scrub_pts = scrub.last_raw_nv12.as_ref().map(|entry| entry.0).unwrap_or(scrub.state.current_pts);
                let _ = playback.decode_frame_raw_nv12_with_options(ts, pb_opts, || false).expect("playback");
                let pb_pts = playback.last_raw_nv12.as_ref().map(|entry| entry.0).unwrap_or(playback.state.current_pts);
                let _ = sequential.next_frame_at_or_after(ts, 160, 90).expect("seq");
                let seq_pts = sequential.sequential_reader_cursor_pts;
                #[cfg(target_os = "macos")]
                if let Some(hw) = metal_hw.as_mut() {
                    let mut color = super::VideoColorMetadata::default();
                    let mut mw = 0u32;
                    let mut mh = 0u32;
                    match hw.decode_frame_metal_macos(ts, scrub_opts, || false, &mut color, &mut mw, &mut mh) {
                        Ok(Some(_)) => {
                            metal_checked += 1;
                            let metal_pts = hw.state.current_pts;
                            if metal_pts != seq_pts {
                                if metal_seq_diffs < 12 {
                                    eprintln!("METAL_DIFF {label} i={i} ts={ts:.4} metal={metal_pts} seq={seq_pts}");
                                }
                                metal_seq_diffs += 1;
                            }
                        }
                        Ok(None) => {
                            if i == 0 { eprintln!("METAL {label} frame 0 returned Ok(None)"); }
                        }
                        Err(e) => {
                            if i == 0 { eprintln!("METAL {label} frame 0 Err: {e}"); }
                        }
                    }
                }
                let leg_pts = if i < 60 {
                    let _ = legacy.decode_frame(ts, 160, 90).expect("legacy");
                    if prev_legacy_pts >= 0 && legacy.state.current_pts < prev_legacy_pts {
                        legacy_backward_jumps += 1;
                    }
                    prev_legacy_pts = legacy.state.current_pts;
                    Some(legacy.state.current_pts)
                } else {
                    None
                };
                if scrub_pts != seq_pts {
                    scrub_seq_diffs += 1;
                }
                if pb_pts != seq_pts {
                    playback_seq_diffs += 1;
                }
                if i < 12 || ((scrub_pts != seq_pts || pb_pts != seq_pts) && sample_rows.len() < 30) {
                    sample_rows.push((i, ts, scrub_pts, pb_pts, leg_pts, seq_pts));
                }
            }
            println!(
                "\n=== FULL-CLIP FRAME SELECTION {label} (checked={checked_frames}/{total_frames}, tb={}/{}) ===",
                scrub.time_base.0, scrub.time_base.1
            );
            #[cfg(target_os = "macos")]
            println!(
                "SUMMARY {label}: scrub_vs_seq_diffs={scrub_seq_diffs} playback_vs_seq_diffs={playback_seq_diffs} metal_vs_seq_diffs={metal_seq_diffs}/{metal_checked} legacy_backward_jumps(0..60)={legacy_backward_jumps}"
            );
            #[cfg(not(target_os = "macos"))]
            println!(
                "SUMMARY {label}: scrub_vs_seq_diffs={scrub_seq_diffs} playback_vs_seq_diffs={playback_seq_diffs} legacy_backward_jumps(0..60)={legacy_backward_jumps}"
            );
            for (i, ts, sp, pp, lp, qp) in sample_rows {
                println!(
                    "  i={i:4} ts={ts:7.4} scrub={sp:6} playback={pp:6} legacy={lp:?} seq={qp:6}"
                );
            }
            assert_eq!(scrub_seq_diffs, 0, "{label} had {scrub_seq_diffs} scrub vs sequential mismatches");
            assert_eq!(playback_seq_diffs, 0, "{label} had {playback_seq_diffs} playback vs sequential mismatches");
            #[cfg(target_os = "macos")]
            assert_eq!(metal_seq_diffs, 0, "{label} had {metal_seq_diffs}/{metal_checked} metal zero-copy vs sequential mismatches");
        }
    }
}

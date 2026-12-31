use crate::commands::lut::LutCache;
use crate::commands::native_surface::NativeSurfaceRuntime;
use crate::diagnostics;
use crate::filmstrip_engine::decoder::{
    get_preview_decoder, get_preview_decoder_for_stream, DecodeFrameOptions, DecodedVideoFrame,
    VideoColorMetadata,
};
use crate::native_core::{
    BodyEffectSnapshot, ColorGradeSnapshot, FramePacket, FrameRequest, FrameTime,
    NativeFrameService, NativeFrameServiceStats, NativePerformanceSampleBatch,
    NativeSurfacePresentation, NativeSurfacePresentationTimings, PerformanceSample, PixelFormat,
    PreviewMode, TextLayerSnapshot, TransitionSnapshot, DEFAULT_TIME_SCALE,
    NATIVE_CORE_CONTRACT_VERSION,
};
use crate::sync_metrics::SYNC_METRICS;
use crate::wgpu_compositor::frame_correlation::WorkloadMode;
use crate::wgpu_compositor::multi_track_composer::TransitionUniforms;
#[cfg(target_os = "windows")]
#[allow(unused_imports)]
use crate::wgpu_compositor::DxgiImportState;
use crate::wgpu_compositor::{
    BodyEffectUniforms, ChromaKeyUniforms, ColorGradeUniforms, ColorTransformUniforms,
    CompositeLayer, CropMargins, FrameAttribution, FrameFailureReason, FrameId,
    FrameLifecycleRegistry, FrameRenderPath, FrameTerminalDisposition, GpuContext, LayerTransform,
    MissingCorrelationReason, MultiTrackCompositor, NativePreviewSession, NativeWgpuRenderer,
    PresentationAttemptDisposition, PresentationAttemptId, PresentationFailureReason,
    RenderLifecycleContext, RequestTerminalDisposition,
};
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
#[cfg(target_os = "macos")]
use std::sync::atomic::AtomicBool;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::sync::OnceLock;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};

use crate::filmstrip_engine::stream_actor::DecodedFrame;
use crate::native_core::performance::FrameTransferPath;

type DecodedNativeVideoFrame = (DecodedFrame, u32, u32, VideoColorMetadata, u32);
static NATIVE_SURFACE_PRESENTATION_SEQUENCE: AtomicU64 = AtomicU64::new(1);
static ZERO_COPY_GUARD_ENABLED: OnceLock<bool> = OnceLock::new();
static ZERO_COPY_GUARD_VIOLATIONS: AtomicU64 = AtomicU64::new(0);
#[cfg(target_os = "macos")]
static METAL_ZERO_COPY_SUCCESS_REPORTED: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "macos")]
static METAL_ZERO_COPY_FAILURE_REPORTED: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "macos")]
static METAL_ZERO_COPY_DISABLED: OnceLock<bool> = OnceLock::new();
#[cfg(target_os = "macos")]
static METAL_PREFETCH_CANCEL_EPOCH: AtomicU64 = AtomicU64::new(0);

fn frame_attribution_for_mode(
    lifecycle_context: &RenderLifecycleContext,
    mode: Option<&str>,
) -> Result<FrameAttribution, String> {
    if lifecycle_context.is_empty() {
        return Ok(FrameAttribution::Uncorrelated {
            reason: MissingCorrelationReason::UnknownProducer,
        });
    }

    let workload = match mode {
        Some("scrub") => WorkloadMode::Scrub,
        Some("frameStep") => WorkloadMode::FrameStep,
        Some("seek") => WorkloadMode::PausedInteraction,
        Some("playback") | Some("prefetch") | None => WorkloadMode::Playback,
        Some(_) => WorkloadMode::PausedInteraction,
    };
    FrameAttribution::correlated(lifecycle_context.request_ids.clone(), workload)
        .map_err(|error| error.to_string())
}

fn visible_frame_attribution(
    lifecycle_context: &RenderLifecycleContext,
    request: &FrameRequest,
) -> Result<FrameAttribution, String> {
    frame_attribution_for_mode(lifecycle_context, request.mode.as_deref())
}

/// Debug-only tripwire for the zero-copy validation run. The active presenter
/// currently accepts CPU planes, so this guard makes an accidental hardware
/// download visible immediately instead of silently classifying it as normal.
fn log_required_zero_copy_violation(
    path: FrameTransferPath,
    decode_was_hardware_accelerated: Option<bool>,
    has_video_layers: bool,
    policy_fallback: bool,
    frame_index: u64,
) {
    if !zero_copy_guard_enabled()
        || !is_required_zero_copy_violation(
            path,
            decode_was_hardware_accelerated,
            has_video_layers,
            policy_fallback,
        )
    {
        return;
    }

    let count = ZERO_COPY_GUARD_VIOLATIONS.fetch_add(1, Ordering::Relaxed) + 1;
    crate::engine::ENGINE_TELEMETRY.record_zero_copy_guard_violation();
    if count <= 3 || count.is_multiple_of(60) {
        diagnostics::warning(
            "native-preview",
            "zero-copy-violation",
            format!(
                "Required zero-copy path was unavailable for frame {}; violations so far: {}",
                frame_index, count
            ),
        );
        log::error!(
            "[NativePreview] CLYPRA_REQUIRE_ZERO_COPY=1: hardware-decoded frame {} reached {:?}; zero-copy violations so far: {}",
            frame_index,
            path,
            count,
        );
    }
}

fn zero_copy_guard_enabled() -> bool {
    *ZERO_COPY_GUARD_ENABLED.get_or_init(|| {
        crate::runtime_profile::resolve_runtime_flag_profile()
            .require_zero_copy
            .enabled
    })
}

/// Resolve the validation flag during Tauri setup so the hot presentation loop
/// only reads an atomic counter and never consults the process environment.
pub(crate) fn initialize_zero_copy_guard() {
    let decode_policy = crate::engine::decode_policy::resolve_decode_resolution();
    #[cfg(target_os = "macos")]
    let metal_decode = metal_decode_enabled();
    #[cfg(not(target_os = "macos"))]
    let metal_decode = false;
    #[cfg(target_os = "macos")]
    let metal_disabled = metal_zero_copy_disabled();
    #[cfg(not(target_os = "macos"))]
    let metal_disabled = false;
    log::info!(
        "[NativePreview] decode policy: requested={}, source={}, effective={}, rejection={}, metal_enabled={}, CLYPRA_REQUIRE_ZERO_COPY={}, CLYPRA_DISABLE_METAL_ZERO_COPY={}",
        decode_policy.requested.as_str(),
        decode_policy.source.as_str(),
        decode_policy.effective.as_str(),
        decode_policy.rejection_reason.unwrap_or("none"),
        metal_decode,
        zero_copy_guard_enabled(),
        metal_disabled,
    );
}

#[cfg(target_os = "macos")]
fn metal_decode_enabled() -> bool {
    let policy = crate::engine::decode_policy::resolve_decode_resolution();
    !matches!(
        policy.effective,
        crate::engine::decode_policy::DecodePathPreference::Cpu
            | crate::engine::decode_policy::DecodePathPreference::Dxgi
    )
}

/// P010 import is implemented but remains unverified until a real Main10
/// session and CPU-vs-Metal parity check are accepted. Keep the default safe:
/// only the exercised 8-bit VideoToolbox surfaces enter Metal zero-copy.
#[cfg(target_os = "macos")]
fn metal_zero_copy_fourcc_verified(fourcc: &str) -> bool {
    matches!(fourcc, "'420v'" | "'420f'")
        || (matches!(fourcc, "'x420'" | "'xf20'")
            && crate::engine::decode_policy::unverified_capability_override())
}

#[cfg(target_os = "macos")]
fn metal_transfer_path_for_fourcc(fourcc: &str) -> FrameTransferPath {
    if matches!(fourcc, "'x420'" | "'xf20'") {
        FrameTransferPath::MetalZeroCopyP010
    } else {
        FrameTransferPath::MetalZeroCopyNv12
    }
}

#[cfg(target_os = "windows")]
fn dxgi_decode_enabled() -> bool {
    let policy = crate::engine::decode_policy::resolve_decode_resolution();
    !matches!(
        policy.effective,
        crate::engine::decode_policy::DecodePathPreference::Cpu
            | crate::engine::decode_policy::DecodePathPreference::Metal
    )
}

#[cfg(target_os = "macos")]
fn metal_zero_copy_disabled() -> bool {
    *METAL_ZERO_COPY_DISABLED
        .get_or_init(|| std::env::var("CLYPRA_DISABLE_METAL_ZERO_COPY").as_deref() == Ok("1"))
}

fn report_required_zero_copy_violations() {
    if !zero_copy_guard_enabled() {
        return;
    }
    let count = ZERO_COPY_GUARD_VIOLATIONS.swap(0, Ordering::Relaxed);
    if count > 0 {
        log::error!(
            "[NativePreview] CLYPRA_REQUIRE_ZERO_COPY summary: {} hardware-decoded frames reached a non-zero-copy path",
            count,
        );
    }
}

fn is_required_zero_copy_violation(
    path: FrameTransferPath,
    decode_was_hardware_accelerated: Option<bool>,
    has_video_layers: bool,
    policy_fallback: bool,
) -> bool {
    has_video_layers
        && decode_was_hardware_accelerated == Some(true)
        && !policy_fallback
        && !path.is_zero_copy()
        && !matches!(path, FrameTransferPath::GpuRaster)
}

fn decoded_frame_transfer_path(decoded_frames: &[DecodedNativeVideoFrame]) -> FrameTransferPath {
    let paths: Vec<FrameTransferPath> = decoded_frames
        .iter()
        .map(|(frame, ..)| frame.transfer_path())
        .collect();
    aggregate_transfer_paths(&paths).unwrap_or(FrameTransferPath::GpuRaster)
}

/// Owns the two terminal transitions created once a visible frame enters the
/// native presentation path. The guard makes every fallible return after an
/// attempt begins explicit in the registry without holding its mutex across
/// GPU work or async suspension.
struct PresentationLifecycleGuard<'a> {
    registry: &'a std::sync::Mutex<FrameLifecycleRegistry>,
    frame_id: FrameId,
    attempt_id: PresentationAttemptId,
    request_ids: Vec<crate::wgpu_compositor::FrameRequestId>,
    terminal: bool,
}

impl<'a> PresentationLifecycleGuard<'a> {
    fn begin(
        registry: &'a std::sync::Mutex<FrameLifecycleRegistry>,
        attribution: FrameAttribution,
        request_ids: Vec<crate::wgpu_compositor::FrameRequestId>,
    ) -> Result<Self, String> {
        let mut state = registry
            .lock()
            .map_err(|_| "Lifecycle registry lock poisoned".to_string())?;
        let frame_id = state
            .begin_frame(attribution)
            .map_err(|error| error.to_string())?;
        let attempt_id = state
            .begin_presentation_attempt(frame_id.clone())
            .map_err(|error| error.to_string())?;
        Ok(Self {
            registry,
            frame_id,
            attempt_id,
            request_ids,
            terminal: false,
        })
    }

    #[cfg(test)]
    fn frame_id(&self) -> &FrameId {
        &self.frame_id
    }

    fn complete(&mut self) -> Result<(), String> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| "Lifecycle registry lock poisoned".to_string())?;
        registry
            .finish_presentation_attempt(
                &self.attempt_id,
                PresentationAttemptDisposition::Presented,
            )
            .map_err(|error| error.to_string())?;
        registry
            .finish_frame(
                &self.frame_id,
                FrameTerminalDisposition::Presented {
                    attempt_id: self.attempt_id.clone(),
                },
            )
            .map_err(|error| error.to_string())?;
        for request_id in &self.request_ids {
            registry
                .finish_request(
                    request_id,
                    RequestTerminalDisposition::Presented {
                        frame_id: self.frame_id.clone(),
                    },
                )
                .map_err(|error| error.to_string())?;
        }
        registry.prune_terminal_history(Instant::now());
        self.terminal = true;
        Ok(())
    }

    fn fail(&mut self, reason: PresentationFailureReason) {
        let Ok(mut registry) = self.registry.lock() else {
            return;
        };
        let _ = registry.finish_presentation_attempt(
            &self.attempt_id,
            PresentationAttemptDisposition::Failed {
                reason,
                retryable: false,
            },
        );
        let _ = registry.finish_frame(
            &self.frame_id,
            FrameTerminalDisposition::FailedAfterRecovery {
                reason: FrameFailureReason::PresentationRecoveryExhausted,
            },
        );
        registry.prune_terminal_history(Instant::now());
        self.terminal = true;
    }
}

impl Drop for PresentationLifecycleGuard<'_> {
    fn drop(&mut self) {
        if !self.terminal {
            self.fail(PresentationFailureReason::PresentCallFailed);
        }
    }
}

pub mod font_registry;
pub mod layer_models;
pub mod lifecycle;
pub mod performance_report;
pub mod presentation_queue;
pub mod push_runtime;
pub mod raster_assets;

#[cfg(test)]
mod tests;

pub use font_registry::*;
pub use layer_models::*;
pub use lifecycle::{
    NativePreviewLifecycle, NativePreviewLifecycleState, SharedNativePreviewLifecycle,
};
pub use performance_report::*;
pub use presentation_queue::*;

#[cfg(target_os = "windows")]
fn scoped_dxgi_class_for_decode(
    timings: &NativeDecodeTimings,
    width: u32,
    height: u32,
) -> crate::wgpu_compositor::StreamClass {
    crate::wgpu_compositor::StreamClass::from_stream_metadata(
        timings
            .codec_name
            .clone()
            .unwrap_or_else(|| "unknown".to_string()),
        timings
            .codec_profile
            .clone()
            .unwrap_or_else(|| "unknown".to_string()),
        timings.source_bits_per_raw_sample.unwrap_or(8),
        timings.pixel_format.as_deref().unwrap_or(""),
        timings.source_width.unwrap_or(width),
        timings.source_height.unwrap_or(height),
    )
}
pub use push_runtime::*;
pub use raster_assets::*;

/// Prepare the compositor graph before a render session is allowed to start.
///
/// This is intentionally awaited by playback configuration, not spawned from
/// surface configuration. On older Windows Intel drivers pipeline creation can
/// take seconds; allowing it to race the first visible presentation held the
/// shared session lock and let audio advance against a blank surface.
/// `NativePreviewSession` owns the graph cache, so the warm check and creation
/// are serialized under the same ownership boundary and duplicate callers are
/// no-ops after the first one completes.
pub(crate) async fn prepare_native_preview_pipelines(
    app: &tauri::AppHandle,
    width: u32,
    height: u32,
    target_format: wgpu::TextureFormat,
) -> Result<(), String> {
    if width == 0 || height == 0 {
        return Err("Native preview canvas dimensions must be non-zero".to_string());
    }
    let preview_state = app
        .try_state::<Arc<tokio::sync::Mutex<NativePreviewSession>>>()
        .ok_or_else(|| "Native preview GPU session is unavailable".to_string())?;
    let preview_session = preview_state.inner().clone();
    let mut session = preview_session.lock().await;
    // The Windows native surface always presents Bgra8UnormSrgb. Do not warm
    // an RGBA readback graph as part of this latency-critical path: each graph
    // eagerly creates five blend/transition pipelines, and Intel D3D12 drivers
    // can spend seconds compiling every one. Readback creates its RGBA graph on
    // demand; native-surface startup compiles exactly the graph it presents.
    #[cfg(target_os = "windows")]
    {
        let _ = target_format;
        let surface_format = wgpu::TextureFormat::Bgra8UnormSrgb;
        if !session.has_compositor(width, height, surface_format) {
            session.warmup_native_surface_pipelines(width, height, surface_format);
        }
    }

    #[cfg(not(target_os = "windows"))]
    if !session.has_compositor(width, height, target_format) {
        session.warmup_native_surface_pipelines(width, height, target_format);
    }
    Ok(())
}

fn project_layer_transform(
    layer: &NativeProjectSolidLayer,
    canvas_width: f32,
    canvas_height: f32,
) -> LayerTransform {
    project_layer_transform_values(
        layer.x,
        layer.y,
        layer.width,
        layer.height,
        layer.rotation,
        canvas_width,
        canvas_height,
    )
}

fn compute_text_layer_placement(
    text_layer: &TextLayerSnapshot,
    shaped_w: f32,
    shaped_h: f32,
) -> (f32, f32) {
    let (unrotated_center_x, unrotated_center_y) =
        match (text_layer.box_width, text_layer.box_height) {
            (Some(box_w), Some(box_h)) if box_w > 0.0 && box_h > 0.0 => {
                let cx = match text_layer.text_align.to_ascii_lowercase().as_str() {
                    "left" => text_layer.x + shaped_w * 0.5,
                    "right" => text_layer.x + box_w - shaped_w * 0.5,
                    _ => text_layer.x + box_w * 0.5, // "center" is default
                };
                let cy = match text_layer.vertical_align.to_ascii_lowercase().as_str() {
                    "top" => text_layer.y + shaped_h * 0.5,
                    "bottom" => text_layer.y + box_h - shaped_h * 0.5,
                    _ => text_layer.y + box_h * 0.5,
                };
                (cx, cy)
            }
            _ => (text_layer.x + shaped_w * 0.5, text_layer.y + shaped_h * 0.5),
        };

    let (final_center_x, final_center_y) = match (text_layer.box_width, text_layer.box_height) {
        (Some(box_w), Some(box_h)) if box_w > 0.0 && box_h > 0.0 && text_layer.rotation != 0.0 => {
            let box_cx = text_layer.x + box_w * 0.5;
            let box_cy = text_layer.y + box_h * 0.5;
            let rad = (-text_layer.rotation).to_radians();
            let dx = unrotated_center_x - box_cx;
            let dy = unrotated_center_y - box_cy;
            let rot_x = box_cx + dx * rad.cos() - dy * rad.sin();
            let rot_y = box_cy + dx * rad.sin() + dy * rad.cos();
            (rot_x, rot_y)
        }
        _ => (unrotated_center_x, unrotated_center_y),
    };

    (
        final_center_x - shaped_w * 0.5,
        final_center_y - shaped_h * 0.5,
    )
}

/// Fit the native text texture inside the editor's text box.
///
/// The texture is rasterized by the native font stack, so its bounds can be
/// wider than the browser's estimate (emoji fallback and synthetic italic are
/// the most common examples).  The text box remains the authoritative layout
/// constraint; scale only when the native texture would otherwise overflow it.
fn compute_text_layer_scale(text_layer: &TextLayerSnapshot, shaped_w: f32, shaped_h: f32) -> f32 {
    let (Some(box_w), Some(box_h)) = (text_layer.box_width, text_layer.box_height) else {
        return 1.0;
    };

    if !box_w.is_finite()
        || !box_h.is_finite()
        || !shaped_w.is_finite()
        || !shaped_h.is_finite()
        || box_w <= 0.0
        || box_h <= 0.0
        || shaped_w <= 0.0
        || shaped_h <= 0.0
    {
        return 1.0;
    }

    (box_w / shaped_w).min(box_h / shaped_h).clamp(0.0001, 1.0)
}

fn project_layer_transform_values(
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    rotation: f32,
    canvas_width: f32,
    canvas_height: f32,
) -> LayerTransform {
    project_layer_transform_values_with_crop(
        x,
        y,
        width,
        height,
        rotation,
        canvas_width,
        canvas_height,
        (0.0, 0.0, 1.0, 1.0),
    )
}

fn project_layer_transform_values_with_crop(
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    rotation: f32,
    canvas_width: f32,
    canvas_height: f32,
    viewport_crop: (f32, f32, f32, f32),
) -> LayerTransform {
    let (crop_x, crop_y, crop_w, crop_h) = viewport_crop;
    let vis_x0 = crop_x * canvas_width;
    let vis_y0 = crop_y * canvas_height;
    let vis_w = (crop_w * canvas_width).max(1.0);
    let vis_h = (crop_h * canvas_height).max(1.0);
    let center_x = x + width * 0.5;
    let center_y = y + height * 0.5;

    LayerTransform {
        translate_x: ((center_x - vis_x0) / vis_w) * 2.0 - 1.0,
        translate_y: 1.0 - ((center_y - vis_y0) / vis_h) * 2.0,
        scale_x: width / vis_w,
        scale_y: height / vis_h,
        rotation_rad: -rotation.to_radians(),
        canvas_aspect_ratio: vis_w / vis_h,
    }
}

struct NativeLayerSpec<'a> {
    view: &'a wgpu::TextureView,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    rotation: f32,
    opacity: f32,
    z_index: i32,
    blend_mode: &'a str,
    crop: CropMargins,
    color_grade: ColorGradeUniforms,
    mask_view: Option<&'a wgpu::TextureView>,
    body_effect: BodyEffectUniforms,
    lut: Option<Arc<crate::wgpu_compositor::GpuLut3D>>,
    grain_seed: f32,
    is_premultiplied: bool,
}

fn blur_params_v1_requested(layer: &NativeProjectRasterLayer) -> Option<f32> {
    if layer.blur_params_version == 1 && layer.blur_radius_px.is_finite() && layer.blur_radius_px > 0.25 {
        Some(layer.blur_radius_px)
    } else {
        None
    }
}

fn body_effect_from_snapshot(snapshot: Option<&BodyEffectSnapshot>) -> BodyEffectUniforms {
    let Some(effect) = snapshot else {
        return BodyEffectUniforms::default();
    };
    if effect.matte_params_version == 1
        && matches!(effect.renderer.as_str(), "body_cutout" | "subject_cutout")
    {
        return BodyEffectUniforms::spatial_cutout_v1(
            effect.strength,
            effect.radius,
            effect.time,
            effect.output_width_px.max(1.0),
        );
    }
    let renderer_type = match effect.renderer.as_str() {
        "body_outline" => 1.0,
        "body_glow" | "body_segmentation_glow" => 2.0,
        "body_particles" => 3.0,
        "body_cutout" | "subject_cutout" => 4.0,
        "body_cutout_stroke_straight" => 5.0,
        "body_cutout_stroke_solid" => 6.0,
        "body_cutout_stroke_offset" => 7.0,
        "body_cutout_stroke_dotted" => 8.0,
        _ => 0.0,
    };
    BodyEffectUniforms {
        color: [
            effect.color_r,
            effect.color_g,
            effect.color_b,
            effect.stroke_opacity.clamp(0.0, 1.0),
        ],
        params: [renderer_type, effect.strength, effect.radius, effect.time],
    }
}

fn crop_margins_from_snapshot(
    snapshot: Option<&crate::native_core::contracts::CropMarginsSnapshot>,
) -> CropMargins {
    snapshot.map_or_else(CropMargins::default, |c| CropMargins {
        left: c.left,
        top: c.top,
        right: c.right,
        bottom: c.bottom,
    })
}

fn color_grade_from_snapshot(snapshot: Option<&ColorGradeSnapshot>) -> ColorGradeUniforms {
    snapshot.map_or_else(ColorGradeUniforms::default, |grade| ColorGradeUniforms {
        exposure: grade.exposure,
        contrast: grade.contrast,
        saturation: grade.saturation,
        temperature: grade.temperature,
        tint: grade.tint,
        brightness: grade.brightness,
        sepia: grade.sepia,
        grayscale: grade.grayscale,
        hue_rotate: grade.hue_rotate,
        vignette: grade.vignette,
        invert: grade.invert,
        grain_intensity: grade.grain_intensity,
        grain_size: grade.grain_size,
        lut_intensity: grade.lut_intensity,
        lut_size: grade.lut_size,
        lut_protect_skin_tone: grade.lut_protect_skin_tone,
        blur_strength: grade.blur_strength,
        blur_radius: grade.blur_radius,
        pixelate_size: grade.pixelate_size,
        scanline_count: grade.scanline_count,
        scanline_intensity: grade.scanline_intensity,
        rgb_split_x: grade.rgb_split_x,
        rgb_split_y: grade.rgb_split_y,
        vibrance_amount: grade.vibrance_amount,
        vibrance_protected_hue_r: grade.vibrance_protected_hue_r,
        vibrance_protected_hue_g: grade.vibrance_protected_hue_g,
        vibrance_protected_hue_b: grade.vibrance_protected_hue_b,
        lift: grade.lift,
        cross_process_amount: grade.cross_process_amount,
        highlights: grade.highlights,
        shadows: grade.shadows,
        whites: grade.whites,
        blacks: grade.blacks,
        fade: grade.fade,
        channel_mix: [
            grade.channel_mix_r,
            grade.channel_mix_g,
            grade.channel_mix_b,
            grade.channel_mix_enabled,
        ],
        duotone_dark: [
            grade.duotone_dark_r,
            grade.duotone_dark_g,
            grade.duotone_dark_b,
            grade.duotone_enabled,
        ],
        duotone_light: [
            grade.duotone_light_r,
            grade.duotone_light_g,
            grade.duotone_light_b,
            0.0,
        ],
        shadow_tint: [
            grade.shadow_tint_r,
            grade.shadow_tint_g,
            grade.shadow_tint_b,
            grade.shadow_tint_strength,
        ],
        highlight_tint: [
            grade.highlight_tint_r,
            grade.highlight_tint_g,
            grade.highlight_tint_b,
            grade.highlight_tint_strength,
        ],
        split_params: [grade.split_balance, 0.0, 0.0, 0.0],
        glow_color_strength: [
            grade.glow_color_r,
            grade.glow_color_g,
            grade.glow_color_b,
            grade.glow_strength,
        ],
        glow_params: [grade.glow_radius, 0.0, 0.0, 0.0],
        flash_color_strength: [
            grade.flash_color_r,
            grade.flash_color_g,
            grade.flash_color_b,
            grade.flash_strength,
        ],
        temporal_effects: [
            grade.flicker_strength,
            grade.strobe_frequency,
            grade.strobe_time,
            grade.strobe_strength,
        ],
        light_leak_color_strength: [
            grade.light_leak_color_r,
            grade.light_leak_color_g,
            grade.light_leak_color_b,
            grade.light_leak_strength,
        ],
        light_leak_params: [grade.light_leak_angle, grade.light_leak_time, 0.0, 0.0],
        glitch_params: [
            grade.glitch_intensity,
            grade.glitch_time,
            grade.glitch_slice_count,
            grade.glitch_color_shift,
        ],
        distortion_params: [
            grade.distortion_type,
            grade.distortion_strength,
            grade.distortion_time,
            grade.distortion_frequency,
        ],
        fire_params: grade.fire_params,
        fire_color_1: grade.fire_color_1,
        fire_color_2: grade.fire_color_2,
        fire_color_3: grade.fire_color_3,
        particle_params: grade.particle_params,
        particle_color: grade.particle_color,
        particle_time: [grade.particle_time, 0.0, 0.0, 0.0],
        chromatic_params: [
            grade.chromatic_amount,
            grade.chromatic_angle,
            grade.chromatic_edge_feather,
            if grade.chromatic_amount > 0.0 {
                1.0
            } else {
                0.0
            },
        ],
        hsl_channel_count: grade.hsl_channel_count.min(8),
        mask_shape: grade.mask_shape,
        mask_size: grade.mask_size.clamp(0.05, 1.0),
        mask_feather: grade.mask_feather.clamp(0.0, 0.5),
        hsl_channels: {
            let mut arr = [[0.0_f32; 4]; 8];
            for (i, ch) in grade.hsl_channels.iter().enumerate().take(8) {
                arr[i] = *ch;
            }
            arr
        },
        curves_enabled: if grade.curves.is_some() { 1 } else { 0 },
        retouch_smooth: grade.retouch_smooth.clamp(0.0, 1.0),
        retouch_brighten: grade.retouch_brighten.clamp(0.0, 1.0),
        retouch_warmth: grade.retouch_warmth.clamp(-1.0, 1.0),
        curve_lut: if let Some(ref curves) = grade.curves {
            let to_points = |pts: &[crate::native_core::contracts::CurvePointSnapshot]| {
                pts.iter()
                    .map(|p| crate::wgpu_compositor::CurvePoint::new(p.x, p.y))
                    .collect::<Vec<_>>()
            };
            let red = to_points(&curves.red);
            let green = to_points(&curves.green);
            let blue = to_points(&curves.blue);
            let master = to_points(&curves.master);
            std::array::from_fn(|i| {
                let x = i as f32 / 15.0;
                [
                    crate::wgpu_compositor::evaluate_monotone_spline(&red, x),
                    crate::wgpu_compositor::evaluate_monotone_spline(&green, x),
                    crate::wgpu_compositor::evaluate_monotone_spline(&blue, x),
                    crate::wgpu_compositor::evaluate_monotone_spline(&master, x),
                ]
            })
        } else {
            std::array::from_fn(|i| {
                let v = i as f32 / 15.0;
                [v, v, v, v]
            })
        },
        ..ColorGradeUniforms::default()
    })
}

fn resolve_native_lut(
    snapshot: Option<&ColorGradeSnapshot>,
    cache: Option<&Arc<LutCache>>,
) -> Result<Option<Arc<crate::wgpu_compositor::GpuLut3D>>, String> {
    let Some(lut_id) = snapshot.and_then(|grade| grade.lut_id.as_deref()) else {
        return Ok(None);
    };
    let Some(cache) = cache else {
        return Err("Native LUT cache is unavailable".to_string());
    };
    cache
        .luts
        .get(lut_id)
        .map(|entry| Some(entry.value().clone()))
        .ok_or_else(|| format!("Native LUT asset is not loaded: {lut_id}"))
}

fn build_native_composite_layers<'a>(
    specs: &'a [NativeLayerSpec<'a>],
    canvas_width: f32,
    canvas_height: f32,
) -> Result<Vec<CompositeLayer<'a>>, String> {
    build_native_composite_layers_with_crop(
        specs,
        canvas_width,
        canvas_height,
        (0.0, 0.0, 1.0, 1.0),
    )
}

fn build_native_composite_layers_with_crop<'a>(
    specs: &'a [NativeLayerSpec<'a>],
    canvas_width: f32,
    canvas_height: f32,
    viewport_crop: (f32, f32, f32, f32),
) -> Result<Vec<CompositeLayer<'a>>, String> {
    specs
        .iter()
        .map(|layer| {
            Ok(CompositeLayer {
                texture_view: layer.view,
                lut: layer.lut.as_deref(),
                z_index: layer.z_index,
                opacity: layer.opacity.clamp(0.0, 1.0),
                blend_mode: parse_blend_mode(layer.blend_mode)?,
                transform: project_layer_transform_values_with_crop(
                    layer.x,
                    layer.y,
                    layer.width,
                    layer.height,
                    layer.rotation,
                    canvas_width,
                    canvas_height,
                    viewport_crop,
                ),
                crop: layer.crop,
                color_grade: layer.color_grade,
                mask_view: layer.mask_view,
                body_effect: layer.body_effect,
                chroma_key: ChromaKeyUniforms {
                    _pad0: layer.grain_seed,
                    ..ChromaKeyUniforms::default()
                },
                is_premultiplied: layer.is_premultiplied,
            })
        })
        .collect()
}

fn transition_uniforms(transition: &TransitionSnapshot) -> TransitionUniforms {
    let (transition_type, angle_rad) = match transition.transition_type.as_str() {
        "wipe-left" => (1, std::f32::consts::PI),
        "wipe-right" => (1, 0.0),
        "wipe-up" => (1, -std::f32::consts::FRAC_PI_2),
        "wipe-down" => (1, std::f32::consts::FRAC_PI_2),
        "wipe-diagonal" => (1, std::f32::consts::FRAC_PI_4),
        "slide-left" => (4, 0.0),
        "slide-right" => (5, 0.0),
        "slide-up" => (6, 0.0),
        "slide-down" => (7, 0.0),
        "zoom-blur" => (2, 0.0),
        "iris-wipe" => (3, 0.0),
        "fade-through-color" => (8, 0.0),
        "blur-fade" => (9, 0.0),
        "glitch" => (10, 0.0),
        "rgb-split" | "chromatic" => (11, 0.0),
        "film-burn" => (12, 0.0),
        "light-leak" => (13, 0.0),
        "whip-pan" => (14, 0.0),
        "wipe-clockwise" => (15, 0.0),
        "circle-wipe" => (16, 0.0),
        "diamond-wipe" => (17, 0.0),
        "rectangle-wipe" => (18, 0.0),
        "zoom-in" => (19, 0.0),
        "zoom-out" => (20, 0.0),
        _ => (0, 0.0),
    };
    TransitionUniforms {
        progress: transition.progress.clamp(0.0, 1.0),
        transition_type,
        feather: transition.feather.clamp(0.0, 1.0),
        angle_rad,
        blur_strength: transition.intensity.max(0.0),
        // Reuse the padding slot as the shader aspect-ratio uniform while
        // preserving the existing Rust struct/test field contract.
        _pad0: 16.0 / 9.0,
        fade_color: transition.fade_color.unwrap_or([0.0, 0.0, 0.0, 1.0]),
        ..TransitionUniforms::default()
    }
}

fn transition_source_layer<'a>(layer: &CompositeLayer<'a>) -> CompositeLayer<'a> {
    CompositeLayer {
        texture_view: layer.texture_view,
        lut: layer.lut,
        z_index: layer.z_index,
        // The evaluator already exposes transition opacity for the normal
        // compositor. Native transition shaders own the blend, so each source
        // must be rendered at full opacity to avoid double fading.
        opacity: 1.0,
        blend_mode: layer.blend_mode,
        transform: layer.transform,
        crop: layer.crop,
        color_grade: layer.color_grade,
        chroma_key: layer.chroma_key,
        mask_view: layer.mask_view,
        body_effect: layer.body_effect,
        is_premultiplied: layer.is_premultiplied,
    }
}

fn build_transition_sources<'a>(
    request: &NativeVideoProjectFrameRequest,
    layers: &'a [CompositeLayer<'a>],
) -> Result<(CompositeLayer<'a>, CompositeLayer<'a>), String> {
    let transition = request.transition.as_ref().ok_or_else(|| {
        "Native transition source requested without transition metadata".to_string()
    })?;
    let outgoing_index = request
        .layers
        .iter()
        .position(|layer| layer.layer_id == transition.outgoing_layer)
        .ok_or_else(|| "Native transition outgoing layer is not present".to_string())?;
    let incoming_index = request
        .layers
        .iter()
        .position(|layer| layer.layer_id == transition.incoming_layer)
        .ok_or_else(|| "Native transition incoming layer is not present".to_string())?;
    let outgoing = layers
        .get(outgoing_index)
        .ok_or_else(|| "Native transition outgoing layer texture is not present".to_string())?;
    let incoming = layers
        .get(incoming_index)
        .ok_or_else(|| "Native transition incoming layer texture is not present".to_string())?;
    Ok((
        transition_source_layer(outgoing),
        transition_source_layer(incoming),
    ))
}

fn create_transition_source_texture(
    device: &wgpu::Device,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
    label: &'static str,
) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    })
}

/// Convert stream metadata into the explicit shader contract.
///
/// Completely unspecified metadata is common in older SDR files, so it uses
/// the established SDR default: limited-range Rec.709. Partially specified
/// unsupported metadata is rejected rather than silently guessed.
fn color_params(color: &VideoColorMetadata) -> Result<ColorTransformUniforms, String> {
    let color_space = match (color.matrix.as_str(), color.transfer.as_str()) {
        ("bt709", "bt709" | "srgb" | "unspecified") => 0,
        ("bt601_625" | "bt601_525", "bt709" | "srgb" | "unspecified") => 3,
        ("bt2020_ncl", "pq") => 1,
        ("bt2020_ncl", "hlg") => 2,
        ("unspecified", "unspecified") => 0,
        (matrix, transfer) => {
            return Err(format!(
                "Unsupported preview color metadata: matrix={} transfer={}",
                matrix, transfer
            ));
        }
    };

    Ok(ColorTransformUniforms {
        color_space,
        range: if color.range == "full" { 1 } else { 0 },
        // The HDR shader uses ACES for PQ/HLG and ignores this field for SDR.
        tonemap_operator: if color_space == 0 || color_space == 3 {
            0
        } else {
            1
        },
        target_peak_nits: 100.0,
    })
}

/// Prefer metadata attached to the decoded frame, while retaining stream-level
/// values when a decoder leaves an individual field unspecified.
pub(crate) fn merge_color_metadata(
    frame: VideoColorMetadata,
    stream: &VideoColorMetadata,
) -> VideoColorMetadata {
    let mut merged = frame;

    if merged.range == "unspecified" {
        merged.range = stream.range.clone();
        merged.range_code = stream.range_code;
    }
    if merged.matrix == "unspecified" {
        merged.matrix = stream.matrix.clone();
        merged.matrix_code = stream.matrix_code;
    }
    if merged.primaries == "unspecified" {
        merged.primaries = stream.primaries.clone();
        merged.primaries_code = stream.primaries_code;
    }
    if merged.transfer == "unspecified" {
        merged.transfer = stream.transfer.clone();
        merged.transfer_code = stream.transfer_code;
    }
    if merged.chroma_location == "unspecified" {
        merged.chroma_location = stream.chroma_location.clone();
        merged.chroma_location_code = stream.chroma_location_code;
    }

    merged
}

/// Decode and GPU-convert one source frame.
///
/// This is the first native preview proof. It returns the decoded source
/// dimensions and tightly packed RGBA8 bytes. Timeline compositing and a
/// persistent GPU surface are intentionally separate follow-up phases.
#[tauri::command]
pub async fn render_native_preview_frame(
    app: tauri::AppHandle,
    video_path: String,
    time_secs: f64,
    output_width: Option<u32>,
    output_height: Option<u32>,
) -> Result<tauri::ipc::Response, String> {
    if !time_secs.is_finite() || time_secs < 0.0 {
        return Err("time_secs must be a finite non-negative number".to_string());
    }

    let video_path = crate::commands::media::normalize_file_path(&video_path);
    let decoder = get_preview_decoder(&video_path).await?;
    let (y_plane, uv_plane, width, height, color) = {
        let mut guard = decoder.lock().await;
        let stream_color = guard.metadata().color;
        let (y_plane, uv_plane, width, height, frame_color) =
            guard.decode_frame_raw_nv12(time_secs)?;
        (
            y_plane,
            uv_plane,
            width,
            height,
            merge_color_metadata(frame_color, &stream_color),
        )
    };

    let params = color_params(&color)?;
    let target_width = output_width.unwrap_or(width);
    let target_height = output_height.unwrap_or(height);
    let rgba = if let Some(state) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewSession>>>()
    {
        let mut session = state.lock().await;
        session
            .render_nv12_frame(
                width,
                height,
                target_width,
                target_height,
                &y_plane,
                &uv_plane,
                &params,
            )
            .await?
    } else {
        if target_width != width || target_height != height {
            return Err("Native preview GPU session is unavailable for scaled output".to_string());
        }
        let renderer = NativeWgpuRenderer::new().await?;
        renderer
            .render_nv12_frame_with_color(width, height, &y_plane, &uv_plane, &params)
            .await?
    };

    Ok(tauri::ipc::Response::new(rgba))
}

/// Diagnostics-only transport isolation probe.
///
/// Returns a deterministic RGBA-sized byte buffer through the exact same
/// Tauri `Response` path as `render_native_frame`, without decode, wgpu, or
/// compositor work. The WebView-side loop owns timing so this command does
/// not add another clock domain or telemetry IPC message per iteration.
#[tauri::command]
pub fn render_native_preview_transport_probe(
    byte_length: Option<usize>,
) -> Result<tauri::ipc::Response, String> {
    const DEFAULT_BYTES: usize = 518 * 1024;
    const MAX_BYTES: usize = 4 * 1024 * 1024;
    let byte_length = byte_length.unwrap_or(DEFAULT_BYTES);
    if byte_length == 0 || byte_length > MAX_BYTES {
        return Err(format!(
            "transport probe byte_length must be between 1 and {MAX_BYTES}"
        ));
    }
    let mut bytes = vec![0u8; byte_length];
    for (index, byte) in bytes.iter_mut().enumerate() {
        *byte = (index & 0xff) as u8;
    }
    Ok(tauri::ipc::Response::new(bytes))
}

/// Pre-warms a preview video decoder and optionally seeks/decodes to a target PTS.
/// Used for proactive warm-up at stacked video boundaries and post-split re-anchoring.
#[tauri::command]
pub async fn warm_video_decoder_at_pts(
    path: String,
    stream_id: Option<String>,
    target_pts: Option<f64>,
    _priority: Option<String>,
) -> Result<bool, String> {
    if let Some(pts) = target_pts {
        if !pts.is_finite() || pts < 0.0 {
            return Err("target_pts must be a finite non-negative number".to_string());
        }
    }

    let video_path = crate::commands::media::normalize_file_path(&path);
    let decoder = if let Some(ref stream) = stream_id {
        if !stream.is_empty() {
            get_preview_decoder_for_stream(&video_path, stream).await?
        } else {
            get_preview_decoder(&video_path).await?
        }
    } else {
        get_preview_decoder(&video_path).await?
    };

    if let Some(pts) = target_pts {
        let mut guard = decoder.lock().await;
        let _ = guard.decode_frame_raw_nv12(pts);
    }

    Ok(true)
}

/// Phase 2a transport gate for the playback push bridge.
///
/// This deliberately streams deterministic RGBA-sized buffers through a Tauri
/// `Channel`, rather than the invoke-response route used by
/// `render_native_frame`. It does not render or decode: its only job is to
/// prove (or reject) Channel delivery before the production playback pipeline
/// is moved to it. Every packet has the production header layout followed by
/// tightly packed RGBA8 pixels.
///
/// Header layout (little endian, 52 bytes):
/// magic u32, version u16, header_bytes u16, generation u64,
/// delivery_seq u64, frame_id u64, t8_epoch_us u64, width u32,
/// height u32, stride u32.
#[tauri::command]
pub fn stream_native_playback_frames(
    generation: u64,
    frame_count: Option<u32>,
    payload_bytes: Option<usize>,
    pace_ms: Option<u32>,
    on_frame: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
) -> Result<(), String> {
    const MAGIC: u32 = 0x4350_4652; // "RFPC" in little-endian byte order.
    const VERSION: u16 = 1;
    const HEADER_BYTES: usize = 52;
    const WIDTH: u32 = 480;
    const HEIGHT: u32 = 270;
    const STRIDE: u32 = WIDTH * 4;
    const MAX_FRAMES: u32 = 120;
    const MIN_PAYLOAD_BYTES: usize = 1024;
    const MAX_PAYLOAD_BYTES: usize = 4 * 1024 * 1024;

    let frame_count = frame_count.unwrap_or(20).clamp(1, MAX_FRAMES);
    let default_pixel_bytes = (STRIDE as usize)
        .checked_mul(HEIGHT as usize)
        .ok_or_else(|| "Push-bridge probe frame size overflow".to_string())?;
    let pixel_bytes = payload_bytes.unwrap_or(default_pixel_bytes);
    if !(MIN_PAYLOAD_BYTES..=MAX_PAYLOAD_BYTES).contains(&pixel_bytes) {
        return Err(format!(
            "push-bridge payload_bytes must be between {MIN_PAYLOAD_BYTES} and {MAX_PAYLOAD_BYTES}"
        ));
    }
    let pace = std::time::Duration::from_millis(u64::from(pace_ms.unwrap_or(0).min(1000)));

    // `Channel::send` may schedule WebView work, but a synchronous command
    // remains active until this function returns. Sleeping here made the old
    // diagnostic measure command lifetime rather than t8 → t9. Return now;
    // the background sender is the actual one-way transport being evaluated.
    std::thread::spawn(move || {
        for delivery_seq in 1..=u64::from(frame_count) {
            let mut packet = vec![0_u8; HEADER_BYTES + pixel_bytes];
            packet[0..4].copy_from_slice(&MAGIC.to_le_bytes());
            packet[4..6].copy_from_slice(&VERSION.to_le_bytes());
            packet[6..8].copy_from_slice(&(HEADER_BYTES as u16).to_le_bytes());
            packet[8..16].copy_from_slice(&generation.to_le_bytes());
            packet[16..24].copy_from_slice(&delivery_seq.to_le_bytes());
            // This is intentionally a source-frame identity, not a delivery
            // sequence. Phase 2b will allow it to skip when mailbox work is
            // superseded; the two counters must never be conflated.
            packet[24..32].copy_from_slice(&delivery_seq.to_le_bytes());
            packet[40..44].copy_from_slice(&WIDTH.to_le_bytes());
            packet[44..48].copy_from_slice(&HEIGHT.to_le_bytes());
            packet[48..52].copy_from_slice(&STRIDE.to_le_bytes());

            // t8 must bracket transport delivery, not packet allocation.
            // Keep this immediately adjacent to `send`: on a weak machine
            // allocating/filling half a MiB is measurable work of its own.
            let t8_epoch_us = match SystemTime::now().duration_since(UNIX_EPOCH) {
                Ok(duration) => duration.as_micros().min(u64::MAX as u128) as u64,
                Err(_) => break,
            };
            packet[32..40].copy_from_slice(&t8_epoch_us.to_le_bytes());

            if on_frame
                .send(tauri::ipc::InvokeResponseBody::Raw(packet))
                .is_err()
            {
                // A WebView reload or closed diagnostics pane is normal
                // teardown, not an application-level playback error.
                break;
            }
            if !pace.is_zero() {
                std::thread::sleep(pace);
            }
        }
    });
    Ok(())
}

/// Open one benchmark-only playback stream. This does not alter the default
/// invoke bridge; the frontend must explicitly opt into this command.
#[tauri::command]
pub fn open_native_playback_push_stream(
    app: tauri::AppHandle,
    generation: u64,
    on_frame: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
) -> Result<(), String> {
    let runtime = push_runtime(&app)?;
    if runtime.sender_started.swap(true, Ordering::AcqRel) {
        return Err("Native playback push stream is already open".to_string());
    }
    runtime.mailbox.begin_generation(generation);
    let channel = on_frame.clone();
    let mailbox = Arc::clone(&runtime.mailbox);
    mailbox.spawn_sender(move |delivery| {
        let packet = push_packet(delivery)?;
        channel.send(packet).map_err(|_| ())
    });
    if !runtime.render_worker_started.swap(true, Ordering::AcqRel) {
        let worker_runtime = Arc::clone(&runtime);
        tauri::async_runtime::spawn(run_push_render_worker(app, worker_runtime));
    }
    Ok(())
}

/// Producer-side playback update. This returns immediately; rendering and
/// transport happen on their respective workers.
#[tauri::command]
pub fn submit_native_playback_push_frame(
    app: tauri::AppHandle,
    request: FrameRequest,
) -> Result<(), String> {
    let runtime = push_runtime(&app)?;
    let generation = request.generation.unwrap_or_default();
    runtime.mailbox.begin_generation(generation);
    let mut latest = runtime
        .latest_render
        .lock()
        .map_err(|_| "Native playback push render mailbox lock is poisoned".to_string())?;
    *latest = Some(request);
    drop(latest);
    runtime.render_notify.notify_one();
    Ok(())
}

#[tauri::command]
pub fn acknowledge_native_playback_push_frame(
    app: tauri::AppHandle,
    generation: u64,
    consumed_delivery_seq: u64,
) -> Result<bool, String> {
    Ok(push_runtime(&app)?
        .mailbox
        .acknowledge(generation, consumed_delivery_seq))
}

#[tauri::command]
pub fn close_native_playback_push_stream(app: tauri::AppHandle) -> Result<(), String> {
    push_runtime(&app)?.mailbox.close();
    Ok(())
}

/// Render a project-sized frame from deterministic solid layers.
///
/// This establishes the native timeline compositor contract independently of
/// media decoding. Video and image textures will use the same layer geometry
/// and ordering in the next migration step.
#[tauri::command]
pub async fn render_native_project_frame(
    app: tauri::AppHandle,
    request: NativeProjectFrameRequest,
) -> Result<tauri::ipc::Response, String> {
    validate_project_request(&request)?;

    let state = app
        .try_state::<Arc<tokio::sync::Mutex<NativePreviewSession>>>()
        .ok_or_else(|| "Native preview GPU session is unavailable".to_string())?;
    let mut session = state.lock().await;
    let gpu = Arc::clone(&session.gpu);
    let compositor = session.get_or_create_compositor(
        request.canvas_width,
        request.canvas_height,
        wgpu::TextureFormat::Rgba8Unorm,
    );
    let device = &gpu.device;
    let queue = &gpu.queue;

    let mut textures = Vec::with_capacity(request.layers.len());
    let mut views = Vec::with_capacity(request.layers.len());
    for (index, layer) in request.layers.iter().enumerate() {
        let rgba = [
            (layer.color[0].clamp(0.0, 1.0) * 255.0).round() as u8,
            (layer.color[1].clamp(0.0, 1.0) * 255.0).round() as u8,
            (layer.color[2].clamp(0.0, 1.0) * 255.0).round() as u8,
            (layer.color[3].clamp(0.0, 1.0) * 255.0).round() as u8,
        ];
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some(&format!("Native Solid Layer {}", index)),
            size: wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &rgba,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(4),
                rows_per_image: Some(1),
            },
            wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
        );
        views.push(texture.create_view(&wgpu::TextureViewDescriptor::default()));
        textures.push(texture);
    }

    let canvas_width = request.canvas_width as f32;
    let canvas_height = request.canvas_height as f32;
    let layers: Result<Vec<CompositeLayer<'_>>, String> = request
        .layers
        .iter()
        .zip(views.iter())
        .map(|(layer, view)| {
            Ok(CompositeLayer {
                texture_view: view,
                lut: None,
                z_index: layer.z_index,
                opacity: layer.opacity.clamp(0.0, 1.0),
                blend_mode: parse_blend_mode(&layer.blend_mode)?,
                transform: project_layer_transform(layer, canvas_width, canvas_height),
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms::default(),
                mask_view: None,
                body_effect: BodyEffectUniforms::default(),
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: false,
            })
        })
        .collect();
    let layers = layers?;

    // Keep texture ownership alive until the compositor has completed readback.
    let _textures = textures;
    let rgba = compositor
        .render_to_rgba_bytes_with_size(
            device,
            queue,
            request.canvas_width,
            request.canvas_height,
            &layers,
            Some(wgpu::Color {
                r: request.clear_color[0].clamp(0.0, 1.0) as f64,
                g: request.clear_color[1].clamp(0.0, 1.0) as f64,
                b: request.clear_color[2].clamp(0.0, 1.0) as f64,
                a: request.clear_color[3].clamp(0.0, 1.0) as f64,
            }),
        )
        .await?;

    Ok(tauri::ipc::Response::new(rgba))
}

#[tauri::command]
pub async fn get_video_scopes(
    app: tauri::AppHandle,
    request: NativeVideoProjectFrameRequest,
    scope_type: Option<crate::wgpu_compositor::scopes::ScopeType>,
) -> Result<crate::wgpu_compositor::scopes::VideoScopePayload, String> {
    let width = request.canvas_width;
    let height = request.canvas_height;
    let scope = scope_type.unwrap_or(crate::wgpu_compositor::scopes::ScopeType::All);
    let rgba = render_native_video_project_frame_bytes(app, request).await?;
    tokio::task::spawn_blocking(move || {
        crate::wgpu_compositor::scopes::compute_video_scopes(&rgba, width, height, scope)
    })
    .await
    .map_err(|e| format!("Video scope computation panicked: {e}"))?
}

/// Decode, color-convert, and composite real video layers in native Rust/wgpu.
/// This internal function returns bytes so versioned frame-service commands can
/// add caching and stale-request handling without duplicating the renderer.
#[derive(Debug, Default, Clone)]
struct NativeRenderStageTimings {
    decode_time_us: u32,
    conversion_time_us: u32,
    compose_time_us: u32,
    readback_time_us: u32,
    /// CPU-side bracket from readback submission to map_async completion.
    /// This is intentionally marked separately from GPU timestamp queries.
    map_wait_us: u32,
    decoder_mutex_wait_us: u64,
    decode_telemetry: NativeDecodeTimings,
}

fn resolve_mask_view<'a>(
    effect: &BodyEffectSnapshot,
    mask_views: &'a HashMap<&'a str, &'a wgpu::TextureView>,
    is_continuous: bool,
) -> Option<&'a wgpu::TextureView> {
    if let Some(view) = mask_views.get(effect.mask_asset_id.as_str()).copied() {
        return Some(view);
    }
    if let Some((matched_id, view)) = mask_views.iter().find(|(k, _)| {
        k.starts_with(&effect.mask_asset_id) || effect.mask_asset_id.starts_with(**k)
    }) {
        if !is_continuous {
            diagnostics::info(
                "wgpu_compositor",
                "cutout_mask_prefix_match",
                format!(
                    "Bound mask via asset prefix match (target: '{}', matched: '{}')",
                    effect.mask_asset_id, matched_id
                ),
            );
        }
        return Some(*view);
    }
    if let Some(prefix) = effect.mask_asset_id.split(':').next() {
        if let Some((matched_id, view)) = mask_views.iter().find(|(k, _)| k.starts_with(prefix)) {
            if !is_continuous {
                diagnostics::info(
                    "wgpu_compositor",
                    "cutout_mask_prefix_match",
                    format!(
                        "Bound mask via prefix '{}' (target: '{}', matched: '{}')",
                        prefix, effect.mask_asset_id, matched_id
                    ),
                );
            }
            return Some(*view);
        }
    }
    diagnostics::warn(
        "wgpu_compositor",
        "cutout_mask_missing",
        format!(
            "Mask asset '{}' not found in raster layers (available: {}). Falling back to transparent cutout.",
            effect.mask_asset_id,
            mask_views.keys().copied().collect::<Vec<_>>().join(", ")
        ),
    );
    None
}

pub(crate) async fn render_native_video_project_frame_bytes(
    app: tauri::AppHandle,
    request: NativeVideoProjectFrameRequest,
) -> Result<Vec<u8>, String> {
    Ok(render_native_video_project_frame_bytes_timed(app, request)
        .await?
        .0)
}

pub(crate) async fn render_frame_request_rgba(
    app: &tauri::AppHandle,
    request: &FrameRequest,
) -> Result<Vec<u8>, String> {
    let state = app
        .try_state::<Arc<tokio::sync::Mutex<NativePreviewSession>>>()
        .ok_or_else(|| "Native preview GPU session is unavailable".to_string())?;
    render_frame_request_rgba_with_session(app, &state, request).await
}

/// Adjusts a video layer's compositor quad geometry and rotation to account for
/// container displaymatrix rotation (e.g. 90°, 180°, 270° from phone cameras).
/// `width`/`height` are post-rotation display dimensions; for 90°/270° we swap
/// them back to raw orientation around the same center so `multi_track_composer`
/// rotates the raw texture into the upright display box.
pub(crate) fn apply_source_rotation_to_spec_geometry(
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    layer_rotation: f32,
    source_rotation_deg: u32,
) -> (f32, f32, f32, f32, f32) {
    let normalized = source_rotation_deg % 360;
    if normalized == 90 || normalized == 270 {
        let cx = x + width * 0.5;
        let cy = y + height * 0.5;
        (
            cx - height * 0.5,
            cy - width * 0.5,
            height,
            width,
            layer_rotation + normalized as f32,
        )
    } else if normalized == 180 {
        (x, y, width, height, layer_rotation + 180.0)
    } else {
        (x, y, width, height, layer_rotation)
    }
}

pub(crate) async fn render_frame_request_rgba_with_session(
    app: &tauri::AppHandle,
    session_lock: &Arc<tokio::sync::Mutex<NativePreviewSession>>,
    request: &FrameRequest,
) -> Result<Vec<u8>, String> {
    if request.contract_version != NATIVE_CORE_CONTRACT_VERSION {
        return Err(format!(
            "Unsupported native core contract version: {}",
            request.contract_version
        ));
    }
    let legacy_request = to_video_project_request(request)?;
    let (rgba, _timings) = render_native_video_project_frame_bytes_timed_with_session(
        app.clone(),
        session_lock.clone(),
        legacy_request,
    )
    .await?;
    Ok(rgba)
}

async fn render_native_video_project_frame_bytes_timed(
    app: tauri::AppHandle,
    request: NativeVideoProjectFrameRequest,
) -> Result<(Vec<u8>, NativeRenderStageTimings), String> {
    let session = app
        .try_state::<Arc<tokio::sync::Mutex<NativePreviewSession>>>()
        .map(|s| s.inner().clone())
        .ok_or_else(|| "Native preview GPU session is unavailable".to_string())?;
    render_native_video_project_frame_bytes_timed_with_session(app, session, request).await
}

fn native_preview_render_deadline(request: &NativeVideoProjectFrameRequest) -> std::time::Duration {
    match request.mode.as_deref() {
        Some("prefetch") | Some("playback-lookahead") => {
            prefetch_decode_budget(request.layers.len(), request.transition.is_some())
        }
        Some("playback") => std::time::Duration::from_millis(750),
        Some("scrub") | Some("seek") | Some("frameStep") => std::time::Duration::from_millis(1500),
        _ => std::time::Duration::from_millis(3000),
    }
}

/// Wall-clock cap for speculative prefetch decodes.
/// Single-layer prefetches stay capped at 500 ms (enough headroom for a cold
/// startup keyframe seek without stalling on a corrupt long-GOP clip);
/// multi-layer / transition lookahead gets 1200 ms because opening the incoming
/// clip's VideoToolbox session and seeking into its GOP routinely exceeds 300 ms.
pub(crate) fn prefetch_decode_budget(
    layer_count: usize,
    has_transition: bool,
) -> std::time::Duration {
    if layer_count > 1 || has_transition {
        std::time::Duration::from_millis(1200)
    } else {
        std::time::Duration::from_millis(500)
    }
}

/// Choose the first frame index a newly started lookahead worker should decode.
/// When replacing a worker after a topology change (`clip_boundary`,
/// `project_edit`, or `generation`), the queue's `highest_frame_index` belongs
/// to the *previous* layer topology (e.g. 1-layer frames before entering a
/// 2-layer transition, or 2-layer frames before exiting it). Skipping past that
/// stale horizon drops ~6 frames (~233 ms) at every transition entry and exit.
pub(crate) fn resolve_lookahead_start_frame(
    current_audio_frame: u64,
    target_end: u64,
    highest_queued: Option<u64>,
    reset_to_playhead: bool,
) -> u64 {
    if reset_to_playhead {
        return current_audio_frame;
    }
    match highest_queued {
        Some(max_idx) if max_idx >= current_audio_frame && max_idx <= target_end => {
            max_idx.saturating_add(1)
        }
        _ => current_audio_frame,
    }
}

/// Conservatively culls video layers completely occluded by a higher opaque
/// fullscreen video layer so multi-track stacks do not decode hidden 1-hour
/// clips during paused seeking/scrubbing.
pub(crate) fn cull_occluded_video_layers(request: &mut NativeVideoProjectFrameRequest) -> usize {
    if request.layers.len() <= 1 || request.transition.is_some() {
        return 0;
    }
    let canvas_w = request.canvas_width as f32;
    let canvas_h = request.canvas_height as f32;
    if canvas_w <= 0.0 || canvas_h <= 0.0 {
        return 0;
    }

    // Find the highest-priority (topmost in compositor order: highest z_index,
    // then latest slice index) layer that guarantees 100% opaque coverage of
    // the entire canvas.
    let mut occluder_key: Option<(i32, usize)> = None;
    for (idx, layer) in request.layers.iter().enumerate() {
        let is_opaque = layer.opacity >= 0.999;
        let is_normal_blend = layer.blend_mode.eq_ignore_ascii_case("normal");
        let is_unrotated = layer.rotation.abs() <= 0.001;
        let has_no_body_effect = layer.body_effect.is_none();
        let has_no_crop = layer.crop.as_ref().is_none_or(|c| {
            c.left <= 0.0001 && c.right <= 0.0001 && c.top <= 0.0001 && c.bottom <= 0.0001
        });
        let may_have_alpha_container = layer.video_path.to_ascii_lowercase().ends_with(".webm");
        let covers_canvas = layer.x <= 0.5
            && layer.y <= 0.5
            && (layer.x + layer.width) >= (canvas_w - 0.5)
            && (layer.y + layer.height) >= (canvas_h - 0.5);

        if is_opaque
            && is_normal_blend
            && is_unrotated
            && has_no_body_effect
            && has_no_crop
            && !may_have_alpha_container
            && covers_canvas
        {
            let key = (layer.z_index, idx);
            if occluder_key.is_none_or(|best| key > best) {
                occluder_key = Some(key);
            }
        }
    }

    let Some(cutoff) = occluder_key else {
        return 0;
    };

    let before = request.layers.len();
    let mut idx = 0usize;
    request.layers.retain(|layer| {
        let keep = (layer.z_index, idx) >= cutoff;
        idx += 1;
        keep
    });
    before.saturating_sub(request.layers.len())
}

async fn render_native_video_project_frame_bytes_timed_with_session(
    app: tauri::AppHandle,
    state: Arc<tokio::sync::Mutex<NativePreviewSession>>,
    mut request: NativeVideoProjectFrameRequest,
) -> Result<(Vec<u8>, NativeRenderStageTimings), String> {
    validate_video_project_request(&request)?;
    let culled_layers = cull_occluded_video_layers(&mut request);
    if culled_layers > 0 {
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Debug,
            "rust.render_native_frame.occluded_layers_culled",
            culled = culled_layers as u64,
            remaining = request.layers.len() as u64
        );
    }

    // Wire atomic generation cancellation from NativePreviewFrameQueue so
    // rapid scrubbing aborts in-flight FFmpeg seeks instead of queueing up.
    let cancellation: Option<(Arc<AtomicU64>, u64)> = if request.mode.as_deref()
        != Some("frameStep")
    {
        if let Some(expected_gen) = request.generation {
            if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>()
            {
                let latest_gen = queue.inner().lock().await.latest_generation.clone();
                if latest_gen.load(Ordering::Acquire) > expected_gen {
                    return Err("Native preview frame request is stale".to_string());
                }
                Some((latest_gen, expected_gen))
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };

    let lut_cache = app
        .try_state::<Arc<LutCache>>()
        .map(|state| state.inner().clone());
    let canvas_width = request.canvas_width as f32;
    let canvas_height = request.canvas_height as f32;

    let mut textures = Vec::with_capacity(
        request.layers.len()
            + request.raster_layers.len()
            + request.text_layers.len()
            + request.effect_layers.len(),
    );
    let mut views = Vec::with_capacity(request.layers.len() + request.raster_layers.len());
    let mut decode_time_us = 0u32;
    let mut decoder_mutex_wait_us = 0u64;
    let mut decode_telemetry = NativeDecodeTimings::default();

    // ── Capability-Negotiated Render Path Selection ───────────────────────────
    // Before decoding, inspect the session's negotiated DXGI state. If zero-copy
    // has previously failed or was disabled, immediately bypass DXGI extraction
    // and proceed directly via the GpuUploadRing / CPU transfer fallback.
    #[cfg(target_os = "windows")]
    let can_attempt_dxgi = !request.layers.is_empty() && {
        let session = state.lock().await;
        // A failed/unsupported import still mutates the FFmpeg decoder while
        // probing D3D11VA. Repeating that probe per playback frame resets the
        // shared decoder cursor and turns a forward stream into GOP seeks.
        // Attempt it only when the active wgpu adapter can actually consume
        // the imported NV12 texture.
        (crate::runtime_profile::resolve_runtime_flag_profile()
            .dxgi_scoped_latch
            .enabled
            || session.dxgi_state.is_usable())
            && session.gpu.capabilities.zero_copy_available()
            && session.gpu.capabilities.wgpu_nv12
    };

    #[cfg(target_os = "windows")]
    let dxgi_env_disabled = std::env::var("CLYPRA_DISABLE_DXGI").as_deref() == Ok("1")
        || std::env::var("CLYPRA_DISABLE_DXGI_ZERO_COPY").as_deref() == Ok("1");

    #[cfg(target_os = "windows")]
    let dxgi_frames_result = if can_attempt_dxgi && !dxgi_env_disabled {
        use crate::filmstrip_engine::decoder::DecodeFrameOptions;
        let decode_options = DecodeFrameOptions {
            allow_keyframe_approx: request.allow_keyframe_approx.unwrap_or(false)
                || request.is_scrubbing.unwrap_or(false)
                || request.mode.as_deref() == Some("scrub"),
            quality: request.quality,
            is_playback: request.mode.as_deref() == Some("playback"),
            skip_hw_download: false,
            target_dimensions: None,
        };

        // Decode all visible layers in parallel on Tokio's blocking pool with
        // atomic generation cancellation (matching macOS Metal parity) so
        // multi-clip Windows scrubbing never stalls Tokio workers or queues
        // up un-cancellable D3D11VA seeks.
        let mut tasks = Vec::with_capacity(request.layers.len());
        for (layer_index, layer) in request.layers.iter().cloned().enumerate() {
            let cancellation = cancellation.clone();
            tasks.push(tauri::async_runtime::spawn(async move {
                if layer_index > 0 {
                    tokio::task::yield_now().await;
                }
                if cancellation
                    .as_ref()
                    .is_some_and(|(latest, expected)| latest.load(Ordering::Acquire) > *expected)
                {
                    return Err("Native preview frame request is stale".to_string());
                }

                let stream_id = if !layer.layer_id.is_empty() {
                    layer.layer_id.clone()
                } else {
                    String::new()
                };
                let lock_started = Instant::now();
                let decoder =
                    match get_preview_decoder_for_stream(&layer.video_path, &stream_id).await {
                        Ok(d) => d,
                        Err(_) => return Ok(None),
                    };
                let mut guard = decoder.lock_owned().await;
                let wait_us = lock_started.elapsed().as_micros() as u64;

                if cancellation
                    .as_ref()
                    .is_some_and(|(latest, expected)| latest.load(Ordering::Acquire) > *expected)
                {
                    return Err("Native preview frame request is stale".to_string());
                }

                let stream_metadata = guard.metadata().clone();
                let stream_class = crate::wgpu_compositor::StreamClass::from_stream_metadata(
                    stream_metadata.codec_name.clone(),
                    stream_metadata.codec_profile.clone(),
                    stream_metadata.bits_per_raw_sample,
                    &stream_metadata.pixel_format,
                    stream_metadata.width,
                    stream_metadata.height,
                );
                if !crate::wgpu_compositor::adapter_selector::is_dxgi_enabled_for(&stream_class) {
                    return Ok(None);
                }

                let time_secs = layer.time_secs;
                let cancel_for_blocking = cancellation.clone();
                let decode_started = Instant::now();
                let blocking_res = tokio::task::spawn_blocking(move || {
                    let mut frame_color = VideoColorMetadata::default();
                    let mut width = 0u32;
                    let mut height = 0u32;
                    let is_cancelled = || {
                        cancel_for_blocking
                            .as_ref()
                            .is_some_and(|(latest, expected)| {
                                latest.load(Ordering::Acquire) > *expected
                            })
                    };
                    let res = guard.decode_frame_dxgi_windows(
                        time_secs,
                        decode_options,
                        is_cancelled,
                        &mut frame_color,
                        &mut width,
                        &mut height,
                    );
                    let meta = guard.metadata().clone();
                    (res, frame_color, width, height, meta)
                })
                .await;

                let (decode_outcome, frame_color, width, height, stream_metadata) =
                    match blocking_res {
                        Ok(tuple) => tuple,
                        Err(_) => return Ok(None),
                    };

                match decode_outcome {
                    Ok(Some(shared)) => {
                        let dec_us =
                            decode_started.elapsed().as_micros().min(u32::MAX as u128) as u32;
                        crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_probe_success(
                            &stream_class,
                        );
                        let color = merge_color_metadata(frame_color, &stream_metadata.color);
                        let stream_key = if layer.layer_id.is_empty() {
                            "layer-0"
                        } else {
                            layer.layer_id.as_str()
                        };
                        crate::engine::ENGINE_TELEMETRY.record_stream_telemetry(
                            stream_key,
                            stream_metadata.codec_name.clone(),
                            stream_metadata.codec_profile.clone(),
                            stream_metadata.pixel_format.clone(),
                            stream_metadata.color.range.clone(),
                            None,
                        );
                        crate::engine::ENGINE_TELEMETRY.record_stream_adapter_facts(
                            stream_key,
                            stream_metadata.default_device_retry,
                            stream_metadata.decode_adapter_vendor_id,
                            stream_metadata.decode_adapter_device_id,
                        );
                        Ok(Some((
                            (shared, width, height, color, stream_class),
                            dec_us,
                            wait_us,
                        )))
                    }
                    Ok(None) => {
                        crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_failure(
                            &stream_class,
                            crate::wgpu_compositor::ScopedDxgiFailureReason::NonD3d11Surface,
                        );
                        Ok(None)
                    }
                    Err(error) if error.contains("cancelled") => {
                        Err("Native preview frame request is stale".to_string())
                    }
                    Err(_) => {
                        crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_failure(
                            &stream_class,
                            crate::wgpu_compositor::ScopedDxgiFailureReason::DecodeFailed,
                        );
                        Ok(None)
                    }
                }
            }));
        }

        let mut frames = Vec::with_capacity(request.layers.len());
        let mut all_succeeded = true;
        let mut max_dec_us = 0u32;
        let mut total_wait_us = 0u64;
        for task in tasks {
            match task.await {
                Ok(Ok(Some((frame, dec_us, wait_us)))) => {
                    max_dec_us = max_dec_us.max(dec_us);
                    total_wait_us = total_wait_us.saturating_add(wait_us);
                    frames.push(frame);
                }
                Ok(Ok(None)) => {
                    all_succeeded = false;
                }
                Ok(Err(stale_err)) => {
                    return Err(stale_err);
                }
                Err(_) => {
                    all_succeeded = false;
                }
            }
        }

        if all_succeeded && frames.len() == request.layers.len() {
            Some((frames, max_dec_us, total_wait_us))
        } else {
            None
        }
    } else {
        None
    };

    #[cfg(target_os = "macos")]
    let can_attempt_metal = !request.layers.is_empty() && {
        let session = state.lock().await;
        metal_decode_enabled() && session.gpu.capabilities.zero_copy_available()
    };

    #[cfg(target_os = "macos")]
    let metal_env_disabled = metal_zero_copy_disabled();

    #[cfg(target_os = "macos")]
    let metal_frames_result = if can_attempt_metal && !metal_env_disabled {
        use crate::filmstrip_engine::decoder::DecodeFrameOptions;
        let decode_options = DecodeFrameOptions {
            allow_keyframe_approx: request.allow_keyframe_approx.unwrap_or(false)
                || request.is_scrubbing.unwrap_or(false)
                || request.mode.as_deref() == Some("scrub"),
            quality: request.quality,
            is_playback: request.mode.as_deref() == Some("playback"),
            skip_hw_download: false,
            target_dimensions: None,
        };

        // Decode all visible layers in parallel with atomic generation
        // cancellation so multi-clip stacks pay max(T1..TN) instead of sum
        // and rapid scrubbing aborts stale FFmpeg seeks immediately.
        let mut tasks = Vec::with_capacity(request.layers.len());
        for (layer_index, layer) in request.layers.iter().cloned().enumerate() {
            let cancellation = cancellation.clone();
            tasks.push(tauri::async_runtime::spawn(async move {
                if layer_index > 0 {
                    tokio::task::yield_now().await;
                }
                if cancellation.as_ref().is_some_and(|(latest, expected)| {
                    latest.load(Ordering::Acquire) > *expected
                }) {
                    return Err("Native preview frame request is stale".to_string());
                }

                let stream_id = if !layer.layer_id.is_empty() {
                    layer.layer_id.clone()
                } else {
                    String::new()
                };
                let lock_started = Instant::now();
                let decoder = match get_preview_decoder_for_stream(&layer.video_path, &stream_id).await {
                    Ok(d) => d,
                    Err(_) => {
                        let attempt = crate::engine::ENGINE_TELEMETRY
                            .begin_metal_decode_attempt_tagged("render_frame_bytes");
                        attempt.fail(
                            crate::native_core::performance::MetalDecodeFailureReason::DecoderUnavailable,
                        );
                        return Ok(None);
                    }
                };
                let mut guard = decoder.lock_owned().await;
                let wait_us = lock_started.elapsed().as_micros() as u64;

                if cancellation.as_ref().is_some_and(|(latest, expected)| {
                    latest.load(Ordering::Acquire) > *expected
                }) {
                    return Err("Native preview frame request is stale".to_string());
                }

                // Offload blocking FFmpeg/VideoToolbox decode to Tokio's
                // blocking pool so cold 4K/MKV initialization never starves
                // async IPC, audio streaming, or timers on Tokio workers.
                let time_secs = layer.time_secs;
                let cancel_for_blocking = cancellation.clone();
                let decode_started = Instant::now();
                let attempt = crate::engine::ENGINE_TELEMETRY
                    .begin_metal_decode_attempt_tagged("render_frame_bytes");
                let blocking_res = tokio::task::spawn_blocking(move || {
                    let mut frame_color = VideoColorMetadata::default();
                    let mut width = 0u32;
                    let mut height = 0u32;
                    let is_cancelled = || {
                        cancel_for_blocking.as_ref().is_some_and(|(latest, expected)| {
                            latest.load(Ordering::Acquire) > *expected
                        })
                    };
                    let res = guard.decode_frame_metal_macos(
                        time_secs,
                        decode_options,
                        is_cancelled,
                        &mut frame_color,
                        &mut width,
                        &mut height,
                    );
                    let meta = guard.metadata().clone();
                    (res, frame_color, width, height, meta)
                })
                .await;

                let (decode_outcome, frame_color, width, height, stream_metadata) = match blocking_res
                {
                    Ok(tuple) => tuple,
                    Err(join_err) => {
                        attempt.fail(
                            crate::native_core::performance::MetalDecodeFailureReason::DecodeError,
                        );
                        log::warn!("[NativePreview] Metal decode task panicked: {join_err}");
                        return Ok(None);
                    }
                };

                match decode_outcome {
                    Ok(Some(shared)) => {
                        let fourcc = shared.pixel_format_fourcc();
                        if !metal_zero_copy_fourcc_verified(&fourcc) {
                            crate::engine::ENGINE_TELEMETRY.record_stream_telemetry(
                                if layer.layer_id.is_empty() {
                                    stream_id.as_str()
                                } else {
                                    layer.layer_id.as_str()
                                },
                                stream_metadata.codec_name,
                                stream_metadata.codec_profile,
                                stream_metadata.pixel_format,
                                stream_metadata.color.range,
                                Some(fourcc.clone()),
                            );
                            crate::engine::ENGINE_TELEMETRY.record_stream_decode_decision(
                                if layer.layer_id.is_empty() {
                                    stream_id.as_str()
                                } else {
                                    layer.layer_id.as_str()
                                },
                                FrameTransferPath::CpuNv12,
                                Some("capability-unverified"),
                            );
                            crate::engine::ENGINE_TELEMETRY.record_cpu_nv12_bit_depth_reduced();
                            attempt.fail(
                                crate::native_core::performance::MetalDecodeFailureReason::CapabilityUnverified,
                            );
                            return Ok(None);
                        }
                        attempt.succeed();
                        let dec_us =
                            decode_started.elapsed().as_micros().min(u32::MAX as u128) as u32;
                        let stream_color = stream_metadata.color;
                        crate::engine::ENGINE_TELEMETRY.record_stream_telemetry(
                            if layer.layer_id.is_empty() {
                                stream_id.as_str()
                            } else {
                                layer.layer_id.as_str()
                            },
                            stream_metadata.codec_name,
                            stream_metadata.codec_profile,
                            stream_metadata.pixel_format,
                            stream_color.range.clone(),
                            Some(shared.pixel_format_fourcc()),
                        );
                        crate::engine::ENGINE_TELEMETRY.record_stream_decode_decision(
                            if layer.layer_id.is_empty() {
                                stream_id.as_str()
                            } else {
                                layer.layer_id.as_str()
                            },
                            metal_transfer_path_for_fourcc(&fourcc),
                            None,
                        );
                        let color = merge_color_metadata(frame_color, &stream_color);
                        Ok(Some((
                            (DecodedFrame::Metal(Arc::new(shared)), width, height, color),
                            dec_us,
                            wait_us,
                        )))
                    }
                    Ok(None) => {
                        attempt.fail(
                            crate::native_core::performance::MetalDecodeFailureReason::NoMetalFrame,
                        );
                        Ok(None)
                    }
                    Err(error) if error.contains("cancelled") => {
                        attempt.cancelled();
                        Err("Native preview frame request is stale".to_string())
                    }
                    Err(error) => {
                        attempt.fail(
                            crate::native_core::performance::MetalDecodeFailureReason::DecodeError,
                        );
                        log::warn!("[NativePreview] Metal decode failed: {error}");
                        Ok(None)
                    }
                }
            }));
        }

        let mut frames = Vec::with_capacity(request.layers.len());
        let mut all_succeeded = true;
        let mut max_dec_us = 0u32;
        let mut total_wait_us = 0u64;
        for task in tasks {
            match task.await {
                Ok(Ok(Some((frame, dec_us, wait_us)))) => {
                    max_dec_us = max_dec_us.max(dec_us);
                    total_wait_us = total_wait_us.saturating_add(wait_us);
                    frames.push(frame);
                }
                Ok(Ok(None)) => {
                    all_succeeded = false;
                }
                Ok(Err(stale_err)) => {
                    return Err(stale_err);
                }
                Err(_) => {
                    all_succeeded = false;
                }
            }
        }

        if all_succeeded && frames.len() == request.layers.len() {
            Some((frames, max_dec_us, total_wait_us))
        } else {
            None
        }
    } else {
        None
    };

    let mut session = state.lock().await;
    let gpu = Arc::clone(&session.gpu);
    let mut conversion_started = Instant::now();

    #[allow(unused_mut)]
    let mut render_path = FrameRenderPath::GpuUploadRing;

    #[cfg(target_os = "windows")]
    let can_use_dxgi = session.gpu.capabilities.zero_copy_available()
        && (crate::runtime_profile::resolve_runtime_flag_profile()
            .dxgi_scoped_latch
            .enabled
            || session.dxgi_state.is_usable())
        && dxgi_decode_enabled()
        && !dxgi_env_disabled
        && (crate::runtime_profile::resolve_runtime_flag_profile()
            .dxgi_scoped_latch
            .enabled
            || crate::wgpu_compositor::adapter_selector::is_dxgi_runtime_enabled());

    #[cfg(target_os = "windows")]
    if can_use_dxgi {
        if let Some((frames, max_dec_us, total_wait_us)) = dxgi_frames_result {
            if !session.gpu.capabilities.wgpu_nv12 {
                session
                    .mark_dxgi_failed(crate::wgpu_compositor::DxgiFailureReason::UnsupportedFormat);
            } else {
                use crate::wgpu_compositor::dxgi_import;
                let mut import_all_ok = true;
                for (layer, (shared, width, height, color, stream_class)) in
                    request.layers.iter().zip(frames)
                {
                    let layer_key = if !layer.layer_id.is_empty() {
                        &layer.layer_id
                    } else {
                        &layer.video_path
                    };
                    let params = match color_params(&color) {
                        Ok(p) => p,
                        Err(_) => {
                            session.mark_dxgi_failed(
                                crate::wgpu_compositor::DxgiFailureReason::ImportFailed,
                            );
                            import_all_ok = false;
                            break;
                        }
                    };
                    match dxgi_import::import_into_wgpu(&session.gpu.device, shared) {
                        Ok(imported) => {
                            match session.render_nv12_from_imported_texture(
                                layer_key, width, height, &imported, &params,
                            ) {
                                Ok(texture) => {
                                    crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_probe_success(
                                        &stream_class,
                                    );
                                    views.push(
                                        texture
                                            .create_view(&wgpu::TextureViewDescriptor::default()),
                                    );
                                    textures.push(texture);
                                }
                                Err(render_error) => {
                                    match render_error {
                                        crate::wgpu_compositor::PreviewRenderError::UnsupportedFeature(_) => {
                                            session.mark_dxgi_disabled(crate::wgpu_compositor::DisableReason::UnsupportedFeature);
                                            crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_failure(
                                                &stream_class,
                                                crate::wgpu_compositor::ScopedDxgiFailureReason::Nv12UnavailableAtConstruction,
                                            );
                                        }
                                        crate::wgpu_compositor::PreviewRenderError::DimensionMismatch { .. } => {
                                            session.mark_dxgi_failed(crate::wgpu_compositor::DxgiFailureReason::DimensionMismatch);
                                            crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_failure(
                                                &stream_class,
                                                crate::wgpu_compositor::ScopedDxgiFailureReason::ImportFailed,
                                            );
                                        }
                                        _ => {
                                            session.mark_dxgi_failed(crate::wgpu_compositor::DxgiFailureReason::ImportFailed);
                                            crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_failure(
                                                &stream_class,
                                                crate::wgpu_compositor::ScopedDxgiFailureReason::ImportFailed,
                                            );
                                        }
                                    }
                                    import_all_ok = false;
                                    break;
                                }
                            }
                        }
                        Err(reason) => {
                            session.mark_dxgi_failed(reason);
                            crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_failure(
                                &stream_class,
                                crate::wgpu_compositor::adapter_selector::scoped_reason_for_dxgi_failure(
                                    reason,
                                ),
                            );
                            import_all_ok = false;
                            break;
                        }
                    }
                }

                if import_all_ok {
                    session.mark_dxgi_supported();
                    decode_time_us = max_dec_us;
                    decoder_mutex_wait_us = total_wait_us;
                    decode_telemetry.actor_wait_us = Some(0);
                    render_path = FrameRenderPath::ZeroCopyDxgi;
                } else {
                    views.clear();
                    textures.clear();
                    render_path = FrameRenderPath::GpuUploadRing;
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    let can_use_metal = metal_decode_enabled()
        && session.gpu.capabilities.zero_copy_available()
        && !metal_env_disabled;

    #[cfg(target_os = "macos")]
    if can_use_metal {
        if let Some((frames, max_dec_us, total_wait_us)) = metal_frames_result {
            {
                use crate::wgpu_compositor::metal_import;
                let mut import_all_ok = true;
                // Keep the typed lease alive for the complete import/render
                // submission. The GPU-completion handoff will extend this
                // owner in the follow-up lease-lifetime task.
                let mut metal_leases = Vec::with_capacity(frames.len());
                let mut metal_transfer_paths = Vec::with_capacity(frames.len());
                for (layer, (decoded, width, height, color)) in request.layers.iter().zip(frames) {
                    let transfer_path = decoded.transfer_path();
                    let DecodedFrame::Metal(shared) = decoded else {
                        crate::engine::ENGINE_TELEMETRY.record_metal_import_failure(
                            crate::native_core::performance::MetalDecodeFailureReason::NoMetalFrame,
                        );
                        import_all_ok = false;
                        break;
                    };
                    metal_transfer_paths.push(transfer_path);
                    let Some(shared_for_import) = shared.duplicate() else {
                        crate::engine::ENGINE_TELEMETRY.record_metal_import_failure(
                            crate::native_core::performance::MetalDecodeFailureReason::ImportFailed,
                        );
                        import_all_ok = false;
                        break;
                    };
                    metal_leases.push(shared);
                    let layer_key = if !layer.layer_id.is_empty() {
                        &layer.layer_id
                    } else {
                        &layer.video_path
                    };
                    let params = match color_params(&color) {
                        Ok(p) => p,
                        Err(_) => {
                            crate::engine::ENGINE_TELEMETRY.record_metal_import_failure(
                                crate::native_core::performance::MetalDecodeFailureReason::ImportColorParams,
                            );
                            import_all_ok = false;
                            break;
                        }
                    };
                    match metal_import::import_into_wgpu(&session.gpu.device, shared_for_import) {
                        Ok(imported) => {
                            if !METAL_ZERO_COPY_SUCCESS_REPORTED.swap(true, Ordering::Relaxed) {
                                diagnostics::info(
                                    "native-preview",
                                    "metal-zero-copy-active",
                                    "VideoToolbox CVPixelBuffer imported into Metal/wgpu without CPU plane upload",
                                );
                            }
                            match session.render_nv12_from_imported_metal(
                                layer_key, width, height, &imported, &params,
                            ) {
                                Ok(texture) => {
                                    views.push(
                                        texture
                                            .create_view(&wgpu::TextureViewDescriptor::default()),
                                    );
                                    textures.push(texture);
                                }
                                Err(_) => {
                                    crate::engine::ENGINE_TELEMETRY.record_metal_import_failure(
                                        crate::native_core::performance::MetalDecodeFailureReason::ImportRenderFailed,
                                    );
                                    import_all_ok = false;
                                    break;
                                }
                            }
                        }
                        Err(reason) => {
                            crate::engine::ENGINE_TELEMETRY.record_metal_import_failure(
                                crate::native_core::performance::MetalDecodeFailureReason::ImportFailed,
                            );
                            diagnostics::warn(
                                "native-preview",
                                "metal-zero-copy-import-failed",
                                format!("Metal CVPixelBuffer import fell back to CPU upload: {reason:?}"),
                            );
                            import_all_ok = false;
                            break;
                        }
                    }
                }

                if import_all_ok {
                    decode_time_us = max_dec_us;
                    decoder_mutex_wait_us = total_wait_us;
                    decode_telemetry.actor_wait_us = Some(0);
                    render_path = FrameRenderPath::ZeroCopyMetal;
                    crate::engine::ENGINE_TELEMETRY.record_runtime_transfer_path(
                        aggregate_transfer_paths(&metal_transfer_paths)
                            .unwrap_or(FrameTransferPath::GpuRaster),
                    );
                } else {
                    views.clear();
                    textures.clear();
                    render_path = FrameRenderPath::GpuUploadRing;
                }
            }
        } else if !METAL_ZERO_COPY_FAILURE_REPORTED.swap(true, Ordering::Relaxed) {
            diagnostics::warn(
                "native-preview",
                "metal-zero-copy-decode-unavailable",
                "VideoToolbox did not return an IOSurface-backed CVPixelBuffer; using CPU upload fallback",
            );
        }
    }

    // Check GPU cache residency for effect layers
    let mut effect_cached_entries: Vec<Option<(Arc<wgpu::Texture>, u32, u32)>> =
        Vec::with_capacity(request.effect_layers.len());
    let mut effects_to_decode = Vec::new();
    for (idx, layer) in request.effect_layers.iter().enumerate() {
        let texture_key = format!("effect:{}:frame:{}", layer.asset_path, layer.frame);
        if let Some((texture, width, height)) = session.get_rgba_layer_texture(&texture_key) {
            effect_cached_entries.push(Some((texture, width, height)));
        } else {
            effect_cached_entries.push(None);
            effects_to_decode.push((idx, layer.clone()));
        }
    }

    let need_cpu_decode = !render_path.is_zero_copy();

    let (decoded_frames, decoded_effects) = if need_cpu_decode || !effects_to_decode.is_empty() {
        // Decode before taking the GPU session lock so a slow seek cannot block
        // another already-decoded preview frame from submitting work.
        drop(session);

        let frames_res = if need_cpu_decode {
            let (frames, timings, _returned_context) = decode_native_video_layers(
                &request,
                cancellation.clone(),
                RenderLifecycleContext::empty(),
            )
            .await
            .map_err(|error| error.to_string())?;
            decode_time_us = timings.decode_time_us;
            decoder_mutex_wait_us = timings.decoder_mutex_wait_us;
            decode_telemetry = timings;
            frames
        } else {
            Vec::new()
        };

        let effects_res = if !effects_to_decode.is_empty() {
            decode_native_effect_layers_batch(effects_to_decode).await?
        } else {
            Vec::new()
        };

        session = state.lock().await;
        // The prior timer was started before awaiting CPU decode, making
        // `conversionUpload` cumulative with decode. Start it at the actual
        // GPU-upload/format-conversion boundary instead.
        conversion_started = Instant::now();

        (frames_res, effects_res)
    } else {
        (Vec::new(), Vec::new())
    };

    if need_cpu_decode {
        for (layer, (planes, width, height, color, source_rotation)) in
            request.layers.iter().zip(decoded_frames.iter())
        {
            let params = color_params(color)?;
            let layer_key = if !layer.layer_id.is_empty() {
                &layer.layer_id
            } else {
                &layer.video_path
            };

            #[allow(unused_mut)]
            let mut layer_texture: Option<Arc<wgpu::Texture>> = None;
            #[cfg(target_os = "macos")]
            if let DecodedFrame::Metal(ref shared_arc) = planes {
                if metal_decode_enabled() && !metal_zero_copy_disabled() {
                    if let Some(shared) = shared_arc.duplicate() {
                        match crate::wgpu_compositor::metal_import::import_into_wgpu(
                            &session.gpu.device,
                            shared,
                        ) {
                            Ok(imported) => match session.render_nv12_from_imported_metal(
                                layer_key, *width, *height, &imported, &params,
                            ) {
                                Ok(texture) => {
                                    layer_texture = Some(texture);
                                    if !METAL_ZERO_COPY_SUCCESS_REPORTED
                                        .swap(true, Ordering::Relaxed)
                                    {
                                        diagnostics::info(
                                            "native-preview",
                                            "metal-zero-copy-active",
                                            "VideoToolbox CVPixelBuffer imported into Metal/wgpu without CPU plane upload",
                                        );
                                    }
                                }
                                Err(error) => {
                                    crate::engine::ENGINE_TELEMETRY.record_metal_import_failure(
                                        crate::native_core::performance::MetalDecodeFailureReason::ImportRenderFailed,
                                    );
                                    log::warn!(
                                        "[NativePreview] active Metal texture render failed: {error:?}"
                                    );
                                }
                            },
                            Err(reason) => {
                                crate::engine::ENGINE_TELEMETRY.record_metal_import_failure(
                                    crate::native_core::performance::MetalDecodeFailureReason::ImportFailed,
                                );
                                log::warn!(
                                    "[NativePreview] active Metal texture import failed: {reason:?}"
                                );
                            }
                        }
                    } else {
                        crate::engine::ENGINE_TELEMETRY.record_metal_import_failure(
                            crate::native_core::performance::MetalDecodeFailureReason::ImportFailed,
                        );
                    }
                }
            }
            #[cfg(target_os = "windows")]
            if let DecodedFrame::Dxgi(ref shared_arc) = planes {
                let stream_class = scoped_dxgi_class_for_decode(&decode_telemetry, *width, *height);
                let scoped_latch_enabled = crate::runtime_profile::resolve_runtime_flag_profile()
                    .dxgi_scoped_latch
                    .enabled;
                let can_use_dxgi = if scoped_latch_enabled {
                    crate::wgpu_compositor::adapter_selector::is_dxgi_enabled_for(&stream_class)
                } else {
                    session.dxgi_state.is_usable()
                        && crate::wgpu_compositor::adapter_selector::is_dxgi_runtime_enabled()
                };
                if session.gpu.capabilities.zero_copy_available() && can_use_dxgi {
                    if let Some(duped_shared) = shared_arc.duplicate() {
                        if let Ok(imported) = crate::wgpu_compositor::dxgi_import::import_into_wgpu(
                            &session.gpu.device,
                            duped_shared,
                        ) {
                            if let Ok(texture) = session.render_nv12_from_imported_texture(
                                layer_key, *width, *height, &imported, &params,
                            ) {
                                session.mark_dxgi_supported();
                                crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_probe_success(
                                    &stream_class,
                                );
                                layer_texture = Some(texture);
                            }
                        }
                    }
                }
            }

            let texture = match layer_texture {
                Some(t) => t,
                None => {
                    let (y_plane, uv_plane) = planes.cpu_planes().ok_or_else(|| {
                        format!(
                            "CPU fallback planes unavailable for preview rendering (decoded path: {})",
                            planes.transfer_path().as_str()
                        )
                    })?;

                    // Rotate NV12 pixels to upright orientation when the source has a
                    // non-zero display rotation (e.g. portrait Pixel video stored landscape).
                    // This matches the thumbnail path's rotate_rgba step so the GPU compositor
                    // always receives an already-upright texture and applies only the
                    // user/author rotation via the transform matrix.
                    let (tex_w, tex_h);
                    if *source_rotation != 0 {
                        let (ry, ruv, rw, rh) = crate::filmstrip_engine::decoder::rotate_nv12(
                            y_plane,
                            uv_plane,
                            *width,
                            *height,
                            *source_rotation,
                        );
                        tex_w = rw;
                        tex_h = rh;
                        session.render_nv12_frame_to_texture(
                            layer_key, tex_w, tex_h, tex_w, tex_h, &ry, &ruv, &params,
                        )?
                    } else {
                        tex_w = *width;
                        tex_h = *height;
                        session.render_nv12_frame_to_texture(
                            layer_key, tex_w, tex_h, tex_w, tex_h, y_plane, uv_plane, &params,
                        )?
                    }
                }
            };
            views.push(texture.create_view(&wgpu::TextureViewDescriptor::default()));
            textures.push(texture);
        }
    }
    let mut evicted_mask_ids: Vec<String> = Vec::new();
    let mut evicted_raster_ids: Vec<String> = Vec::new();
    for layer in &request.raster_layers {
        let texture = if layer.rgba.is_none() && !session.is_rgba_layer_resident(&layer.asset_id) {
            if layer.is_mask {
                // Mask is missing from GPU LRU. Only treat as an eviction if it was
                // ever registered previously. Otherwise, it is a cold start or an in-flight
                // segmentation mask that hasn't completed registration yet.
                if session.was_mask_ever_registered(&layer.asset_id) {
                    evicted_mask_ids.push(layer.asset_id.clone());
                    session.forget_mask_registration(&layer.asset_id);
                }
            } else {
                evicted_raster_ids.push(layer.asset_id.clone());
            }
            // Substitute a transparent placeholder so the frame still renders without crashing —
            // the missing layer will be restored upon re-registration.
            session.transparent_mask_placeholder()
        } else {
            session
                .get_or_upload_rgba_layer_to_texture(
                    &layer.asset_id,
                    layer.width,
                    layer.height,
                    layer.rgba.as_deref(),
                )
                .map_err(|e| e.to_string())?
        };
        views.push(texture.create_view(&wgpu::TextureViewDescriptor::default()));
        textures.push(texture);
    }
    if !evicted_mask_ids.is_empty() {
        let _ = app.emit("native-mask-evicted", &evicted_mask_ids);
    }
    if !evicted_raster_ids.is_empty() {
        let _ = app.emit("native-raster-evicted", &evicted_raster_ids);
    }
    let mut text_views = Vec::with_capacity(request.text_layers.len());
    let mut text_dims = Vec::with_capacity(request.text_layers.len());
    for text_layer in &request.text_layers {
        let (texture, view, width, height) = session.get_or_render_text_layer(text_layer)?;
        text_views.push(view);
        text_dims.push((width as f32, height as f32));
        textures.push(texture);
    }
    for (idx, layer, decoded) in decoded_effects {
        let texture_key = format!("effect:{}:frame:{}", layer.asset_path, layer.frame);
        let texture = session
            .get_or_upload_rgba_layer_to_texture(
                &texture_key,
                decoded.width,
                decoded.height,
                Some(&decoded.data),
            )
            .map_err(|e| e.to_string())?;
        effect_cached_entries[idx] = Some((texture, decoded.width, decoded.height));
    }
    let mut effect_views = Vec::with_capacity(request.effect_layers.len());
    let mut effect_dims = Vec::with_capacity(request.effect_layers.len());
    for (texture, width, height) in effect_cached_entries.iter().flatten() {
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        effect_views.push(view);
        effect_dims.push((*width as f32, *height as f32));
        textures.push(Arc::clone(texture));
    }
    let conversion_time_us = conversion_started
        .elapsed()
        .as_micros()
        .min(u32::MAX as u128) as u32;

    let compositor = session.get_or_create_compositor(
        request.canvas_width,
        request.canvas_height,
        wgpu::TextureFormat::Rgba8UnormSrgb,
    );
    let _effect_pack_counts = apply_effect_packs_to_source_textures(
        &gpu.device,
        &gpu.queue,
        compositor,
        wgpu::TextureFormat::Rgba8UnormSrgb,
        &request,
        &mut textures,
        &mut views,
    );
    let mut specs = Vec::with_capacity(
        request.layers.len()
            + request.raster_layers.len()
            + request.text_layers.len()
            + request.effect_layers.len(),
    );
    let mask_views: HashMap<&str, &wgpu::TextureView> = request
        .raster_layers
        .iter()
        .zip(views.iter().skip(request.layers.len()))
        .filter(|(layer, _)| {
            layer.is_mask && !evicted_mask_ids.iter().any(|id| id == &layer.asset_id)
        })
        .map(|(layer, view)| (layer.asset_id.as_str(), view))
        .collect();
    let compare_wipe_px = request
        .compare_wipe_x
        .map(|x| x.clamp(0.0, 1.0) * (canvas_width.max(1.0)))
        .unwrap_or(-1.0);
    for (layer, view) in request.layers.iter().zip(views.iter()) {
        let source_rotation_deg =
            match get_preview_decoder_for_stream(&layer.video_path, &layer.layer_id).await {
                Ok(d) => d.lock().await.rotation(),
                Err(_) => 0,
            };
        let (spec_x, spec_y, spec_w, spec_h, spec_rot) = apply_source_rotation_to_spec_geometry(
            layer.x,
            layer.y,
            layer.width,
            layer.height,
            layer.rotation,
            source_rotation_deg,
        );
        specs.push(NativeLayerSpec {
            view,
            x: spec_x,
            y: spec_y,
            width: spec_w,
            height: spec_h,
            rotation: spec_rot,
            opacity: layer.opacity,
            z_index: layer.z_index,
            blend_mode: &layer.blend_mode,
            crop: crop_margins_from_snapshot(layer.crop.as_ref()),
            color_grade: ColorGradeUniforms {
                compare_wipe_px,
                ..color_grade_from_snapshot(layer.color_grade.as_ref())
            },
            mask_view: layer
                .body_effect
                .as_ref()
                .and_then(|effect| resolve_mask_view(effect, &mask_views, false)),
            body_effect: body_effect_from_snapshot(layer.body_effect.as_ref()),
            lut: resolve_native_lut(layer.color_grade.as_ref(), lut_cache.as_ref())?,
            grain_seed: ((layer.time_secs.max(0.0) * 60.0).floor() * 0.37) as f32,
            is_premultiplied: false,
        });
    }
    let raster_views = views.iter().skip(request.layers.len());
    // Collect raster LUT Arcs before building specs so they outlive the NativeLayerSpec borrows.
    let raster_luts: Vec<Option<Arc<crate::wgpu_compositor::GpuLut3D>>> = request
        .raster_layers
        .iter()
        .map(|layer| {
            resolve_native_lut(layer.color_grade.as_ref(), lut_cache.as_ref()).unwrap_or(None)
        })
        .collect();
    // Slice (b): optional kinetic `layer_plane == "behind"` orders strictly below
    // any active subject cutout layer (`body_cutout`/`subject_cutout`), while
    // `layer_plane == None` preserves exact legacy z_index.
    let cutout_min_z = specs
        .iter()
        .filter(|s| s.body_effect.params[0] >= 3.5 && s.body_effect.params[0] <= 9.5)
        .map(|s| s.z_index)
        .min();
    for ((layer, view), raster_lut) in request
        .raster_layers
        .iter()
        .zip(raster_views)
        .filter(|(layer, _)| !layer.is_mask)
        .zip(raster_luts.iter())
    {
        let mut raster_color_grade = ColorGradeUniforms {
            compare_wipe_px,
            ..color_grade_from_snapshot(layer.color_grade.as_ref())
        };
        if let Some(radius_px) = blur_params_v1_requested(layer) {
            raster_color_grade.blur_strength = 1.0;
            raster_color_grade.blur_radius = radius_px;
        }
        let effective_z = match (layer.layer_plane.as_deref(), cutout_min_z) {
            (Some("behind"), Some(cz)) if layer.z_index >= cz => cz - 1,
            _ => layer.z_index,
        };
        specs.push(NativeLayerSpec {
            view,
            x: layer.x,
            y: layer.y,
            width: layer.display_width(),
            height: layer.display_height(),
            rotation: layer.rotation,
            opacity: layer.opacity,
            z_index: effective_z,
            blend_mode: &layer.blend_mode,
            crop: CropMargins::default(),
            color_grade: raster_color_grade,
            mask_view: None,
            body_effect: BodyEffectUniforms::default(),
            lut: raster_lut.clone(),
            grain_seed: 0.0,
            is_premultiplied: layer.is_premultiplied,
        });
    }
    for (text_layer, (view, (width, height))) in request
        .text_layers
        .iter()
        .zip(text_views.iter().zip(text_dims.iter()))
    {
        let scale = compute_text_layer_scale(text_layer, *width, *height);
        let display_width = *width * scale;
        let display_height = *height * scale;
        let (layer_x, layer_y) =
            compute_text_layer_placement(text_layer, display_width, display_height);
        specs.push(NativeLayerSpec {
            view: view.as_ref(),
            x: layer_x,
            y: layer_y,
            width: display_width,
            height: display_height,
            rotation: text_layer.rotation,
            opacity: text_layer.opacity,
            z_index: text_layer.z_index,
            blend_mode: &text_layer.blend_mode,
            crop: CropMargins::default(),
            color_grade: ColorGradeUniforms::default(),
            mask_view: None,
            body_effect: BodyEffectUniforms::default(),
            lut: None,
            grain_seed: 0.0,
            is_premultiplied: false,
        });
    }
    for (layer, (view, (width, height))) in request
        .effect_layers
        .iter()
        .zip(effect_views.iter().zip(effect_dims.iter()))
    {
        let base_w = layer.width.unwrap_or(*width);
        let base_h = layer.height.unwrap_or(*height);
        let display_width = base_w * layer.effective_scale_x();
        let display_height = base_h * layer.effective_scale_y();
        let layer_x = layer.effective_x();
        let layer_y = layer.effective_y();
        let layer_rotation = layer.effective_rotation();

        specs.push(NativeLayerSpec {
            view,
            x: layer_x,
            y: layer_y,
            width: display_width,
            height: display_height,
            rotation: layer_rotation,
            opacity: layer.opacity,
            z_index: layer.z_index,
            blend_mode: &layer.blend_mode,
            crop: CropMargins::default(),
            color_grade: ColorGradeUniforms::default(),
            mask_view: None,
            body_effect: BodyEffectUniforms::default(),
            lut: None,
            grain_seed: 0.0,
            is_premultiplied: true,
        });
    }
    let layers = build_native_composite_layers(&specs, canvas_width, canvas_height)?;
    // Keep both decoded textures and their views alive through GPU readback.
    let _textures = textures;
    let clear_color = wgpu::Color {
        r: request.clear_color[0].clamp(0.0, 1.0) as f64,
        g: request.clear_color[1].clamp(0.0, 1.0) as f64,
        b: request.clear_color[2].clamp(0.0, 1.0) as f64,
        a: request.clear_color[3].clamp(0.0, 1.0) as f64,
    };
    let (rgba, compose_time_us, readback_time_us, map_wait_us) =
        if let Some(transition) = request.transition.as_ref() {
            let (from_layer, to_layer) = build_transition_sources(&request, &layers)?;
            let from_texture = create_transition_source_texture(
                &gpu.device,
                request.canvas_width,
                request.canvas_height,
                wgpu::TextureFormat::Rgba8UnormSrgb,
                "Native Transition From Texture",
            );
            let to_texture = create_transition_source_texture(
                &gpu.device,
                request.canvas_width,
                request.canvas_height,
                wgpu::TextureFormat::Rgba8UnormSrgb,
                "Native Transition To Texture",
            );
            let from_view = from_texture.create_view(&wgpu::TextureViewDescriptor::default());
            let to_view = to_texture.create_view(&wgpu::TextureViewDescriptor::default());
            compositor.composite_layers(
                &gpu.device,
                &gpu.queue,
                &from_view,
                std::slice::from_ref(&from_layer),
                Some(clear_color),
            )?;
            compositor.composite_layers(
                &gpu.device,
                &gpu.queue,
                &to_view,
                std::slice::from_ref(&to_layer),
                Some(clear_color),
            )?;
            let overlays = if layers.len() > 2 { &layers[2..] } else { &[] };
            let (rgba, compositor_compose_us, readback_us, map_wait_us) = compositor
                .render_transition_with_overlays_to_rgba_bytes_timed(
                    &gpu.device,
                    &gpu.queue,
                    request.canvas_width,
                    request.canvas_height,
                    &from_view,
                    &to_view,
                    &transition_uniforms(transition),
                    overlays,
                    Some(clear_color),
                )
                .await?;
            (rgba, compositor_compose_us, readback_us, map_wait_us)
        } else {
            compositor
                .render_to_rgba_bytes_with_size_timed(
                    &gpu.device,
                    &gpu.queue,
                    request.canvas_width,
                    request.canvas_height,
                    &layers,
                    Some(clear_color),
                )
                .await?
        };
    Ok((
        rgba,
        NativeRenderStageTimings {
            decode_time_us,
            conversion_time_us,
            compose_time_us: compose_time_us.min(u32::MAX as u64) as u32,
            readback_time_us: readback_time_us.min(u32::MAX as u64) as u32,
            map_wait_us: map_wait_us.min(u32::MAX as u64) as u32,
            decoder_mutex_wait_us,
            decode_telemetry,
        },
    ))
}

async fn decode_native_effect_layers_batch(
    layers_with_indices: Vec<(usize, NativeProjectEffectLayer)>,
) -> Result<Vec<(usize, NativeProjectEffectLayer, DecodedVideoFrame)>, String> {
    if layers_with_indices.is_empty() {
        return Ok(Vec::new());
    }

    let mut tasks = Vec::with_capacity(layers_with_indices.len());
    for (idx, layer) in layers_with_indices {
        tasks.push(tauri::async_runtime::spawn(async move {
            let stream_id = if !layer.layer_id.is_empty() {
                layer.layer_id.clone()
            } else {
                format!("effect:{}", idx)
            };
            let decoder = get_preview_decoder_for_stream(&layer.asset_path, &stream_id)
                .await
                .map_err(|e| {
                    format!(
                        "Failed to acquire decoder for effect layer '{}': {}",
                        layer.asset_path, e
                    )
                })?;
            let mut guard = decoder.lock().await;
            let fps = guard.fps().max(1.0);
            let time_secs = (layer.frame.max(0) as f64) / fps;
            let mut decoded = guard.decode_video_frame(time_secs).map_err(|e| {
                format!(
                    "Failed to decode effect layer '{}' at frame {}: {}",
                    layer.asset_path, layer.frame, e
                )
            })?;
            decoded.to_premultiplied();
            Ok::<_, String>((idx, layer, decoded))
        }));
    }

    let mut decoded = Vec::with_capacity(tasks.len());
    for task in tasks {
        let result = task
            .await
            .map_err(|e| format!("Effect layer decode task panicked: {e}"))??;
        decoded.push(result);
    }

    Ok(decoded)
}

/// Decode the same frames consumed by the native presenter directly into
/// retained VideoToolbox/Metal leases. This is deliberately at the presenter
/// boundary (rather than only in the legacy readback renderer) so the runtime
/// flag exercises the path that actually feeds the native surface.
#[cfg(target_os = "macos")]
async fn decode_native_video_layers_metal(
    request: &NativeVideoProjectFrameRequest,
    decode_options: &DecodeFrameOptions,
    cancellation: Option<(Arc<AtomicU64>, u64)>,
) -> Result<
    Option<(Vec<DecodedNativeVideoFrame>, NativeDecodeTimings)>,
    crate::filmstrip_engine::stream_actor::StreamDecodeError,
> {
    if !metal_decode_enabled() || request.layers.is_empty() {
        return Ok(None);
    }

    let is_prefetch = request.mode.as_deref() == Some("prefetch");
    let prefetch_cancel_epoch = if is_prefetch {
        Some(METAL_PREFETCH_CANCEL_EPOCH.load(Ordering::Acquire))
    } else {
        None
    };
    // Hard wall-clock cap for background prefetch decodes so a cold/corrupt
    // long-GOP clip can never hold a decoder lock for 7–15 seconds, while
    // giving multi-layer / transition cold opens enough headroom to finish
    // their initial VideoToolbox GOP seek instead of self-cancelling in a loop.
    let prefetch_budget =
        prefetch_decode_budget(request.layers.len(), request.transition.is_some());

    // Decode all layers in parallel to minimise the critical-path latency.
    // Each layer holds its own decoder mutex (independent VTDecompressionSession),
    // so full parallelism is safe and does not exhaust the IOSurface pool: at
    // 1440p each frame uses ≈5.5 MB of IOSurface memory, and pool_utilisation
    // observations show ≤10% of the 16-frame pool is ever used even at 8 layers
    // (pool_utilisation=0.10 at peak in stacked-8 sessions).
    // With full parallelism the critical path is max(T1..TN); with a cap of 3
    // the path was max(T1,T2,T3)+T4 ≈ 45 ms at 1440p, which exceeds the 40 ms
    // budget for stacked-4+. Fully parallel lets all layers race the same deadline.
    let max_parallel_layers = request.layers.len().max(1);
    let semaphore = Arc::new(tokio::sync::Semaphore::new(max_parallel_layers));
    let request_id = request.request_id.clone();
    let mut tasks = Vec::with_capacity(request.layers.len());

    for (layer_index, layer) in request.layers.iter().cloned().enumerate() {
        let semaphore = Arc::clone(&semaphore);
        let decode_options = *decode_options;
        let cancellation = cancellation.clone();
        let request_id = request_id.clone();
        tasks.push(tauri::async_runtime::spawn(async move {
            let _permit = semaphore.acquire_owned().await.map_err(|error| {
                crate::filmstrip_engine::stream_actor::StreamDecodeError::Actor(format!(
                    "Metal layer decode semaphore closed: {error}"
                ))
            })?;

            // Stagger decoder open for layers beyond the first by one Tokio
            // yield.  When several layers all share the same VideoToolbox
            // codec (e.g. two stacked HEVC clips), opening their
            // VTDecompressionSessions in the same scheduler tick can produce
            // a brief VTB resource-contention spike that causes a single-frame
            // miss on the first frame.  One yield costs ~100 µs and is enough
            // to let VTB assign the first session before the second requests
            // its hardware slot.
            if layer_index > 0 {
                tokio::task::yield_now().await;
            }

            if cancellation.as_ref().is_some_and(|(generation, expected)| {
                generation.load(Ordering::Acquire) != *expected
            }) {
                return Err(crate::filmstrip_engine::stream_actor::StreamDecodeError::Cancelled);
            }

            let stream_id = if layer.layer_id.is_empty() {
                format!("layer-{layer_index}")
            } else {
                layer.layer_id.clone()
            };
            let lock_started = Instant::now();
            let decoder = match get_preview_decoder_for_stream(&layer.video_path, &stream_id).await {
                Ok(d) => d,
                Err(error) => {
                    log::warn!("[NativePreview] Metal decode decoder unavailable: {error}");
                    return Ok(None);
                }
            };
            let mut guard = match decoder.try_lock() {
                Ok(g) => g,
                Err(_) => {
                    // A foreground playback/seek/scrub frame collided with an in-flight
                    // background prefetch on this exact stream: preempt the prefetch
                    // immediately so live playback never stalls behind it.
                    if !is_prefetch {
                        METAL_PREFETCH_CANCEL_EPOCH.fetch_add(1, Ordering::AcqRel);
                    }
                    decoder.lock().await
                }
            };
            let mutex_wait_us = lock_started
                .elapsed()
                .as_micros()
                .min(u64::MAX as u128) as u64;
            let mut color = VideoColorMetadata::default();
            let mut width = 0u32;
            let mut height = 0u32;
            let decode_started = Instant::now();
            let prefetch_deadline = prefetch_cancel_epoch.map(|_| decode_started + prefetch_budget);
            let cancelled = || {
                crate::engine::ENGINE_TELEMETRY.is_session_closing()
                    || cancellation.as_ref().is_some_and(|(generation, expected)| {
                        generation.load(Ordering::Acquire) != *expected
                    })
                    || prefetch_cancel_epoch.is_some_and(|expected| {
                        METAL_PREFETCH_CANCEL_EPOCH.load(Ordering::Acquire) != expected
                    })
                    || prefetch_deadline.is_some_and(|deadline| Instant::now() >= deadline)
            };
            if cancelled() {
                return Err(crate::filmstrip_engine::stream_actor::StreamDecodeError::Cancelled);
            }
            if !guard.metadata().is_hardware_accelerated {
                return Ok(None);
            }
            let _ffmpeg_log_context = guard.enter_ffmpeg_log_context(&stream_id, &request_id);
            let attempt = crate::engine::ENGINE_TELEMETRY.begin_metal_decode_attempt_tagged("parallel_video_layers");
            let shared = match guard.decode_frame_metal_macos(
                layer.time_secs,
                decode_options,
                cancelled,
                &mut color,
                &mut width,
                &mut height,
            ) {
                Ok(Some(shared)) => shared,
                Ok(None) => {
                    attempt.fail(
                        crate::native_core::performance::MetalDecodeFailureReason::NoMetalFrame,
                    );
                    return Ok(None);
                }
                Err(error) if error.contains("cancelled") => {
                    attempt.cancelled();
                    return Err(
                        crate::filmstrip_engine::stream_actor::StreamDecodeError::Cancelled,
                    );
                }
                Err(error) => {
                    if cancelled() {
                        attempt.cancelled();
                        return Err(
                            crate::filmstrip_engine::stream_actor::StreamDecodeError::Cancelled,
                        );
                    }
                    attempt.fail(
                        crate::native_core::performance::MetalDecodeFailureReason::DecodeError,
                    );
                    log::warn!("[NativePreview] Metal decode failed: {error}");
                    return Ok(None);
                }
            };

            let fourcc = shared.pixel_format_fourcc();
            if !metal_zero_copy_fourcc_verified(&fourcc) {
                let stream_metadata = guard.metadata().clone();
                crate::engine::ENGINE_TELEMETRY.record_stream_telemetry(
                    if layer.layer_id.is_empty() {
                        format!("layer-{layer_index}")
                    } else {
                        layer.layer_id.clone()
                    },
                    stream_metadata.codec_name,
                    stream_metadata.codec_profile,
                    stream_metadata.pixel_format,
                    stream_metadata.color.range,
                    Some(fourcc.clone()),
                );
                crate::engine::ENGINE_TELEMETRY.record_stream_decode_decision(
                    if layer.layer_id.is_empty() {
                        format!("layer-{layer_index}")
                    } else {
                        layer.layer_id.clone()
                    },
                    FrameTransferPath::CpuNv12,
                    Some("capability-unverified"),
                );
                crate::engine::ENGINE_TELEMETRY.record_cpu_nv12_bit_depth_reduced();
                attempt.fail(
                    crate::native_core::performance::MetalDecodeFailureReason::CapabilityUnverified,
                );
                log::info!(
                    "[NativePreview] Metal zero-copy capability is unverified for {}; using CPU fallback",
                    fourcc
                );
                return Ok(None);
            }

            attempt.succeed();
            let decode_us = decode_started
                .elapsed()
                .as_micros()
                .min(u32::MAX as u128) as u32;
            let stream_metadata = guard.metadata().clone();
            let stream_color = stream_metadata.color.clone();
            crate::engine::ENGINE_TELEMETRY.record_stream_telemetry(
                if layer.layer_id.is_empty() {
                    format!("layer-{layer_index}")
                } else {
                    layer.layer_id.clone()
                },
                stream_metadata.codec_name.clone(),
                stream_metadata.codec_profile.clone(),
                stream_metadata.pixel_format.clone(),
                stream_color.range.clone(),
                Some(shared.pixel_format_fourcc()),
            );
            crate::engine::ENGINE_TELEMETRY.record_stream_decode_decision(
                if layer.layer_id.is_empty() {
                    format!("layer-{layer_index}")
                } else {
                    layer.layer_id.clone()
                },
                metal_transfer_path_for_fourcc(&fourcc),
                None,
            );

            Ok(Some((
                layer_index,
                (
                    DecodedFrame::Metal(Arc::new(shared)),
                    width,
                    height,
                    merge_color_metadata(color, &stream_color),
                    0,
                ),
                decode_us,
                mutex_wait_us,
                stream_metadata,
            )))
        }));
    }

    let mut layer_results = Vec::with_capacity(tasks.len());
    for task_result in futures_util::future::join_all(tasks).await {
        let result = task_result.map_err(|error| {
            crate::filmstrip_engine::stream_actor::StreamDecodeError::Actor(format!(
                "Metal layer decode task failed: {error}"
            ))
        })??;
        let Some(result) = result else {
            return Ok(None);
        };
        layer_results.push(result);
    }
    layer_results.sort_by_key(|(layer_index, ..)| *layer_index);

    let mut decoded = Vec::with_capacity(layer_results.len());
    let mut max_decode_us = 0u32;
    let mut total_mutex_wait_us = 0u64;
    let mut primary_container = None;
    let mut primary_source = None;
    let layer_count = layer_results.len();
    let decode_sum_us = layer_results
        .iter()
        .map(|(_, _, decode_us, _, _)| u64::from(*decode_us))
        .sum::<u64>();
    let decode_critical_path_us = layer_results
        .iter()
        .map(|(_, _, decode_us, _, _)| u64::from(*decode_us))
        .max()
        .unwrap_or(0);
    crate::engine::ENGINE_TELEMETRY.record_multilayer_decode(
        layer_count,
        decode_sum_us,
        decode_critical_path_us,
    );
    for (_, frame, decode_us, mutex_wait_us, stream_metadata) in layer_results {
        max_decode_us = max_decode_us.max(decode_us);
        total_mutex_wait_us = total_mutex_wait_us.saturating_add(mutex_wait_us);
        if primary_container.is_none() {
            primary_container = Some(stream_metadata.container_format.clone());
            primary_source = Some(stream_metadata);
        }
        decoded.push(frame);
    }

    let source = primary_source;
    Ok(Some((
        decoded,
        NativeDecodeTimings {
            decode_time_us: max_decode_us,
            decoder_mutex_wait_us: total_mutex_wait_us,
            actor_wait_us: Some(0),
            demux_wait_us: Some(0),
            container_format: primary_container,
            is_hardware_accelerated: Some(true),
            source_width: source.as_ref().map(|metadata| metadata.width),
            source_height: source.as_ref().map(|metadata| metadata.height),
            source_bits_per_raw_sample: source
                .as_ref()
                .map(|metadata| metadata.bits_per_raw_sample),
            source_frame_rate_milli: source
                .as_ref()
                .and_then(|metadata| metadata.average_frame_rate_milli()),
            codec_name: source.as_ref().map(|metadata| metadata.codec_name.clone()),
            codec_profile: source
                .as_ref()
                .map(|metadata| metadata.codec_profile.clone()),
            pixel_format: source
                .as_ref()
                .map(|metadata| metadata.pixel_format.clone()),
            hw_device_type: Some("videotoolbox".to_string()),
            ..NativeDecodeTimings::default()
        },
    )))
}

async fn decode_native_video_layers(
    request: &NativeVideoProjectFrameRequest,
    cancellation: Option<(Arc<AtomicU64>, u64)>,
    lifecycle_context: RenderLifecycleContext,
) -> Result<
    (
        Vec<DecodedNativeVideoFrame>,
        NativeDecodeTimings,
        RenderLifecycleContext,
    ),
    crate::filmstrip_engine::stream_actor::StreamDecodeError,
> {
    if request.layers.is_empty() {
        return Ok((
            Vec::new(),
            NativeDecodeTimings::default(),
            lifecycle_context,
        ));
    }
    let _decode_span = crate::dspan!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Decode,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        0,
        "rust.decode_native_video_layers"
    );

    let decode_options = DecodeFrameOptions {
        allow_keyframe_approx: request.allow_keyframe_approx.unwrap_or(false)
            || request.is_scrubbing.unwrap_or(false)
            || request.mode.as_deref() == Some("scrub"),
        quality: request.quality,
        is_playback: matches!(request.mode.as_deref(), Some("playback" | "prefetch")),
        skip_hw_download: false,
        target_dimensions: None,
    };

    #[cfg(target_os = "macos")]
    if let Some((decoded, timings)) =
        decode_native_video_layers_metal(request, &decode_options, cancellation.clone()).await?
    {
        return Ok((decoded, timings, lifecycle_context));
    }

    // P0 visible seek/scrub work must preempt any same-source P2/P3 filmstrip
    // extraction before it acquires its own preview decoder. The decoder pools
    // are isolated, but releasing thumbnail serialization/IPC work keeps the
    // WebView response path responsive under rapid scrubbing.
    if is_preview_preemptive_request(request.is_scrubbing, request.mode.as_deref()) {
        let preempted = request
            .layers
            .iter()
            .map(|layer| {
                crate::commands::filmstrip::in_flight::preempt_filmstrip_for_preview(
                    &layer.video_path,
                )
            })
            .sum::<u64>();
        crate::filmstrip_engine::metrics::METRICS
            .source
            .preemptions
            .fetch_add(preempted, std::sync::atomic::Ordering::Relaxed);
    }

    let is_prefetch = request.mode.as_deref() == Some("prefetch");
    let generation = cancellation
        .as_ref()
        .map(|(_, g)| *g)
        .or(request.generation)
        .unwrap_or(0);

    if request.layers.len() == 1 {
        let layer = &request.layers[0];
        let stream_id = if !layer.layer_id.is_empty() {
            &layer.layer_id
        } else {
            ""
        };
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Decode,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "rust.decode_native_video_layers.actor_get.start",
            target_ms = (layer.time_secs * 1000.0) as u64
        );
        let actor = {
            let _actor_span = crate::dspan!(
                crate::diagnostics::dev_log_categories::DevLogCategory::Decode,
                crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                0,
                "rust.decode_native_video_layers.actor_get"
            );
            crate::filmstrip_engine::stream_actor::get_preview_decoder_actor_for_stream(
                &layer.video_path,
                stream_id,
            )
            .await
            .map_err(crate::filmstrip_engine::stream_actor::StreamDecodeError::Actor)?
        };
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Decode,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "rust.decode_native_video_layers.actor_decode.start",
            target_ms = (layer.time_secs * 1000.0) as u64
        );
        let actor_frame = {
            let _dec_span = crate::dspan!(
                crate::diagnostics::dev_log_categories::DevLogCategory::Decode,
                crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                0,
                "rust.decode_native_video_layers.actor_decode"
            );
            if request.mode.as_deref() == Some("playback") {
                actor
                    .decode_playback_frame(layer.time_secs, decode_options, generation)
                    .await?
            } else {
                actor
                    .decode_frame(layer.time_secs, decode_options, is_prefetch, generation)
                    .await?
            }
        };
        let decode_us = actor_frame.decode_us;
        let mutex_wait_us = actor_frame.decoder_mutex_wait_us;
        let actor_wait_us = actor_frame.actor_wait_us;
        let channel_enqueue_us = actor_frame.channel_enqueue_us;
        let actor_queue_wait_us = actor_frame.actor_queue_wait_us;
        let demux_us = actor_frame.demux_us;
        let container_format = actor_frame.container_format.clone();
        let is_hw = actor_frame.is_hardware_accelerated;
        let decoder_seek_count = actor_frame.decoder_seek_count;
        let decoder_seek_time_us = actor_frame.decoder_seek_time_us;
        let decoder_frames_decoded = actor_frame.decoder_frames_decoded;
        let hardware_frame_download_us = actor_frame.hardware_frame_download_us;
        let hardware_frames_downloaded = actor_frame.hardware_frames_downloaded;
        let scale_colorspace_us = actor_frame.scale_colorspace_us;
        let source = actor_frame.source_metadata.clone();
        let actor_served_from = actor_frame.served_from;
        let hw_device_type = actor_frame.hw_device_type.clone();
        crate::engine::ENGINE_TELEMETRY.record_stream_telemetry(
            if layer.layer_id.is_empty() {
                "layer-0"
            } else {
                layer.layer_id.as_str()
            },
            source.codec_name.clone(),
            source.codec_profile.clone(),
            source.pixel_format.clone(),
            source.color.range.clone(),
            None,
        );
        crate::engine::ENGINE_TELEMETRY.record_stream_adapter_facts(
            if layer.layer_id.is_empty() {
                "layer-0"
            } else {
                layer.layer_id.as_str()
            },
            source.default_device_retry,
            source.decode_adapter_vendor_id,
            source.decode_adapter_device_id,
        );
        let decoded = actor_frame.into_native_video_frame();
        crate::engine::ENGINE_TELEMETRY.record_stream_decode_decision(
            if layer.layer_id.is_empty() {
                "layer-0"
            } else {
                layer.layer_id.as_str()
            },
            decoded.0.transfer_path(),
            None,
        );
        return Ok((
            vec![decoded],
            NativeDecodeTimings {
                decode_time_us: decode_us,
                decoder_mutex_wait_us: mutex_wait_us,
                actor_wait_us: Some(actor_wait_us),
                channel_enqueue_us: Some(channel_enqueue_us),
                actor_queue_wait_us: Some(actor_queue_wait_us),
                demux_wait_us: Some(u64::from(demux_us)),
                container_format: Some(container_format),
                is_hardware_accelerated: Some(is_hw),
                decoder_seek_count: Some(decoder_seek_count),
                seek_time_us: Some(decoder_seek_time_us),
                decoder_frames_decoded: Some(decoder_frames_decoded),
                hardware_frame_download_us,
                scale_colorspace_us: Some(scale_colorspace_us),
                source_width: Some(source.width),
                source_height: Some(source.height),
                source_bits_per_raw_sample: Some(source.bits_per_raw_sample),
                source_frame_rate_milli: source.average_frame_rate_milli(),
                codec_name: Some(source.codec_name),
                codec_profile: Some(source.codec_profile),
                pixel_format: Some(source.pixel_format),
                hardware_frames_downloaded: Some(hardware_frames_downloaded),
                served_from: Some(actor_served_from),
                hw_device_type,
            },
            lifecycle_context,
        ));
    }

    // Professional NLE concurrent multi-stream decoding:
    // Each distinct layer is assigned an isolated stream decoder reader so stacked clips
    // decode independently in parallel without GOP thrashing.
    // Layers sharing the exact same video file and timestamp (such as synthesized
    // :subject-cutout foreground layers) share the decoded NV12 planes without leasing
    // a second FFmpeg decoder.
    let mut unique_tasks = Vec::new();
    let mut layer_to_unique_idx = Vec::with_capacity(request.layers.len());

    for (layer_idx, layer) in request.layers.iter().enumerate() {
        let duplicate_of = request.layers[..layer_idx].iter().position(|prev| {
            prev.video_path == layer.video_path && (prev.time_secs - layer.time_secs).abs() < 0.0001
        });

        if let Some(prev_idx) = duplicate_of {
            let unique_idx = layer_to_unique_idx[prev_idx];
            layer_to_unique_idx.push(unique_idx);
        } else {
            let unique_idx = unique_tasks.len();
            layer_to_unique_idx.push(unique_idx);

            let video_path = layer.video_path.clone();
            let layer_id = layer.layer_id.clone();
            let time_secs = layer.time_secs;

            let is_playback = request.mode.as_deref() == Some("playback");
            let is_prefetch = request.mode.as_deref() == Some("prefetch");
            unique_tasks.push(tauri::async_runtime::spawn(async move {
                let stream_id = if !layer_id.is_empty() {
                    layer_id.as_str()
                } else {
                    ""
                };
                let actor =
                    crate::filmstrip_engine::stream_actor::get_preview_decoder_actor_for_stream(
                        &video_path,
                        stream_id,
                    )
                    .await
                    .map_err(crate::filmstrip_engine::stream_actor::StreamDecodeError::Actor)?;
                let actor_frame = if is_playback {
                    actor
                        .decode_playback_frame(time_secs, decode_options, generation)
                        .await?
                } else if is_prefetch {
                    actor
                        .decode_prefetch_frame(time_secs, decode_options, generation)
                        .await?
                } else {
                    actor
                        .decode_frame(time_secs, decode_options, false, generation)
                        .await?
                };
                let decode_us = actor_frame.decode_us;
                let mutex_wait_us = actor_frame.decoder_mutex_wait_us;
                let actor_wait_us = actor_frame.actor_wait_us;
                let channel_enqueue_us = actor_frame.channel_enqueue_us;
                let actor_queue_wait_us = actor_frame.actor_queue_wait_us;
                let demux_us = actor_frame.demux_us;
                let container_format = actor_frame.container_format.clone();
                let is_hw = actor_frame.is_hardware_accelerated;
                let source = actor_frame.source_metadata.clone();
                crate::engine::ENGINE_TELEMETRY.record_stream_telemetry(
                    if layer_id.is_empty() {
                        format!("layer-{unique_idx}")
                    } else {
                        layer_id.clone()
                    },
                    source.codec_name,
                    source.codec_profile,
                    source.pixel_format,
                    source.color.range,
                    None,
                );
                crate::engine::ENGINE_TELEMETRY.record_stream_adapter_facts(
                    if layer_id.is_empty() {
                        format!("layer-{unique_idx}")
                    } else {
                        layer_id.clone()
                    },
                    source.default_device_retry,
                    source.decode_adapter_vendor_id,
                    source.decode_adapter_device_id,
                );
                let decoded = actor_frame.into_native_video_frame();
                crate::engine::ENGINE_TELEMETRY.record_stream_decode_decision(
                    if layer_id.is_empty() {
                        format!("layer-{unique_idx}")
                    } else {
                        layer_id.clone()
                    },
                    decoded.0.transfer_path(),
                    None,
                );
                Ok::<_, crate::filmstrip_engine::stream_actor::StreamDecodeError>((
                    decoded,
                    decode_us,
                    mutex_wait_us,
                    actor_wait_us,
                    channel_enqueue_us,
                    actor_queue_wait_us,
                    demux_us,
                    container_format,
                    is_hw,
                    layer_id,
                ))
            }));
        }
    }

    let mut unique_results = Vec::with_capacity(unique_tasks.len());
    let mut max_decode_us = 0u32;
    let mut total_mutex_wait_us = 0u64;
    let mut max_actor_wait_us = 0u64;
    let mut max_channel_enqueue_us = 0u64;
    let mut max_actor_queue_wait_us = 0u64;
    let mut max_demux_us = 0u64;
    let mut primary_container = None;
    let mut all_hw = true;

    for task in unique_tasks {
        let res = task.await.map_err(|e| {
            crate::filmstrip_engine::stream_actor::StreamDecodeError::Actor(format!(
                "Decode worker task failed: {e}"
            ))
        })??;
        max_decode_us = max_decode_us.max(res.1);
        total_mutex_wait_us = total_mutex_wait_us.saturating_add(res.2);
        max_actor_wait_us = max_actor_wait_us.max(res.3);
        max_channel_enqueue_us = max_channel_enqueue_us.max(res.4);
        max_actor_queue_wait_us = max_actor_queue_wait_us.max(res.5);
        max_demux_us = max_demux_us.max(u64::from(res.6));
        if primary_container.is_none() && !res.7.is_empty() {
            primary_container = Some(res.7.clone());
        }
        if !res.8 {
            all_hw = false;
        }
        unique_results.push(res);
    }

    let mut decoded_frames = Vec::with_capacity(request.layers.len());
    for &unique_idx in &layer_to_unique_idx {
        let (ref frame, ..) = unique_results[unique_idx];
        decoded_frames.push(frame.clone());
    }

    Ok((
        decoded_frames,
        NativeDecodeTimings {
            decode_time_us: max_decode_us,
            decoder_mutex_wait_us: total_mutex_wait_us,
            actor_wait_us: Some(max_actor_wait_us),
            channel_enqueue_us: Some(max_channel_enqueue_us),
            actor_queue_wait_us: Some(max_actor_queue_wait_us),
            demux_wait_us: Some(max_demux_us),
            container_format: primary_container,
            is_hardware_accelerated: Some(all_hw),
            // Multi-layer aggregation currently records the critical-path
            // maximum. Per-stream decode activity is intentionally omitted
            // until the report can represent one row per source.
            ..NativeDecodeTimings::default()
        },
        lifecycle_context,
    ))
}

/// Both a continuous scrub and a paused exact seek are user-visible P0 work.
/// A `seek` request may originate from the timeline click/keyboard path, where
/// there is no `is_scrubbing` flag even though it must not wait behind a
/// visible filmstrip batch for the same source.
fn is_preview_preemptive_request(is_scrubbing: Option<bool>, mode: Option<&str>) -> bool {
    is_scrubbing.unwrap_or(false) || matches!(mode, Some("scrub" | "seek"))
}

fn is_interactive_scrub_request(is_scrubbing: Option<bool>, mode: Option<&str>) -> bool {
    is_scrubbing.unwrap_or(false) || mode == Some("scrub")
}

/// Returns whether an audio-clock lateness result is actionable for this
/// presentation request.
///
/// Interactive scrub targets are visual navigation work, not playback ticks.
/// They may carry `mode = "playback"` while the pointer is down, and the
/// audio clock can be stale or intentionally stopped during that interaction.
/// Applying the playback lateness fence to them discards the only frame that
/// could make forward scrubbing visible. Continuous playback remains subject
/// to the severe-drift re-anchor policy, and settled non-scrub seeks retain the
/// existing lateness behavior.
fn should_drop_frame_for_audio_lateness(
    late_for_audio: bool,
    frame_age_ticks: i64,
    is_playback: bool,
    is_scrubbing: Option<bool>,
    mode: Option<&str>,
    has_video_layers: bool,
) -> bool {
    let is_interactive_scrub = is_interactive_scrub_request(is_scrubbing, mode);
    let is_severely_late_for_audio =
        is_playback && !is_interactive_scrub && has_video_layers && frame_age_ticks > 120_000;
    let should_drop_non_interactive_lateness =
        late_for_audio && !is_interactive_scrub && has_video_layers && !is_playback;

    should_drop_non_interactive_lateness || is_severely_late_for_audio
}

/// Interactive seeks are latest-frame work. Starting a forward-only lookahead
/// worker for every pointer update makes forward scrubbing compete with the
/// visible request, only to cancel that worker at the next generation.
///
/// A settled paused frame has neither the interactive flag nor an explicit
/// seek/scrub mode, so it may still prime the next playback start. Continuous
/// playback continues to own its bounded forward lookahead window.
fn should_schedule_lookahead_predecode(is_scrubbing: Option<bool>, mode: Option<&str>) -> bool {
    !is_scrubbing.unwrap_or(false) && !matches!(mode, Some("prefetch" | "scrub" | "seek"))
}

/// Text-only prefetches may warm the SDF cache without competing with a video
/// decode. A video lookahead request must never rasterize text while holding
/// the native preview session lock: the visible presenter needs that same lock
/// to import/composite the next frame, so doing both in the speculative worker
/// turns a cache warmup into a presentation stall.
fn should_warm_native_text_during_prefetch(is_prefetch: bool, has_video_layers: bool) -> bool {
    is_prefetch && !has_video_layers
}

/// Decode a frame into the bounded native playback queue without presenting
/// it. The following presentation command can then reuse the decoded planes
/// and spend its critical path only on GPU conversion/compositing/surface
/// submission.
#[tauri::command]
pub async fn queue_native_frame(
    app: tauri::AppHandle,
    request: FrameRequest,
) -> Result<(), String> {
    if crate::engine::ENGINE_TELEMETRY.is_session_closing() {
        return Ok(());
    }
    let command_started = Instant::now();
    request.validate().map_err(|error| error.to_string())?;
    let key = request
        .decode_cache_key()
        .map_err(|error| error.to_string())?;
    let legacy_request = to_video_project_request(&request)?;
    validate_video_project_request(&legacy_request)?;

    let queue = app
        .try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>()
        .ok_or_else(|| "Native preview frame queue is not initialized".to_string())?
        .inner()
        .clone();
    // Prefetch work is deliberately outside the visible generation fence. Its
    // cache key still contains the project revision and exact frame, so stale
    // work can never be presented as a different frame, while allowing a
    // look-ahead decode started at play time to survive subsequent clock ticks.
    let is_prefetch = request.mode.as_deref() == Some("prefetch");
    let generation = request.generation.unwrap_or(0);
    let cancellation_generation;
    let lifecycle_epoch;
    let scheduler_wait_started = Instant::now();
    let scheduler_wait_us;
    {
        let mut queue_state = queue.lock().await;
        scheduler_wait_us = scheduler_wait_started.elapsed().as_micros() as u64;
        if !is_prefetch {
            queue_state.observe_generation(generation);
            if !queue_state.is_generation_current(generation) {
                return Ok(());
            }
        }
        if !queue_state.begin(&key, Some(request.frame_time.frame_index)) {
            return Ok(());
        }
        lifecycle_epoch = queue_state.lifecycle_epoch();
        cancellation_generation = queue_state.latest_generation.clone();
    }

    struct PendingKeyGuard {
        queue: Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>,
        key: Option<String>,
    }

    impl Drop for PendingKeyGuard {
        fn drop(&mut self) {
            if let Some(key) = self.key.take() {
                let queue = self.queue.clone();
                tauri::async_runtime::spawn(async move {
                    queue.lock().await.fail(&key);
                });
            }
        }
    }

    let mut pending_guard = PendingKeyGuard {
        queue: queue.clone(),
        key: Some(key.clone()),
    };

    let cancellation = Some((cancellation_generation, generation));
    if should_warm_native_text_during_prefetch(is_prefetch, !legacy_request.layers.is_empty())
        && !legacy_request.text_layers.is_empty()
    {
        // Text-only prefetches can safely warm the SDF cache. Video lookahead
        // intentionally skips this work so a speculative rasterization cannot
        // hold the session mutex across a visible frame's deadline.
        if let Some(preview_state) =
            app.try_state::<Arc<tokio::sync::Mutex<NativePreviewSession>>>()
        {
            crate::engine::ENGINE_TELEMETRY.record_text_prefetch_rasterized_under_preview_lock();
            let mut session = preview_state.lock().await;
            for text_layer in &legacy_request.text_layers {
                session.get_or_render_text_layer(text_layer)?;
            }
        }
    }
    match decode_native_video_layers(
        &legacy_request,
        cancellation,
        RenderLifecycleContext::empty(),
    )
    .await
    {
        Ok((decoded_frames, decode_timings, lifecycle_context)) => {
            let decoded_transfer_path = decoded_frame_transfer_path(&decoded_frames);
            // Start this clock as soon as decoding is complete, before taking
            // the queue lock. A contended producer lock should be visible as
            // part of the time the decoded result is unavailable to present.
            let ready_at = Instant::now();
            let mut queue_state = queue.lock().await;
            if is_prefetch || queue_state.is_generation_current(generation) {
                pending_guard.key = None;
                let _ = queue_state.complete(
                    key,
                    QueuedNativeFrame {
                        frame_index: request.frame_time.frame_index,
                        decoded_frames,
                        decode_timings: decode_timings.clone(),
                        queued_at: command_started,
                        ready_at,
                        scheduler_wait_us,
                        lifecycle_context,
                    },
                    lifecycle_epoch,
                );

                if let Some(service) = app.try_state::<tokio::sync::Mutex<NativeFrameService>>() {
                    if let Ok(mut service) = service.try_lock() {
                        let total_time_us =
                            command_started.elapsed().as_micros().min(u32::MAX as u128) as u32;
                        let measured_stages = scheduler_wait_us
                            + decode_timings
                                .actor_wait_us
                                .unwrap_or_else(|| u64::from(decode_timings.decode_time_us));
                        let unaccounted_us =
                            u64::from(total_time_us).saturating_sub(measured_stages);
                        let stage_overlap_us =
                            measured_stages.saturating_sub(u64::from(total_time_us));
                        service.record_sample(PerformanceSample {
                            request_id: request.request_id.clone(),
                            frame_index: request.frame_time.frame_index,
                            decode_time_us: decode_timings.decode_time_us,
                            compose_time_us: 0,
                            readback_time_us: 0,
                            total_time_us,
                            bytes_transferred: 0,
                            cache_hit: false,
                            generation: request.generation,
                            mode: Some(PreviewMode::PlaybackLookahead),
                            quality: Some(format!("{:?}", request.quality)),
                            strategy: Some("LOOKAHEAD_PREFETCH".to_string()),
                            // Keep the scheduling strategy separate from the
                            // actual pixel provenance. `lookahead-queue` is
                            // not a transfer path and must not overwrite it.
                            transfer_path: Some(decoded_transfer_path.as_str().to_string()),
                            cancelled: false,
                            stale: false,
                            dropped: false,
                            drop_reason: None,
                            disposition: Some(
                                crate::native_core::performance::FrameDisposition::Presented,
                            ),
                            seek_time_us: decode_timings.seek_time_us.unwrap_or(0),
                            conversion_time_us: 0,
                            upload_time_us: 0,
                            present_time_us: 0,
                            decode_us: Some(u64::from(decode_timings.decode_time_us)),
                            conversion_upload_us: None,
                            compose_us: None,
                            readback_us: None,
                            map_wait_us: None,
                            timestamp_query_available: None,
                            present_us: None,
                            scheduler_wait_us: Some(scheduler_wait_us),
                            lookahead_wait_us: None,
                            cold_start_init_us: None,
                            queue_residency_us: None,
                            ipc_wait_us: None,
                            decoder_mutex_wait_us: Some(decode_timings.decoder_mutex_wait_us),
                            actor_wait_us: decode_timings.actor_wait_us,
                            channel_enqueue_us: decode_timings.channel_enqueue_us,
                            actor_queue_wait_us: decode_timings.actor_queue_wait_us,
                            gpu_queue_wait_us: None,
                            surface_acquire_us: None,
                            submit_present_us: None,
                            capability_policy: None,
                            capability_probe_us: None,
                            demux_wait_us: decode_timings.demux_wait_us,
                            container_format: decode_timings.container_format.clone(),
                            is_hardware_accelerated: decode_timings.is_hardware_accelerated,
                            decoder_seek_count: decode_timings.decoder_seek_count,
                            decoder_frames_decoded: decode_timings.decoder_frames_decoded,
                            hardware_frame_download_us: decode_timings.hardware_frame_download_us,
                            scale_colorspace_us: decode_timings.scale_colorspace_us,
                            source_width: decode_timings.source_width,
                            source_height: decode_timings.source_height,
                            source_bits_per_raw_sample: decode_timings.source_bits_per_raw_sample,
                            source_frame_rate_milli: decode_timings.source_frame_rate_milli,
                            unaccounted_us: Some(unaccounted_us),
                            codec_name: decode_timings.codec_name.clone(),
                            hardware_frames_downloaded: decode_timings.hardware_frames_downloaded,
                            stage_overlap_us: Some(stage_overlap_us),
                            served_from: decode_timings.served_from.or(Some(
                                crate::native_core::performance::ServedFrom::DecodedInRequest,
                            )),
                            hw_device_type: decode_timings.hw_device_type.clone(),
                            cache_lock_wait_us: None,
                            cache_insert_us: None,
                            dxgi_latched_off: None,
                            dxgi_latch_reason: None,
                            dxgi_latch_context: None,
                            // Carry the scheduler's lookahead decision onto this
                            // sample so fleet analysis can correlate effective
                            // horizon depth with actor_wait and queue_residency.
                            lookahead_horizon_frames: request.lookahead_horizon_frames,
                            lookahead_clamp_reason: request.lookahead_clamp_reason.clone(),
                        });
                    }
                }
            } else {
                pending_guard.key = None;
                queue_state.fail(&key);
            }
            Ok(())
        }
        Err(error) => {
            pending_guard.key = None;
            queue.lock().await.fail(&key);
            Err(error.to_string())
        }
    }
}

struct LookaheadWorkerState {
    handle: tauri::async_runtime::JoinHandle<()>,
    generation: u64,
    /// Identity of the decode topology this worker was created for. Source
    /// timestamps are intentionally excluded: they advance on every playback
    /// tick and must not cause the worker to restart. Stream identity and the
    /// project revision are included so a clip entering/leaving the active
    /// scene cannot leave stale lookahead work decoding the old topology.
    content_key: u64,
    project_revision: String,
    end_frame: Arc<std::sync::atomic::AtomicU64>,
    finished: Arc<std::sync::atomic::AtomicBool>,
    lag_started_at_ms: Arc<std::sync::atomic::AtomicU64>,
}

const LOOKAHEAD_RESYNC_BEHIND_HYSTERESIS_FRAMES: u64 = 3;
const LOOKAHEAD_RESYNC_SUSTAINED_MS: u64 = 250;
const LOOKAHEAD_RESYNC_COOLDOWN_MS: u64 = 1_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LookaheadWorkerAction {
    Start { reason: &'static str },
    Keep { reason: &'static str },
    Abort { reason: &'static str },
}

#[derive(Debug, Clone, Copy)]
struct LookaheadWorkerDecisionInput {
    active: bool,
    same_generation: bool,
    same_content: bool,
    project_revision_changed: bool,
    current_frame: u64,
    end_frame: u64,
    lag_for_ms: u64,
    ms_since_last_resync: Option<u64>,
}

/// Decide whether a lookahead trigger should reuse, replace, or start a worker.
///
/// A worker that is still decoding the same stream must survive a transient
/// zero-frame horizon. Cancelling it at that boundary turns decoder latency
/// into a feedback loop: the only work that can refill the queue is repeatedly
/// discarded before it can complete. A deliberate resync is reserved for a
/// worker that has remained materially behind the playhead.
fn decide_lookahead_worker_action(input: LookaheadWorkerDecisionInput) -> LookaheadWorkerAction {
    let frames_behind = input.current_frame.saturating_sub(input.end_frame);
    let cooldown_ready = input
        .ms_since_last_resync
        .map(|elapsed| elapsed >= LOOKAHEAD_RESYNC_COOLDOWN_MS)
        .unwrap_or(true);

    if !input.active {
        return if frames_behind > LOOKAHEAD_RESYNC_BEHIND_HYSTERESIS_FRAMES
            && input.lag_for_ms >= LOOKAHEAD_RESYNC_SUSTAINED_MS
            && cooldown_ready
        {
            LookaheadWorkerAction::Start {
                reason: "resync_behind",
            }
        } else {
            LookaheadWorkerAction::Start { reason: "none" }
        };
    }

    if input.project_revision_changed {
        return LookaheadWorkerAction::Abort {
            reason: "project_edit",
        };
    }
    if !input.same_content {
        return LookaheadWorkerAction::Abort {
            reason: "clip_boundary",
        };
    }
    if !input.same_generation {
        return LookaheadWorkerAction::Abort {
            reason: "generation",
        };
    }
    // Note: intentionally do NOT abort an active forward-decoding worker on a
    // quality tier change.  Aborting mid-GOP cancels in-flight Metal decodes
    // and forces the next decode to re-seek to the previous keyframe (causing
    // 1.6s+ stalls in long-GOP and stacked-layer playback).  Let the active
    // worker finish its current small horizon; the next `Start` uses the new
    // `quality_override`.

    let frames_ahead = input.end_frame.saturating_sub(input.current_frame);
    if frames_ahead >= 1 {
        return LookaheadWorkerAction::Keep { reason: "covered" };
    }

    if frames_behind > LOOKAHEAD_RESYNC_BEHIND_HYSTERESIS_FRAMES {
        // An active worker is still attached to the decoder's forward cursor.
        // Let it finish; aborting here dirties the reference chain and turns a
        // catch-up decision into a backward GOP recovery on the next worker.
        return if input.lag_for_ms >= LOOKAHEAD_RESYNC_SUSTAINED_MS {
            LookaheadWorkerAction::Keep {
                reason: "resync_deferred",
            }
        } else {
            LookaheadWorkerAction::Keep {
                reason: "starvation",
            }
        };
    }

    // The worker is still the only producer capable of making forward
    // progress. Its temporary lack of lookahead is starvation, not a seek.
    // Keep it alive and let the next trigger observe its updated horizon.
    LookaheadWorkerAction::Keep {
        reason: "starvation",
    }
}

static LOOKAHEAD_WORKER: std::sync::Mutex<Option<LookaheadWorkerState>> =
    std::sync::Mutex::new(None);
static LOOKAHEAD_DECISION_TRACE_SAMPLE: AtomicU64 = AtomicU64::new(0);
const NO_PLAYBACK_FRAME: u64 = u64::MAX;
static LAST_PLAYBACK_PRESENTED_FRAME: AtomicU64 = AtomicU64::new(NO_PLAYBACK_FRAME);
static LAST_PLAYBACK_PRESENTED_AT_MS: AtomicU64 = AtomicU64::new(0);
static LAST_LOOKAHEAD_DECODED_FRAME: AtomicU64 = AtomicU64::new(NO_PLAYBACK_FRAME);
static LAST_LOOKAHEAD_DECODED_AT_MS: AtomicU64 = AtomicU64::new(0);
static LAST_LOOKAHEAD_RESYNC_AT_MS: AtomicU64 = AtomicU64::new(0);
static PENDING_LOOKAHEAD_RESYNC_AT_MS: AtomicU64 = AtomicU64::new(0);

fn lookahead_frame_distances(current_frame: u64, target_end_frame: u64) -> (u64, u64) {
    (
        target_end_frame.saturating_sub(current_frame),
        current_frame.saturating_sub(target_end_frame),
    )
}

/// Record the visible continuous-playback presentation boundary used by the
/// scheduler diagnostics. This is deliberately separate from paused seek
/// presentation so a paused frame cannot make a starving playback worker look
/// healthy.
pub(crate) fn record_playback_presentation(app: &tauri::AppHandle, frame_index: u64) {
    let now_ms = crate::native_core::performance::now_ms();
    LAST_PLAYBACK_PRESENTED_FRAME.store(frame_index, Ordering::Release);
    LAST_PLAYBACK_PRESENTED_AT_MS.store(now_ms, Ordering::Release);

    let pending_resync_at_ms = PENDING_LOOKAHEAD_RESYNC_AT_MS.swap(0, Ordering::AcqRel);
    if pending_resync_at_ms > 0 {
        let _ = app.emit(
            "clypra://native-diagnostic",
            serde_json::json!({
                "marker": "sched.resync-recovered",
                "frameIndex": frame_index,
                "recoveryMs": now_ms.saturating_sub(pending_resync_at_ms),
                "phaseId": crate::commands::perf_driver::active_phase_id(),
            }),
        );
    }
}

fn trace_lookahead_scheduler_decision(
    app: &tauri::AppHandle,
    action: LookaheadWorkerAction,
    current_audio_frame: u64,
    current_audio_secs: f64,
    target_end_frame: u64,
    fps: f64,
    generation: u64,
    lag_for_ms: u64,
) {
    let sample = LOOKAHEAD_DECISION_TRACE_SAMPLE.fetch_add(1, Ordering::Relaxed);
    let should_emit = matches!(
        action,
        LookaheadWorkerAction::Abort { .. }
            | LookaheadWorkerAction::Start {
                reason: "resync_behind"
            }
            | LookaheadWorkerAction::Keep {
                reason: "resync_deferred"
            }
    ) || sample.is_multiple_of(10);
    if !should_emit {
        return;
    }

    let (action_name, reason) = match action {
        LookaheadWorkerAction::Start { reason } => ("start", reason),
        LookaheadWorkerAction::Keep { reason } => ("keep", reason),
        LookaheadWorkerAction::Abort { reason } => ("abort", reason),
    };
    let now_ms = crate::native_core::performance::now_ms();
    let last_presented_frame = LAST_PLAYBACK_PRESENTED_FRAME.load(Ordering::Acquire);
    let last_presented_at_ms = LAST_PLAYBACK_PRESENTED_AT_MS.load(Ordering::Acquire);
    let last_decoded_frame = LAST_LOOKAHEAD_DECODED_FRAME.load(Ordering::Acquire);
    let last_decoded_at_ms = LAST_LOOKAHEAD_DECODED_AT_MS.load(Ordering::Acquire);
    let previous_resync_at_ms = LAST_LOOKAHEAD_RESYNC_AT_MS.load(Ordering::Acquire);
    let (frames_ahead, frames_behind) =
        lookahead_frame_distances(current_audio_frame, target_end_frame);
    let decision = serde_json::json!({
        "marker": "sched.decision",
        "action": action_name,
        "reason": reason,
        "lookaheadFrames": frames_ahead,
        "framesAhead": frames_ahead,
        "framesBehind": frames_behind,
        "lastPresentedFrame": (last_presented_frame != NO_PLAYBACK_FRAME).then_some(last_presented_frame),
        "msSinceLastPresented": (last_presented_at_ms > 0).then_some(now_ms.saturating_sub(last_presented_at_ms)),
        "lastWorkerFrame": (last_decoded_frame != NO_PLAYBACK_FRAME).then_some(last_decoded_frame),
        "msSinceLastWorkerFrame": (last_decoded_at_ms > 0).then_some(now_ms.saturating_sub(last_decoded_at_ms)),
        "msSincePreviousResync": (previous_resync_at_ms > 0).then_some(now_ms.saturating_sub(previous_resync_at_ms)),
        "lagForMs": lag_for_ms,
        "workerState": "active",
        "phaseId": crate::commands::perf_driver::active_phase_id(),
        "targetPts": target_end_frame as f64 / fps,
        "playheadPts": current_audio_secs,
        "generation": generation,
    });
    #[cfg(any(debug_assertions, feature = "devlog"))]
    crate::diagnostics::dev_log::push_json(
        crate::diagnostics::dev_log_categories::DevLogCategory::General,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "perf.sched-decision",
        decision.clone(),
    );
    let _ = app.emit("clypra://native-diagnostic", decision);
    if reason == "resync_behind" {
        LAST_LOOKAHEAD_RESYNC_AT_MS.store(now_ms, Ordering::Release);
        PENDING_LOOKAHEAD_RESYNC_AT_MS.store(now_ms, Ordering::Release);
    }
}

/// Return a stable identity for the video decode topology used by lookahead.
///
/// This deliberately hashes only values that change which source decoders are
/// needed. Per-frame source timestamps and compositing properties are omitted:
/// they change continuously during playback and should not abort useful
/// forward predecode. The resulting value is an in-memory key only; no media
/// paths or other inputs are written to telemetry.
fn lookahead_content_key(
    project_revision: &str,
    video_layers: &[crate::native_core::VideoLayerSnapshot],
    effect_packs: &[crate::native_core::EffectPackSnapshot],
) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    project_revision.hash(&mut hasher);
    video_layers.len().hash(&mut hasher);
    for layer in video_layers {
        layer.layer_id.hash(&mut hasher);
        layer.asset_id.hash(&mut hasher);
        layer.video_path.hash(&mut hasher);
    }
    effect_packs.len().hash(&mut hasher);
    for pack in effect_packs {
        pack.layer_id.hash(&mut hasher);
        pack.id.hash(&mut hasher);
        pack.sha256.hash(&mut hasher);
        for value in &pack.params {
            value.to_bits().hash(&mut hasher);
        }
    }
    hasher.finish()
}

/// Read the capability-probe-selected quality tier from the active render session.
///
/// The startup probe in `configure_native_playback_render` writes the chosen
/// tier into `render_session.snapshot.quality` via `set_preview_quality()`.
/// This helper propagates that decision into the lookahead worker so that
/// pre-decode frames use the same scaled resolution as foreground frames —
/// critical on constrained iGPUs where `Proxy` (÷4) is chosen at probe time.
///
/// Returns `None` if no render session is active, letting the caller fall back
/// to the per-request quality embedded in the frame request itself.
fn current_lookahead_quality(app: &tauri::AppHandle) -> Option<crate::native_core::QualityTier> {
    let playback = app.try_state::<Arc<std::sync::Mutex<
        crate::commands::native_playback::NativePlaybackRuntime,
    >>>()?;
    let runtime_arc = playback.inner().clone();
    let runtime = runtime_arc.lock().ok()?;
    runtime.render_session_quality()
}

/// Feed visible playback queue outcomes back to the render session. The
/// session may lower *future lookahead* scale after repeated deadline misses;
/// it never mutates the frame-request snapshot used for paused exact renders.
fn record_playback_lookahead_outcome(app: &tauri::AppHandle, queue_hit: bool) {
    let Some(playback) = app.try_state::<Arc<std::sync::Mutex<
        crate::commands::native_playback::NativePlaybackRuntime,
    >>>() else {
        return;
    };
    let runtime_arc = playback.inner().clone();
    let Ok(runtime) = runtime_arc.lock() else {
        return;
    };
    if queue_hit {
        runtime.record_playback_lookahead_hit();
    } else {
        let previous_quality = runtime.render_session_quality();
        let next_quality = runtime.record_playback_lookahead_miss();
        if let (Some(previous_quality), Some(next_quality)) = (previous_quality, next_quality) {
            if previous_quality != next_quality {
                // Persist the adaptive decision as a rare diagnostic event so
                // a future trace distinguishes an inadequate startup probe
                // from normal queue jitter. Per-frame sample quality records
                // then show the scale used by the refilled queue.
                let _ = app.emit(
                    "clypra://native-diagnostic",
                    serde_json::json!({
                        "marker": "native-playback-lookahead-quality-adapted",
                        "fromQuality": format!("{:?}", previous_quality),
                        "toQuality": format!("{:?}", next_quality),
                        "reason": "consecutive-lookahead-misses",
                        "phaseId": crate::commands::perf_driver::active_phase_id(),
                    }),
                );
            }
        }
    }
}

/// Classifies decode timing at the request boundary, where we still know
/// whether a seek was satisfied from the ready queue or required cold decode.
/// Keeping this label next to the request prevents aggregate telemetry from
/// blending steady playback with scrub/seek pre-roll.
fn decode_workload_label(mode: Option<&str>, queue_hit: bool) -> &'static str {
    match mode {
        Some("playback") | Some("playback-lookahead") => "playback",
        Some("scrub") => "scrub",
        Some("seek") if !queue_hit => "cold_seek",
        Some("seek") => "seek",
        _ => "other",
    }
}

/// Compute the next lookahead frame index when the worker has fallen behind the
/// live audio clock. Skipping only to `live_frame` causes multi-layer decodes to
/// arrive after the clock has moved past them, triggering repeated queue evictions.
/// Leading by 2–4 frames ensures the decoded result lands ahead of playback.
fn catchup_target_frame_for_lag(target_frame_index: u64, live_frame: u64) -> u64 {
    let frames_behind = live_frame.saturating_sub(target_frame_index);
    let lead = if frames_behind >= 4 { 4 } else { 2 };
    live_frame.saturating_add(lead)
}

/// Non-blocking lookahead pre-decode worker.
/// Pre-decodes upcoming frames sequentially into `NativePreviewFrameQueue`
/// ahead of the presentation playhead. Sequential forward decoding avoids
/// seeking, but is deliberately limited to the two-frame interactive window.
pub(crate) fn schedule_lookahead_predecode(
    app: tauri::AppHandle,
    base_request: FrameRequest,
    lookahead_count: usize,
    quality_override: Option<crate::native_core::QualityTier>,
) {
    if crate::engine::ENGINE_TELEMETRY.is_session_closing()
        || base_request.project.video_layers.is_empty()
        || lookahead_count == 0
        || base_request.allow_keyframe_approx == Some(true)
    {
        return;
    }

    let is_4k_plus = base_request.project.canvas_width >= 3840
        || base_request.project.canvas_height >= 2160
        || base_request
            .project
            .video_layers
            .iter()
            .any(|l| l.width >= 3840.0 || l.height >= 2160.0);
    let lookahead_count = if is_4k_plus {
        lookahead_count.min(2)
    } else {
        lookahead_count
    };

    // PR4: count every trigger attempt
    crate::filmstrip_engine::stream_actor::record_lookahead_trigger();

    let generation = base_request.generation.unwrap_or(0);
    let content_key = lookahead_content_key(
        &base_request.project.project_revision,
        &base_request.project.video_layers,
        &base_request.project.effect_packs,
    );
    let frame_rate = base_request.project.frame_rate.max(1);
    let fps = frame_rate as f64;

    // Anchor current audio playback position
    let (current_audio_frame, current_audio_secs) = if let Ok(audio_time) =
        crate::commands::native_playback::audio_clock_time(&app, true, false)
    {
        let audio_secs = (audio_time.ticks as f64) / (audio_time.timescale.max(1) as f64);
        let audio_frame = (audio_secs * fps).round() as u64;
        (audio_frame, audio_secs)
    } else {
        let base_time_secs = (base_request.frame_time.ticks as f64)
            / (base_request.frame_time.timescale.max(1) as f64);
        (base_request.frame_time.frame_index, base_time_secs)
    };

    let mut worker_guard = match LOOKAHEAD_WORKER.lock() {
        Ok(guard) => guard,
        Err(_) => return,
    };

    let mut replacement_reason = None;

    // If an active worker for the same stream is already busy pre-decoding,
    // keep it alive through transient starvation. Only identity changes or a
    // hysteresis-qualified lag may replace it.
    if let Some(active) = worker_guard.as_ref() {
        let is_active = !active.finished.load(std::sync::atomic::Ordering::Acquire);
        let is_same_gen = active.generation == generation;
        let is_same_content = active.content_key == content_key;
        let end_f = active.end_frame.load(std::sync::atomic::Ordering::Acquire);
        let now_ms = crate::native_core::performance::now_ms();
        let lag_started_at_ms = active
            .lag_started_at_ms
            .load(std::sync::atomic::Ordering::Acquire);
        let lag_for_ms = if lag_started_at_ms > 0 {
            now_ms.saturating_sub(lag_started_at_ms)
        } else {
            0
        };
        let previous_resync_at_ms = LAST_LOOKAHEAD_RESYNC_AT_MS.load(Ordering::Acquire);
        let decision = decide_lookahead_worker_action(LookaheadWorkerDecisionInput {
            active: is_active,
            same_generation: is_same_gen,
            same_content: is_same_content,
            project_revision_changed: active.project_revision
                != base_request.project.project_revision,
            current_frame: current_audio_frame,
            end_frame: end_f,
            lag_for_ms,
            ms_since_last_resync: (previous_resync_at_ms > 0)
                .then_some(now_ms.saturating_sub(previous_resync_at_ms)),
        });

        trace_lookahead_scheduler_decision(
            &app,
            decision,
            current_audio_frame,
            current_audio_secs,
            end_f,
            fps,
            generation,
            lag_for_ms,
        );

        let frames_behind = current_audio_frame.saturating_sub(end_f);
        if frames_behind > LOOKAHEAD_RESYNC_BEHIND_HYSTERESIS_FRAMES {
            if lag_started_at_ms == 0 {
                active.lag_started_at_ms.store(now_ms, Ordering::Release);
            }
        } else {
            active.lag_started_at_ms.store(0, Ordering::Release);
        }

        if let LookaheadWorkerAction::Keep { .. } = decision {
            let target_horizon = current_audio_frame.saturating_add(lookahead_count as u64);
            if target_horizon > end_f {
                active
                    .end_frame
                    .store(target_horizon, std::sync::atomic::Ordering::Release);
            }
            // PR4: count dropped trigger and record ahead-of-clock
            crate::filmstrip_engine::stream_actor::record_lookahead_trigger_dropped();
            let current_end_f = active.end_frame.load(std::sync::atomic::Ordering::Acquire);
            let end_time_secs = current_end_f as f64 / fps;
            let ahead_ms = (end_time_secs - current_audio_secs) * 1_000.0;
            crate::filmstrip_engine::stream_actor::record_producer_ahead_of_clock_ms(ahead_ms);
            return;
        }
        if let LookaheadWorkerAction::Abort { reason } = decision {
            if reason == "clip_boundary" {
                crate::engine::ENGINE_TELEMETRY.record_stale_lookahead_discarded();
            }
            replacement_reason = Some(reason);
        }
        if let LookaheadWorkerAction::Start { reason } = decision {
            if reason == "resync_behind" {
                crate::engine::ENGINE_TELEMETRY.record_lookahead_invalidation(reason);
            }
        }
    }

    // PR4: record ahead-of-clock when accepted (worker ends at lookahead_count frames ahead)
    let ahead_ms = (lookahead_count as f64 / fps) * 1_000.0;
    crate::filmstrip_engine::stream_actor::record_producer_ahead_of_clock_ms(ahead_ms);

    // Identity changes and deliberate resyncs replace the old worker. A
    // same-generation starvation decision returns above and never reaches
    // this cancellation boundary.
    if let Some(prev) = worker_guard.take() {
        if let Some(cause) = replacement_reason {
            crate::engine::ENGINE_TELEMETRY.record_lookahead_invalidation(cause);
            #[cfg(target_os = "macos")]
            METAL_PREFETCH_CANCEL_EPOCH.fetch_add(1, Ordering::AcqRel);
            prev.handle.abort();
        }
    }

    let _base_timeline_secs =
        (base_request.frame_time.ticks as f64) / (base_request.frame_time.timescale.max(1) as f64);

    let finished = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let worker_finished = finished.clone();
    let lag_started_at_ms = Arc::new(std::sync::atomic::AtomicU64::new(0));

    let reset_start_to_playhead = matches!(
        replacement_reason,
        Some("clip_boundary" | "project_edit" | "generation")
    );
    let initial_target_end = current_audio_frame.saturating_add(lookahead_count as u64);
    let worker_end = Arc::new(std::sync::atomic::AtomicU64::new(initial_target_end));
    let worker_end_clone = worker_end.clone();
    let project_revision = base_request.project.project_revision.clone();

    let handle = tauri::async_runtime::spawn(async move {
        // Determine the next forward frame range that needs decoding:
        // NEVER decode backwards during playback!
        // On a topology change (entering/exiting a transition, edit, or new
        // generation), restart from `current_audio_frame` instead of skipping
        // past stale frames queued under the previous topology.
        let (start_frame_index, target_end_frame_index, lookahead_decision) = {
            let queue_opt = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>();
            let (highest, lookahead_decision) = if let Some(queue) = &queue_opt {
                let mut queue_state = queue.lock().await;
                queue_state.discard_discontinuity(current_audio_frame, lookahead_count);
                (
                    queue_state.highest_frame_index(),
                    deadline_aware_lookahead_count(
                        frame_rate,
                        lookahead_count,
                        queue_state.estimated_decode_us(),
                    ),
                )
            } else {
                (
                    None,
                    deadline_aware_lookahead_count(frame_rate, lookahead_count, None),
                )
            };
            let effective_lookahead_count = if is_4k_plus {
                lookahead_decision.count.min(2)
            } else {
                lookahead_decision.count
            };

            let target_end = current_audio_frame.saturating_add(effective_lookahead_count as u64);
            let start = resolve_lookahead_start_frame(
                current_audio_frame,
                target_end,
                highest,
                reset_start_to_playhead,
            );

            (start, target_end, lookahead_decision)
        };

        worker_end_clone.store(target_end_frame_index, std::sync::atomic::Ordering::Release);

        if start_frame_index > target_end_frame_index {
            worker_finished.store(true, std::sync::atomic::Ordering::Release);
            return;
        }

        let mut target_frame_index = start_frame_index;
        while target_frame_index <= worker_end_clone.load(std::sync::atomic::Ordering::Acquire) {
            // Check generation currency before each frame
            if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>()
            {
                let queue_state = queue.lock().await;
                if !queue_state.is_generation_current(generation) {
                    break;
                }
            }

            // A decode that has fallen behind the advancing audio clock is
            // guaranteed to increase queue residency rather than help the
            // visible frame. Skip it and let the next scheduler pass target
            // the current playhead instead.
            if let Ok(audio_time) =
                crate::commands::native_playback::audio_clock_time(&app, true, false)
            {
                let live_frame = ((audio_time.ticks as f64 / audio_time.timescale.max(1) as f64)
                    * fps)
                    .round() as u64;
                if target_frame_index < live_frame {
                    let catchup_target =
                        catchup_target_frame_for_lag(target_frame_index, live_frame);
                    target_frame_index = catchup_target;
                    let bounded_horizon =
                        live_frame.saturating_add(lookahead_decision.count.max(5) as u64);
                    worker_end_clone
                        .fetch_max(bounded_horizon, std::sync::atomic::Ordering::AcqRel);
                    continue;
                }
            }

            let base_frame_index = base_request.frame_time.frame_index;
            let frame_delta = target_frame_index as i64 - base_frame_index as i64;
            let target_time_secs = target_frame_index as f64 / fps;

            let mut req = base_request.clone();
            req.mode = Some("prefetch".to_string());
            req.generation = Some(generation);
            req.request_id = format!("predecode:{target_frame_index}");
            req.frame_time.frame_index = target_frame_index;
            req.frame_time.ticks = (target_time_secs * DEFAULT_TIME_SCALE as f64).round() as i64;
            req.frame_time.timescale = DEFAULT_TIME_SCALE;
            // Record the lookahead scheduler decision so the frame's
            // PerformanceSample carries the effective horizon and gate reason.
            req.lookahead_horizon_frames = Some(lookahead_decision.count.min(255) as u8);
            req.lookahead_clamp_reason = Some(lookahead_decision.clamp_reason.to_string());

            for layer in &mut req.project.video_layers {
                let base_source_frame = layer.source_time.frame_index;
                let target_source_frame = (base_source_frame as i64 + frame_delta).max(0) as u64;
                let target_source_secs = target_source_frame as f64 / fps;
                let ticks = (target_source_secs * DEFAULT_TIME_SCALE as f64).round() as i64;
                if let Ok(ft) = FrameTime::new(target_source_frame, ticks, DEFAULT_TIME_SCALE) {
                    layer.source_time = ft;
                }
            }

            // If already in queue or pending, skip
            if let Ok(key) = req.decode_cache_key() {
                if let Some(queue) =
                    app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>()
                {
                    let queue_state = queue.lock().await;
                    if queue_state.contains(&key) {
                        target_frame_index += 1;
                        continue;
                    }
                }
            }

            // Apply quality tier override from the capability probe. The probe
            // runs at session start and selects Half/Quarter when the decoder
            // cannot sustain full-quality decode within the frame deadline.
            if let Some(quality) = quality_override {
                req.quality = quality;
            }

            let res = queue_native_frame(app.clone(), req).await;
            if res.is_err() {
                break;
            }
            LAST_LOOKAHEAD_DECODED_FRAME.store(target_frame_index, Ordering::Release);
            LAST_LOOKAHEAD_DECODED_AT_MS
                .store(crate::native_core::performance::now_ms(), Ordering::Release);
            target_frame_index += 1;
        }
        worker_finished.store(true, std::sync::atomic::Ordering::Release);
    });

    *worker_guard = Some(LookaheadWorkerState {
        handle,
        generation,
        content_key,
        project_revision,
        end_frame: worker_end,
        finished,
        lag_started_at_ms,
    });
}

/// End a playback queue lifetime. Any asynchronous decode reserved before this
/// call is rejected on completion, so it cannot be presented after a pause or
/// render-worker replacement.
pub(crate) async fn reset_native_preview_queue(app: &tauri::AppHandle) {
    if let Ok(mut worker) = LOOKAHEAD_WORKER.lock() {
        if let Some(previous) = worker.take() {
            crate::engine::ENGINE_TELEMETRY.record_lookahead_invalidation("generation");
            #[cfg(target_os = "macos")]
            METAL_PREFETCH_CANCEL_EPOCH.fetch_add(1, Ordering::AcqRel);
            previous.handle.abort();
        }
    }
    if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>() {
        queue.inner().clone().lock().await.reset();
    }
}

/// Stop speculative playback lookahead without invalidating queued frames or
/// advancing the native cancellation generation. The interactive demand owns
/// the next exact decode; `NativeRenderSession` separately signals each
/// stream actor so a decode already inside FFmpeg can observe cancellation.
pub(crate) fn preempt_lookahead_predecode() -> bool {
    #[cfg(target_os = "macos")]
    METAL_PREFETCH_CANCEL_EPOCH.fetch_add(1, Ordering::AcqRel);
    let mut preempted = false;
    if let Ok(mut worker) = LOOKAHEAD_WORKER.lock() {
        if let Some(previous) = worker.take() {
            preempted = true;
            crate::engine::ENGINE_TELEMETRY.record_lookahead_invalidation("seek");
            crate::engine::ENGINE_TELEMETRY.record_lookahead_preempted();
            previous.handle.abort();
        }
    }
    preempted
}

/// Mark all older native preview work stale. Decoder calls that cannot be
/// interrupted at an FFmpeg boundary are still prevented from entering the
/// bounded queue or presentation path when they return.
#[tauri::command]
pub async fn cancel_native_preview_requests(
    app: tauri::AppHandle,
    generation: u64,
) -> Result<(), String> {
    if let Ok(mut worker) = LOOKAHEAD_WORKER.lock() {
        if let Some(prev) = worker.take() {
            #[cfg(target_os = "macos")]
            METAL_PREFETCH_CANCEL_EPOCH.fetch_add(1, Ordering::AcqRel);
            prev.handle.abort();
        }
    }
    let queue = app
        .try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>()
        .ok_or_else(|| "Native preview frame queue is not initialized".to_string())?
        .inner()
        .clone();
    queue.lock().await.invalidate_generation(generation);
    if let Some(playback) = app.try_state::<Arc<std::sync::Mutex<crate::commands::native_playback::NativePlaybackRuntime>>>() {
        if let Ok(runtime) = playback.inner().clone().lock() {
            if let Some(terminal) = runtime.invalidate_render_generation(generation) {
                crate::commands::native_playback::NativeRenderSession::emit_terminal(
                    &app, terminal,
                );
            }
        }
    }
    Ok(())
}

/// Present a versioned frame directly to the retained native surface.
///
/// This is deliberately a sibling of the readback renderer rather than a
/// second composition implementation: decode, color conversion, layer
/// transforms, blend modes, and clear color are identical. The only changed
/// target is the final wgpu texture view, which removes the CPU RGBA bridge
/// when an embedded native surface is available.
#[cfg(debug_assertions)]
pub(crate) static LAST_PRESENTED_REQUEST: tokio::sync::RwLock<Option<FrameRequest>> =
    tokio::sync::RwLock::const_new(None);

#[cfg(debug_assertions)]
pub async fn get_last_presented_request() -> Option<FrameRequest> {
    LAST_PRESENTED_REQUEST.read().await.clone()
}

/// Core Native Preview Composition subroutine:
/// Composites structured scene layers (video, text, raster, effects, transitions)
/// into any target texture view independently of surface presentation or swapchain lifecycle.
fn should_draw_native_preview_checkerboard(clear_color: [f32; 4]) -> bool {
    clear_color[3].is_finite() && clear_color[3] <= f32::EPSILON
}

pub(crate) fn composite_layers_to_view(
    gpu: &Arc<GpuContext>,
    compositor: &MultiTrackCompositor,
    target_view: &wgpu::TextureView,
    target_format: wgpu::TextureFormat,
    request: &NativeVideoProjectFrameRequest,
    layers: &[CompositeLayer],
    clear_color: wgpu::Color,
    draw_checkerboard: bool,
) -> Result<(), String> {
    if let Some(transition) = request.transition.as_ref() {
        let (from_layer, to_layer) = build_transition_sources(request, layers)?;
        let from_texture = create_transition_source_texture(
            &gpu.device,
            request.canvas_width,
            request.canvas_height,
            target_format,
            "Native Scene Transition From Texture",
        );
        let to_texture = create_transition_source_texture(
            &gpu.device,
            request.canvas_width,
            request.canvas_height,
            target_format,
            "Native Scene Transition To Texture",
        );
        let from_view = from_texture.create_view(&wgpu::TextureViewDescriptor::default());
        let to_view = to_texture.create_view(&wgpu::TextureViewDescriptor::default());
        compositor.composite_layers(
            &gpu.device,
            &gpu.queue,
            &from_view,
            std::slice::from_ref(&from_layer),
            Some(clear_color),
        )?;
        compositor.composite_layers(
            &gpu.device,
            &gpu.queue,
            &to_view,
            std::slice::from_ref(&to_layer),
            Some(clear_color),
        )?;
        if draw_checkerboard {
            compositor.composite_layers_with_options(
                &gpu.device,
                &gpu.queue,
                target_view,
                &[],
                None,
                true,
            )?;
        }
        compositor.composite_transition(
            &gpu.device,
            &gpu.queue,
            target_view,
            &from_view,
            &to_view,
            &transition_uniforms(transition),
            if draw_checkerboard {
                None
            } else {
                Some(clear_color)
            },
        )?;
        let overlays = if layers.len() > 2 { &layers[2..] } else { &[] };
        if !overlays.is_empty() {
            compositor.composite_layers(&gpu.device, &gpu.queue, target_view, overlays, None)?;
        }
    } else {
        compositor.composite_layers_with_options(
            &gpu.device,
            &gpu.queue,
            target_view,
            layers,
            if draw_checkerboard {
                None
            } else {
                Some(clear_color)
            },
            draw_checkerboard,
        )?;
    }
    Ok(())
}

fn effect_pack_uniforms(
    pack: &NativeEffectPackSpec,
    width: u32,
    height: u32,
) -> Result<crate::wgpu_compositor::EffectPackUniforms, String> {
    if pack.id.trim().is_empty()
        || pack.wgsl.is_empty()
        || pack.sha256.trim().is_empty()
        || !pack.time.is_finite()
        || !pack.duration.is_finite()
        || pack.duration <= 0.0
        || !pack.progress.is_finite()
        || pack.params.iter().any(|value| !value.is_finite())
    {
        return Err(format!("invalid effect pack metadata for {}", pack.id));
    }
    let mut params = [[0.0f32; 4]; 4];
    for (index, value) in pack.params.iter().take(16).enumerate() {
        params[index / 4][index % 4] = *value;
    }
    Ok(crate::wgpu_compositor::EffectPackUniforms {
        time_duration_progress_aspect: [
            pack.time,
            pack.duration.max(0.001),
            pack.progress,
            width.max(1) as f32 / height.max(1) as f32,
        ],
        resolution_pad: [width as f32, height as f32, 0.0, 0.0],
        params,
    })
}

/// Applies effect packs to source media textures before scene composition.
/// Text, stickers, effect overlays, and other raster overlays are deliberately
/// not targets; the pack target is the media layer id carried by the request.
fn apply_effect_packs_to_source_textures(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    compositor: &MultiTrackCompositor,
    target_format: wgpu::TextureFormat,
    request: &NativeVideoProjectFrameRequest,
    textures: &mut Vec<Arc<wgpu::Texture>>,
    views: &mut [wgpu::TextureView],
) -> (u64, u64) {
    if request.effect_packs.is_empty() {
        return (0, 0);
    }
    let mut applied = 0u64;
    let mut skipped = 0u64;
    let mut apply_for_layer = |layer_id: &str, texture_index: usize| {
        if !request
            .effect_packs
            .iter()
            .any(|pack| pack.layer_id == layer_id)
        {
            return;
        }
        let Some(mut current) = textures.get(texture_index).cloned() else {
            return;
        };
        let packs = request
            .effect_packs
            .iter()
            .filter(|pack| pack.layer_id == layer_id);
        let mut changed = false;
        for pack in packs {
            let size = current.size();
            let dst = Arc::new(device.create_texture(&wgpu::TextureDescriptor {
                label: Some("Native Effect Pack Layer Output"),
                size,
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: target_format,
                usage: wgpu::TextureUsages::TEXTURE_BINDING
                    | wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::COPY_SRC
                    | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            }));
            let uniforms = match effect_pack_uniforms(pack, size.width, size.height) {
                Ok(uniforms) => uniforms,
                Err(error) => {
                    log::warn!("[EffectPack] {error}; using pass-through");
                    skipped = skipped.saturating_add(1);
                    let mut encoder =
                        device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
                            label: Some("Native Effect Pack Pass-through Encoder"),
                        });
                    encoder.copy_texture_to_texture(
                        current.as_image_copy(),
                        dst.as_image_copy(),
                        size,
                    );
                    queue.submit(Some(encoder.finish()));
                    textures.push(dst.clone());
                    current = dst;
                    changed = true;
                    continue;
                }
            };
            let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("Native Effect Pack Layer Encoder"),
            });
            let rendered = compositor.apply_effect_pack(
                device,
                queue,
                &mut encoder,
                &current,
                &dst,
                &pack.wgsl,
                &pack.sha256,
                &uniforms,
            );
            queue.submit(Some(encoder.finish()));
            if rendered {
                applied = applied.saturating_add(1);
            } else {
                skipped = skipped.saturating_add(1);
                log::warn!(
                    "[EffectPack] pack {} was rejected by native validation; using pass-through",
                    pack.id
                );
            }
            textures.push(dst.clone());
            current = dst;
            changed = true;
        }
        if changed {
            if let Some(view_slot) = views.get_mut(texture_index) {
                *view_slot = current.create_view(&wgpu::TextureViewDescriptor::default());
            }
            if let Some(tex_slot) = textures.get_mut(texture_index) {
                *tex_slot = current;
            }
        }
    };

    for (index, layer) in request.layers.iter().enumerate() {
        apply_for_layer(&layer.layer_id, index);
    }
    let mut raster_tex_idx = request.layers.len();
    for layer in &request.raster_layers {
        if !layer.is_mask {
            apply_for_layer(&layer.layer_id, raster_tex_idx);
            raster_tex_idx += 1;
        }
    }
    if applied > 0 || skipped > 0 {
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "rust.effect_pack_frame",
            effectPackApplied = applied,
            effectPackSkipped = skipped
        );
    }
    (applied, skipped)
}

#[derive(Debug)]
pub(crate) enum NativePresentationError {
    InvalidContract(String),
    Stale,
    Superseded,
    Cancelled,
    Decode(String),
    SurfaceNotConfigured,
    Pipeline(String),
}

impl std::fmt::Display for NativePresentationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidContract(message) | Self::Decode(message) | Self::Pipeline(message) => {
                f.write_str(message)
            }
            Self::Stale => f.write_str("Native preview frame request is stale"),
            Self::Superseded => f.write_str("Request superseded by newer generation"),
            Self::Cancelled => f.write_str("Native preview request cancelled"),
            Self::SurfaceNotConfigured => f.write_str("Native surface has not been configured"),
        }
    }
}

impl From<String> for NativePresentationError {
    fn from(value: String) -> Self {
        Self::Pipeline(value)
    }
}

impl From<crate::filmstrip_engine::stream_actor::StreamDecodeError> for NativePresentationError {
    fn from(value: crate::filmstrip_engine::stream_actor::StreamDecodeError) -> Self {
        use crate::filmstrip_engine::stream_actor::StreamDecodeError;
        match value {
            StreamDecodeError::Superseded => Self::Superseded,
            StreamDecodeError::Cancelled => Self::Cancelled,
            StreamDecodeError::Decoder(message) => Self::Decode(message),
            StreamDecodeError::Actor(message) => Self::Pipeline(message),
        }
    }
}

impl NativePresentationError {
    pub(crate) fn is_decode_failure(&self) -> bool {
        matches!(self, Self::Decode(_))
    }
}

pub(crate) async fn present_native_frame_internal(
    app: tauri::AppHandle,
    request: FrameRequest,
    lifecycle_context: RenderLifecycleContext,
    lifecycle_registry: Option<&std::sync::Mutex<FrameLifecycleRegistry>>,
) -> Result<NativeSurfacePresentation, NativePresentationError> {
    let presentation_started = Instant::now();
    let _present_span = crate::dspan!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        0,
        "rust.present_native_frame"
    );
    let presentation_sequence =
        NATIVE_SURFACE_PRESENTATION_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    if request.contract_version != NATIVE_CORE_CONTRACT_VERSION {
        return Err(NativePresentationError::InvalidContract(format!(
            "Unsupported native core contract version: {}",
            request.contract_version
        )));
    }
    if let Some(generation) = request.generation {
        if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>() {
            if !queue
                .inner()
                .clone()
                .lock()
                .await
                .is_generation_current(generation)
            {
                #[cfg(any(debug_assertions, feature = "devlog"))]
                crate::diagnostics::dev_log::push_json(
                    crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                    crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                    "native_preview.presentation_rejected_stale_generation",
                    serde_json::json!({
                        "generation": generation,
                        "reason": "dom_editing_ownership",
                    }),
                );
                return Err(NativePresentationError::Stale);
            }
        }
    }
    let mut legacy_request = to_video_project_request(&request)?;
    validate_video_project_request(&legacy_request)?;
    let surface_state = app
        .try_state::<Arc<std::sync::Mutex<NativeSurfaceRuntime>>>()
        .ok_or(NativePresentationError::SurfaceNotConfigured)?;
    let presentation_epoch = surface_state
        .lock()
        .unwrap_or_else(|poisoned| {
            let mut state = poisoned.into_inner();
            state.handle_poison_recovery("present_native_frame_internal:request_check");
            state
        })
        .runtime_epoch();
    let queued_key = request
        .decode_cache_key()
        .map_err(|error| error.to_string())?;
    let has_video_layers = !request.project.video_layers.is_empty();
    let is_playback_mode = request.mode.as_deref() == Some("playback");
    let mut playback_lookahead_miss = false;
    let mut topology_handoff_refill = false;
    let mut visible_preempted_lookahead = false;
    let lookahead_wait_us: u64 = 0;
    let queued_frame = if has_video_layers {
        if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>() {
            let queue_arc = queue.inner().clone();
            let mut q = queue_arc.lock().await;
            // A visible request establishes the current playback floor. Keep
            // at most the two-frame tolerance used by the closest-frame
            // fallback; older entries can never be presented and only turn a
            // full queue into latency.
            q.discard_before(request.frame_time.frame_index.saturating_sub(2));
            // Frame proximity alone is insufficient after a pause, startup
            // stall, or worker restart. Never present a frame that missed its
            // wall-clock presentation deadline.
            q.discard_expired(presentation_started);
            q.discard_discontinuity(request.frame_time.frame_index, 16);
            if let Some(frame) = q
                .take(&queued_key)
                .filter(|f| f.decoded_frames.len() == legacy_request.layers.len())
            {
                Some(frame)
            } else if is_playback_mode {
                // A presentation tick is a deadline, not a decode request.
                // Never wait for in-flight lookahead and never start a second
                // foreground decode here: use a matching frame, OR bridge a
                // single-frame transition entry/exit topology change with the
                // already-decoded boundary layer while lookahead warms the new
                // topology — eliminating the ~233 ms start/end cut freeze.
                match q.take_matching_or_closest(&queued_key, request.frame_time.frame_index) {
                    Some(frame) if frame.decoded_frames.len() == legacy_request.layers.len() => {
                        Some(frame)
                    }
                    Some(frame)
                        if legacy_request.transition.is_some()
                            && legacy_request.layers.len() == 2
                            && frame.decoded_frames.len() == 1 =>
                    {
                        let outgoing_idx = legacy_request
                            .transition
                            .as_ref()
                            .and_then(|tr| {
                                legacy_request
                                    .layers
                                    .iter()
                                    .position(|l| l.layer_id == tr.outgoing_layer)
                            })
                            .unwrap_or(0);
                        let outgoing = legacy_request.layers.remove(outgoing_idx);
                        legacy_request.layers = vec![outgoing];
                        legacy_request.transition = None;
                        topology_handoff_refill = true;
                        Some(frame)
                    }
                    Some(mut frame)
                        if legacy_request.transition.is_none()
                            && legacy_request.layers.len() == 1
                            && frame.decoded_frames.len() == 2 =>
                    {
                        let incoming = frame.decoded_frames.pop().expect("len checked as 2");
                        frame.decoded_frames = vec![incoming];
                        topology_handoff_refill = true;
                        Some(frame)
                    }
                    _ => {
                        playback_lookahead_miss = request.allow_keyframe_approx != Some(true);
                        None
                    }
                }
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };
    if topology_handoff_refill {
        schedule_lookahead_predecode(
            app.clone(),
            request.clone(),
            lookahead_frames_for_rate(request.project.frame_rate),
            current_lookahead_quality(&app),
        );
    }
    if is_playback_mode && has_video_layers {
        record_playback_lookahead_outcome(&app, queued_frame.is_some());
    }
    if playback_lookahead_miss {
        // A miss is intentionally non-blocking, but it must never become a
        // terminal queue state. The normal refill call lives after a
        // successful presentation, which this early return bypasses. Ensure
        // the single bounded worker is running before reporting the drop so
        // the next audio deadline can consume newly ready work. The scheduler
        // coalesces an already-running worker for this generation.
        schedule_lookahead_predecode(
            app.clone(),
            request.clone(),
            lookahead_frames_for_rate(request.project.frame_rate),
            current_lookahead_quality(&app),
        );
        let probe = surface_state
            .lock()
            .unwrap_or_else(|poisoned| {
                let mut state = poisoned.into_inner();
                state.handle_poison_recovery("present_native_frame_internal:lookahead_miss");
                state
            })
            .probe()
            .ok_or_else(|| "Native surface lost its readiness probe".to_string())?;
        let is_playback = request.mode.as_deref() == Some("playback");
        let (audio_position_ticks, frame_age_ticks, _) = native_presentation_timing(
            &app,
            request.frame_time.ticks,
            request.frame_time.timescale,
            is_playback,
        );
        SYNC_METRICS.record_lookahead_miss();
        let current_pts = crate::engine::MediaTime::from_micros(
            (request.frame_time.ticks.max(0) as u128 * 1_000_000u128
                / request.frame_time.timescale.max(1) as u128) as i64,
        );
        crate::engine::ENGINE_TELEMETRY.record_live_frame_metrics(
            0,
            0,
            true,
            0,
            current_pts,
            match request.mode.as_deref() {
                Some("scrub") => crate::engine::state_machine::PlaybackMode::Scrub,
                Some("seek") => crate::engine::state_machine::PlaybackMode::Seek,
                Some("playback") => crate::engine::state_machine::PlaybackMode::Play,
                _ => crate::engine::state_machine::PlaybackMode::Play,
            },
            Some(&app),
        );
        crate::engine::ENGINE_TELEMETRY.record_decode_workload(
            decode_workload_label(request.mode.as_deref(), false),
            0,
            true,
        );
        record_native_surface_sample(
            &app,
            &request,
            presentation_started,
            &NativeDecodeTimings::default(),
            false,
            0,
            Some(0),
            None,
            None,
            None,
            None,
            None,
            None,
            true,
            false,
            Some("lookahead-miss"),
            None,
            None,
            None,
            None, // command_entry_to_present_enqueue_us — not reached compositor
            None, // frame_processing_us — not reached compositor
        );
        return Ok(NativeSurfacePresentation {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            request_id: request.request_id,
            frame_index: request.frame_time.frame_index,
            phase_id: crate::commands::perf_driver::active_phase_id(),
            presented: false,
            dropped: true,
            audio_position_ticks,
            frame_age_ticks,
            surface: probe,
            generation: request.generation,
            mode: request.mode,
            stale: false,
            cancelled: false,
            terminal_disposition: Some("dropped-before-present".to_string()),
            outcome: Some(crate::native_core::NativePresentationOutcome::DroppedBeforePresent),
            drop_reason: Some("lookahead-miss".to_string()),
            drop_reason_code: Some(crate::native_core::NativePresentationDropReason::LookaheadMiss),
            timings: None,
        });
    }
    let preview_state = app
        .try_state::<Arc<tokio::sync::Mutex<NativePreviewSession>>>()
        .ok_or_else(|| "Native preview GPU session is unavailable".to_string())?;
    let allow_keyframe_approx = legacy_request.allow_keyframe_approx.unwrap_or(false)
        || legacy_request.is_scrubbing.unwrap_or(false)
        || legacy_request.mode.as_deref() == Some("scrub");
    let cached_video_textures = if !is_playback_mode && queued_frame.is_none() && has_video_layers {
        let session = preview_state.lock().await;
        let mut hits = Vec::with_capacity(legacy_request.layers.len());
        let mut all_hit = true;
        for layer in &legacy_request.layers {
            let layer_key = if !layer.layer_id.is_empty() {
                &layer.layer_id
            } else {
                &layer.video_path
            };
            let expected = crate::wgpu_compositor::session::CachedVideoLayerKey {
                video_path: layer.video_path.clone(),
                time_us: (layer.time_secs * 1_000_000.0).round() as i64,
                quality: legacy_request.quality,
                allow_keyframe_approx,
            };
            if let Some(entry) = session.cached_video_layer(layer_key, &expected) {
                hits.push((
                    Arc::clone(&entry.texture),
                    entry.source_rotation,
                    entry.transfer_path,
                ));
            } else {
                all_hit = false;
                break;
            }
        }
        all_hit.then_some(hits)
    } else {
        None
    };

    let (
        decoded_frames,
        decode_timings,
        scheduler_lock_wait_us,
        ready_at,
        request_started_at,
        queue_hit,
        lifecycle_context_returned,
    ) = if cached_video_textures.is_some() {
        (
            Vec::new(),
            NativeDecodeTimings::default(),
            0,
            None,
            presentation_started,
            true,
            lifecycle_context,
        )
    } else {
        match queued_frame {
            Some(frame) => (
                frame.decoded_frames,
                frame.decode_timings,
                frame.scheduler_wait_us,
                Some(frame.ready_at),
                presentation_started,
                true,
                frame.lifecycle_context,
            ),
            None => {
                // A visible cold decode must not queue behind speculative Metal
                // work for an upcoming clip. The prefetch epoch is separate from
                // the playback generation, so this cancels only in-flight
                // lookahead while preserving already-ready queue entries.
                //
                // Immediately preempt lookahead on dirty recovery to free decoder
                // slots before the synchronous N-layer decode below.
                if has_video_layers && !is_playback_mode {
                    visible_preempted_lookahead = preempt_lookahead_predecode();
                }
                let (decoded_frames, decode_timings, lifecycle_context_after_decode) =
                    decode_native_video_layers(&legacy_request, None, lifecycle_context)
                        .await
                        .map_err(NativePresentationError::from)?;
                if let Some(queue) =
                    app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>()
                {
                    queue
                        .lock()
                        .await
                        .observe_frame_index(request.frame_time.frame_index);
                }
                (
                    decoded_frames,
                    decode_timings,
                    0,
                    None,
                    presentation_started,
                    false,
                    lifecycle_context_after_decode,
                )
            }
        }
    };
    let mut effect_cached_entries: Vec<Option<(Arc<wgpu::Texture>, u32, u32)>> =
        Vec::with_capacity(legacy_request.effect_layers.len());
    let decoded_effects = if legacy_request.effect_layers.is_empty() {
        Vec::new()
    } else {
        let mut effects_to_decode = Vec::new();
        {
            let mut session = preview_state.lock().await;
            for (idx, layer) in legacy_request.effect_layers.iter().enumerate() {
                let texture_key = format!("effect:{}:frame:{}", layer.asset_path, layer.frame);
                if let Some((texture, width, height)) = session.get_rgba_layer_texture(&texture_key)
                {
                    effect_cached_entries.push(Some((texture, width, height)));
                } else {
                    effect_cached_entries.push(None);
                    effects_to_decode.push((idx, layer.clone()));
                }
            }
        }
        decode_native_effect_layers_batch(effects_to_decode).await?
    };
    let queue_residency_us =
        ready_at.map(|ready_at| queue_residency_us(ready_at, presentation_started));
    let scheduler_wait_us = scheduler_lock_wait_us;
    if visible_preempted_lookahead {
        crate::engine::ENGINE_TELEMETRY
            .record_visible_decode_waited_behind_lookahead(decode_timings.decoder_mutex_wait_us);
    }
    if let Some(generation) = request.generation {
        if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>() {
            if !queue
                .inner()
                .clone()
                .lock()
                .await
                .is_generation_current(generation)
            {
                record_native_surface_sample(
                    &app,
                    &request,
                    request_started_at,
                    &decode_timings,
                    queue_hit,
                    scheduler_wait_us,
                    Some(lookahead_wait_us),
                    None,
                    queue_residency_us,
                    None,
                    None,
                    None,
                    None,
                    false,
                    true,
                    Some("stale"),
                    None,
                    None,
                    None,
                    None, // command_entry_to_present_enqueue_us
                    None, // frame_processing_us
                );
                return Err(NativePresentationError::Stale);
            }
        }
    }

    let lut_cache = app
        .try_state::<Arc<LutCache>>()
        .map(|state| state.inner().clone());

    let session_lock_started = Instant::now();
    let mut session = preview_state.lock().await;
    let session_lock_wait_us = session_lock_started
        .elapsed()
        .as_micros()
        .min(u64::MAX as u128) as u64;
    // Carry the session decision on each sampled frame. The frontend samples
    // nominal frames adaptively, so a one-shot field can otherwise disappear.
    let (capability_policy_value, capability_probe_us_value) = session.capability_probe();
    let capability_policy_str = capability_policy_value.map(|p| p.as_str().to_string());
    let gpu = Arc::clone(&session.gpu);
    let mut source_rotations = Vec::with_capacity(legacy_request.layers.len());
    if let Some(ref cached_layers) = cached_video_textures {
        for (_, rot, _) in cached_layers {
            source_rotations.push(*rot);
        }
    } else {
        for layer in &legacy_request.layers {
            let rot = match get_preview_decoder_for_stream(&layer.video_path, &layer.layer_id).await
            {
                Ok(d) => d.lock().await.rotation(),
                Err(_) => 0,
            };
            source_rotations.push(rot);
        }
    }
    // The frontend can hand paused editing back to the WebView while a native
    // presentation is still unwinding. Re-check the native request generation
    // immediately before touching the surface so cancelled work cannot
    // resurrect the child window over the DOM interaction layer.
    if let Some(generation) = request.generation {
        if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>() {
            if !queue
                .inner()
                .clone()
                .lock()
                .await
                .is_generation_current(generation)
            {
                return Err(NativePresentationError::Stale);
            }
        }
    }
    let mut surface = surface_state.lock().unwrap_or_else(|poisoned| {
        let mut state = poisoned.into_inner();
        state.handle_poison_recovery("present_native_frame_internal:present");
        state
    });
    if surface.runtime_epoch() != presentation_epoch {
        return Err(NativePresentationError::Stale);
    }
    let target_format = surface
        .configured_format()
        .ok_or_else(|| "Native surface has not been configured".to_string())?;
    let probe = surface
        .probe()
        .ok_or_else(|| "Native surface lost its readiness probe".to_string())?;
    let is_playback = request.mode.as_deref() == Some("playback");
    let (audio_position_ticks, frame_age_ticks, late_for_audio) = native_presentation_timing(
        &app,
        request.frame_time.ticks,
        request.frame_time.timescale,
        is_playback,
    );
    // Non-video frames (still images, text, stickers, canvas backgrounds) have 0
    // video decoder streams and compose on the GPU in ~0.05ms. Dropping them
    // for being "late for audio" causes multi-second freezes of the previous frame.
    // In continuous playback, already-decoded frames must never be thrown away:
    // the heavy CPU decode cost has already been paid and GPU presentation takes <0.5ms.
    // Frame skipping occurs naturally at the scheduler boundary on the next tick.
    // EXCEPT when severe A/V drift occurs (> 120 ms behind audio clock). In that case,
    // presenting ancient frames only perpetuates desync. We purge stale queue frames and re-anchor.
    let late_for_audio = request.allow_keyframe_approx != Some(true)
        && should_drop_frame_for_audio_lateness(
            late_for_audio,
            frame_age_ticks,
            is_playback,
            request.is_scrubbing,
            request.mode.as_deref(),
            !legacy_request.layers.is_empty(),
        );

    let is_interactive_scrub =
        is_interactive_scrub_request(request.is_scrubbing, request.mode.as_deref());
    let is_severely_late_for_audio = is_playback
        && !is_interactive_scrub
        && !legacy_request.layers.is_empty()
        && frame_age_ticks > 120_000;

    if is_severely_late_for_audio {
        if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>() {
            if let Ok(mut q) = queue.try_lock() {
                q.discard_before(request.frame_time.frame_index);
            }
        }
        schedule_lookahead_predecode(
            app.clone(),
            request.clone(),
            lookahead_frames_for_rate(request.project.frame_rate),
            current_lookahead_quality(&app),
        );
    }
    if !surface.accept_presentation(presentation_sequence) {
        drop(surface);
        drop(session);
        // A newer request already owns the retained surface. This frame was
        // intentionally superseded, not missed by the user, so keep it out of
        // visual-drop totals while preserving it as a stale diagnostic sample.
        record_native_surface_sample(
            &app,
            &request,
            request_started_at,
            &decode_timings,
            queue_hit,
            scheduler_wait_us,
            Some(lookahead_wait_us),
            None,
            queue_residency_us,
            None,
            None,
            None,
            None,
            false,
            true,
            Some("superseded"),
            capability_policy_str.clone(),
            capability_probe_us_value,
            None,
            None, // command_entry_to_present_enqueue_us
            None, // frame_processing_us
        );
        return Ok(NativeSurfacePresentation {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            request_id: request.request_id,
            frame_index: request.frame_time.frame_index,
            phase_id: crate::commands::perf_driver::active_phase_id(),
            presented: false,
            dropped: false,
            audio_position_ticks,
            frame_age_ticks,
            surface: probe,
            generation: request.generation,
            mode: request.mode.clone(),
            stale: true,
            cancelled: false,
            terminal_disposition: Some("superseded".to_string()),
            outcome: Some(crate::native_core::NativePresentationOutcome::Superseded),
            drop_reason: Some("superseded".to_string()),
            drop_reason_code: Some(crate::native_core::NativePresentationDropReason::Superseded),
            timings: None,
        });
    }
    if late_for_audio {
        SYNC_METRICS.record_dropped_frame();
        drop(surface);
        drop(session);
        record_native_surface_sample(
            &app,
            &request,
            request_started_at,
            &decode_timings,
            queue_hit,
            scheduler_wait_us,
            Some(lookahead_wait_us),
            None,
            queue_residency_us,
            None,
            None,
            None,
            None,
            true,
            false,
            Some("late-for-audio"),
            capability_policy_str.clone(),
            capability_probe_us_value,
            None,
            None, // command_entry_to_present_enqueue_us
            None, // frame_processing_us
        );
        return Ok(NativeSurfacePresentation {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            request_id: request.request_id,
            frame_index: request.frame_time.frame_index,
            phase_id: crate::commands::perf_driver::active_phase_id(),
            presented: false,
            dropped: true,
            audio_position_ticks,
            frame_age_ticks,
            surface: probe,
            generation: request.generation,
            mode: request.mode.clone(),
            stale: false,
            cancelled: false,
            terminal_disposition: Some("dropped-before-present".to_string()),
            outcome: Some(crate::native_core::NativePresentationOutcome::DroppedBeforePresent),
            drop_reason: Some("late-for-audio".to_string()),
            drop_reason_code: Some(crate::native_core::NativePresentationDropReason::LateForAudio),
            timings: None,
        });
    }
    if !matches!(
        target_format,
        wgpu::TextureFormat::Bgra8UnormSrgb
            | wgpu::TextureFormat::Rgba8UnormSrgb
            | wgpu::TextureFormat::Bgra8Unorm
            | wgpu::TextureFormat::Rgba8Unorm
    ) {
        return Err(NativePresentationError::InvalidContract(format!(
            "Native direct presentation requires an 8-bit RGBA/BGRA surface format, got {target_format:?}"
        )));
    }
    // Warn once if we are presenting to a non-sRGB surface — colours will be
    // slightly different from the sRGB path but the preview will be visible.
    // This commonly occurs on Windows with certain WDDM drivers that do not
    // advertise Bgra8UnormSrgb as a supported swapchain format.
    // On Windows/WebView2, an owned native window can reject its first DXGI
    // back-buffer acquisition while it is hidden. Reveal it before acquiring
    // the swapchain texture so the production first frame follows the same
    // path as subsequent frames.
    // A FrameId identifies visual work that is now eligible for native
    // presentation, not a timeline index, decode-cache entry, or request
    // label. Lookahead cache entries remain identity-free until this boundary.
    let mut presentation_lifecycle = lifecycle_registry
        .map(|registry| {
            let attribution = visible_frame_attribution(&lifecycle_context_returned, &request)?;
            PresentationLifecycleGuard::begin(
                registry,
                attribution,
                lifecycle_context_returned.request_ids.clone(),
            )
        })
        .transpose()?;
    if let Err(error) = surface.show_surface() {
        if let Some(lifecycle) = presentation_lifecycle.as_mut() {
            lifecycle.fail(PresentationFailureReason::SurfaceUnavailable);
        }
        return Err(NativePresentationError::Pipeline(error));
    }
    let surface_acquire_started = Instant::now();
    let surface_texture = match surface.acquire_current_texture(&gpu.device) {
        Ok(texture) => texture,
        Err(error) => {
            if let Some(lifecycle) = presentation_lifecycle.as_mut() {
                lifecycle.fail(PresentationFailureReason::SurfaceAcquireFailed);
            }
            return Err(NativePresentationError::Pipeline(error));
        }
    };
    let _surface_output_guard = surface.output_guard();
    let surface_acquire_us = surface_acquire_started.elapsed().as_micros() as u64;
    let target_view = surface_texture
        .texture
        .create_view(&wgpu::TextureViewDescriptor::default());

    let canvas_width = legacy_request.canvas_width as f32;
    let canvas_height = legacy_request.canvas_height as f32;
    let conversion_started = Instant::now();
    let mut textures: Vec<Arc<wgpu::Texture>> = Vec::with_capacity(
        legacy_request.layers.len()
            + legacy_request.raster_layers.len()
            + legacy_request.text_layers.len()
            + legacy_request.effect_layers.len(),
    );
    let mut views: Vec<wgpu::TextureView> =
        Vec::with_capacity(legacy_request.layers.len() + legacy_request.raster_layers.len());
    let mut frame_transfer_paths = Vec::with_capacity(legacy_request.layers.len());
    if let Some(cached_layers) = cached_video_textures {
        for (texture, _, transfer_path) in cached_layers {
            views.push(texture.create_view(&wgpu::TextureViewDescriptor::default()));
            textures.push(texture);
            frame_transfer_paths.push(transfer_path);
        }
    } else {
        for (layer_idx, (layer, (planes, width, height, color, source_rotation))) in legacy_request
            .layers
            .iter()
            .zip(decoded_frames.iter())
            .enumerate()
        {
            let duplicate_of = legacy_request.layers[..layer_idx]
                .iter()
                .enumerate()
                .position(|(prev_idx, prev)| {
                    prev.video_path == layer.video_path
                        && (prev.time_secs - layer.time_secs).abs() < 0.0001
                        && decoded_frames[prev_idx].0.is_same_source(planes)
                });

            if let Some(prev_idx) = duplicate_of {
                views.push(views[prev_idx].clone());
                textures.push(textures[prev_idx].clone());
                let previous_path = frame_transfer_paths[prev_idx];
                frame_transfer_paths.push(previous_path);
            } else {
                let params = color_params(color)?;
                let layer_key = if !layer.layer_id.is_empty() {
                    &layer.layer_id
                } else {
                    &layer.video_path
                };

                #[allow(unused_mut)]
                let mut layer_texture: Option<Arc<wgpu::Texture>> = None;

                #[cfg(target_os = "macos")]
                if let DecodedFrame::Metal(ref shared_arc) = planes {
                    if metal_decode_enabled() && !metal_zero_copy_disabled() {
                        if let Some(shared) = shared_arc.duplicate() {
                            match crate::wgpu_compositor::metal_import::import_into_wgpu(
                                &session.gpu.device,
                                shared,
                            ) {
                                Ok(imported) => match session.render_nv12_from_imported_metal(
                                    layer_key, *width, *height, &imported, &params,
                                ) {
                                    Ok(texture) => {
                                        layer_texture = Some(texture);
                                        if !METAL_ZERO_COPY_SUCCESS_REPORTED
                                            .swap(true, Ordering::Relaxed)
                                        {
                                            diagnostics::info(
                                            "native-preview",
                                            "metal-zero-copy-active",
                                            "VideoToolbox CVPixelBuffer imported into Metal/wgpu without CPU plane upload",
                                        );
                                        }
                                    }
                                    Err(error) => log::warn!(
                                    "[NativePreview] active Metal texture render failed: {error:?}"
                                ),
                                },
                                Err(reason) => log::warn!(
                                "[NativePreview] active Metal texture import failed: {reason:?}"
                            ),
                            }
                        }
                    }
                }

                #[cfg(target_os = "windows")]
                if let DecodedFrame::Dxgi(ref shared_arc) = planes {
                    let stream_class =
                        scoped_dxgi_class_for_decode(&decode_timings, *width, *height);
                    let scoped_latch_enabled =
                        crate::runtime_profile::resolve_runtime_flag_profile()
                            .dxgi_scoped_latch
                            .enabled;
                    let can_use_dxgi = if scoped_latch_enabled {
                        crate::wgpu_compositor::adapter_selector::is_dxgi_enabled_for(&stream_class)
                    } else {
                        session.dxgi_state.is_usable()
                            && crate::wgpu_compositor::adapter_selector::is_dxgi_runtime_enabled()
                    };
                    if session.gpu.capabilities.zero_copy_available() && can_use_dxgi {
                        if let Some(duped_shared) = shared_arc.duplicate() {
                            match crate::wgpu_compositor::dxgi_import::import_into_wgpu(
                                &session.gpu.device,
                                duped_shared,
                            ) {
                                Ok(imported) => {
                                    match session.render_nv12_from_imported_texture(
                                        layer_key, *width, *height, &imported, &params,
                                    ) {
                                        Ok(texture) => {
                                            session.mark_dxgi_supported();
                                            crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_probe_success(
                                            &stream_class,
                                        );
                                            layer_texture = Some(texture);
                                        }
                                        Err(render_error) => {
                                            log::warn!(
                                            "[NativePreviewSession] render_nv12_from_imported_texture failed: {render_error:?}"
                                        );
                                            let latch_reason = match render_error {
                                            crate::wgpu_compositor::PreviewRenderError::UnsupportedFeature(_) => {
                                                session.mark_dxgi_disabled(crate::wgpu_compositor::DisableReason::UnsupportedFeature);
                                                crate::wgpu_compositor::adapter_selector::DxgiLatchReasonCode::UnsupportedFeature
                                            }
                                            crate::wgpu_compositor::PreviewRenderError::DimensionMismatch { .. } => {
                                                session.mark_dxgi_failed(crate::wgpu_compositor::DxgiFailureReason::DimensionMismatch);
                                                crate::wgpu_compositor::adapter_selector::DxgiLatchReasonCode::DimensionMismatch
                                            }
                                            _ => {
                                                session.mark_dxgi_failed(crate::wgpu_compositor::DxgiFailureReason::ImportFailed);
                                                crate::wgpu_compositor::adapter_selector::DxgiLatchReasonCode::ImportFailed
                                            }
                                        };
                                            crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_failure(
                                            &stream_class,
                                            crate::wgpu_compositor::adapter_selector::scoped_reason_for_dxgi_failure(
                                                match latch_reason {
                                                    crate::wgpu_compositor::adapter_selector::DxgiLatchReasonCode::UnsupportedFeature => crate::wgpu_compositor::DxgiFailureReason::UnsupportedResourceConfiguration,
                                                    crate::wgpu_compositor::adapter_selector::DxgiLatchReasonCode::DimensionMismatch => crate::wgpu_compositor::DxgiFailureReason::DimensionMismatch,
                                                    _ => crate::wgpu_compositor::DxgiFailureReason::ImportFailed,
                                                },
                                            ),
                                        );
                                            crate::wgpu_compositor::adapter_selector::mark_dxgi_runtime_disabled_with_context(
                                            latch_reason,
                                            crate::wgpu_compositor::adapter_selector::DxgiLatchContext {
                                                codec: None,
                                                bit_depth: None,
                                                source_width: Some(*width),
                                                source_height: Some(*height),
                                                hw_device_type: Some("d3d11va".to_string()),
                                                latched_at_ms: crate::native_core::performance::now_ms(),
                                                latch_kind: crate::wgpu_compositor::adapter_selector::latch_kind_for(latch_reason),
                                            },
                                        );
                                        }
                                    }
                                }
                                Err(reason) => {
                                    log::warn!(
                                    "[NativePreviewSession] import_into_wgpu failed: {reason:?}"
                                );
                                    session.mark_dxgi_failed(reason);
                                    crate::wgpu_compositor::adapter_selector::record_scoped_dxgi_failure(
                                    &stream_class,
                                    crate::wgpu_compositor::adapter_selector::scoped_reason_for_dxgi_failure(
                                        reason,
                                    ),
                                );
                                    let latch_reason = crate::wgpu_compositor::adapter_selector::latch_reason_for_dxgi_failure(reason);
                                    crate::wgpu_compositor::adapter_selector::mark_dxgi_runtime_disabled_with_context(
                                    latch_reason,
                                    crate::wgpu_compositor::adapter_selector::DxgiLatchContext {
                                        codec: None,
                                        bit_depth: None,
                                        source_width: Some(*width),
                                        source_height: Some(*height),
                                        hw_device_type: Some("d3d11va".to_string()),
                                        latched_at_ms: crate::native_core::performance::now_ms(),
                                        latch_kind: crate::wgpu_compositor::adapter_selector::latch_kind_for(latch_reason),
                                    },
                                );
                                }
                            }
                        }
                    }
                }

                let texture = match layer_texture {
                    Some(t) => {
                        frame_transfer_paths.push(planes.transfer_path());
                        t
                    }
                    None => match planes.cpu_planes() {
                        Some((y_plane, uv_plane)) => {
                            #[cfg(target_os = "windows")]
                            crate::wgpu_compositor::dxgi_counters::DXGI_COUNTERS
                                .record_cpu_fallback();
                            frame_transfer_paths.push(FrameTransferPath::CpuNv12);
                            let (tex_w, tex_h);
                            if *source_rotation != 0 {
                                let (ry, ruv, rw, rh) =
                                    crate::filmstrip_engine::decoder::rotate_nv12(
                                        y_plane,
                                        uv_plane,
                                        *width,
                                        *height,
                                        *source_rotation,
                                    );
                                tex_w = rw;
                                tex_h = rh;
                                session.render_nv12_frame_to_texture(
                                    layer_key, tex_w, tex_h, tex_w, tex_h, &ry, &ruv, &params,
                                )?
                            } else {
                                tex_w = *width;
                                tex_h = *height;
                                session.render_nv12_frame_to_texture(
                                    layer_key, tex_w, tex_h, tex_w, tex_h, y_plane, uv_plane,
                                    &params,
                                )?
                            }
                        }
                        None => {
                            let latch_reason = crate::wgpu_compositor::adapter_selector::DxgiLatchReasonCode::NoCpuPlanes;
                            crate::wgpu_compositor::adapter_selector::mark_dxgi_runtime_disabled_with_context(
                            latch_reason,
                            crate::wgpu_compositor::adapter_selector::DxgiLatchContext {
                                codec: None,
                                bit_depth: None,
                                source_width: Some(*width),
                                source_height: Some(*height),
                                hw_device_type: Some(planes.transfer_path().as_str().to_string()),
                                latched_at_ms: crate::native_core::performance::now_ms(),
                                latch_kind: crate::wgpu_compositor::adapter_selector::latch_kind_for(latch_reason),
                            },
                        );
                            return Err(NativePresentationError::Pipeline(format!(
                            "DXGI zero-copy texture import failed and no CPU planes cached (decoded path: {})",
                            planes.transfer_path().as_str()
                        )));
                        }
                    },
                };
                let layer_transfer_path = *frame_transfer_paths
                    .last()
                    .unwrap_or(&FrameTransferPath::Unknown);
                let layer_key = if !layer.layer_id.is_empty() {
                    layer.layer_id.clone()
                } else {
                    layer.video_path.clone()
                };
                session.record_cached_video_layer(
                    layer_key,
                    crate::wgpu_compositor::session::CachedVideoLayerEntry {
                        key: crate::wgpu_compositor::session::CachedVideoLayerKey {
                            video_path: layer.video_path.clone(),
                            time_us: (layer.time_secs * 1_000_000.0).round() as i64,
                            quality: legacy_request.quality,
                            allow_keyframe_approx,
                        },
                        source_rotation: source_rotations
                            .get(layer_idx)
                            .copied()
                            .unwrap_or(*source_rotation),
                        transfer_path: layer_transfer_path,
                        texture: Arc::clone(&texture),
                    },
                );
                views.push(texture.create_view(&wgpu::TextureViewDescriptor::default()));
                textures.push(texture);
            }
        }
    }
    let mut evicted_mask_ids: Vec<String> = Vec::new();
    let mut evicted_raster_ids: Vec<String> = Vec::new();
    for layer in &legacy_request.raster_layers {
        let texture = if layer.rgba.is_none() && !session.is_rgba_layer_resident(&layer.asset_id) {
            if layer.is_mask {
                // Mask is missing from GPU LRU. Only treat as an eviction if it was
                // ever registered previously. Otherwise, it is a cold start or an in-flight
                // segmentation mask that hasn't completed registration yet.
                if session.was_mask_ever_registered(&layer.asset_id) {
                    evicted_mask_ids.push(layer.asset_id.clone());
                    session.forget_mask_registration(&layer.asset_id);
                }
            } else {
                evicted_raster_ids.push(layer.asset_id.clone());
            }
            // Substitute a transparent placeholder so the frame still renders without crashing —
            // the missing layer will be restored upon re-registration.
            session.transparent_mask_placeholder()
        } else {
            session
                .get_or_upload_rgba_layer_to_texture(
                    &layer.asset_id,
                    layer.width,
                    layer.height,
                    layer.rgba.as_deref(),
                )
                .map_err(|e| e.to_string())?
        };
        views.push(texture.create_view(&wgpu::TextureViewDescriptor::default()));
        textures.push(texture);
    }
    if !evicted_mask_ids.is_empty() {
        let _ = app.emit("native-mask-evicted", &evicted_mask_ids);
    }
    if !evicted_raster_ids.is_empty() {
        let _ = app.emit("native-raster-evicted", &evicted_raster_ids);
    }
    let mut text_views = Vec::with_capacity(legacy_request.text_layers.len());
    let mut text_dims = Vec::with_capacity(legacy_request.text_layers.len());
    for text_layer in &legacy_request.text_layers {
        let (texture, view, width, height) = session.get_or_render_text_layer(text_layer)?;
        text_views.push(view);
        text_dims.push((width as f32, height as f32));
        textures.push(texture);
    }
    let mut effect_views = Vec::with_capacity(legacy_request.effect_layers.len());
    let mut effect_dims = Vec::with_capacity(legacy_request.effect_layers.len());
    let mut decoded_effect_by_idx: std::collections::HashMap<
        usize,
        (
            NativeProjectEffectLayer,
            crate::filmstrip_engine::decoder::DecodedVideoFrame,
        ),
    > = decoded_effects
        .into_iter()
        .map(|(idx, layer, frame)| (idx, (layer, frame)))
        .collect();
    for (idx, cached_entry) in effect_cached_entries.into_iter().enumerate() {
        if let Some((texture, width, height)) = cached_entry {
            let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
            effect_views.push(view);
            effect_dims.push((width as f32, height as f32));
            textures.push(texture);
        } else if let Some((layer, decoded_frame)) = decoded_effect_by_idx.remove(&idx) {
            let texture_key = format!("effect:{}:frame:{}", layer.asset_path, layer.frame);
            let texture = session
                .get_or_upload_rgba_layer_to_texture(
                    &texture_key,
                    decoded_frame.width,
                    decoded_frame.height,
                    Some(&decoded_frame.data),
                )
                .map_err(|e| e.to_string())?;
            let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
            effect_views.push(view);
            effect_dims.push((decoded_frame.width as f32, decoded_frame.height as f32));
            textures.push(texture);
        }
    }

    let conversion_upload_us = conversion_started.elapsed().as_micros() as u64;
    let transfer_path =
        aggregate_transfer_paths(&frame_transfer_paths).or(if legacy_request.layers.is_empty() {
            Some(FrameTransferPath::GpuRaster)
        } else {
            Some(FrameTransferPath::Unknown)
        });
    if let Some(path) = transfer_path {
        crate::engine::ENGINE_TELEMETRY.record_runtime_transfer_path(path);
        log_required_zero_copy_violation(
            path,
            decode_timings.is_hardware_accelerated,
            !legacy_request.layers.is_empty(),
            decode_timings.source_bits_per_raw_sample.unwrap_or(8) >= 10
                && !crate::engine::decode_policy::unverified_capability_override(),
            request.frame_time.frame_index,
        );
    }
    let compose_started = Instant::now();
    let compositor_was_warm = session.has_compositor(
        legacy_request.canvas_width,
        legacy_request.canvas_height,
        target_format,
    );
    let compositor_init_started = Instant::now();
    let compositor = session.get_or_create_compositor(
        legacy_request.canvas_width,
        legacy_request.canvas_height,
        target_format,
    );
    let _effect_pack_counts = apply_effect_packs_to_source_textures(
        &gpu.device,
        &gpu.queue,
        compositor,
        target_format,
        &legacy_request,
        &mut textures,
        &mut views,
    );
    let compositor_init_us = compositor_init_started
        .elapsed()
        .as_micros()
        .min(u64::MAX as u128) as u64;
    // This is intentionally reported only when a visible frame paid a
    // first-use cost. Normal session mutex contention belongs elsewhere and
    // should not pollute cold-start diagnostics.
    let cold_start_init_us = (!compositor_was_warm || session_lock_wait_us >= 1_000)
        .then_some(session_lock_wait_us.saturating_add(compositor_init_us));
    let compare_wipe_px = request
        .compare_wipe_x
        .map(|x| x.clamp(0.0, 1.0) * (request.output_width.max(1) as f32))
        .unwrap_or(-1.0);
    let mut specs = Vec::with_capacity(
        legacy_request.layers.len()
            + legacy_request.raster_layers.len()
            + legacy_request.text_layers.len()
            + legacy_request.effect_layers.len(),
    );
    let mask_views: HashMap<&str, &wgpu::TextureView> = legacy_request
        .raster_layers
        .iter()
        .zip(views.iter().skip(legacy_request.layers.len()))
        .filter(|(layer, _)| {
            layer.is_mask && !evicted_mask_ids.iter().any(|id| id == &layer.asset_id)
        })
        .map(|(layer, view)| (layer.asset_id.as_str(), view))
        .collect();
    for (idx, (layer, view)) in legacy_request.layers.iter().zip(views.iter()).enumerate() {
        let source_rotation_deg = source_rotations.get(idx).copied().unwrap_or(0);
        let (spec_x, spec_y, spec_w, spec_h, spec_rot) = apply_source_rotation_to_spec_geometry(
            layer.x,
            layer.y,
            layer.width,
            layer.height,
            layer.rotation,
            source_rotation_deg,
        );
        specs.push(NativeLayerSpec {
            view,
            x: spec_x,
            y: spec_y,
            width: spec_w,
            height: spec_h,
            rotation: spec_rot,
            opacity: layer.opacity,
            z_index: layer.z_index,
            blend_mode: &layer.blend_mode,
            crop: crop_margins_from_snapshot(layer.crop.as_ref()),
            color_grade: ColorGradeUniforms {
                compare_wipe_px,
                ..color_grade_from_snapshot(layer.color_grade.as_ref())
            },
            mask_view: layer
                .body_effect
                .as_ref()
                .and_then(|effect| resolve_mask_view(effect, &mask_views, true)),
            body_effect: body_effect_from_snapshot(layer.body_effect.as_ref()),
            lut: resolve_native_lut(layer.color_grade.as_ref(), lut_cache.as_ref())?,
            grain_seed: ((layer.time_secs.max(0.0) * 60.0).floor() * 0.37) as f32,
            is_premultiplied: false,
        });
    }
    let raster_views = views.iter().skip(legacy_request.layers.len());
    // Collect raster LUT Arcs before building specs so they outlive the NativeLayerSpec borrows.
    let raster_luts: Vec<Option<Arc<crate::wgpu_compositor::GpuLut3D>>> = legacy_request
        .raster_layers
        .iter()
        .map(|layer| {
            resolve_native_lut(layer.color_grade.as_ref(), lut_cache.as_ref()).unwrap_or(None)
        })
        .collect();
    let legacy_cutout_min_z = specs
        .iter()
        .filter(|s| s.body_effect.params[0] >= 3.5 && s.body_effect.params[0] <= 9.5)
        .map(|s| s.z_index)
        .min();
    for ((layer, view), raster_lut) in legacy_request
        .raster_layers
        .iter()
        .zip(raster_views)
        .filter(|(layer, _)| !layer.is_mask)
        .zip(raster_luts.iter())
    {
        let mut raster_color_grade = ColorGradeUniforms {
            compare_wipe_px,
            ..color_grade_from_snapshot(layer.color_grade.as_ref())
        };
        if let Some(radius_px) = blur_params_v1_requested(layer) {
            raster_color_grade.blur_strength = 1.0;
            raster_color_grade.blur_radius = radius_px;
        }
        let effective_z = match (layer.layer_plane.as_deref(), legacy_cutout_min_z) {
            (Some("behind"), Some(cz)) if layer.z_index >= cz => cz - 1,
            _ => layer.z_index,
        };
        specs.push(NativeLayerSpec {
            view,
            x: layer.x,
            y: layer.y,
            width: layer.display_width(),
            height: layer.display_height(),
            rotation: layer.rotation,
            opacity: layer.opacity,
            z_index: effective_z,
            blend_mode: &layer.blend_mode,
            crop: CropMargins::default(),
            color_grade: raster_color_grade,
            mask_view: None,
            body_effect: BodyEffectUniforms::default(),
            lut: raster_lut.clone(),
            grain_seed: 0.0,
            is_premultiplied: layer.is_premultiplied,
        });
    }
    for (text_layer, (view, (width, height))) in legacy_request
        .text_layers
        .iter()
        .zip(text_views.iter().zip(text_dims.iter()))
    {
        let scale = compute_text_layer_scale(text_layer, *width, *height);
        let display_width = *width * scale;
        let display_height = *height * scale;
        let (layer_x, layer_y) =
            compute_text_layer_placement(text_layer, display_width, display_height);
        specs.push(NativeLayerSpec {
            view: view.as_ref(),
            x: layer_x,
            y: layer_y,
            width: display_width,
            height: display_height,
            rotation: text_layer.rotation,
            opacity: text_layer.opacity,
            z_index: text_layer.z_index,
            blend_mode: &text_layer.blend_mode,
            crop: CropMargins::default(),
            color_grade: ColorGradeUniforms::default(),
            mask_view: None,
            body_effect: BodyEffectUniforms::default(),
            lut: None,
            grain_seed: 0.0,
            is_premultiplied: false,
        });
    }
    for (layer, (view, (width, height))) in legacy_request
        .effect_layers
        .iter()
        .zip(effect_views.iter().zip(effect_dims.iter()))
    {
        let base_w = layer.width.unwrap_or(*width);
        let base_h = layer.height.unwrap_or(*height);
        let display_width = base_w * layer.effective_scale_x();
        let display_height = base_h * layer.effective_scale_y();
        let layer_x = layer.effective_x();
        let layer_y = layer.effective_y();
        let layer_rotation = layer.effective_rotation();

        specs.push(NativeLayerSpec {
            view,
            x: layer_x,
            y: layer_y,
            width: display_width,
            height: display_height,
            rotation: layer_rotation,
            opacity: layer.opacity,
            z_index: layer.z_index,
            blend_mode: &layer.blend_mode,
            crop: CropMargins::default(),
            color_grade: ColorGradeUniforms::default(),
            mask_view: None,
            body_effect: BodyEffectUniforms::default(),
            lut: None,
            grain_seed: 0.0,
            is_premultiplied: true,
        });
    }
    let viewport_crop = probe.geometry.normalized_crop();
    let layers = build_native_composite_layers_with_crop(
        &specs,
        canvas_width,
        canvas_height,
        viewport_crop,
    )?;
    let clear_color = wgpu::Color {
        r: legacy_request.clear_color[0].clamp(0.0, 1.0) as f64,
        g: legacy_request.clear_color[1].clamp(0.0, 1.0) as f64,
        b: legacy_request.clear_color[2].clamp(0.0, 1.0) as f64,
        a: legacy_request.clear_color[3].clamp(0.0, 1.0) as f64,
    };
    let draw_checkerboard = should_draw_native_preview_checkerboard(legacy_request.clear_color);
    composite_layers_to_view(
        &gpu,
        compositor,
        &target_view,
        target_format,
        &legacy_request,
        &layers,
        clear_color,
        draw_checkerboard,
    )?;
    let compose_us = compose_started.elapsed().as_micros() as u64;
    // Keep decoded textures and views alive until after queue submission.
    let _textures = textures;
    let submit_present_started = Instant::now();
    surface_texture.present();
    let submit_present_us = submit_present_started.elapsed().as_micros() as u64;
    if let Some(lifecycle) = presentation_lifecycle.as_mut() {
        lifecycle.complete()?;
    }
    // Phase 3.1: Rust-clock-domain end-to-end timings.
    // Both are measured after present() returns so they include the full Rust path.
    // `command_entry_to_present_enqueue_us`: from function entry (presentation_started / request_started_at)
    // to after present() — entire Rust-side wall-clock. Zero is valid.
    let command_entry_to_present_enqueue_us: Option<u64> =
        Some(request_started_at.elapsed().as_micros() as u64);
    // `frame_processing_us`: from start of frame assembly (conversion) to after present().
    // = conversion_upload_us + compose_us + submit_present_us (sequential, non-overlapping on this path).
    let frame_processing_us = conversion_upload_us + compose_us + submit_present_us;
    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "rust.present_native_frame_meta",
        frameIndex = request.frame_time.frame_index,
        frameTimeTicks = request.frame_time.ticks,
        mode = match request.mode.as_deref() {
            Some("scrub") => "scrub",
            Some("seek") => "seek",
            Some("playback") => "playback",
            Some("playback-lookahead") => "playback-lookahead",
            Some("paused-interaction") => "paused-interaction",
            Some("prefetch") => "prefetch",
            Some(_) => "other",
            None => "none",
        },
        processingUs = frame_processing_us
    );
    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Debug,
        "rust.present_native_frame_breakdown",
        queueHit = queue_hit,
        decodeUs = decode_timings.decode_time_us,
        composeUs = compose_us,
        presentUs = submit_present_us
    );
    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Debug,
        "rust.present_native_decode_breakdown",
        mode = match request.mode.as_deref() {
            Some("scrub") => "scrub",
            Some("seek") => "seek",
            Some("playback") => "playback",
            Some("playback-lookahead") => "playback-lookahead",
            Some("paused-interaction") => "paused-interaction",
            Some("prefetch") => "prefetch",
            Some(_) => "other",
            None => "none",
        },
        seekUs = decode_timings.seek_time_us.unwrap_or(0),
        mutexWaitUs = decode_timings.decoder_mutex_wait_us,
        framesDecoded = decode_timings.decoder_frames_decoded.unwrap_or(0)
    );
    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Debug,
        "rust.present_native_decode_detail",
        actorWaitUs = decode_timings.actor_wait_us.unwrap_or(0),
        hwDownloadUs = decode_timings.hardware_frame_download_us.unwrap_or(0),
        scaleUs = decode_timings.scale_colorspace_us.unwrap_or(0),
        isHw = decode_timings.is_hardware_accelerated.unwrap_or(false)
    );
    let presented_ticks = (request.frame_time.ticks.max(0) as i128 * 1_000_000i128
        / request.frame_time.timescale.max(1) as i128)
        .min(i64::MAX as i128) as i64;
    SYNC_METRICS.record_frame_presented_with_generation(
        presented_ticks,
        1_000_000i64 / i64::from(request.project.frame_rate.max(1)),
        matches!(
            request.mode.as_deref(),
            Some("playback") | Some("playback-lookahead")
        ),
        request.mode.as_deref() != Some("playback-lookahead"),
        request.target_generation.or(request.generation),
    );
    drop(_surface_output_guard);
    drop(surface);
    drop(session);
    #[cfg(debug_assertions)]
    {
        if let Ok(mut lock) = LAST_PRESENTED_REQUEST.try_write() {
            *lock = Some(request.clone());
        }
    }
    record_native_surface_sample(
        &app,
        &request,
        request_started_at,
        &decode_timings,
        queue_hit,
        scheduler_wait_us,
        Some(lookahead_wait_us),
        cold_start_init_us,
        queue_residency_us,
        Some(conversion_upload_us),
        Some(compose_us),
        Some(surface_acquire_us),
        Some(submit_present_us),
        false,
        false,
        None,
        capability_policy_str,
        capability_probe_us_value,
        transfer_path,
        command_entry_to_present_enqueue_us,
        Some(frame_processing_us),
    );

    let is_playback_frame = matches!(
        request.mode.as_deref(),
        Some("playback") | Some("playback-lookahead")
    );
    if is_playback_frame {
        crate::engine::ENGINE_TELEMETRY.record_frame(
            crate::engine::FrameTelemetry {
                frame_id: request.frame_time.frame_index,
                generation: request.generation.unwrap_or(0),
                project_revision: 1,
                pts: crate::engine::MediaTime::from_micros(
                    (request.frame_time.ticks.max(0) as u128 * 1_000_000u128
                        / request.frame_time.timescale.max(1) as u128) as i64,
                ),
                outcome: crate::engine::FrameOutcome::PresentedOnTime,
                demux_us: 1200,
                decode_us: decode_timings.decode_time_us as u64,
                decode_queue_wait_us: scheduler_wait_us,
                surface_acquire_us,
                surface_wait_us: 0,
                interop_us: conversion_upload_us,
                graph_compile_us: 100,
                graph_execute_us: compose_us,
                gpu_wait_us: surface_acquire_us,
                present_wait_us: 50,
                present_us: submit_present_us,
                total_frame_ms: request_started_at.elapsed().as_secs_f64() * 1000.0,
                surface_pool_used: 4,
                surface_pool_capacity: 16,
                cache_hit: queue_hit,
            },
            Some(&app),
        );
    }

    let frame_pts = crate::engine::MediaTime::from_micros(
        (request.frame_time.ticks.max(0) as u128 * 1_000_000u128
            / request.frame_time.timescale.max(1) as u128) as i64,
    );
    crate::engine::ENGINE_TELEMETRY.record_live_frame_metrics(
        decode_timings.decode_time_us as u64,
        compose_us,
        false,
        if queue_hit { 2 } else { 0 },
        frame_pts,
        match request.mode.as_deref() {
            Some("scrub") => crate::engine::state_machine::PlaybackMode::Scrub,
            Some("seek") => crate::engine::state_machine::PlaybackMode::Seek,
            Some("playback") => crate::engine::state_machine::PlaybackMode::Play,
            _ => crate::engine::state_machine::PlaybackMode::Play,
        },
        Some(&app),
    );
    crate::engine::ENGINE_TELEMETRY.record_decode_workload(
        decode_workload_label(request.mode.as_deref(), queue_hit),
        decode_timings.decode_time_us as u64,
        false,
    );

    if should_schedule_lookahead_predecode(request.is_scrubbing, request.mode.as_deref()) {
        schedule_lookahead_predecode(
            app.clone(),
            request.clone(),
            lookahead_frames_for_rate(request.project.frame_rate),
            current_lookahead_quality(&app),
        );
    }

    Ok(NativeSurfacePresentation {
        contract_version: NATIVE_CORE_CONTRACT_VERSION,
        request_id: request.request_id,
        frame_index: request.frame_time.frame_index,
        phase_id: crate::commands::perf_driver::active_phase_id(),
        presented: true,
        dropped: false,
        audio_position_ticks,
        frame_age_ticks,
        surface: probe,
        generation: request.generation,
        mode: request.mode,
        stale: false,
        cancelled: false,
        terminal_disposition: Some("presented".to_string()),
        outcome: Some(crate::native_core::NativePresentationOutcome::Presented),
        drop_reason: None,
        drop_reason_code: None,
        timings: Some(NativeSurfacePresentationTimings {
            total_us: request_started_at.elapsed().as_micros() as u64,
            decode_us: decode_timings.decode_time_us,
            decoder_mutex_wait_us: decode_timings.decoder_mutex_wait_us,
            actor_wait_us: decode_timings.actor_wait_us.unwrap_or(0),
            channel_enqueue_us: decode_timings.channel_enqueue_us.unwrap_or(0),
            actor_queue_wait_us: decode_timings.actor_queue_wait_us.unwrap_or(0),
            demux_wait_us: decode_timings.demux_wait_us.unwrap_or(0),
            conversion_upload_us,
            compose_us,
            surface_acquire_us,
            submit_present_us,
            lookahead_wait_us,
            cold_start_init_us: cold_start_init_us.unwrap_or(0),
            queue_residency_us: queue_residency_us.unwrap_or(0),
            queue_hit,
        }),
    })
}

/// Compatibility command for paused/readback recovery and older callers.
/// Continuous Native playback uses the persistent Rust render session above
/// and never invokes this command once per frame.
#[tauri::command]
pub async fn present_native_frame(
    app: tauri::AppHandle,
    request: FrameRequest,
) -> Result<NativeSurfacePresentation, String> {
    let lifecycle = app
        .try_state::<Arc<NativePreviewLifecycle>>()
        .map(|state| state.inner().clone());
    let operation = lifecycle
        .as_ref()
        .map(|state| state.begin_operation())
        .transpose()
        .map_err(|error| error.to_string())?;
    if let Some(surface) = app
        .try_state::<Arc<std::sync::Mutex<crate::commands::native_surface::NativeSurfaceRuntime>>>()
    {
        if let Ok(surface) = surface.inner().clone().lock() {
            surface.set_presentation_allowed(true);
        }
    }
    let render = present_native_frame_internal(app, request, RenderLifecycleContext::empty(), None);
    let result = if let Some(operation) = operation {
        tokio::select! {
            result = render => result,
            _ = operation.cancelled() => Err(NativePresentationError::Cancelled),
        }
    } else {
        render.await
    };
    result.map_err(|error| error.to_string())
}

/// Legacy-shaped command retained as a compatibility boundary while callers
/// migrate to `render_native_frame` and the versioned native-core contract.
#[tauri::command]
pub async fn render_native_video_project_frame(
    app: tauri::AppHandle,
    request: NativeVideoProjectFrameRequest,
) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(
        render_native_video_project_frame_bytes(app, request).await?,
    ))
}

/// Native preview command alias for compatibility with effect runtime / animation pipelines.
#[tauri::command]
pub async fn render_frame_native(
    app: tauri::AppHandle,
    request: NativeVideoProjectFrameRequest,
) -> Result<tauri::ipc::Response, String> {
    render_native_video_project_frame(app, request).await
}

/// Versioned native frame-service boundary.
///
/// The renderer below is shared with the compatibility command, but all new
/// callers use this contract so cache identity, frame addressing, and policy
/// versions cannot drift between preview, thumbnails, and export.
#[tauri::command]
pub async fn render_native_frame(
    app: tauri::AppHandle,
    request: FrameRequest,
    devlog_flow: Option<u64>,
) -> Result<tauri::ipc::Response, String> {
    let started = Instant::now();
    #[allow(unused_variables)]
    let flow = devlog_flow.unwrap_or(0);
    let _devlog_span = crate::dspan!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        flow,
        "rust.render_native_frame"
    );
    #[allow(unused_variables)]
    let frame_idx = request.frame_time.frame_index;
    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "rust.render_native_frame.start",
        frame = frame_idx
    );
    let _heartbeat_guard = {
        struct HeartbeatGuard(tauri::async_runtime::JoinHandle<()>);
        impl Drop for HeartbeatGuard {
            fn drop(&mut self) {
                self.0.abort();
            }
        }
        HeartbeatGuard(tauri::async_runtime::spawn(async move {
            #[allow(unused_variables, unused_assignments)]
            let mut tick = 0u64;
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                #[allow(unused_assignments)]
                {
                    tick += 1;
                }
                crate::dlog!(
                    crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                    crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                    "rust.render_native_frame.heartbeat",
                    frame = frame_idx,
                    elapsed_s = tick
                );
            }
        }))
    };
    let lifecycle = app
        .try_state::<Arc<NativePreviewLifecycle>>()
        .map(|state| state.inner().clone());
    let operation = lifecycle
        .as_ref()
        .map(|state| state.begin_operation())
        .transpose()
        .map_err(|error| error.to_string())?;
    log::debug!(
        "[preview-diag][rust] render_native_frame called: frame={} mode={:?} quality={:?}",
        request.frame_time.frame_index,
        request.mode,
        request.quality,
    );
    if request.contract_version != NATIVE_CORE_CONTRACT_VERSION {
        let err = format!(
            "Unsupported native core contract version: {}",
            request.contract_version
        );
        log::error!(
            "[preview-diag][rust] render_native_frame contract version mismatch: {}",
            err
        );
        return Err(err);
    }
    if request.mode.as_deref() != Some("frameStep") {
        if let Some(generation) = request.generation {
            if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>()
            {
                if !queue
                    .inner()
                    .clone()
                    .lock()
                    .await
                    .is_generation_current(generation)
                {
                    return Err("Native preview frame request is stale".to_string());
                }
            }
        }
    }
    if request.compare_wipe_x.is_none() {
        if let Some(cache) = app.try_state::<tokio::sync::Mutex<NativeFrameService>>() {
            crate::dlog!(
                crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                "rust.render_native_frame.lock_wait.start",
                frame = frame_idx
            );
            let mut cache = {
                let _lock_span = crate::dspan!(
                    crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                    crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                    flow,
                    "rust.render_native_frame.lock_wait"
                );
                cache.lock().await
            };

            // --- Commit D: UNCH short-circuit ---
            // Before looking up the LRU cache, check whether this playback frame is
            // identical to the last frame we already delivered.  If so, return a
            // lightweight 12-byte sentinel so the frontend can skip `putImageData`.
            // The sentinel format: magic "UNCH" (4 bytes) + frame_index LE u64 (8 bytes).
            if request.mode.as_deref() == Some("playback") {
                if let Ok(key) = request.cache_key() {
                    if cache.should_skip_unchanged(
                        request.mode.as_deref(),
                        request.generation,
                        &request,
                        &key,
                    ) {
                        let frame_index = request.frame_time.frame_index;
                        let mut sentinel = [0u8; 12];
                        sentinel[0] = 0x55; // 'U'
                        sentinel[1] = 0x4E; // 'N'
                        sentinel[2] = 0x43; // 'C'
                        sentinel[3] = 0x48; // 'H'
                        sentinel[4..12].copy_from_slice(&frame_index.to_le_bytes());
                        cache.record_sample(PerformanceSample {
                            request_id: request.request_id.clone(),
                            frame_index,
                            decode_time_us: 0,
                            compose_time_us: 0,
                            readback_time_us: 0,
                            total_time_us: started.elapsed().as_micros().min(u32::MAX as u128)
                                as u32,
                            bytes_transferred: 12,
                            cache_hit: false,
                            generation: request.generation,
                            mode: PreviewMode::from_request_mode(request.mode.as_deref()),
                            quality: Some(format!("{:?}", request.quality)),
                            strategy: Some("UNCH".to_string()),
                            transfer_path: Some("unchanged-skipped".to_string()),
                            cancelled: false,
                            stale: false,
                            dropped: false,
                            drop_reason: None,
                            disposition: Some(
                                crate::native_core::performance::FrameDisposition::Presented,
                            ),
                            seek_time_us: 0,
                            conversion_time_us: 0,
                            upload_time_us: 0,
                            present_time_us: 0,
                            decode_us: None,
                            conversion_upload_us: None,
                            compose_us: None,
                            readback_us: None,
                            map_wait_us: None,
                            timestamp_query_available: None,
                            present_us: None,
                            scheduler_wait_us: None,
                            lookahead_wait_us: None,
                            cold_start_init_us: None,
                            queue_residency_us: None,
                            ipc_wait_us: None,
                            decoder_mutex_wait_us: None,
                            actor_wait_us: None,
                            channel_enqueue_us: None,
                            actor_queue_wait_us: None,
                            gpu_queue_wait_us: None,
                            surface_acquire_us: None,
                            submit_present_us: None,
                            capability_policy: None,
                            capability_probe_us: None,
                            demux_wait_us: None,
                            container_format: None,
                            is_hardware_accelerated: None,
                            decoder_seek_count: None,
                            decoder_frames_decoded: None,
                            hardware_frame_download_us: None,
                            scale_colorspace_us: None,
                            source_width: None,
                            source_height: None,
                            source_bits_per_raw_sample: None,
                            source_frame_rate_milli: None,
                            unaccounted_us: Some(0),
                            codec_name: None,
                            hardware_frames_downloaded: Some(0),
                            stage_overlap_us: Some(0),
                            served_from: Some(
                                crate::native_core::performance::ServedFrom::UnchangedSkipped,
                            ),
                            hw_device_type: None,
                            cache_lock_wait_us: None,
                            cache_insert_us: None,
                            dxgi_latched_off: None,
                            dxgi_latch_reason: None,
                            dxgi_latch_context: None,
                            lookahead_horizon_frames: None,
                            lookahead_clamp_reason: None,
                        });
                        log::debug!(
                            "[preview-diag][rust] render_native_frame UNCH: frame={} gen={:?}",
                            frame_index,
                            request.generation,
                        );
                        return Ok(tauri::ipc::Response::new(sentinel.to_vec()));
                    }
                }
            }
            // --- end Commit D ---

            if let Some(packet) = cache
                .get_cached(&request)
                .map_err(|error| error.to_string())?
            {
                cache.record_sample(PerformanceSample {
                    request_id: request.request_id.clone(),
                    frame_index: request.frame_time.frame_index,
                    decode_time_us: 0,
                    compose_time_us: 0,
                    readback_time_us: started.elapsed().as_micros().min(u32::MAX as u128) as u32,
                    total_time_us: started.elapsed().as_micros().min(u32::MAX as u128) as u32,
                    bytes_transferred: packet.data.len() as u64,
                    cache_hit: true,
                    generation: request.generation,
                    mode: PreviewMode::from_request_mode(request.mode.as_deref()),
                    quality: Some(format!("{:?}", request.quality)),
                    strategy: Some("HOT".to_string()),
                    transfer_path: Some("cpu-rgba".to_string()),
                    cancelled: false,
                    stale: false,
                    dropped: false,
                    drop_reason: None,
                    disposition: Some(crate::native_core::performance::FrameDisposition::Presented),
                    seek_time_us: 0,
                    conversion_time_us: 0,
                    upload_time_us: 0,
                    present_time_us: 0,
                    decode_us: None,
                    conversion_upload_us: None,
                    compose_us: None,
                    readback_us: None,
                    map_wait_us: None,
                    timestamp_query_available: None,
                    present_us: None,
                    scheduler_wait_us: None,
                    lookahead_wait_us: None,
                    cold_start_init_us: None,
                    queue_residency_us: None,
                    ipc_wait_us: None,
                    decoder_mutex_wait_us: None,
                    actor_wait_us: None,
                    channel_enqueue_us: None,
                    actor_queue_wait_us: None,
                    gpu_queue_wait_us: None,
                    surface_acquire_us: None,
                    submit_present_us: None,
                    capability_policy: None,
                    capability_probe_us: None,
                    demux_wait_us: None,
                    container_format: None,
                    is_hardware_accelerated: None,
                    decoder_seek_count: None,
                    decoder_frames_decoded: None,
                    hardware_frame_download_us: None,
                    scale_colorspace_us: None,
                    source_width: None,
                    source_height: None,
                    source_bits_per_raw_sample: None,
                    source_frame_rate_milli: None,
                    unaccounted_us: Some(0),
                    codec_name: None,
                    hardware_frames_downloaded: Some(0),
                    stage_overlap_us: Some(0),
                    served_from: Some(crate::native_core::performance::ServedFrom::ReadyCache),
                    hw_device_type: None,
                    cache_lock_wait_us: None,
                    cache_insert_us: None,
                    dxgi_latched_off: None,
                    dxgi_latch_reason: None,
                    dxgi_latch_context: None,
                    lookahead_horizon_frames: None,
                    lookahead_clamp_reason: None,
                });
                record_successful_readback_metrics(&app, &request);
                let wire_payload = if should_encode_interactive_jpg1(&request) {
                    encode_interactive_jpg1_payload(
                        &packet.data,
                        request.output_width,
                        request.output_height,
                    )
                    .unwrap_or(packet.data)
                } else {
                    packet.data
                };
                return Ok(tauri::ipc::Response::new(wire_payload));
            }
        }
    }

    let legacy_request = match to_video_project_request(&request) {
        Ok(r) => r,
        Err(e) => {
            log::error!(
                "[preview-diag][rust] to_video_project_request FAILED: {}",
                e
            );
            return Err(e);
        }
    };
    log::debug!(
        "[preview-diag][rust] rendering legacy video request: layers={}, rasters={}, texts={}, clear_color={:?}",
        legacy_request.layers.len(),
        legacy_request.raster_layers.len(),
        legacy_request.text_layers.len(),
        legacy_request.clear_color,
    );
    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "rust.render_native_frame.decode_compose_readback.start",
        frame = frame_idx
    );
    let (rgba, stage_timings) = {
        let _dcr_span = crate::dspan!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            flow,
            "rust.render_native_frame.decode_compose_readback"
        );
        let deadline = native_preview_render_deadline(&legacy_request);
        let render_future = tokio::time::timeout(
            deadline,
            render_native_video_project_frame_bytes_timed(app.clone(), legacy_request),
        );
        let render_result = if let Some(operation) = operation {
            tokio::select! {
                result = render_future => match result {
                    Ok(result) => result,
                    Err(_) => Err(format!("Native preview render exceeded {:?}", deadline)),
                },
                _ = operation.cancelled() => Err("Native preview operation cancelled during shutdown".to_string()),
            }
        } else {
            render_future
                .await
                .unwrap_or_else(|_| Err(format!("Native preview render exceeded {:?}", deadline)))
        };
        match render_result {
            Ok(res) => {
                log::debug!(
                "[preview-diag][rust] render_native_video_project_frame_bytes_timed OK: bytes={}",
                res.0.len()
            );
                res
            }
            Err(e) => {
                log::error!(
                    "[preview-diag][rust] render_native_video_project_frame_bytes_timed FAILED: {}",
                    e
                );
                return Err(e);
            }
        }
    };
    if request.mode.as_deref() != Some("frameStep") {
        if let Some(generation) = request.generation {
            if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>()
            {
                if !queue
                    .inner()
                    .clone()
                    .lock()
                    .await
                    .is_generation_current(generation)
                {
                    return Err("Native preview frame request is stale".to_string());
                }
            }
        }
    }
    let packet = FramePacket {
        contract_version: request.contract_version,
        request_id: request.request_id.clone(),
        frame_time: request.frame_time,
        width: request.output_width,
        height: request.output_height,
        stride: request.output_width.saturating_mul(4),
        format: PixelFormat::Rgba8Srgb,
        data: rgba.clone(),
    };

    if let Some(cache) = app.try_state::<tokio::sync::Mutex<NativeFrameService>>() {
        let lock_start = Instant::now();
        let mut cache = cache.lock().await;
        let cache_lock_wait_us = lock_start.elapsed().as_micros().min(u64::MAX as u128) as u64;

        let is_playback = request.mode.as_deref() == Some("playback");
        let cache_insert_us = if is_playback && skip_playback_cache_insert_enabled() {
            // Experiment: skip the insert for playback frames and leave
            // cache_insert_us as None so the unaccounted delta is attributable
            // to the insert cost. Controlled by CLYPRA_SKIP_PLAYBACK_CACHE_INSERT.
            None
        } else {
            let insert_start = Instant::now();
            let _ = cache.insert(&request, packet);
            Some(insert_start.elapsed().as_micros().min(u64::MAX as u128) as u64)
        };

        let total_time_us = started.elapsed().as_micros().min(u32::MAX as u128) as u32;
        let stages_sum = u64::from(stage_timings.decode_time_us)
            + u64::from(stage_timings.conversion_time_us)
            + u64::from(stage_timings.compose_time_us)
            + u64::from(stage_timings.readback_time_us);
        let unaccounted_us = u64::from(total_time_us).saturating_sub(stages_sum);
        let stage_overlap_us = stages_sum.saturating_sub(u64::from(total_time_us));
        cache.record_sample(PerformanceSample {
            request_id: request.request_id.clone(),
            frame_index: request.frame_time.frame_index,
            decode_time_us: stage_timings.decode_time_us,
            compose_time_us: stage_timings.compose_time_us,
            readback_time_us: 0,
            total_time_us,
            bytes_transferred: rgba.len() as u64,
            cache_hit: false,
            generation: request.generation,
            mode: PreviewMode::from_request_mode(request.mode.as_deref()),
            quality: Some(format!("{:?}", request.quality)),
            strategy: Some("COLD".to_string()),
            transfer_path: Some("cpu-rgba".to_string()),
            cancelled: false,
            stale: false,
            dropped: false,
            drop_reason: None,
            disposition: Some(crate::native_core::performance::FrameDisposition::Presented),
            seek_time_us: stage_timings.decode_telemetry.seek_time_us.unwrap_or(0),
            conversion_time_us: stage_timings.conversion_time_us,
            upload_time_us: 0,
            present_time_us: 0,
            decode_us: Some(u64::from(stage_timings.decode_time_us)),
            conversion_upload_us: Some(u64::from(stage_timings.conversion_time_us)),
            compose_us: Some(u64::from(stage_timings.compose_time_us)),
            readback_us: Some(u64::from(stage_timings.readback_time_us)),
            map_wait_us: Some(u64::from(stage_timings.map_wait_us)),
            // The current compatibility path deliberately uses a portable
            // CPU bracket. A timestamp-query implementation may replace this
            // later without changing the telemetry schema.
            timestamp_query_available: Some(false),
            present_us: None,
            scheduler_wait_us: None,
            lookahead_wait_us: None,
            cold_start_init_us: None,
            queue_residency_us: Some(0),
            ipc_wait_us: None,
            decoder_mutex_wait_us: Some(stage_timings.decoder_mutex_wait_us),
            actor_wait_us: stage_timings.decode_telemetry.actor_wait_us.or(Some(0)),
            channel_enqueue_us: stage_timings.decode_telemetry.channel_enqueue_us,
            actor_queue_wait_us: stage_timings.decode_telemetry.actor_queue_wait_us,
            gpu_queue_wait_us: None,
            surface_acquire_us: None,
            submit_present_us: None,
            capability_policy: None,
            capability_probe_us: None,
            demux_wait_us: stage_timings.decode_telemetry.demux_wait_us,
            container_format: stage_timings.decode_telemetry.container_format.clone(),
            is_hardware_accelerated: stage_timings.decode_telemetry.is_hardware_accelerated,
            decoder_seek_count: stage_timings.decode_telemetry.decoder_seek_count,
            decoder_frames_decoded: stage_timings.decode_telemetry.decoder_frames_decoded,
            hardware_frame_download_us: stage_timings.decode_telemetry.hardware_frame_download_us,
            scale_colorspace_us: stage_timings.decode_telemetry.scale_colorspace_us,
            source_width: stage_timings.decode_telemetry.source_width,
            source_height: stage_timings.decode_telemetry.source_height,
            source_bits_per_raw_sample: stage_timings.decode_telemetry.source_bits_per_raw_sample,
            source_frame_rate_milli: stage_timings.decode_telemetry.source_frame_rate_milli,
            unaccounted_us: Some(unaccounted_us),
            codec_name: stage_timings.decode_telemetry.codec_name.clone(),
            hardware_frames_downloaded: stage_timings.decode_telemetry.hardware_frames_downloaded,
            stage_overlap_us: Some(stage_overlap_us),
            served_from: stage_timings.decode_telemetry.served_from,
            hw_device_type: stage_timings.decode_telemetry.hw_device_type.clone(),
            cache_lock_wait_us: Some(cache_lock_wait_us),
            cache_insert_us,
            dxgi_latched_off: None,
            dxgi_latch_reason: None,
            dxgi_latch_context: None,
            lookahead_horizon_frames: None,
            lookahead_clamp_reason: None,
        });

        // Commit D: record this delivery so that the next identical playback
        // RAF tick can be short-circuited via the UNCH sentinel.
        if is_playback {
            if let Some(gen) = request.generation {
                if let Ok(key) = request.cache_key() {
                    cache.record_delivered_playback(gen, &request, &key);
                }
            }
        }
    }

    record_successful_readback_metrics(&app, &request);
    let wire_payload = if should_encode_interactive_jpg1(&request) {
        encode_interactive_jpg1_payload(&rgba, request.output_width, request.output_height)
            .unwrap_or(rgba)
    } else {
        rgba
    };
    Ok(tauri::ipc::Response::new(wire_payload))
}

/// Returns `true` when an interactive (non-Full quality) readback frame should
/// be encoded as a compact `JPG1` wire payload (~28–40 KB vs 1.1–12.5 MB raw
/// RGBA) to eliminate WebView2 IPC transfer and main-thread `putImageData` stalls
/// during scrubbing and interactive move/resize drags.
/// Settled `QualityTier::Full` frames always remain 100% lossless raw RGBA.
#[inline]
fn should_encode_interactive_jpg1(request: &FrameRequest) -> bool {
    request.quality != crate::native_core::QualityTier::Full
}

/// Encodes raw RGBA pixels into the compact `JPG1` wire format:
///   bytes 0..4  : magic "JPG1" (0x4A 0x50 0x47 0x31)
///   bytes 4..8  : width as LE u32
///   bytes 8..12 : height as LE u32
///   bytes 12..  : baseline JPEG payload (quality 82)
///
/// Returns `None` if dimensions do not match or if JPEG output is not smaller
/// than the raw RGBA buffer (caller falls back to raw RGBA).
pub(crate) fn encode_interactive_jpg1_payload(
    rgba: &[u8],
    width: u32,
    height: u32,
) -> Option<Vec<u8>> {
    let pixel_count = (width as usize).checked_mul(height as usize)?;
    if pixel_count == 0 || rgba.len() != pixel_count.checked_mul(4)? {
        return None;
    }

    let mut out = Vec::with_capacity(12 + (pixel_count / 4).max(1024));
    out.extend_from_slice(b"JPG1");
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&height.to_le_bytes());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let out = {
        // Encode RGBA directly via C/SIMD mozjpeg (`JCS_EXT_RGBA` + fast baseline
        // DCT, ~1.5-3 ms for 1280x720 vs ~65 ms for pure-Rust JpegEncoder) with
        // zero intermediate RGB buffer allocation.
        let mut comp = mozjpeg::Compress::new(mozjpeg::ColorSpace::JCS_EXT_RGBA);
        comp.set_size(width as usize, height as usize);
        comp.set_fastest_defaults();
        comp.set_quality(82.0);
        let mut started = comp.start_compress(out).ok()?;
        started.write_scanlines(rgba).ok()?;
        started.finish().ok()?
    };

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let rgba_img = image::RgbaImage::from_raw(width, height, rgba.to_vec())?;
        let rgb_img = image::DynamicImage::ImageRgba8(rgba_img).to_rgb8();
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82);
        encoder
            .encode(
                rgb_img.as_raw(),
                width,
                height,
                image::ExtendedColorType::Rgb8,
            )
            .ok()?;
    }

    if out.len() < rgba.len() {
        Some(out)
    } else {
        None
    }
}

/// Read-only diagnostics for the native frame service. This is intentionally
/// separate from rendering so production callers do not need to inspect cache
/// internals or enable verbose logging.
#[tauri::command]
pub async fn get_native_frame_service_stats(
    app: tauri::AppHandle,
) -> Result<NativeFrameServiceStats, String> {
    let Some(service) = app.try_state::<tokio::sync::Mutex<NativeFrameService>>() else {
        return Err("Native frame service is not initialized".to_string());
    };
    let mut stats = service.lock().await.stats();
    // Inject current DXGI latch state into last_sample at read time.
    // This is done here (main crate) rather than in clypra-native-core because
    // native_core is an isolated crate with no dependency on wgpu_compositor.
    if let Some(ref mut s) = stats.last_sample {
        let (latched, reason, ctx) =
            crate::wgpu_compositor::adapter_selector::get_dxgi_latch_state();
        s.dxgi_latched_off = latched;
        s.dxgi_latch_reason = reason.map(|r| r.to_string());
        s.dxgi_latch_context = ctx.and_then(|c| serde_json::to_value(c).ok());
    }
    Ok(stats)
}

/// Read native samples after a caller-owned cursor. This is a read-only
/// diagnostics operation; it does not create or mutate telemetry samples.
#[tauri::command]
pub async fn get_native_frame_service_samples(
    app: tauri::AppHandle,
    after_sequence: u64,
    limit: Option<usize>,
) -> Result<NativePerformanceSampleBatch, String> {
    let Some(service) = app.try_state::<tokio::sync::Mutex<NativeFrameService>>() else {
        return Err("Native frame service is not initialized".to_string());
    };
    let batch = service
        .lock()
        .await
        .samples_since(after_sequence, limit.unwrap_or(256));
    Ok(batch)
}

/// Return the Rust-owned native preview lifecycle state. The frontend may
/// observe this state, but it does not own the render lifetime.
#[tauri::command]
pub fn get_native_preview_lifecycle(
    app: tauri::AppHandle,
) -> Result<NativePreviewLifecycleState, String> {
    app.try_state::<Arc<NativePreviewLifecycle>>()
        .map(|state| state.state())
        .ok_or_else(|| "Native preview lifecycle is not initialized".to_string())
}

/// Begin a new project preview session before any media or surface exists.
/// Empty projects still need a valid native lifecycle so their blank frame can
/// render without being rejected as stale work from the previous project.
#[tauri::command]
pub fn open_native_preview_runtime(app: tauri::AppHandle) -> Result<(), String> {
    app.try_state::<Arc<NativePreviewLifecycle>>()
        .map(|state| {
            state.rearm();
        })
        .ok_or_else(|| "Native preview lifecycle is not initialized".to_string())
}

/// Reset all per-project native preview state on project close.
///
/// This atomically:
/// 1. Resets the frame queue generation counter to 0 so the next project's
///    seek controller (which starts at generation 0) is never stale-rejected.
/// 2. Drains all queued and pending decode frames from the previous project.
/// 3. Clears the readback frame cache and performance window samples.
/// 4. Clears the presentation sequence on the native surface so out-of-order
///    frame rejection does not carry over to the next project.
/// 5. Stops and resets the native audio clock clip state.
/// 6. Stops and resets the native playback session.
/// 7. Resets the DXGI import state so a fresh project does not inherit a
///    sticky `DxgiImportState::Failed` from the previous session.
#[tauri::command]
pub async fn reset_native_preview_runtime(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(lifecycle) = app.try_state::<Arc<NativePreviewLifecycle>>() {
        lifecycle.begin_shutdown();
    }
    report_required_zero_copy_violations();

    if let Ok(mut worker) = LOOKAHEAD_WORKER.lock() {
        if let Some(prev) = worker.take() {
            prev.handle.abort();
        }
    }

    // 1+2. Reset the frame queue generation and drain pending/queued frames.
    if let Some(queue) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewFrameQueue>>>() {
        queue.inner().clone().lock().await.reset();
    }

    // 3. Clear the readback frame cache.
    if let Some(service) = app.try_state::<tokio::sync::Mutex<NativeFrameService>>() {
        service.lock().await.reset();
    }

    // 4. Reset the surface presentation sequence.
    crate::commands::native_surface::reset_native_surface_on_ui_thread(app.clone()).await?;

    // 5. Stop native audio and clear clip state.
    if let Some(clock) =
        app.try_state::<Arc<std::sync::Mutex<crate::native_audio::NativeAudioClock>>>()
    {
        if let Ok(mut c) = clock.inner().clone().lock() {
            c.stop();
        }
    }

    // 6. Reset the native playback session.
    if let Some(playback) = app.try_state::<Arc<std::sync::Mutex<crate::commands::native_playback::NativePlaybackRuntime>>>() {
        if let Ok(mut p) = playback.inner().clone().lock() {
            p.reset();
        }
    }

    // 7. Reset the DXGI import state so the next project does not inherit a
    //    sticky DxgiImportState::Failed from this session.
    if let Some(preview_session) = app.try_state::<Arc<tokio::sync::Mutex<NativePreviewSession>>>()
    {
        preview_session
            .inner()
            .clone()
            .lock()
            .await
            .reset_dxgi_state();
    }

    // 8. Reset producer download counters.
    crate::filmstrip_engine::stream_actor::reset_producer_downloads_wasted();
    crate::filmstrip_engine::stream_actor::reset_producer_lookahead_downloads_skipped();

    Ok(())
}

// ── Windows video-path diagnostics ───────────────────────────────────────────
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowsVideoAdapterFacts {
    stream_key: String,
    default_device_retry: bool,
    decode_adapter_vendor_id: Option<u32>,
    decode_adapter_device_id: Option<u32>,
    luids_equal: Option<bool>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ScopedDxgiLatchTelemetry {
    enabled: bool,
    arm: &'static str,
    latch_events: Vec<crate::wgpu_compositor::scoped_dxgi_latch::LatchEvent>,
    latched_classes: Vec<crate::wgpu_compositor::scoped_dxgi_latch::StreamClass>,
    breaker_promotions: u64,
    probes_attempted: u64,
    probes_succeeded: u64,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowsVideoPathTelemetry {
    platform: &'static str,
    synthetic: bool,
    dxgi_counters: crate::wgpu_compositor::DxgiCountersSnapshot,
    hazard_counters: crate::wgpu_compositor::DxgiHazardSnapshot,
    adapter_facts: Vec<WindowsVideoAdapterFacts>,
    latch_events: Vec<crate::wgpu_compositor::adapter_selector::DxgiLatchEvent>,
    scoped_latch: ScopedDxgiLatchTelemetry,
}

/// Return the bounded Windows video-path instrumentation snapshot.
///
/// Release builds emit this only on Windows. Debug builds also expose the
/// same payload after `force_dxgi_latch`, allowing macOS to validate the
/// Rust → IPC → NDJSON → linter contract without claiming Windows hardware
/// behavior was exercised.
#[tauri::command]
pub async fn get_windows_video_path_telemetry() -> Result<Option<serde_json::Value>, String> {
    let (latched, _, _) = crate::wgpu_compositor::adapter_selector::get_dxgi_latch_state();
    let is_windows = cfg!(target_os = "windows");
    let synthetic = !is_windows;
    if !(is_windows || cfg!(debug_assertions) && latched == Some(true)) {
        return Ok(None);
    }

    let engine_snapshot = crate::engine::ENGINE_TELEMETRY.snapshot();
    let adapter_facts = engine_snapshot
        .streams
        .into_iter()
        .map(|stream| WindowsVideoAdapterFacts {
            stream_key: stream.stream_key,
            default_device_retry: stream.default_device_retry,
            decode_adapter_vendor_id: stream.decode_adapter_vendor_id,
            decode_adapter_device_id: stream.decode_adapter_device_id,
            luids_equal: stream.luids_equal,
        })
        .collect();

    let payload = WindowsVideoPathTelemetry {
        platform: if is_windows { "windows" } else { "synthetic" },
        synthetic,
        dxgi_counters: crate::wgpu_compositor::DXGI_COUNTERS.snapshot(),
        hazard_counters: crate::wgpu_compositor::dxgi_hazards::snapshot(),
        adapter_facts,
        latch_events: crate::wgpu_compositor::adapter_selector::get_dxgi_latch_events(),
        scoped_latch: {
            let enabled = crate::runtime_profile::resolve_runtime_flag_profile()
                .dxgi_scoped_latch
                .enabled;
            let arm = if enabled {
                "dxgi-scoped-latch"
            } else {
                "dxgi-legacy-latch"
            };
            let snapshot =
                crate::wgpu_compositor::adapter_selector::get_scoped_dxgi_latch_snapshot()
                    .unwrap_or(crate::wgpu_compositor::ScopedDxgiSnapshot {
                        device_latched: false,
                        latched_classes: Vec::new(),
                        breaker_promotions: 0,
                        probes_attempted: 0,
                        probes_succeeded: 0,
                        events: Vec::new(),
                    });
            ScopedDxgiLatchTelemetry {
                enabled,
                arm,
                latch_events: snapshot.events,
                latched_classes: snapshot.latched_classes,
                breaker_promotions: snapshot.breaker_promotions,
                probes_attempted: snapshot.probes_attempted,
                probes_succeeded: snapshot.probes_succeeded,
            }
        },
    };
    serde_json::to_value(payload)
        .map(Some)
        .map_err(|error| error.to_string())
}

/// Marks the native decode telemetry as closing before the frontend performs
/// its final snapshot. Decode guards that finish after this boundary are
/// classified as `in_flight_at_close`, not as forgotten outcomes.
#[tauri::command]
pub async fn mark_engine_telemetry_closing() -> Result<(), String> {
    preempt_lookahead_predecode();
    crate::engine::ENGINE_TELEMETRY.mark_session_closing();
    Ok(())
}

/// Awaits all active decode attempts to drain before taking the final engine snapshot.
#[tauri::command]
pub async fn quiesce_engine_telemetry(timeout_ms: Option<u64>) -> Result<bool, String> {
    preempt_lookahead_predecode();
    let timeout = std::time::Duration::from_millis(timeout_ms.unwrap_or(1500));
    let start = std::time::Instant::now();
    while start.elapsed() < timeout {
        if crate::engine::ENGINE_TELEMETRY.in_flight_decode_count() == 0 {
            return Ok(true);
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    Ok(crate::engine::ENGINE_TELEMETRY.in_flight_decode_count() == 0)
}

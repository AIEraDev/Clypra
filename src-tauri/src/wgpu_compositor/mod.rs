/*!
 * Native wgpu Compositor & Offscreen Renderer
 *
 * Real wgpu GPU pipeline initialization for Clypra Rust core.
 * Headless Instance -> Adapter (Metal/Vulkan/DirectX) -> Device/Queue -> Texture Render Pass -> Buffer Readback
 */

pub mod texture_pool;
pub use texture_pool::{
    create_nv12_bind_group_layout, create_nv12_render_pipeline, create_nv12_sampler,
    render_scrub_frame, Nv12FrameSlot, Nv12TextureRingBuffer,
};

pub mod yuv_ring_buffer;
pub use yuv_ring_buffer::{
    create_yuv_hdr_bind_group_layout, create_yuv_hdr_render_pipeline, create_yuv_hdr_sampler,
    render_yuv_frame, ColorTransformUniforms, YuvFrameSlot, YuvPixelFormat, YuvTextureRingBuffer,
};

pub mod render_path;
pub mod separable_blur;
pub use separable_blur::{
    blur_radius_to_sigma_px, required_blur_padding_px, separable_gaussian_cpu, BlurUniforms,
    SeparableBlurPipeline, BLUR_PADDING_MULTIPLIER, BLUR_PARAMS_VERSION_LEGACY,
    BLUR_PARAMS_VERSION_SEPARABLE_V1, BLUR_SIGMA_PER_RADIUS,
};
pub use render_path::{
    DisableReason, DxgiFailureReason, DxgiImportState, FrameRenderPath, FrameSource,
    PreviewRenderError,
};

pub mod dxgi_counters;
pub use dxgi_counters::{DxgiCounters, DxgiCountersSnapshot, KeyedMutexObservation, DXGI_COUNTERS};

pub mod dxgi_hazards;
pub use dxgi_hazards::{
    hash_texture_identity, record_lookahead_depth, register_surface, release_surface,
    DxgiHazardSnapshot,
};

pub mod dxgi_fault_injection;
pub use dxgi_fault_injection::inject_synthetic_dxgi_observations;

pub mod frame_resource;
pub use frame_resource::{
    ColorMatrix, ColorPrimaries, ColorRange, CpuFrame, FrameColorInfo, FrameResource,
    FrameUploader, TransferFunction, VideoPixelFormat,
};

pub mod frame_request;
pub use frame_request::{
    FramePriority, FrameRequest, PresentationRequest, PreviewQuality, Viewport,
};

pub mod frame_telemetry;
pub use frame_telemetry::{FrameTelemetry, FrameTelemetryRing};

pub mod frame_correlation;
pub use frame_correlation::{
    FrameOutputCorrelation, FrameRequestCorrelation, FrameRequestOutcome, WorkloadMode,
};

pub mod frame_lifecycle;
pub use frame_lifecycle::{
    reconcile_produced_frames, AbandonReason, FrameAccounting, FrameAttribution,
    FrameFailureReason, FrameId, FrameRequestId, FrameTerminalDisposition, LifecycleError,
    LifecycleIdAllocator, LifecycleState, MissingCorrelationReason, PresentationAttemptDisposition,
    PresentationAttemptId, PresentationFailureReason, RenderLifecycleContext, RequestAccounting,
    RequestDropReason, RequestFailureReason, RequestTerminalDisposition,
};

pub mod frame_lifecycle_registry;
pub use frame_lifecycle_registry::{FrameLifecycleRegistry, RegistryError, RegistrySnapshot};

pub mod frame_memory;
pub use frame_memory::{FrameMemoryTelemetry, FrameTransferOperation, MemoryDomain};

pub mod frame_cache;
pub use frame_cache::FrameResourceCache;

pub mod frame_scheduler;
pub use frame_scheduler::{
    DecodedCacheKey, FrameKey, FrameProducer, FrameScheduler, SchedulerConfig, SchedulerError,
    SequenceId,
};

pub mod frame_deadline;
pub use frame_deadline::FrameDeadline;

pub mod performance_manager;
pub use performance_manager::{
    BackpressureError, PerformanceConfig, PerformanceManager, PerformanceTicket, PolicyState,
    QueueMetrics,
};

pub use frame_telemetry::ResourceBudget;

pub mod preview_capabilities;
pub use preview_capabilities::{GpuTimestampCapabilities, PreviewCapabilities};

pub mod adapter_selector;
pub use adapter_selector::{GpuContext, SelectedGpuInfo};

pub mod scoped_dxgi_latch;
pub use scoped_dxgi_latch::{
    scope_for, LatchEvent, LatchScope, MonotonicClock, ScopedDxgiFailureReason, ScopedDxgiLatch,
    ScopedDxgiSnapshot, SizeBucket, StreamClass,
};

pub mod lut_parser;
pub use lut_parser::ParsedLut3D;

pub mod lut_texture;
pub use lut_texture::GpuLut3D;

pub mod chroma_key;
pub use chroma_key::ChromaKeyUniforms;

pub mod multi_track_composer;
pub use multi_track_composer::{
    BlendMode, BodyEffectUniforms, ColorGradeUniforms, CompositeLayer, CropMargins, LayerBlendMode,
    LayerTransform, LayerUniforms, MultiTrackCompositor,
};

pub mod transition_pipeline;
pub use transition_pipeline::{TransitionPipeline, TransitionType, TransitionUniforms};

pub mod effect_pack_pipeline;
pub use effect_pack_pipeline::{
    compute_sha256_hex, validate_pack_wgsl, verify_shader_sha256, wrap_pack_wgsl,
    EffectPackPipeline, EffectPackUniforms,
};

pub mod bezier;
pub use bezier::{interpolate_keyframe, CubicBezier};

pub mod speed_ramp;
pub use speed_ramp::{SpeedKeyframe, SpeedRampProfile};

pub mod text_effect_pipeline;
pub use text_effect_pipeline::{
    DistanceThresholdParams, DropShadowParams, GlowParams, OutlineParams, TextEffectPipeline,
};

pub mod effect_interpreter;
pub use effect_interpreter::{
    param_color, param_f32, param_vec2, resolve_passes, sanitize_parameter_overrides,
    validate_effect_definition, EffectDefinition, EffectValidationError, ParamSpec, ParamType,
    PrimitiveKind, PrimitivePass, ResolutionTier, ResolvedPass,
};

pub mod text_layer_cache;
pub use text_layer_cache::{text_layer_cache_key, TextLayerCache};

pub mod curves;
pub use curves::{evaluate_monotone_spline, CurveLutTable, CurvePoint, CurvesData};

pub mod scopes;
pub use scopes::{
    compute_video_scopes, HistogramData, RgbParadeData, ScopeGridData, ScopeType, VideoScopePayload,
};

/// Zero-copy D3D11VA → wgpu texture import (Windows discrete GPU only).
/// On non-Windows platforms this module is an empty stub so call-sites can
/// reference it unconditionally behind `#[cfg(target_os = "windows")]`.
#[cfg(target_os = "windows")]
pub mod dxgi_import;

/// Zero-copy VideoToolbox → Metal → wgpu texture import (Apple platforms).
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub mod metal_import;

pub mod renderer;
pub mod rgba_layer_cache;
pub mod session;

#[cfg(test)]
mod tests;

pub use renderer::*;
pub use rgba_layer_cache::*;
pub use session::*;

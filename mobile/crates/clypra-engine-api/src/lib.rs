//! Host-agnostic contract, typed time, configuration, error, and port traits
//! for the portable Clypra engine.
//!
//! Intentionally depends on `serde`, `serde_json`, and `thiserror` only — zero
//! `tauri`, `wgpu`, or FFmpeg dependencies.

pub mod config;
pub mod errors;
pub mod events;
pub mod ids;
pub mod lifecycle;
pub mod ports;
pub mod scene;
pub mod time;

pub use config::{CacheBudgets, DecodeCapabilityPolicy, DecodePreference, EngineConfig, QualityTier};
pub use errors::{redact_paths, EngineError, EngineErrorCode};
pub use events::{
    DecodePathDecision, EngineEvent, EngineTelemetrySnapshot, FramePresentedEvent,
    PathCandidateRejection, RenderPathKind,
};
pub use ids::{EngineApiVersion, Generation, RenderTargetId, RenderTargetKind, SessionId};
pub use lifecycle::{EngineCommand, EngineLifecycleState, PlaybackMode, PlaybackStateSnapshot};
pub use ports::{
    BoxFuture, DeviceSignals, EventSink, Executor, MediaHandle, MediaSource, MemoryPressure,
    OpenedMedia, PlatformServices, PlaybackClock, RawSurfaceHandle, SurfaceHost, SurfaceSize,
    ThermalState,
};
pub use scene::{
    BodyEffectSnapshot, ColorGradeSnapshot, ColorPolicy, CropMarginsSnapshot, EffectLayerSnapshot,
    FrameRequest, NativePlaybackFrameDemand, NativeScrubDirection, PixelFormat, ProjectSnapshot,
    RasterLayerSnapshot, TextBackgroundSnapshot, TextEffectDefinitionSnapshot, TextEffectInstance,
    TextEffectPassSnapshot, TextLayerSnapshot, TextParamValue, TextRunSnapshot, Transform2D,
    TransitionSnapshot, VideoLayerSnapshot, NATIVE_CORE_CONTRACT_VERSION,
};
pub use time::{FrameTime, MediaFrame, MediaTime, Pts, TimelineFrame, DEFAULT_TIME_SCALE};

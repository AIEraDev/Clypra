//! Instance-based, host-agnostic portable video preview and playback engine.

pub mod audio;
pub mod compositor;
pub mod decode;
pub mod devlog;
pub mod engine;
pub mod runtime;
pub mod scheduler;
pub mod session;
pub mod telemetry;
pub mod transcribe;

pub use clypra_engine_api as api;
pub use engine::Engine;
pub use runtime::EngineExecutor;
pub use scheduler::{DemandKind, LookaheadScheduler};
pub use session::RenderSession;
pub use telemetry::TelemetryCollector;

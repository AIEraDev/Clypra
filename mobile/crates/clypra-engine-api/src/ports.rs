use crate::errors::EngineError;
use crate::events::EngineEvent;
use crate::ids::RenderTargetId;
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceSize {
    pub width: u32,
    pub height: u32,
    pub scale_factor_milli: u32,
}

impl SurfaceSize {
    pub const fn new(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            scale_factor_milli: 1000,
        }
    }
}

/// Platform surface descriptor passed across `SurfaceHost` without coupling
/// `clypra-engine-api` to AppKit, UIKit, Win32, or Android NDK types.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RawSurfaceHandle {
    MetalLayer { layer_ptr: usize },
    AndroidNativeWindow { window_ptr: usize },
    AppKitView { view_ptr: usize },
    Win32Hwnd { hwnd: usize },
    Headless { width: u32, height: u32 },
}

pub trait SurfaceHost: Send + Sync {
    fn target_id(&self) -> RenderTargetId;
    fn size(&self) -> SurfaceSize;
    fn raw_handle(&self) -> Result<RawSurfaceHandle, EngineError>;
    fn resize(&self, size: SurfaceSize) -> Result<(), EngineError>;
}

pub trait EventSink: Send + Sync {
    fn emit(&self, event: EngineEvent);
}

pub type BoxFuture = Pin<Box<dyn Future<Output = ()> + Send + 'static>>;

pub trait Executor: Send + Sync {
    fn spawn(&self, future: BoxFuture);
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaHandle {
    FilePath(String),
    FileDescriptor(i32),
    SecurityScopedBookmark(Vec<u8>),
    MemoryBytes(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedMedia {
    pub id: u64,
    pub uri: String,
    pub handle: MediaHandle,
}

pub trait MediaSource: Send + Sync {
    fn open(&self, uri: &str) -> Result<OpenedMedia, EngineError>;
    fn close(&self, id: u64);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ThermalState {
    #[default]
    Nominal,
    Fair,
    Serious,
    Critical,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MemoryPressure {
    #[default]
    Normal,
    Warning,
    Critical,
}

pub trait DeviceSignals: Send + Sync {
    fn thermal_state(&self) -> ThermalState;
    fn memory_pressure(&self) -> MemoryPressure;
    fn low_power_mode(&self) -> bool;
}

pub trait PlaybackClock: Send + Sync {
    fn position_micros(&self) -> i64;
    fn is_playing(&self) -> bool;
    fn rate(&self) -> f64;
}

/// Bundle of host-supplied platform ports passed into `Engine` at construction.
pub struct PlatformServices {
    pub event_sink: Arc<dyn EventSink>,
    pub surface_host: Option<Arc<dyn SurfaceHost>>,
    pub media_source: Option<Arc<dyn MediaSource>>,
    pub device_signals: Option<Arc<dyn DeviceSignals>>,
    pub executor: Option<Arc<dyn Executor>>,
}

impl PlatformServices {
    pub fn with_event_sink(event_sink: Arc<dyn EventSink>) -> Self {
        Self {
            event_sink,
            surface_host: None,
            media_source: None,
            device_signals: None,
            executor: None,
        }
    }
}

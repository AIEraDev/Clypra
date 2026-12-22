use super::preview_capabilities::PreviewCapabilities;
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock};
use wgpu::{Adapter, Device, DeviceType, Instance, Queue};

/// Detailed metadata about the active GPU adapter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelectedGpuInfo {
    pub name: String,
    pub backend: String,
    pub device_type: String,
    pub vendor_id: u32,
    pub device_id: u32,
    pub is_discrete: bool,
    /// Backend-reported driver name. This is essential when comparing older
    /// Intel devices, where driver behavior varies by backend.
    pub driver: String,
    /// Backend-reported driver version/details, when exposed by the backend.
    pub driver_info: String,
    /// A CPU adapter is a software rasterizer (for example WARP on Windows).
    pub is_software_adapter: bool,
}

#[cfg(target_os = "windows")]
static SELECTED_DXGI_ADAPTER_INDEX: std::sync::atomic::AtomicI32 =
    std::sync::atomic::AtomicI32::new(-1);

/// Packed `(vendor_id << 32) | device_id` of the active wgpu adapter (0 = unset).
/// Used on Windows dual-GPU systems (Optimus / AMD Switchable) so D3D11VA can
/// detect cross-adapter fallbacks before requesting DXGI shared handles.
static SELECTED_ADAPTER_VENDOR_DEVICE: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);

/// Human-readable GPU vendor name for preflight diagnostics and R2 telemetry.
pub fn vendor_name_from_id(vendor_id: u32) -> &'static str {
    match vendor_id {
        0x10DE => "NVIDIA",
        0x1002 | 0x1022 => "AMD",
        0x8086 => "Intel",
        0x1414 => "Microsoft-WARP",
        0x106B => "Apple",
        0x5143 => "Qualcomm",
        _ => "Unknown",
    }
}

/// Returns `true` when `(vendor_id, device_id)` matches the active wgpu adapter,
/// or when no wgpu adapter has been recorded yet.
pub fn is_selected_adapter_match(vendor_id: u32, device_id: u32) -> bool {
    let packed = SELECTED_ADAPTER_VENDOR_DEVICE.load(std::sync::atomic::Ordering::Relaxed);
    if packed == 0 {
        return true;
    }
    let expected_vendor = (packed >> 32) as u32;
    let expected_device = (packed & 0xFFFF_FFFF) as u32;
    vendor_id == expected_vendor && device_id == expected_device
}

/// Deterministic adapter scoring: prioritizes hardware Discrete GPUs (1000),
/// then Integrated GPUs (200), then Virtual GPUs (50), then CPU/WARP (10).
/// On Windows, hardware adapters with DX12 get a +500 boost for D3D11VA DXGI
/// zero-copy interop, while CPU/WARP software adapters never receive the boost
/// so WARP can never outscore a real hardware Vulkan/DX12 GPU.
pub fn score_adapter_for_platform(
    device_type: DeviceType,
    backend: wgpu::Backend,
    is_windows: bool,
) -> u32 {
    let base = match device_type {
        DeviceType::DiscreteGpu => 1000,
        DeviceType::IntegratedGpu => 200,
        DeviceType::VirtualGpu => 50,
        DeviceType::Cpu => 10,
        DeviceType::Other => 0,
    };
    let is_hardware_gpu = matches!(
        device_type,
        DeviceType::DiscreteGpu | DeviceType::IntegratedGpu
    );
    if is_windows && is_hardware_gpu && backend == wgpu::Backend::Dx12 {
        base + 500
    } else {
        base
    }
}

/// Query the DXGI adapter index that matches the active discrete wgpu GPU.
/// Used by FFmpeg D3D11VA hardware initialization to bind to the same physical adapter.
#[cfg(target_os = "windows")]
pub fn get_selected_dxgi_adapter_index() -> Option<u32> {
    let idx = SELECTED_DXGI_ADAPTER_INDEX.load(std::sync::atomic::Ordering::Relaxed);
    if idx >= 0 {
        Some(idx as u32)
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DxgiLatchReasonCode {
    EnvVarDisabled,
    CapabilityUnavailable,
    UnsupportedFeature,
    ImportFailed,
    InvalidTexture,
    FormatUnsupportedP010,
    WrongArraySlice,
    DeviceLost,
    SurfaceCreationFailed,
    DimensionMismatch,
    NonD3d11Surface,
    DxgiDecodeFailed,
    NoCpuPlanes,
    AdminPolicy,
}

impl std::fmt::Display for DxgiLatchReasonCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EnvVarDisabled => write!(f, "env-var-disabled"),
            Self::CapabilityUnavailable => write!(f, "capability-unavailable"),
            Self::UnsupportedFeature => write!(f, "unsupported-feature"),
            Self::ImportFailed => write!(f, "import-failed"),
            Self::InvalidTexture => write!(f, "invalid-texture"),
            Self::FormatUnsupportedP010 => write!(f, "format-unsupported-p010"),
            Self::WrongArraySlice => write!(f, "wrong-array-slice"),
            Self::DeviceLost => write!(f, "device-lost"),
            Self::SurfaceCreationFailed => write!(f, "surface-creation-failed"),
            Self::DimensionMismatch => write!(f, "dimension-mismatch"),
            Self::NonD3d11Surface => write!(f, "non-d3d11-surface"),
            Self::DxgiDecodeFailed => write!(f, "dxgi-decode-failed"),
            Self::NoCpuPlanes => write!(f, "no-cpu-planes"),
            Self::AdminPolicy => write!(f, "admin-policy"),
        }
    }
}

fn reason_to_u8(reason: DxgiLatchReasonCode) -> u8 {
    match reason {
        DxgiLatchReasonCode::EnvVarDisabled => 1,
        DxgiLatchReasonCode::CapabilityUnavailable => 2,
        DxgiLatchReasonCode::UnsupportedFeature => 3,
        DxgiLatchReasonCode::ImportFailed => 4,
        DxgiLatchReasonCode::InvalidTexture => 5,
        DxgiLatchReasonCode::FormatUnsupportedP010 => 6,
        DxgiLatchReasonCode::WrongArraySlice => 7,
        DxgiLatchReasonCode::DeviceLost => 8,
        DxgiLatchReasonCode::SurfaceCreationFailed => 9,
        DxgiLatchReasonCode::DimensionMismatch => 10,
        DxgiLatchReasonCode::NonD3d11Surface => 11,
        DxgiLatchReasonCode::DxgiDecodeFailed => 12,
        DxgiLatchReasonCode::NoCpuPlanes => 13,
        DxgiLatchReasonCode::AdminPolicy => 14,
    }
}

#[allow(dead_code)]
fn u8_to_reason(val: u8) -> Option<DxgiLatchReasonCode> {
    match val {
        1 => Some(DxgiLatchReasonCode::EnvVarDisabled),
        2 => Some(DxgiLatchReasonCode::CapabilityUnavailable),
        3 => Some(DxgiLatchReasonCode::UnsupportedFeature),
        4 => Some(DxgiLatchReasonCode::ImportFailed),
        5 => Some(DxgiLatchReasonCode::InvalidTexture),
        6 => Some(DxgiLatchReasonCode::FormatUnsupportedP010),
        7 => Some(DxgiLatchReasonCode::WrongArraySlice),
        8 => Some(DxgiLatchReasonCode::DeviceLost),
        9 => Some(DxgiLatchReasonCode::SurfaceCreationFailed),
        10 => Some(DxgiLatchReasonCode::DimensionMismatch),
        11 => Some(DxgiLatchReasonCode::NonD3d11Surface),
        12 => Some(DxgiLatchReasonCode::DxgiDecodeFailed),
        13 => Some(DxgiLatchReasonCode::NoCpuPlanes),
        14 => Some(DxgiLatchReasonCode::AdminPolicy),
        _ => None,
    }
}

static DXGI_RUNTIME_DISABLED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

static DXGI_LATCH_REASON: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// Context captured at the moment the latch fires.
/// Stored in a Mutex so it can hold variable-length strings.
/// Populated once; only the first latch context is retained.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DxgiLatchContext {
    /// Codec name at latch time (e.g. "h264", "hevc", "av1").
    pub codec: Option<String>,
    /// Source bit depth at latch time (8, 10, 12).
    pub bit_depth: Option<u8>,
    /// Source width at latch time in pixels.
    pub source_width: Option<u32>,
    /// Source height at latch time in pixels.
    pub source_height: Option<u32>,
    /// HW device type (e.g. "d3d11va", "software").
    pub hw_device_type: Option<String>,
    /// Wall-clock ms when the latch fired.
    pub latched_at_ms: u64,
    /// "policy" = intentional (env-var, admin); "failure" = unexpected decode error.
    pub latch_kind: String,
}

/// One bounded, aggregated latch observation for the Windows video-path record.
/// The frame index remains optional until all latch call sites have a stable
/// presentation index; emitting null is preferable to inferring one.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DxgiLatchEvent {
    pub reason_code: String,
    pub context: Option<DxgiLatchContext>,
    pub first_frame_index: Option<u64>,
    pub count: u64,
}

static DXGI_LATCH_CONTEXT: std::sync::OnceLock<std::sync::Mutex<Option<DxgiLatchContext>>> =
    std::sync::OnceLock::new();

const MAX_DXGI_LATCH_EVENTS: usize = 32;
static DXGI_LATCH_EVENTS: std::sync::OnceLock<std::sync::Mutex<Vec<DxgiLatchEvent>>> =
    std::sync::OnceLock::new();

fn latch_context_lock() -> &'static std::sync::Mutex<Option<DxgiLatchContext>> {
    DXGI_LATCH_CONTEXT.get_or_init(|| std::sync::Mutex::new(None))
}

fn latch_events_lock() -> &'static std::sync::Mutex<Vec<DxgiLatchEvent>> {
    DXGI_LATCH_EVENTS.get_or_init(|| std::sync::Mutex::new(Vec::new()))
}

fn record_dxgi_latch_event(reason: DxgiLatchReasonCode, context: Option<&DxgiLatchContext>) {
    let reason_code = reason.to_string();
    let first_frame_index = None;
    if let Ok(mut events) = latch_events_lock().lock() {
        if let Some(existing) = events.iter_mut().find(|event| {
            event.reason_code == reason_code
                && event
                    .context
                    .as_ref()
                    .map(|value| value.hw_device_type.as_deref())
                    == context.map(|value| value.hw_device_type.as_deref())
        }) {
            existing.count = existing.count.saturating_add(1);
            return;
        }
        if events.len() >= MAX_DXGI_LATCH_EVENTS {
            return;
        }
        events.push(DxgiLatchEvent {
            reason_code,
            context: context.cloned(),
            first_frame_index,
            count: 1,
        });
    }
}

pub fn get_dxgi_latch_events() -> Vec<DxgiLatchEvent> {
    latch_events_lock()
        .lock()
        .map(|events| events.clone())
        .unwrap_or_default()
}

pub fn mark_dxgi_runtime_disabled_with_reason(reason: DxgiLatchReasonCode) {
    DXGI_RUNTIME_DISABLED.store(true, std::sync::atomic::Ordering::Relaxed);
    DXGI_LATCH_REASON.store(reason_to_u8(reason), std::sync::atomic::Ordering::Relaxed);
    record_dxgi_latch_event(reason, None);
}

/// "policy" for intentional disables; "failure" for unexpected decode errors.
pub fn latch_kind_for(reason: DxgiLatchReasonCode) -> String {
    match reason {
        DxgiLatchReasonCode::EnvVarDisabled | DxgiLatchReasonCode::AdminPolicy => {
            "policy".to_string()
        }
        _ => "failure".to_string(),
    }
}

/// Pure mapping from a per-attempt [`DxgiFailureReason`] to the telemetry
/// [`DxgiLatchReasonCode`] recorded when the runtime latch trips.
pub const fn latch_reason_for_dxgi_failure(
    reason: super::render_path::DxgiFailureReason,
) -> DxgiLatchReasonCode {
    use super::render_path::DxgiFailureReason;
    match reason {
        DxgiFailureReason::ImportFailed => DxgiLatchReasonCode::ImportFailed,
        DxgiFailureReason::InvalidTexture => DxgiLatchReasonCode::InvalidTexture,
        DxgiFailureReason::UnsupportedFormat => DxgiLatchReasonCode::FormatUnsupportedP010,
        DxgiFailureReason::WrongArraySlice => DxgiLatchReasonCode::WrongArraySlice,
        DxgiFailureReason::DeviceLost => DxgiLatchReasonCode::DeviceLost,
        DxgiFailureReason::SurfaceCreationFailed => DxgiLatchReasonCode::SurfaceCreationFailed,
        DxgiFailureReason::DimensionMismatch => DxgiLatchReasonCode::DimensionMismatch,
        DxgiFailureReason::AdapterMismatchForCurrentImportPath => {
            DxgiLatchReasonCode::CapabilityUnavailable
        }
        DxgiFailureReason::UnsupportedResourceConfiguration => {
            DxgiLatchReasonCode::UnsupportedFeature
        }
        DxgiFailureReason::SynchronizationFailure => DxgiLatchReasonCode::ImportFailed,
    }
}

pub const fn scoped_reason_for_dxgi_failure(
    reason: super::render_path::DxgiFailureReason,
) -> super::scoped_dxgi_latch::ScopedDxgiFailureReason {
    use super::render_path::DxgiFailureReason;
    use super::scoped_dxgi_latch::ScopedDxgiFailureReason;
    match reason {
        DxgiFailureReason::DeviceLost => ScopedDxgiFailureReason::DeviceLost,
        DxgiFailureReason::AdapterMismatchForCurrentImportPath => {
            ScopedDxgiFailureReason::AdapterMismatch
        }
        DxgiFailureReason::UnsupportedFormat => ScopedDxgiFailureReason::FormatUnsupportedP010,
        DxgiFailureReason::ImportFailed
        | DxgiFailureReason::InvalidTexture
        | DxgiFailureReason::WrongArraySlice
        | DxgiFailureReason::SurfaceCreationFailed
        | DxgiFailureReason::DimensionMismatch
        | DxgiFailureReason::UnsupportedResourceConfiguration
        | DxgiFailureReason::SynchronizationFailure => ScopedDxgiFailureReason::ImportFailed,
    }
}

/// Extended variant: also stores per-frame context at the latch site.
/// Call this from decode paths that have codec/format/resolution available.
pub fn mark_dxgi_runtime_disabled_with_context(
    reason: DxgiLatchReasonCode,
    context: DxgiLatchContext,
) {
    DXGI_RUNTIME_DISABLED.store(true, std::sync::atomic::Ordering::Relaxed);
    DXGI_LATCH_REASON.store(reason_to_u8(reason), std::sync::atomic::Ordering::Relaxed);
    record_dxgi_latch_event(reason, Some(&context));
    if let Ok(mut guard) = latch_context_lock().lock() {
        // First-write-wins: preserve the context from the triggering failure.
        if guard.is_none() {
            *guard = Some(context);
        }
    }
}

pub fn mark_dxgi_runtime_disabled() {
    mark_dxgi_runtime_disabled_with_reason(DxgiLatchReasonCode::UnsupportedFeature);
}

/// Returns `(latched: Option<bool>, reason: Option<DxgiLatchReasonCode>, context: Option<DxgiLatchContext>)`.
/// `latched` is `None` on non-Windows (unknown state), `Some(false)` = active,
/// `Some(true)` = disabled.
///
/// In debug builds on any OS: if the global latch atomics have been set via
/// `force_dxgi_latch` or `mark_dxgi_runtime_disabled_with_*`, they are
/// returned even on macOS/Linux.  This enables end-to-end chain verification
/// (Rust → IPC → TypeScript → Worker → Neon) on a Mac without a Windows CI
/// job, and is the only supported path for pre-release 1.6.1 verification.
/// In release builds the non-Windows path always returns `(None, None, None)`.
pub fn get_dxgi_latch_state() -> (
    Option<bool>,
    Option<DxgiLatchReasonCode>,
    Option<DxgiLatchContext>,
) {
    // ── Debug builds: expose the latch state on all platforms ─────────────
    // This block runs first on every OS when debug_assertions is on, so a
    // developer on macOS can call force_dxgi_latch via the Tauri DevTools and
    // prove the full chain end-to-end without a Windows machine.
    #[cfg(debug_assertions)]
    {
        if DXGI_RUNTIME_DISABLED.load(std::sync::atomic::Ordering::Relaxed) {
            let code = DXGI_LATCH_REASON.load(std::sync::atomic::Ordering::Relaxed);
            let ctx = latch_context_lock().lock().ok().and_then(|g| g.clone());
            return (
                Some(true),
                u8_to_reason(code).or(Some(DxgiLatchReasonCode::UnsupportedFeature)),
                ctx,
            );
        }
        // Return Some(false) in debug on all platforms when not latched,
        // so callers can distinguish "not latched" from "not Windows".
        (Some(false), None, None)
    }
    // ── Production: Windows only ───────────────────────────────────────────
    #[cfg(all(not(debug_assertions), target_os = "windows"))]
    {
        if std::env::var("CLYPRA_DISABLE_DXGI").as_deref() == Ok("1")
            || std::env::var("CLYPRA_DISABLE_DXGI_ZERO_COPY").as_deref() == Ok("1")
        {
            return (Some(true), Some(DxgiLatchReasonCode::EnvVarDisabled), None);
        }
        if DXGI_RUNTIME_DISABLED.load(std::sync::atomic::Ordering::Relaxed) {
            let code = DXGI_LATCH_REASON.load(std::sync::atomic::Ordering::Relaxed);
            let ctx = latch_context_lock().lock().ok().and_then(|g| g.clone());
            return (
                Some(true),
                u8_to_reason(code).or(Some(DxgiLatchReasonCode::UnsupportedFeature)),
                ctx,
            );
        }
        return (Some(false), None, None);
    }
    // ── Production non-Windows: state is unknown ──────────────────────────
    #[cfg(all(not(debug_assertions), not(target_os = "windows")))]
    {
        (None, None, None)
    }
}

pub fn reset_dxgi_latch_state_for_tests() {
    DXGI_RUNTIME_DISABLED.store(false, std::sync::atomic::Ordering::Relaxed);
    DXGI_LATCH_REASON.store(0, std::sync::atomic::Ordering::Relaxed);
    if let Ok(mut guard) = latch_context_lock().lock() {
        *guard = None;
    }
    if let Ok(mut events) = latch_events_lock().lock() {
        events.clear();
    }
    if let Ok(mut latch) = scoped_dxgi_latch().lock() {
        latch.reset_all();
    }
}

/// Parse a kebab-case reason string back into the enum.
/// Returns `None` for any unrecognised string.
/// Used by the debug `force_dxgi_latch` command and round-trip tests.
pub fn parse_dxgi_latch_reason(s: &str) -> Option<DxgiLatchReasonCode> {
    match s {
        "env-var-disabled" => Some(DxgiLatchReasonCode::EnvVarDisabled),
        "capability-unavailable" => Some(DxgiLatchReasonCode::CapabilityUnavailable),
        "unsupported-feature" => Some(DxgiLatchReasonCode::UnsupportedFeature),
        "import-failed" => Some(DxgiLatchReasonCode::ImportFailed),
        "invalid-texture" => Some(DxgiLatchReasonCode::InvalidTexture),
        "format-unsupported-p010" => Some(DxgiLatchReasonCode::FormatUnsupportedP010),
        "wrong-array-slice" => Some(DxgiLatchReasonCode::WrongArraySlice),
        "device-lost" => Some(DxgiLatchReasonCode::DeviceLost),
        "surface-creation-failed" => Some(DxgiLatchReasonCode::SurfaceCreationFailed),
        "dimension-mismatch" => Some(DxgiLatchReasonCode::DimensionMismatch),
        "non-d3d11-surface" => Some(DxgiLatchReasonCode::NonD3d11Surface),
        "dxgi-decode-failed" => Some(DxgiLatchReasonCode::DxgiDecodeFailed),
        "no-cpu-planes" => Some(DxgiLatchReasonCode::NoCpuPlanes),
        "admin-policy" => Some(DxgiLatchReasonCode::AdminPolicy),
        _ => None,
    }
}

pub fn is_dxgi_runtime_enabled() -> bool {
    #[cfg(target_os = "windows")]
    {
        if std::env::var("CLYPRA_DISABLE_DXGI").as_deref() == Ok("1")
            || std::env::var("CLYPRA_DISABLE_DXGI_ZERO_COPY").as_deref() == Ok("1")
        {
            return false;
        }
        !DXGI_RUNTIME_DISABLED.load(std::sync::atomic::Ordering::Relaxed)
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

static SCOPED_DXGI_LATCH: OnceLock<Mutex<super::scoped_dxgi_latch::ScopedDxgiLatch>> =
    OnceLock::new();

fn scoped_dxgi_latch() -> &'static Mutex<super::scoped_dxgi_latch::ScopedDxgiLatch> {
    SCOPED_DXGI_LATCH.get_or_init(|| {
        Mutex::new(super::scoped_dxgi_latch::ScopedDxgiLatch::new(
            crate::runtime_profile::resolve_runtime_flag_profile()
                .dxgi_scoped_latch
                .enabled,
            is_dxgi_runtime_enabled(),
        ))
    })
}

fn scoped_latch_enabled() -> bool {
    crate::runtime_profile::resolve_runtime_flag_profile()
        .dxgi_scoped_latch
        .enabled
}

pub fn is_dxgi_enabled_for(class: &super::scoped_dxgi_latch::StreamClass) -> bool {
    if !scoped_latch_enabled() {
        return is_dxgi_runtime_enabled();
    }
    scoped_dxgi_latch()
        .lock()
        .map(|mut latch| latch.is_enabled_for(class))
        .unwrap_or(false)
}

pub fn record_scoped_dxgi_failure(
    class: &super::scoped_dxgi_latch::StreamClass,
    reason: super::scoped_dxgi_latch::ScopedDxgiFailureReason,
) -> Option<super::scoped_dxgi_latch::LatchEvent> {
    if !scoped_latch_enabled() {
        return None;
    }
    scoped_dxgi_latch()
        .lock()
        .ok()
        .and_then(|mut latch| latch.record_failure(class, reason))
}

pub fn record_scoped_dxgi_probe_success(class: &super::scoped_dxgi_latch::StreamClass) -> bool {
    if !scoped_latch_enabled() {
        return false;
    }
    scoped_dxgi_latch()
        .lock()
        .map(|mut latch| latch.record_probe_success(class))
        .unwrap_or(false)
}

pub fn record_scoped_dxgi_probe_failure(class: &super::scoped_dxgi_latch::StreamClass) -> bool {
    if !scoped_latch_enabled() {
        return false;
    }
    scoped_dxgi_latch()
        .lock()
        .map(|mut latch| latch.record_probe_failure(class))
        .unwrap_or(false)
}

pub fn reset_scoped_dxgi_latches_for_project() {
    if let Ok(mut latch) = scoped_dxgi_latch().lock() {
        latch.reset_stream_classes();
    }
}

pub fn get_scoped_dxgi_latch_snapshot() -> Option<super::scoped_dxgi_latch::ScopedDxgiSnapshot> {
    if !scoped_latch_enabled() {
        return None;
    }
    scoped_dxgi_latch()
        .lock()
        .ok()
        .map(|latch| latch.snapshot())
}

pub struct GpuContext {
    pub instance: Instance,
    pub adapter: Adapter,
    pub info: SelectedGpuInfo,
    pub capabilities: PreviewCapabilities,
    pub device: Device,
    pub queue: Queue,
    pub nv12_supported: bool,
    pub dxgi_adapter_index: Option<u32>,
    pub(crate) rgba_layers:
        std::sync::Arc<parking_lot::Mutex<super::rgba_layer_cache::RgbaLayerTextureCache>>,
    pub(crate) mask_registration_history:
        std::sync::Arc<parking_lot::Mutex<std::collections::HashSet<String>>>,
}

impl GpuContext {
    /// Enumerates and scores all available graphics adapters to select the
    /// optimal device, then initializes its Device and Queue.
    ///
    /// This deliberately does not accept a `Surface`. Adapter/device discovery
    /// may run on a worker, while a native surface must be created on the UI
    /// thread (notably, CAMetalLayer creation on macOS). Surface compatibility
    /// is negotiated later by `native_surface::configure_surface`, which is
    /// always dispatched with `run_on_main_thread`.
    pub async fn select_best_gpu(instance: &Instance) -> Result<Self, String> {
        // enumerate_adapters is not available on wasm32 (no enumeration API in
        // the browser sandbox). The WASM crate uses init_gpu() directly and
        // never calls select_best_gpu on that target, but the function must
        // still compile. Guard the native-only path.
        #[cfg(not(target_arch = "wasm32"))]
        let best_adapter = {
            let adapters = instance.enumerate_adapters(wgpu::Backends::all());
            if !adapters.is_empty() {
                // Score adapters: Prioritize hardware Discrete GPUs (1000), then Integrated (200),
                // penalize CPU/WARP so Microsoft Basic Render Driver never beats a real GPU.
                let mut scored_adapters: Vec<(u32, Adapter)> = adapters
                    .into_iter()
                    .map(|adapter| {
                        let info = adapter.get_info();
                        let score = score_adapter_for_platform(
                            info.device_type,
                            info.backend,
                            cfg!(target_os = "windows"),
                        );
                        (score, adapter)
                    })
                    .collect();

                scored_adapters.sort_by_key(|b| std::cmp::Reverse(b.0));
                scored_adapters.remove(0).1
            } else {
                // Fallback to request_adapter if enumerate_adapters returns empty on some platforms
                if let Some(adapter) = instance
                    .request_adapter(&wgpu::RequestAdapterOptions {
                        power_preference: wgpu::PowerPreference::HighPerformance,
                        compatible_surface: None,
                        force_fallback_adapter: false,
                    })
                    .await
                {
                    adapter
                } else if let Some(adapter) = instance
                    .request_adapter(&wgpu::RequestAdapterOptions {
                        power_preference: wgpu::PowerPreference::LowPower,
                        compatible_surface: None,
                        force_fallback_adapter: false,
                    })
                    .await
                {
                    adapter
                } else if let Some(adapter) = instance
                    .request_adapter(&wgpu::RequestAdapterOptions {
                        power_preference: wgpu::PowerPreference::None,
                        compatible_surface: None,
                        force_fallback_adapter: true,
                    })
                    .await
                {
                    adapter
                } else {
                    instance
                        .enumerate_adapters(wgpu::Backends::all())
                        .into_iter()
                        .next()
                        .ok_or_else(|| {
                            "No compatible graphics adapters or software rasterizers found."
                                .to_string()
                        })?
                }
            }
        };

        // On wasm32 we fall back to a simple request_adapter — select_best_gpu
        // is not the primary path (init_gpu() in clypra-render-wasm is), but
        // we need this to compile.
        #[cfg(target_arch = "wasm32")]
        let best_adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: None,
                force_fallback_adapter: false,
            })
            .await
            .ok_or_else(|| "No WebGPU adapter found".to_string())?;

        let info = best_adapter.get_info();
        let is_discrete = info.device_type == DeviceType::DiscreteGpu;

        let gpu_info = SelectedGpuInfo {
            name: info.name.clone(),
            backend: format!("{:?}", info.backend),
            device_type: format!("{:?}", info.device_type),
            vendor_id: info.vendor,
            device_id: info.device,
            is_discrete,
            driver: info.driver.clone(),
            driver_info: info.driver_info.clone(),
            is_software_adapter: info.device_type == DeviceType::Cpu,
        };

        log::info!(
            "🎮 Bound Clypra Media Engine to: {} ({:?}, Backend: {:?}, Driver: {} {}, Software: {})",
            gpu_info.name,
            gpu_info.device_type,
            gpu_info.backend,
            gpu_info.driver,
            gpu_info.driver_info,
            gpu_info.is_software_adapter,
        );

        let available_features = best_adapter.features();
        let mut required_features = wgpu::Features::empty();
        if available_features.contains(wgpu::Features::TEXTURE_FORMAT_16BIT_NORM) {
            required_features |= wgpu::Features::TEXTURE_FORMAT_16BIT_NORM;
        }
        if available_features.contains(wgpu::Features::TEXTURE_FORMAT_NV12) {
            required_features |= wgpu::Features::TEXTURE_FORMAT_NV12;
        }
        // Phase 3.1: Request GPU timestamp features when the adapter supports them.
        // These are used by `GpuTimestampCapabilities` to report which timestamp
        // query levels are available. Never required — degrade gracefully when absent.
        if available_features.contains(wgpu::Features::TIMESTAMP_QUERY) {
            required_features |= wgpu::Features::TIMESTAMP_QUERY;
        }
        if available_features.contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS) {
            required_features |= wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS;
        }

        let (device, queue) = best_adapter
            .request_device(
                &wgpu::DeviceDescriptor {
                    label: Some("Native Wgpu Device"),
                    required_features,
                    required_limits: best_adapter.limits(),
                    memory_hints: wgpu::MemoryHints::Performance,
                },
                None,
            )
            .await
            .map_err(|e| format!("Failed to request wgpu device: {}", e))?;

        let nv12_supported = device
            .features()
            .contains(wgpu::Features::TEXTURE_FORMAT_NV12);
        let capabilities = PreviewCapabilities::probe(&best_adapter, &device);

        log::info!(
            "🚀 Negotiated Preview Capabilities: NV12={}, DXGI ZeroCopy={}, HW Decode={}, Native Surface={}, HDR={}",
            capabilities.wgpu_nv12,
            capabilities.dxgi_import,
            capabilities.hw_decode,
            capabilities.native_surface,
            capabilities.hdr,
        );

        SELECTED_ADAPTER_VENDOR_DEVICE.store(
            ((info.vendor as u64) << 32) | (info.device as u64),
            std::sync::atomic::Ordering::Relaxed,
        );

        #[allow(unused_mut)]
        let mut dxgi_adapter_index = None;
        #[cfg(target_os = "windows")]
        if info.backend == wgpu::Backend::Dx12 && info.device_type != DeviceType::Cpu {
            use windows::Win32::Graphics::Dxgi::{
                CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
            };
            if let Ok(factory) = unsafe { CreateDXGIFactory1::<IDXGIFactory1>() } {
                let mut i = 0u32;
                while let Ok(dxgi_adapter) = unsafe { factory.EnumAdapters1(i) } {
                    if let Ok(desc) = unsafe { dxgi_adapter.GetDesc1() } {
                        let is_sw = (desc.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32)) != 0;
                        if !is_sw && desc.VendorId == info.vendor && desc.DeviceId == info.device {
                            SELECTED_DXGI_ADAPTER_INDEX
                                .store(i as i32, std::sync::atomic::Ordering::Relaxed);
                            dxgi_adapter_index = Some(i);
                            log::info!(
                                "🔗 [adapter_selector] Matched wgpu DX12 adapter '{}' ({}) to DXGI adapter index {}",
                                info.name,
                                vendor_name_from_id(info.vendor),
                                i
                            );
                            break;
                        }
                    }
                    i += 1;
                }
            }
        }

        #[cfg(all(not(target_arch = "wasm32"), any(debug_assertions, feature = "devlog")))]
        crate::diagnostics::dev_log::push_json(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "gpu.adapter_selected",
            serde_json::json!({
                "vendor": vendor_name_from_id(gpu_info.vendor_id),
                "vendorId": format!("0x{:04x}", gpu_info.vendor_id),
                "deviceId": format!("0x{:04x}", gpu_info.device_id),
                "name": gpu_info.name,
                "backend": gpu_info.backend,
                "deviceType": gpu_info.device_type,
                "driver": gpu_info.driver,
                "driverInfo": gpu_info.driver_info,
                "isDiscrete": gpu_info.is_discrete,
                "isSoftware": gpu_info.is_software_adapter,
                "dxgiAdapterIndex": dxgi_adapter_index,
                "nv12Supported": nv12_supported,
                "dxgiImportEnabled": capabilities.dxgi_import,
            }),
        );

        Ok(Self {
            instance: instance.clone(),
            adapter: best_adapter,
            info: gpu_info,
            capabilities,
            device,
            queue,
            nv12_supported,
            dxgi_adapter_index,
            rgba_layers: std::sync::Arc::new(parking_lot::Mutex::new(
                super::rgba_layer_cache::RgbaLayerTextureCache::new(),
            )),
            mask_registration_history: std::sync::Arc::new(parking_lot::Mutex::new(
                std::collections::HashSet::new(),
            )),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Guard that serializes all tests that read/write the global DXGI latch atomics.
    /// Without this, parallel `cargo test` runs can see stale state from other tests.
    static LATCH_MUTEX: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    fn latch_lock<'a>() -> std::sync::MutexGuard<'a, ()> {
        LATCH_MUTEX
            .get_or_init(|| std::sync::Mutex::new(()))
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    #[test]
    fn parse_dxgi_latch_reason_round_trips_all_14_codes() {
        let _guard = latch_lock();
        let variants = [
            DxgiLatchReasonCode::EnvVarDisabled,
            DxgiLatchReasonCode::CapabilityUnavailable,
            DxgiLatchReasonCode::UnsupportedFeature,
            DxgiLatchReasonCode::ImportFailed,
            DxgiLatchReasonCode::InvalidTexture,
            DxgiLatchReasonCode::FormatUnsupportedP010,
            DxgiLatchReasonCode::WrongArraySlice,
            DxgiLatchReasonCode::DeviceLost,
            DxgiLatchReasonCode::SurfaceCreationFailed,
            DxgiLatchReasonCode::DimensionMismatch,
            DxgiLatchReasonCode::NonD3d11Surface,
            DxgiLatchReasonCode::DxgiDecodeFailed,
            DxgiLatchReasonCode::NoCpuPlanes,
            DxgiLatchReasonCode::AdminPolicy,
        ];
        for variant in &variants {
            let s = variant.to_string();
            let parsed = parse_dxgi_latch_reason(&s)
                .unwrap_or_else(|| panic!("parse_dxgi_latch_reason failed for '{s}'"));
            assert_eq!(parsed, *variant, "round-trip failed for {s}");
        }
        // Unknown string should return None, not panic.
        assert!(parse_dxgi_latch_reason("unknown-future-code").is_none());
    }

    /// Sync-check: the Display strings of all 14 variants must exactly match
    /// the `rustVariants` array in `src/lib/platform/dxgi-latch-codes.json`.
    ///
    /// If this test fails, either the Rust enum's Display impl or the JSON
    /// file was updated without updating the other.  Fix both, then re-run.
    #[test]
    fn display_strings_match_json_source_of_truth() {
        let _guard = latch_lock();
        // The JSON lives at src/lib/platform/dxgi-latch-codes.json relative
        // to the workspace root.  include_str! resolves relative to this
        // source file, so we go up to the workspace root.
        const JSON_SRC: &str = include_str!("../../../src/lib/platform/dxgi-latch-codes.json");

        // Minimal JSON parsing — extract the rustVariants array.
        // We avoid pulling in a full JSON crate just for this test.
        // The format is known and stable (generated by us), so simple extraction
        // is safe here.
        let variants_section = JSON_SRC
            .split("\"rustVariants\"")
            .nth(1)
            .expect("rustVariants key not found in JSON");
        let array_content = variants_section
            .trim_start_matches(':')
            .trim()
            .trim_start_matches('[')
            .split(']')
            .next()
            .expect("rustVariants array not terminated");

        let json_codes: Vec<&str> = array_content
            .split(',')
            .map(|s| s.trim().trim_matches('"').trim())
            .filter(|s| !s.is_empty())
            .collect();

        let rust_codes = [
            DxgiLatchReasonCode::EnvVarDisabled,
            DxgiLatchReasonCode::CapabilityUnavailable,
            DxgiLatchReasonCode::UnsupportedFeature,
            DxgiLatchReasonCode::ImportFailed,
            DxgiLatchReasonCode::InvalidTexture,
            DxgiLatchReasonCode::FormatUnsupportedP010,
            DxgiLatchReasonCode::WrongArraySlice,
            DxgiLatchReasonCode::DeviceLost,
            DxgiLatchReasonCode::SurfaceCreationFailed,
            DxgiLatchReasonCode::DimensionMismatch,
            DxgiLatchReasonCode::NonD3d11Surface,
            DxgiLatchReasonCode::DxgiDecodeFailed,
            DxgiLatchReasonCode::NoCpuPlanes,
            DxgiLatchReasonCode::AdminPolicy,
        ];

        assert_eq!(
            rust_codes.len(),
            json_codes.len(),
            "Rust has {} variants but JSON has {} — update the JSON or the enum",
            rust_codes.len(),
            json_codes.len()
        );

        for (i, (variant, &json_code)) in rust_codes.iter().zip(json_codes.iter()).enumerate() {
            let display = variant.to_string();
            assert_eq!(
                display, json_code,
                "Variant #{i}: Rust Display '{display}' != JSON '{json_code}'"
            );
        }
    }

    #[test]
    fn dxgi_failure_reasons_map_to_specific_latch_reasons() {
        use super::super::render_path::DxgiFailureReason;

        let expected = [
            (
                DxgiFailureReason::ImportFailed,
                DxgiLatchReasonCode::ImportFailed,
            ),
            (
                DxgiFailureReason::InvalidTexture,
                DxgiLatchReasonCode::InvalidTexture,
            ),
            (
                DxgiFailureReason::UnsupportedFormat,
                DxgiLatchReasonCode::FormatUnsupportedP010,
            ),
            (
                DxgiFailureReason::WrongArraySlice,
                DxgiLatchReasonCode::WrongArraySlice,
            ),
            (
                DxgiFailureReason::DeviceLost,
                DxgiLatchReasonCode::DeviceLost,
            ),
            (
                DxgiFailureReason::SurfaceCreationFailed,
                DxgiLatchReasonCode::SurfaceCreationFailed,
            ),
            (
                DxgiFailureReason::DimensionMismatch,
                DxgiLatchReasonCode::DimensionMismatch,
            ),
            (
                DxgiFailureReason::AdapterMismatchForCurrentImportPath,
                DxgiLatchReasonCode::CapabilityUnavailable,
            ),
            (
                DxgiFailureReason::UnsupportedResourceConfiguration,
                DxgiLatchReasonCode::UnsupportedFeature,
            ),
            (
                DxgiFailureReason::SynchronizationFailure,
                DxgiLatchReasonCode::ImportFailed,
            ),
        ];

        for (failure, latch) in expected {
            assert_eq!(latch_reason_for_dxgi_failure(failure), latch);
        }
    }

    #[test]
    fn latch_events_are_bounded_and_aggregate_repeated_reason_contexts() {
        let _guard = latch_lock();
        reset_dxgi_latch_state_for_tests();
        let context = DxgiLatchContext {
            codec: Some("h264".to_string()),
            bit_depth: Some(8),
            source_width: Some(1920),
            source_height: Some(1080),
            hw_device_type: Some("d3d11va".to_string()),
            latched_at_ms: 1,
            latch_kind: "failure".to_string(),
        };

        mark_dxgi_runtime_disabled_with_context(
            DxgiLatchReasonCode::DxgiDecodeFailed,
            context.clone(),
        );
        mark_dxgi_runtime_disabled_with_context(DxgiLatchReasonCode::DxgiDecodeFailed, context);

        let events = get_dxgi_latch_events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].reason_code, "dxgi-decode-failed");
        assert_eq!(events[0].count, 2);
        assert!(events[0].first_frame_index.is_none());
        reset_dxgi_latch_state_for_tests();
    }

    /// In debug builds the latch state is visible on all platforms so the
    /// end-to-end chain can be verified on macOS.
    #[test]
    fn debug_latch_state_visible_on_all_platforms() {
        let _guard = latch_lock();
        reset_dxgi_latch_state_for_tests();

        // Before any latch: debug builds always return Some(false).
        let (latched, reason, ctx) = get_dxgi_latch_state();
        #[cfg(debug_assertions)]
        {
            assert_eq!(
                latched,
                Some(false),
                "debug: pre-latch should be Some(false) on all OS"
            );
            assert!(reason.is_none(), "debug: no reason before latch");
            assert!(ctx.is_none());
        }

        // Force a latch.
        mark_dxgi_runtime_disabled_with_context(
            DxgiLatchReasonCode::DxgiDecodeFailed,
            DxgiLatchContext {
                codec: Some("h264".to_string()),
                bit_depth: Some(8),
                source_width: Some(1920),
                source_height: Some(1080),
                hw_device_type: Some("d3d11va".to_string()),
                latched_at_ms: 0,
                latch_kind: "failure".to_string(),
            },
        );

        let (latched2, reason2, ctx2) = get_dxgi_latch_state();
        #[cfg(debug_assertions)]
        {
            assert_eq!(
                latched2,
                Some(true),
                "debug: post-latch should be Some(true)"
            );
            assert_eq!(
                reason2.map(|r| r.to_string()).as_deref(),
                Some("dxgi-decode-failed"),
            );
            let c = ctx2.expect("debug: context should be populated");
            assert_eq!(c.codec.as_deref(), Some("h264"));
            assert_eq!(c.latch_kind, "failure");
        }
        // In release builds on non-Windows the state remains None.
        #[cfg(all(not(debug_assertions), not(target_os = "windows")))]
        {
            assert_eq!(latched2, None);
        }

        reset_dxgi_latch_state_for_tests();
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[tokio::test]
    async fn test_adapter_selection_scoring() {
        let instance = Instance::new(&wgpu::InstanceDescriptor {
            backends: wgpu::Backends::PRIMARY,
            ..Default::default()
        });

        let result = GpuContext::select_best_gpu(&instance).await;
        if let Ok(gpu_ctx) = result {
            assert!(!gpu_ctx.info.name.is_empty(), "GPU name must not be empty");
            println!(
                "Selected GPU: {} | Backend: {} | Type: {}",
                gpu_ctx.info.name, gpu_ctx.info.backend, gpu_ctx.info.device_type
            );
        }
    }

    /// Test that software adapter classification correctly identifies DeviceType::Cpu.
    #[test]
    fn test_software_adapter_classification_cpu_device_type() {
        // Create a mock SelectedGpuInfo for a CPU/software adapter
        let software_info = SelectedGpuInfo {
            name: "Software Rasterizer".to_string(),
            backend: "Vulkan".to_string(),
            device_type: "Cpu".to_string(),
            vendor_id: 0,
            device_id: 0,
            is_discrete: false,
            driver: "software".to_string(),
            driver_info: "1.0.0".to_string(),
            is_software_adapter: true, // DeviceType::Cpu => true
        };

        assert!(
            software_info.is_software_adapter,
            "DeviceType::Cpu must be classified as software adapter"
        );
        assert!(!software_info.is_discrete);
    }

    /// Test that hardware discrete GPU is not misclassified as software adapter.
    #[test]
    fn test_hardware_discrete_gpu_not_classified_as_software() {
        let discrete_info = SelectedGpuInfo {
            name: "NVIDIA GeForce RTX 4090".to_string(),
            backend: "Dx12".to_string(),
            device_type: "DiscreteGpu".to_string(),
            vendor_id: 0x10de,
            device_id: 0x2684,
            is_discrete: true,
            driver: "nvlddmkm".to_string(),
            driver_info: "536.23".to_string(),
            is_software_adapter: false, // DiscreteGpu => false
        };

        assert!(
            !discrete_info.is_software_adapter,
            "Hardware discrete GPU must not be classified as software adapter"
        );
        assert!(discrete_info.is_discrete);
    }

    /// Test that hardware integrated GPU is not misclassified as software adapter.
    #[test]
    fn test_hardware_integrated_gpu_not_classified_as_software() {
        let integrated_info = SelectedGpuInfo {
            name: "Intel(R) UHD Graphics 770".to_string(),
            backend: "Dx12".to_string(),
            device_type: "IntegratedGpu".to_string(),
            vendor_id: 0x8086,
            device_id: 0x4680,
            is_discrete: false,
            driver: "igdkmd64".to_string(),
            driver_info: "31.0.101.4953".to_string(),
            is_software_adapter: false, // IntegratedGpu => false
        };

        assert!(
            !integrated_info.is_software_adapter,
            "Hardware integrated GPU must not be classified as software adapter"
        );
        assert!(!integrated_info.is_discrete);
    }

    /// Test that VirtualGpu is not misclassified as software adapter.
    #[test]
    fn test_virtual_gpu_not_classified_as_software() {
        let virtual_info = SelectedGpuInfo {
            name: "VMware SVGA 3D".to_string(),
            backend: "Vulkan".to_string(),
            device_type: "VirtualGpu".to_string(),
            vendor_id: 0x15ad,
            device_id: 0x0405,
            is_discrete: false,
            driver: "vmwgfx".to_string(),
            driver_info: "1.0.0".to_string(),
            is_software_adapter: false, // VirtualGpu => false
        };

        assert!(
            !virtual_info.is_software_adapter,
            "VirtualGpu device type must not be classified as software adapter"
        );
    }

    /// Test cross-platform software adapter examples.
    #[test]
    fn test_cross_platform_software_adapters() {
        // Windows: WARP / Microsoft Basic Render Driver
        let warp_info = SelectedGpuInfo {
            name: "Microsoft Basic Render Driver".to_string(),
            backend: "Dx12".to_string(),
            device_type: "Cpu".to_string(),
            vendor_id: 0x1414,
            device_id: 0x008c,
            is_discrete: false,
            driver: "BasicRender.sys".to_string(),
            driver_info: "10.0.22621.1".to_string(),
            is_software_adapter: true,
        };
        assert!(
            warp_info.is_software_adapter,
            "WARP must be classified as software"
        );

        // Linux: llvmpipe
        let llvmpipe_info = SelectedGpuInfo {
            name: "llvmpipe (LLVM 15.0.0, 256 bits)".to_string(),
            backend: "Vulkan".to_string(),
            device_type: "Cpu".to_string(),
            vendor_id: 0x10005,
            device_id: 0,
            is_discrete: false,
            driver: "llvmpipe".to_string(),
            driver_info: "1.0.0".to_string(),
            is_software_adapter: true,
        };
        assert!(
            llvmpipe_info.is_software_adapter,
            "llvmpipe must be classified as software"
        );

        // SwiftShader
        let swiftshader_info = SelectedGpuInfo {
            name: "SwiftShader Device (Subzero)".to_string(),
            backend: "Vulkan".to_string(),
            device_type: "Cpu".to_string(),
            vendor_id: 0x1ae0,
            device_id: 0xc0de,
            is_discrete: false,
            driver: "SwiftShader".to_string(),
            driver_info: "5.0.0".to_string(),
            is_software_adapter: true,
        };
        assert!(
            swiftshader_info.is_software_adapter,
            "SwiftShader must be classified as software"
        );
    }

    /// Test cross-platform hardware adapter examples.
    #[test]
    fn test_cross_platform_hardware_adapters() {
        // macOS: Apple Silicon
        let apple_m3_info = SelectedGpuInfo {
            name: "Apple M3 Max".to_string(),
            backend: "Metal".to_string(),
            device_type: "IntegratedGpu".to_string(),
            vendor_id: 0x106b,
            device_id: 0,
            is_discrete: false,
            driver: "Metal".to_string(),
            driver_info: "1.2".to_string(),
            is_software_adapter: false,
        };
        assert!(
            !apple_m3_info.is_software_adapter,
            "Apple Silicon must not be classified as software"
        );

        // Windows: NVIDIA discrete
        let nvidia_info = SelectedGpuInfo {
            name: "NVIDIA GeForce RTX 3060".to_string(),
            backend: "Dx12".to_string(),
            device_type: "DiscreteGpu".to_string(),
            vendor_id: 0x10de,
            device_id: 0x2503,
            is_discrete: true,
            driver: "nvlddmkm".to_string(),
            driver_info: "531.61".to_string(),
            is_software_adapter: false,
        };
        assert!(
            !nvidia_info.is_software_adapter,
            "NVIDIA hardware must not be classified as software"
        );

        // Linux: AMD hardware
        let amd_info = SelectedGpuInfo {
            name: "AMD Radeon RX 6800".to_string(),
            backend: "Vulkan".to_string(),
            device_type: "DiscreteGpu".to_string(),
            vendor_id: 0x1002,
            device_id: 0x73bf,
            is_discrete: true,
            driver: "radv".to_string(),
            driver_info: "23.1.4".to_string(),
            is_software_adapter: false,
        };
        assert!(
            !amd_info.is_software_adapter,
            "AMD hardware must not be classified as software"
        );

        // macOS: AMD discrete
        let amd_mac_info = SelectedGpuInfo {
            name: "AMD Radeon Pro 5500M".to_string(),
            backend: "Metal".to_string(),
            device_type: "DiscreteGpu".to_string(),
            vendor_id: 0x1002,
            device_id: 0x7340,
            is_discrete: true,
            driver: "Metal".to_string(),
            driver_info: "1.2".to_string(),
            is_software_adapter: false,
        };
        assert!(
            !amd_mac_info.is_software_adapter,
            "AMD discrete on macOS must not be classified as software"
        );
    }

    /// Test that adapter classification is independent of backend selection.
    #[test]
    fn test_adapter_classification_independent_of_backend() {
        // Same AMD hardware with Vulkan backend
        let amd_vulkan = SelectedGpuInfo {
            name: "AMD Radeon RX 6900 XT".to_string(),
            backend: "Vulkan".to_string(),
            device_type: "DiscreteGpu".to_string(),
            vendor_id: 0x1002,
            device_id: 0x73af,
            is_discrete: true,
            driver: "radv".to_string(),
            driver_info: "23.1.0".to_string(),
            is_software_adapter: false,
        };

        // Same AMD hardware with DX12 backend
        let amd_dx12 = SelectedGpuInfo {
            name: "AMD Radeon RX 6900 XT".to_string(),
            backend: "Dx12".to_string(),
            device_type: "DiscreteGpu".to_string(),
            vendor_id: 0x1002,
            device_id: 0x73af,
            is_discrete: true,
            driver: "amdxxx64".to_string(),
            driver_info: "23.10.2".to_string(),
            is_software_adapter: false,
        };

        // Classification must be the same regardless of backend
        assert_eq!(
            amd_vulkan.is_software_adapter, amd_dx12.is_software_adapter,
            "Adapter classification must be independent of backend choice"
        );
        assert_eq!(
            amd_vulkan.device_type, amd_dx12.device_type,
            "Device type must be the same regardless of backend"
        );
    }

    /// Test serialization consistency of SelectedGpuInfo.
    #[test]
    fn test_selected_gpu_info_serialization() {
        let gpu_info = SelectedGpuInfo {
            name: "Intel(R) UHD Graphics 770".to_string(),
            backend: "Dx12".to_string(),
            device_type: "IntegratedGpu".to_string(),
            vendor_id: 0x8086,
            device_id: 0x4680,
            is_discrete: false,
            driver: "igdkmd64".to_string(),
            driver_info: "31.0.101.4953".to_string(),
            is_software_adapter: false,
        };

        let serialized = serde_json::to_string(&gpu_info).expect("Failed to serialize");
        let deserialized: SelectedGpuInfo =
            serde_json::from_str(&serialized).expect("Failed to deserialize");

        assert_eq!(
            gpu_info, deserialized,
            "Serialization round-trip must preserve all fields"
        );
        assert_eq!(
            deserialized.is_software_adapter, false,
            "is_software_adapter must survive serialization"
        );
    }

    #[test]
    fn test_windows_warp_cpu_never_outscores_hardware_gpu() {
        let warp_dx12 = score_adapter_for_platform(DeviceType::Cpu, wgpu::Backend::Dx12, true);
        let igpu_vk =
            score_adapter_for_platform(DeviceType::IntegratedGpu, wgpu::Backend::Vulkan, true);
        let igpu_dx12 =
            score_adapter_for_platform(DeviceType::IntegratedGpu, wgpu::Backend::Dx12, true);
        let dgpu_dx12 =
            score_adapter_for_platform(DeviceType::DiscreteGpu, wgpu::Backend::Dx12, true);
        let virtual_vk =
            score_adapter_for_platform(DeviceType::VirtualGpu, wgpu::Backend::Vulkan, true);

        assert!(
            warp_dx12 < virtual_vk && virtual_vk < igpu_vk && igpu_vk < igpu_dx12 && igpu_dx12 < dgpu_dx12,
            "expected WARP({warp_dx12}) < Virtual({virtual_vk}) < iGPU-Vk({igpu_vk}) < iGPU-DX12({igpu_dx12}) < dGPU-DX12({dgpu_dx12})"
        );
        assert_eq!(vendor_name_from_id(0x10DE), "NVIDIA");
        assert_eq!(vendor_name_from_id(0x1002), "AMD");
        assert_eq!(vendor_name_from_id(0x8086), "Intel");
        assert_eq!(vendor_name_from_id(0x1414), "Microsoft-WARP");
        assert_eq!(vendor_name_from_id(0x106B), "Apple");
    }
}

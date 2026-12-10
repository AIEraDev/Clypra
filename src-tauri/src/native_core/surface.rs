use super::contracts::NATIVE_CORE_CONTRACT_VERSION;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSurfaceGeometry {
    pub x_physical: i32,
    pub y_physical: i32,
    pub width_physical: u32,
    pub height_physical: u32,
    pub device_pixel_ratio: f32,
    /// Normalized [0, 1] sub-rect of the sequence canvas visible inside the
    /// clipped stage container when zoomed in or panned. Defaults to full [0, 0, 1, 1].
    #[serde(default)]
    pub viewport_crop_x: Option<f32>,
    #[serde(default)]
    pub viewport_crop_y: Option<f32>,
    #[serde(default)]
    pub viewport_crop_w: Option<f32>,
    #[serde(default)]
    pub viewport_crop_h: Option<f32>,
}

impl NativeSurfaceGeometry {
    pub fn normalized_crop(self) -> (f32, f32, f32, f32) {
        let x = self.viewport_crop_x.unwrap_or(0.0).clamp(0.0, 1.0);
        let y = self.viewport_crop_y.unwrap_or(0.0).clamp(0.0, 1.0);
        let w = self.viewport_crop_w.unwrap_or(1.0).clamp(0.001, 1.0);
        let h = self.viewport_crop_h.unwrap_or(1.0).clamp(0.001, 1.0);
        (x, y, w, h)
    }

    pub fn validate(self) -> Result<(), String> {
        if self.width_physical == 0 || self.height_physical == 0 {
            return Err("Native surface dimensions must be non-zero".to_string());
        }
        if !self.device_pixel_ratio.is_finite() || self.device_pixel_ratio <= 0.0 {
            return Err("Native surface device pixel ratio must be positive".to_string());
        }
        for v in [
            self.viewport_crop_x,
            self.viewport_crop_y,
            self.viewport_crop_w,
            self.viewport_crop_h,
        ]
        .into_iter()
        .flatten()
        {
            if !v.is_finite() {
                return Err("Native surface viewport crop must be finite".to_string());
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NativeSurfaceStatus {
    Ready,
    Resizing,
    DeviceLost,
    Recovering,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NativeGpuRuntimeState {
    Initializing,
    Ready,
    Failed,
}

/// Process-wide native GPU availability. This is deliberately separate from
/// surface state: a GPU can be available before a window surface exists, and
/// a surface can fail or be recreated without rebuilding the whole media core.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeGpuRuntimeStatus {
    pub contract_version: u32,
    pub state: NativeGpuRuntimeState,
    pub available: bool,
    pub adapter_name: Option<String>,
    pub backend: Option<String>,
    /// Backend requested at process startup for controlled A/B runs. The
    /// adapter `backend` field remains the authoritative backend actually in
    /// use.
    pub requested_backend: Option<String>,
    pub device_type: Option<String>,
    pub vendor_id: Option<u32>,
    pub device_id: Option<u32>,
    pub driver: Option<String>,
    pub driver_info: Option<String>,
    pub is_software_adapter: Option<bool>,
    pub surface_available: bool,
    pub failure_reason: Option<String>,
}

impl NativeGpuRuntimeStatus {
    pub fn initializing() -> Self {
        Self {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            state: NativeGpuRuntimeState::Initializing,
            available: false,
            adapter_name: None,
            backend: None,
            requested_backend: None,
            device_type: None,
            vendor_id: None,
            device_id: None,
            driver: None,
            driver_info: None,
            is_software_adapter: None,
            surface_available: false,
            failure_reason: None,
        }
    }

    pub fn ready(
        adapter_name: String,
        backend: String,
        device_type: String,
        surface_available: bool,
    ) -> Self {
        Self {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            state: NativeGpuRuntimeState::Ready,
            available: true,
            adapter_name: Some(adapter_name),
            backend: Some(backend),
            requested_backend: None,
            device_type: Some(device_type),
            vendor_id: None,
            device_id: None,
            driver: None,
            driver_info: None,
            is_software_adapter: None,
            surface_available,
            failure_reason: None,
        }
    }

    pub fn failed(reason: String, surface_available: bool) -> Self {
        Self {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            state: NativeGpuRuntimeState::Failed,
            available: false,
            adapter_name: None,
            backend: None,
            requested_backend: None,
            device_type: None,
            vendor_id: None,
            device_id: None,
            driver: None,
            driver_info: None,
            is_software_adapter: None,
            surface_available,
            failure_reason: Some(reason),
        }
    }

    /// Surface readiness is established after the device is initialized because
    /// native window handles may only be touched on the UI thread.
    pub fn set_surface_available(&mut self, available: bool) {
        self.surface_available = available;
    }

    pub fn set_requested_backend(&mut self, requested_backend: Option<String>) {
        self.requested_backend = requested_backend;
    }

    /// Enrich a ready status with the immutable adapter identity captured at
    /// startup. Kept separate from `ready` for existing callers that only
    /// know the display fields.
    pub fn set_adapter_details(
        &mut self,
        vendor_id: u32,
        device_id: u32,
        driver: String,
        driver_info: String,
        is_software_adapter: bool,
    ) {
        self.vendor_id = Some(vendor_id);
        self.device_id = Some(device_id);
        self.driver = Some(driver);
        self.driver_info = Some(driver_info);
        self.is_software_adapter = Some(is_software_adapter);
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSurfaceProbe {
    pub contract_version: u32,
    pub status: NativeSurfaceStatus,
    pub geometry: NativeSurfaceGeometry,
    pub window_width_physical: u32,
    pub window_height_physical: u32,
    pub adapter_name: String,
    pub backend: String,
    pub format: String,
    pub present_mode: String,
    pub alpha_mode: String,
    pub supported_formats: Vec<String>,
}

/// Stable source-level outcome for a native presentation attempt.
///
/// Telemetry consumers must classify terminal events from this enum instead
/// of matching the legacy human-readable `terminal_disposition` or
/// `drop_reason` strings. The strings remain on the wire for compatibility
/// with older session readers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NativePresentationOutcome {
    Presented,
    Superseded,
    DroppedBeforePresent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NativePresentationDropReason {
    LookaheadMiss,
    LateForAudio,
    Superseded,
    Backpressure,
}

/// Stable outcome for an explicit latest-value playback demand.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NativeDemandOutcome {
    Presented,
    Coalesced,
    Superseded,
    Cancelled,
    DroppedBeforePresent,
    Failed,
}

/// Acknowledgement returned after a native frame has been submitted directly
/// to the configured surface. The request identity remains visible at the
/// boundary so callers can discard a late acknowledgement after a seek.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSurfacePresentation {
    pub contract_version: u32,
    pub request_id: String,
    pub frame_index: u64,
    #[serde(default)]
    pub phase_id: Option<String>,
    pub presented: bool,
    /// True when the frame was intentionally discarded because it was stale
    /// relative to the native audio clock or superseded by a newer request.
    pub dropped: bool,
    /// `stale`, `cancelled`, or `late-for-audio` when a frame is discarded.
    #[serde(default)]
    pub drop_reason: Option<String>,
    /// Typed drop reason used by native classification.
    #[serde(default)]
    pub drop_reason_code: Option<NativePresentationDropReason>,
    /// Native audio position in the audio clock's canonical 1 MHz ticks.
    pub audio_position_ticks: u64,
    /// Audio position minus frame position in canonical 1 MHz ticks.
    pub frame_age_ticks: i64,
    pub surface: NativeSurfaceProbe,
    #[serde(default)]
    pub generation: Option<u64>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub stale: bool,
    #[serde(default)]
    pub cancelled: bool,
    /// Exactly one terminal result for an explicit native demand that reached
    /// presentation processing. Command acknowledgement alone is not a
    /// terminal result and is intentionally not represented here.
    #[serde(default)]
    pub terminal_disposition: Option<String>,
    /// Typed terminal outcome used for classification by native consumers.
    #[serde(default)]
    pub outcome: Option<NativePresentationOutcome>,
    /// Optional stage timings for playback diagnosis. These are attached only
    /// to successful surface submissions so the acknowledgement stays small on
    /// the common path while exposing which native stage misses the frame
    /// budget when a request is slow.
    #[serde(default)]
    pub timings: Option<NativeSurfacePresentationTimings>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSurfacePresentationTimings {
    pub total_us: u64,
    pub decode_us: u32,
    pub decoder_mutex_wait_us: u64,
    #[serde(default)]
    pub actor_wait_us: u64,
    #[serde(default)]
    pub channel_enqueue_us: u64,
    #[serde(default)]
    pub actor_queue_wait_us: u64,
    #[serde(default)]
    pub demux_wait_us: u64,
    pub conversion_upload_us: u64,
    pub compose_us: u64,
    pub surface_acquire_us: u64,
    pub submit_present_us: u64,
    #[serde(default)]
    pub lookahead_wait_us: u64,
    #[serde(default)]
    pub cold_start_init_us: u64,
    /// Time a ready lookahead frame waited in the decode-ahead queue before
    /// surface presentation. Kept separate from decoder and GPU timings.
    #[serde(default)]
    pub queue_residency_us: u64,
    pub queue_hit: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_gpu_status_is_actionable() {
        let status = NativeGpuRuntimeStatus::failed("No compatible adapter".to_string(), true);
        assert_eq!(status.state, NativeGpuRuntimeState::Failed);
        assert!(!status.available);
        assert!(status.surface_available);
        assert_eq!(
            status.failure_reason.as_deref(),
            Some("No compatible adapter")
        );
    }

    #[test]
    fn surface_readiness_is_reported_after_device_initialization() {
        let mut status = NativeGpuRuntimeStatus::ready(
            "Test GPU".to_string(),
            "Metal".to_string(),
            "IntegratedGpu".to_string(),
            false,
        );

        status.set_surface_available(true);

        assert_eq!(status.state, NativeGpuRuntimeState::Ready);
        assert!(status.available);
        assert!(status.surface_available);
    }

    #[test]
    fn rejects_invalid_dpr() {
        let geometry = NativeSurfaceGeometry {
            x_physical: 0,
            y_physical: 0,
            width_physical: 100,
            height_physical: 100,
            device_pixel_ratio: 0.0,
            viewport_crop_x: None,
            viewport_crop_y: None,
            viewport_crop_w: None,
            viewport_crop_h: None,
        };
        assert!(geometry.validate().is_err());
    }

    #[test]
    fn typed_presentation_outcomes_have_stable_wire_names() {
        assert_eq!(
            serde_json::to_string(&NativePresentationOutcome::DroppedBeforePresent).unwrap(),
            "\"droppedBeforePresent\""
        );
        assert_eq!(
            serde_json::to_string(&NativePresentationDropReason::LateForAudio).unwrap(),
            "\"late-for-audio\""
        );
    }
}

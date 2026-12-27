use crate::config::QualityTier;
use crate::errors::EngineError;
use crate::lifecycle::{EngineLifecycleState, PlaybackStateSnapshot};
use crate::time::MediaTime;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RenderPathKind {
    MetalZeroCopy,
    DxgiZeroCopy,
    CpuUpload,
    VulkanSoftware,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathCandidateRejection {
    pub path: RenderPathKind,
    pub reason: String,
}

/// Typed render/decode path decision recorded in runtime telemetry (Invariant 13).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodePathDecision {
    pub chosen: RenderPathKind,
    pub rejections: Vec<PathCandidateRejection>,
    pub hardware_zero_copy: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FramePresentedEvent {
    pub request_id: String,
    pub frame_index: u64,
    pub pts: MediaTime,
    pub generation: u64,
    pub render_path: RenderPathKind,
    pub present_latency_us: u64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineTelemetrySnapshot {
    pub presented_frames: u64,
    pub dropped_frames: u64,
    pub decode_attempts: u64,
    pub decode_failures: u64,
    pub zero_copy_violations: u64,
    pub stale_lookahead_discarded: u64,
    pub lookahead_preempted: u64,
    pub dirty_recoveries: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "payload", rename_all = "camelCase")]
pub enum EngineEvent {
    LifecycleChanged {
        previous: EngineLifecycleState,
        current: EngineLifecycleState,
    },
    StateSnapshot(PlaybackStateSnapshot),
    FramePresented(FramePresentedEvent),
    DecodePathSelected(DecodePathDecision),
    QualityChanged {
        tier: QualityTier,
        reason: String,
    },
    Telemetry(EngineTelemetrySnapshot),
    Error(EngineError),
}

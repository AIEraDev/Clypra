use crate::config::QualityTier;
use crate::time::{MediaTime, TimelineFrame};
use serde::{Deserialize, Serialize};

/// Explicit engine lifecycle states (ADR-0005 §6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EngineLifecycleState {
    #[default]
    Created,
    SurfaceAttached,
    Active,
    Suspended,
    SurfaceLost,
    Destroyed,
}

impl EngineLifecycleState {
    pub fn can_transition_to(self, next: Self) -> bool {
        use EngineLifecycleState::*;
        if self == next {
            return true;
        }
        matches!(
            (self, next),
            (Created, SurfaceAttached | Suspended | Destroyed)
                | (SurfaceAttached, Active | Suspended | SurfaceLost | Destroyed)
                | (Active, SurfaceAttached | Suspended | SurfaceLost | Destroyed)
                | (Suspended, SurfaceAttached | Active | SurfaceLost | Destroyed)
                | (SurfaceLost, SurfaceAttached | Active | Suspended | Destroyed)
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackMode {
    Play,
    Scrub,
    Seek,
    FrameStep,
    #[default]
    Idle,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackStateSnapshot {
    pub lifecycle: EngineLifecycleState,
    pub position: MediaTime,
    pub timeline_frame: TimelineFrame,
    pub duration: MediaTime,
    pub mode: PlaybackMode,
    pub is_playing: bool,
    pub quality_tier: QualityTier,
    pub buffered_until: MediaTime,
    pub dropped_frames: u64,
    pub presented_fps: f32,
    pub generation: u64,
}

impl Default for PlaybackStateSnapshot {
    fn default() -> Self {
        Self {
            lifecycle: EngineLifecycleState::Created,
            position: MediaTime::ZERO,
            timeline_frame: TimelineFrame(0),
            duration: MediaTime::ZERO,
            mode: PlaybackMode::Idle,
            is_playing: false,
            quality_tier: QualityTier::Full,
            buffered_until: MediaTime::ZERO,
            dropped_frames: 0,
            presented_fps: 0.0,
            generation: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EngineCommand {
    Play,
    Pause,
    Seek { target_time: MediaTime, generation: u64 },
    Scrub { target_time: MediaTime, generation: u64 },
    Step { delta_frames: i32, generation: u64 },
    SetQuality(QualityTier),
    Suspend,
    Resume,
    SurfaceLost,
    MemoryWarning,
    Destroy,
}

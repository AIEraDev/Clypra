use clypra_engine_api::{
    FrameRequest, MediaTime, PlaybackMode, QualityTier, SessionId, TimelineFrame,
};

/// Active playback session state owned by an `Engine` instance.
pub struct RenderSession {
    pub id: SessionId,
    pub scene: FrameRequest,
    pub position: MediaTime,
    pub timeline_frame: TimelineFrame,
    pub mode: PlaybackMode,
    pub quality_tier: QualityTier,
    pub speed: f64,
    pub generation: u64,
}

impl RenderSession {
    pub fn new(id: SessionId, scene: FrameRequest) -> Self {
        let position = scene
            .frame_time
            .media_time()
            .unwrap_or(MediaTime::ZERO);
        let timeline_frame = scene.frame_time.timeline_frame();
        let quality_tier = scene.quality;
        let generation = scene.generation.unwrap_or(0);
        Self {
            id,
            scene,
            position,
            timeline_frame,
            mode: PlaybackMode::Idle,
            quality_tier,
            speed: 1.0,
            generation,
        }
    }

    pub fn update_scene(&mut self, scene: FrameRequest) {
        self.scene = scene;
    }
}

#![cfg(feature = "ffmpeg")]

use clypra_engine::Engine;
use clypra_engine_api::{
    ColorPolicy, DecodePreference, EngineConfig, EngineError, EngineEvent, EventSink,
    FrameRequest, FrameTime, MediaHandle, MediaSource, OpenedMedia, PlatformServices,
    ProjectSnapshot, QualityTier, RawSurfaceHandle, RenderTargetId, SurfaceHost, SurfaceSize,
    VideoLayerSnapshot, NATIVE_CORE_CONTRACT_VERSION,
};
use parking_lot::Mutex;
use std::path::PathBuf;
use std::sync::Arc;

struct CaptureSink {
    events: Mutex<Vec<EngineEvent>>,
}

impl CaptureSink {
    fn new() -> Self {
        Self {
            events: Mutex::new(Vec::new()),
        }
    }

    fn events(&self) -> Vec<EngineEvent> {
        self.events.lock().clone()
    }
}

impl EventSink for CaptureSink {
    fn emit(&self, event: EngineEvent) {
        self.events.lock().push(event);
    }
}

struct HeadlessSurface {
    size: SurfaceSize,
}

impl SurfaceHost for HeadlessSurface {
    fn target_id(&self) -> RenderTargetId {
        RenderTargetId::PROGRAM
    }

    fn size(&self) -> SurfaceSize {
        self.size
    }

    fn raw_handle(&self) -> Result<RawSurfaceHandle, EngineError> {
        Ok(RawSurfaceHandle::Headless {
            width: self.size.width,
            height: self.size.height,
        })
    }

    fn resize(&self, _size: SurfaceSize) -> Result<(), EngineError> {
        Ok(())
    }
}

struct LocalMediaSource;

impl MediaSource for LocalMediaSource {
    fn open(&self, uri: &str) -> Result<OpenedMedia, EngineError> {
        Ok(OpenedMedia {
            id: 1,
            uri: uri.to_string(),
            handle: MediaHandle::FilePath(uri.to_string()),
        })
    }

    fn close(&self, _id: u64) {}
}

#[test]
fn end_to_end_decodes_fixture_and_renders_offscreen_from_std_thread() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let fixture = manifest_dir
        .join("../../../tests/fixtures/test-effect-fixture.mov")
        .canonicalize()
        .expect("locate test-effect-fixture.mov");
    let fixture_str = fixture.to_string_lossy().to_string();

    let handle = std::thread::spawn(move || {
        let sink = Arc::new(CaptureSink::new());
        let mut services = PlatformServices::with_event_sink(sink.clone());
        services.surface_host = Some(Arc::new(HeadlessSurface {
            size: SurfaceSize::new(320, 180),
        }));
        services.media_source = Some(Arc::new(LocalMediaSource));

        let mut config = EngineConfig::mobile_default();
        config.decode_preference = DecodePreference::Auto;

        let engine = Engine::new(config, services).expect("construct engine");
        let request = FrameRequest {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            request_id: "e2e:0".to_string(),
            frame_time: FrameTime::new(0, 0, 1_000_000).unwrap(),
            project: ProjectSnapshot {
                schema_version: 1,
                project_revision: "e2e-rev".to_string(),
                frame_rate: 30,
                canvas_width: 320,
                canvas_height: 180,
                clear_color: [0.0, 0.0, 0.0, 1.0],
                video_layers: vec![VideoLayerSnapshot {
                    layer_id: "clip-1".to_string(),
                    asset_id: "asset-1".to_string(),
                    video_path: fixture_str,
                    source_time: FrameTime::new(0, 0, 1_000_000).unwrap(),
                    x: 0.0,
                    y: 0.0,
                    width: 320.0,
                    height: 180.0,
                    rotation: 0.0,
                    flip_x: false,
                    flip_y: false,
                    opacity: 1.0,
                    z_index: 0,
                    blend_mode: "normal".to_string(),
                    fit_mode: "fit".to_string(),
                    crop: None,
                    color_grade: None,
                    body_effect: None,
                }],
                raster_layers: Vec::new(),
                text_layers: Vec::new(),
                effect_layers: Vec::new(),
                transition: None,
            },
            output_width: 320,
            output_height: 180,
            quality: QualityTier::Full,
            color_policy: ColorPolicy::default(),
            render_graph_version: 1,
            generation: Some(1),
            target_generation: Some(1),
            mode: Some("playback".to_string()),
            scrub_velocity_px_per_second: None,
            requested_at_ms: None,
            is_scrubbing: Some(false),
            allow_keyframe_approx: Some(false),
            lookahead_horizon_frames: None,
            lookahead_clamp_reason: None,
            render_target: Some(RenderTargetId::PROGRAM),
        };

        engine.load_scene(request).expect("load_scene");
        let (w, h, rgba) = engine.render_scene_offscreen().expect("render_scene_offscreen");
        assert_eq!(w, 320);
        assert_eq!(h, 180);
        assert_eq!(rgba.len(), (320 * 180 * 4) as usize);
        assert!(rgba.iter().any(|&b| b > 0), "rendered pixels should be non-zero");

        let telemetry = engine.telemetry_snapshot();
        assert_eq!(telemetry.decode_attempts, 1);
        assert_eq!(telemetry.presented_frames, 1);
        assert_eq!(telemetry.decode_failures, 0);

        let events = sink.events();
        assert!(events
            .iter()
            .any(|e| matches!(e, EngineEvent::DecodePathSelected(_))));
        assert!(events
            .iter()
            .any(|e| matches!(e, EngineEvent::FramePresented(_))));

        engine.destroy().expect("destroy");
    });

    handle.join().expect("thread join");
}

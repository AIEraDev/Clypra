use clypra_engine::scheduler::DemandKind;
use clypra_engine::Engine;
use clypra_engine_api::{
    ColorPolicy, EngineCommand, EngineConfig, EngineError, EngineErrorCode, EngineEvent,
    EngineLifecycleState, EventSink, FrameRequest, FrameTime, NativePlaybackFrameDemand,
    PlatformServices, ProjectSnapshot, QualityTier, RawSurfaceHandle, RenderPathKind,
    RenderTargetId, SurfaceHost, SurfaceSize, VideoLayerSnapshot, NATIVE_CORE_CONTRACT_VERSION,
};
use parking_lot::Mutex;
use std::sync::{mpsc, Arc};

struct RecordingSink {
    events: Mutex<Vec<EngineEvent>>,
}

impl RecordingSink {
    fn new() -> Self {
        Self {
            events: Mutex::new(Vec::new()),
        }
    }

    fn take_events(&self) -> Vec<EngineEvent> {
        std::mem::take(&mut *self.events.lock())
    }
}

impl EventSink for RecordingSink {
    fn emit(&self, event: EngineEvent) {
        self.events.lock().push(event);
    }
}

struct FakeSurfaceHost {
    handle: RawSurfaceHandle,
    size: Mutex<SurfaceSize>,
}

impl FakeSurfaceHost {
    fn new(handle: RawSurfaceHandle, width: u32, height: u32) -> Self {
        Self {
            handle,
            size: Mutex::new(SurfaceSize::new(width, height)),
        }
    }
}

impl SurfaceHost for FakeSurfaceHost {
    fn target_id(&self) -> RenderTargetId {
        RenderTargetId::PROGRAM
    }

    fn size(&self) -> SurfaceSize {
        *self.size.lock()
    }

    fn raw_handle(&self) -> Result<RawSurfaceHandle, EngineError> {
        Ok(self.handle)
    }

    fn resize(&self, size: SurfaceSize) -> Result<(), EngineError> {
        *self.size.lock() = size;
        Ok(())
    }
}

fn sample_request(frame_index: u64, generation: u64) -> FrameRequest {
    FrameRequest {
        contract_version: NATIVE_CORE_CONTRACT_VERSION,
        request_id: format!("rev1:{frame_index}"),
        frame_time: FrameTime::new(frame_index, (frame_index as i64) * 33_333, 1_000_000)
            .unwrap(),
        project: ProjectSnapshot {
            schema_version: 1,
            project_revision: "rev1".to_string(),
            frame_rate: 30,
            canvas_width: 1920,
            canvas_height: 1080,
            clear_color: [0.0, 0.0, 0.0, 1.0],
            video_layers: vec![VideoLayerSnapshot {
                layer_id: "clip-v1".to_string(),
                asset_id: "asset-1".to_string(),
                video_path: "/tmp/clip.mp4".to_string(),
                source_time: FrameTime::new(frame_index, (frame_index as i64) * 33_333, 1_000_000)
                    .unwrap(),
                x: 0.0,
                y: 0.0,
                width: 1920.0,
                height: 1080.0,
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
        output_width: 1920,
        output_height: 1080,
        quality: QualityTier::Full,
        color_policy: ColorPolicy::default(),
        render_graph_version: 1,
        generation: Some(generation),
        target_generation: Some(generation),
        mode: Some("playback".to_string()),
        scrub_velocity_px_per_second: None,
        requested_at_ms: None,
        is_scrubbing: Some(false),
        allow_keyframe_approx: Some(false),
        lookahead_horizon_frames: None,
        lookahead_clamp_reason: None,
        render_target: Some(RenderTargetId::PROGRAM),
    }
}

#[test]
fn runs_and_spawns_from_plain_std_thread() {
    let handle = std::thread::spawn(|| {
        let sink = Arc::new(RecordingSink::new());
        let mut services = PlatformServices::with_event_sink(sink.clone());
        services.surface_host = Some(Arc::new(FakeSurfaceHost::new(
            RawSurfaceHandle::MetalLayer { layer_ptr: 0x1000 },
            1920,
            1080,
        )));
        let engine = Engine::new(EngineConfig::mobile_default(), services).expect("engine new");
        assert_eq!(engine.lifecycle_state(), EngineLifecycleState::SurfaceAttached);

        let (tx, rx) = mpsc::channel();
        engine.spawn_background(Box::pin(async move {
            let _ = tx.send(42u32);
        }));
        assert_eq!(rx.recv().expect("background task finished"), 42);

        engine.load_scene(sample_request(10, 1)).expect("load_scene");
        assert_eq!(engine.lifecycle_state(), EngineLifecycleState::Active);
        engine.destroy().expect("destroy");
        assert_eq!(engine.lifecycle_state(), EngineLifecycleState::Destroyed);
        assert!(sink
            .take_events()
            .iter()
            .any(|e| matches!(e, EngineEvent::DecodePathSelected(_))));
    });
    handle.join().expect("plain thread join");
}

#[test]
fn concurrent_engine_instances_keep_isolated_state() {
    let sink_a = Arc::new(RecordingSink::new());
    let mut svc_a = PlatformServices::with_event_sink(sink_a.clone());
    svc_a.surface_host = Some(Arc::new(FakeSurfaceHost::new(
        RawSurfaceHandle::MetalLayer { layer_ptr: 0xAA },
        1920,
        1080,
    )));
    let engine_a = Engine::new(EngineConfig::mobile_default(), svc_a).unwrap();

    let sink_b = Arc::new(RecordingSink::new());
    let mut svc_b = PlatformServices::with_event_sink(sink_b.clone());
    svc_b.surface_host = Some(Arc::new(FakeSurfaceHost::new(
        RawSurfaceHandle::AndroidNativeWindow { window_ptr: 0xBB },
        1280,
        720,
    )));
    let mut cfg_b = EngineConfig::mobile_default();
    cfg_b.disable_metal_zero_copy = true;
    let engine_b = Engine::new(cfg_b, svc_b).unwrap();

    engine_a.load_scene(sample_request(1, 10)).unwrap();
    engine_b.load_scene(sample_request(2, 20)).unwrap();

    assert_eq!(engine_a.state_snapshot().generation, 10);
    assert_eq!(engine_b.state_snapshot().generation, 20);

    engine_a.destroy().unwrap();
    assert_eq!(engine_a.lifecycle_state(), EngineLifecycleState::Destroyed);
    assert_eq!(engine_b.lifecycle_state(), EngineLifecycleState::Active);

    let b_events = sink_b.take_events();
    assert!(b_events.iter().any(|ev| matches!(
        ev,
        EngineEvent::DecodePathSelected(d)
            if d.chosen == RenderPathKind::CpuUpload
                && !d.hardware_zero_copy
                && d.rejections
                    .iter()
                    .any(|r| r.reason == "config-disable-metal-zero-copy")
    )));
}

#[test]
fn lifecycle_suspend_and_surface_lost_preserve_scene_and_recover() {
    let sink = Arc::new(RecordingSink::new());
    let engine = Engine::new(
        EngineConfig::mobile_default(),
        PlatformServices::with_event_sink(sink.clone()),
    )
    .unwrap();
    assert_eq!(engine.lifecycle_state(), EngineLifecycleState::Created);

    // Loading a scene without a surface fails cleanly.
    let err = engine.load_scene(sample_request(0, 1)).unwrap_err();
    assert_eq!(err.code, EngineErrorCode::SurfaceUnavailable);

    engine
        .attach_surface(Arc::new(FakeSurfaceHost::new(
            RawSurfaceHandle::MetalLayer { layer_ptr: 0x1 },
            1920,
            1080,
        )))
        .unwrap();
    engine.load_scene(sample_request(45, 3)).unwrap();
    assert_eq!(engine.state_snapshot().timeline_frame.0, 45);

    engine.suspend().unwrap();
    assert_eq!(engine.lifecycle_state(), EngineLifecycleState::Suspended);
    engine.resume().unwrap();
    assert_eq!(engine.lifecycle_state(), EngineLifecycleState::Active);
    assert_eq!(engine.state_snapshot().timeline_frame.0, 45);

    engine.surface_lost().unwrap();
    assert_eq!(engine.lifecycle_state(), EngineLifecycleState::SurfaceLost);
    engine
        .attach_surface(Arc::new(FakeSurfaceHost::new(
            RawSurfaceHandle::MetalLayer { layer_ptr: 0x2 },
            1920,
            1080,
        )))
        .unwrap();
    assert_eq!(engine.lifecycle_state(), EngineLifecycleState::Active);
    assert_eq!(engine.telemetry_snapshot().dirty_recoveries, 1);
}

#[test]
fn urgent_demand_preempts_stale_lookahead_without_starvation() {
    let sink = Arc::new(RecordingSink::new());
    let mut svc = PlatformServices::with_event_sink(sink.clone());
    svc.surface_host = Some(Arc::new(FakeSurfaceHost::new(
        RawSurfaceHandle::Headless {
            width: 1280,
            height: 720,
        },
        1280,
        720,
    )));
    let engine = Engine::new(EngineConfig::mobile_default(), svc).unwrap();
    engine.load_scene(sample_request(10, 1)).unwrap();

    // Advance generation via urgent scrub demand -> old lookahead must preempt.
    engine
        .submit_demand(NativePlaybackFrameDemand {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            request_id: "scrub:99".to_string(),
            frame_time: FrameTime::new(99, 99 * 33_333, 1_000_000).unwrap(),
            generation: Some(2),
            cancellation_epoch: Some(2),
            mode: Some("scrub".to_string()),
            is_scrubbing: true,
            scrub_direction: None,
        })
        .unwrap();

    let first = engine.step_scheduler_once().unwrap();
    assert!(matches!(first, Some(DemandKind::Urgent(d)) if d.frame_time.frame_index == 99));
    assert!(engine.telemetry_snapshot().lookahead_preempted > 0);
    assert_eq!(engine.telemetry_snapshot().presented_frames, 1);

    engine.dispatch(EngineCommand::MemoryWarning).unwrap();
    assert_eq!(engine.state_snapshot().quality_tier, QualityTier::Quarter);
}

use clypra_engine_api::{
    redact_paths, EngineApiVersion, EngineConfig, EngineError, EngineErrorCode, EngineEvent,
    EngineLifecycleState, FrameRequest, FrameTime, MediaFrame, MediaTime, PlaybackStateSnapshot,
    Pts, RenderPathKind, TimelineFrame, DEFAULT_TIME_SCALE,
};

#[test]
fn golden_frame_request_json_round_trip() {
    let raw_json = r#"{
        "contractVersion": 2,
        "requestId": "rev1:15:1920x1080",
        "frameTime": {
            "frameIndex": 15,
            "ticks": 500000,
            "timescale": 1000000
        },
        "project": {
            "schemaVersion": 1,
            "projectRevision": "rev1",
            "frameRate": 30,
            "canvasWidth": 1920,
            "canvasHeight": 1080,
            "clearColor": [0.0, 0.0, 0.0, 1.0],
            "videoLayers": [
                {
                    "layerId": "clip-v1",
                    "assetId": "asset-v1",
                    "videoPath": "/tmp/sample.mp4",
                    "sourceTime": { "frameIndex": 15, "ticks": 500000, "timescale": 1000000 },
                    "x": 0.0,
                    "y": 0.0,
                    "width": 1920.0,
                    "height": 1080.0,
                    "opacity": 1.0,
                    "zIndex": 0,
                    "blendMode": "normal"
                }
            ],
            "textLayers": [
                {
                    "layerId": "clip-t1",
                    "text": "Mobile Test",
                    "fontId": "Inter",
                    "fontSize": 64.0
                }
            ]
        },
        "outputWidth": 1920,
        "outputHeight": 1080,
        "quality": "full",
        "colorPolicy": {
            "version": 1,
            "workingSpace": "linear-rec709",
            "outputFormat": "rgba8Srgb",
            "toneMapHdrToSdr": true,
            "displayProfile": "srgb-reference"
        },
        "renderGraphVersion": 1,
        "generation": 7,
        "mode": "playback"
    }"#;

    let parsed: FrameRequest = serde_json::from_str(raw_json).expect("parse golden FrameRequest");
    parsed.validate().expect("valid golden FrameRequest");
    assert_eq!(parsed.frame_time.timeline_frame(), TimelineFrame(15));
    assert_eq!(parsed.project.video_layers.len(), 1);
    assert_eq!(parsed.project.text_layers.len(), 1);

    let reencoded = serde_json::to_value(&parsed).expect("serialize FrameRequest");
    let reparsed: FrameRequest =
        serde_json::from_value(reencoded).expect("reparse FrameRequest");
    assert_eq!(parsed, reparsed);
}

#[test]
fn rejects_invalid_contract_and_zero_timescale() {
    let err = FrameTime::new(0, 0, 0).unwrap_err();
    assert_eq!(err.code, EngineErrorCode::InvalidContract);

    let time = MediaTime::new(500, 1000).expect("non-zero timescale");
    assert_eq!(time.as_micros(), 500_000);
    assert_eq!(DEFAULT_TIME_SCALE, 1_000_000);

    let _t: TimelineFrame = TimelineFrame(1);
    let _m: MediaFrame = MediaFrame(2);
    let _p: Pts = Pts::from_micros(33_333);
}

#[test]
fn redacts_user_paths_across_platforms() {
    let msg = "Failed opening /Users/alice/Movies/clip.mov and /var/mobile/Containers/Data/vid.mp4 and C:\\Users\\bob\\Desktop\\a.mp4";
    let clean = redact_paths(msg);
    assert!(!clean.contains("alice"));
    assert!(!clean.contains("bob"));
    assert!(!clean.contains("Containers"));
    assert!(clean.contains("<redacted>"));

    let err = EngineError::new(EngineErrorCode::MediaOpenFailed, msg);
    assert!(!err.message.contains("alice"));
    assert!(err.recoverable);
}

#[test]
fn validates_lifecycle_transitions_and_events() {
    use EngineLifecycleState::*;
    assert!(Created.can_transition_to(SurfaceAttached));
    assert!(SurfaceAttached.can_transition_to(Active));
    assert!(Active.can_transition_to(Suspended));
    assert!(Suspended.can_transition_to(Active));
    assert!(Active.can_transition_to(SurfaceLost));
    assert!(!Destroyed.can_transition_to(Active));
    assert!(!Created.can_transition_to(Active));

    let event = EngineEvent::StateSnapshot(PlaybackStateSnapshot::default());
    let json = serde_json::to_string(&event).expect("serialize event");
    assert!(json.contains("stateSnapshot"));

    let cfg = EngineConfig::mobile_default();
    assert_eq!(cfg.max_lookahead_frames, 6);
    assert_eq!(EngineApiVersion::CURRENT.major, 1);
    let _ = RenderPathKind::MetalZeroCopy;
}

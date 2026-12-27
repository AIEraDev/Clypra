use clypra_engine_ffi::{
    clypra_engine_api_version, clypra_engine_attach_headless, clypra_engine_create,
    clypra_engine_destroy, clypra_engine_dispatch_json, clypra_engine_free_string,
    clypra_engine_load_scene_json, clypra_engine_resize_surface, clypra_engine_resume,
    clypra_engine_state_json, clypra_engine_surface_lost, clypra_engine_suspend,
    clypra_engine_telemetry_json,
};
use parking_lot::Mutex;
use std::ffi::{c_char, c_void, CStr, CString};
use std::ptr;

struct CallbackCapture {
    events: Mutex<Vec<String>>,
}

unsafe extern "C" fn capture_callback(event_json: *const c_char, user_data: *mut c_void) {
    if event_json.is_null() || user_data.is_null() {
        return;
    }
    let capture = &*(user_data as *const CallbackCapture);
    if let Ok(s) = CStr::from_ptr(event_json).to_str() {
        capture.events.lock().push(s.to_string());
    }
}

#[test]
fn ffi_lifecycle_scene_and_error_guards() {
    let ver = clypra_engine_api_version();
    assert_eq!(ver.major, 1);

    // Null handle returns non-zero error code and redacted error string.
    let mut err: *mut c_char = ptr::null_mut();
    let code = unsafe { clypra_engine_suspend(ptr::null_mut(), &mut err) };
    assert_ne!(code, 0);
    assert!(!err.is_null());
    unsafe { clypra_engine_free_string(err) };

    let capture = Box::new(CallbackCapture {
        events: Mutex::new(Vec::new()),
    });
    let capture_ptr = Box::into_raw(capture);

    let mut create_err: *mut c_char = ptr::null_mut();
    let handle = unsafe {
        clypra_engine_create(
            ptr::null(),
            Some(capture_callback),
            capture_ptr as *mut c_void,
            &mut create_err,
        )
    };
    assert!(!handle.is_null());
    assert!(create_err.is_null());

    unsafe {
        assert_eq!(clypra_engine_attach_headless(handle, 1280, 720, &mut err), 0);
        assert_eq!(clypra_engine_resize_surface(handle, 1920, 1080, &mut err), 0);

        let scene = CString::new(
            r#"{
                "contractVersion": 2,
                "requestId": "ffi:0",
                "frameTime": { "frameIndex": 12, "ticks": 400000, "timescale": 1000000 },
                "project": {
                    "schemaVersion": 1,
                    "projectRevision": "ffi-rev",
                    "frameRate": 30,
                    "canvasWidth": 1920,
                    "canvasHeight": 1080,
                    "clearColor": [0.1, 0.2, 0.3, 1.0],
                    "videoLayers": []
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
                "generation": 4
            }"#,
        )
        .unwrap();
        assert_eq!(
            clypra_engine_load_scene_json(handle, scene.as_ptr(), &mut err),
            0
        );

        let cmd = CString::new(r#""play""#).unwrap();
        assert_eq!(
            clypra_engine_dispatch_json(handle, cmd.as_ptr(), &mut err),
            0
        );

        let mut state_json: *mut c_char = ptr::null_mut();
        assert_eq!(clypra_engine_state_json(handle, &mut state_json, &mut err), 0);
        let state_str = CStr::from_ptr(state_json).to_str().unwrap().to_string();
        assert!(state_str.contains("\"timelineFrame\":12"));
        assert!(state_str.contains("\"isPlaying\":true"));
        clypra_engine_free_string(state_json);

        assert_eq!(clypra_engine_suspend(handle, &mut err), 0);
        assert_eq!(clypra_engine_resume(handle, &mut err), 0);
        assert_eq!(clypra_engine_surface_lost(handle, &mut err), 0);

        let mut tel_json: *mut c_char = ptr::null_mut();
        assert_eq!(clypra_engine_telemetry_json(handle, &mut tel_json, &mut err), 0);
        let tel_str = CStr::from_ptr(tel_json).to_str().unwrap().to_string();
        assert!(tel_str.contains("\"presentedFrames\""));
        clypra_engine_free_string(tel_json);

        clypra_engine_destroy(handle);
        let captured = Box::from_raw(capture_ptr);
        assert!(!captured.events.lock().is_empty());
    }
}

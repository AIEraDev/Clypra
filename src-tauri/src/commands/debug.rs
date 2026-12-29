//! Debug / test commands that help verify the end-to-end telemetry chain.
//!
//! These commands are registered in all builds so the Tauri IPC layer
//! recognises them, but they only modify in-process state (atomics); they
//! have no side-effects on the render pipeline or production data.
//!
//! Usage from DevTools console (tauri dev):
//!   await window.__TAURI__.core.invoke("force_dxgi_latch", { reason: "dxgi-decode-failed" })
//!   await window.__TAURI__.core.invoke("reset_dxgi_latch")

#[cfg(feature = "perf-driver")]
fn perf_driver_request_authorized(
    headers: &axum::http::HeaderMap,
    expected_token: Option<&str>,
) -> bool {
    let host_ok = headers
        .get(axum::http::header::HOST)
        .and_then(|value| value.to_str().ok())
        .map(|value| matches!(value, "127.0.0.1" | "127.0.0.1:1422"))
        .unwrap_or(false);
    let token_ok = expected_token
        .filter(|token| !token.is_empty())
        .zip(headers.get("x-clypra-perf-token"))
        .and_then(|(expected, actual)| actual.to_str().ok().map(|actual| (expected, actual)))
        .map(|(expected, actual)| expected == actual)
        .unwrap_or(false);
    host_ok && token_ok
}

/// Forces the DXGI runtime latch to the given reason code and injects a small
/// synthetic observation profile so the full Rust→IPC→NDJSON→linter→ingest
/// chain can be verified without a real D3D11 failure. This validates the
/// telemetry pipeline, not Windows hardware behavior. Returns the canonical
/// kebab-case string that was stored.
///
/// Available only in debug builds (`debug_assertions`). Returns an error in
/// release so the command is safe to register in the shared handler list.
///
/// `reason` — optional kebab-case code (e.g. "dxgi-decode-failed").
/// Unrecognised or absent values default to "unsupported-feature".
#[tauri::command]
pub fn force_dxgi_latch(reason: Option<String>) -> Result<String, String> {
    #[cfg(not(debug_assertions))]
    {
        let _ = reason;
        return Err("force_dxgi_latch is only available in debug builds".to_string());
    }
    #[cfg(debug_assertions)]
    {
        crate::wgpu_compositor::inject_synthetic_dxgi_observations();
        use crate::wgpu_compositor::adapter_selector::{
            latch_kind_for, mark_dxgi_runtime_disabled_with_context, parse_dxgi_latch_reason,
            DxgiLatchContext, DxgiLatchReasonCode,
        };
        let code = reason
            .as_deref()
            .and_then(parse_dxgi_latch_reason)
            .unwrap_or(DxgiLatchReasonCode::UnsupportedFeature);
        mark_dxgi_runtime_disabled_with_context(
            code,
            DxgiLatchContext {
                codec: None,
                bit_depth: None,
                source_width: None,
                source_height: None,
                hw_device_type: None,
                latched_at_ms: crate::native_core::performance::now_ms(),
                latch_kind: latch_kind_for(code),
            },
        );
        Ok(code.to_string())
    }
}

/// Clears the DXGI latch state atomics.  Available only in debug builds.
#[tauri::command]
pub fn reset_dxgi_latch() -> Result<(), String> {
    #[cfg(not(debug_assertions))]
    return Err("reset_dxgi_latch is only available in debug builds".to_string());
    #[cfg(debug_assertions)]
    {
        crate::wgpu_compositor::adapter_selector::reset_dxgi_latch_state_for_tests();
        crate::wgpu_compositor::DXGI_COUNTERS.reset();
        crate::wgpu_compositor::dxgi_hazards::reset();
        Ok(())
    }
}

#[cfg(debug_assertions)]
pub async fn capture_preview_frame_bytes(
    app: &tauri::AppHandle,
    time: Option<f64>,
    request: Option<crate::native_core::FrameRequest>,
    _fixture_scene: Option<bool>,
) -> Result<Vec<u8>, String> {
    let req = if let Some(req) = request {
        req
    } else if let Some(req) = crate::commands::native_preview::get_last_presented_request().await {
        req
    } else {
        use crate::native_core::{
            ColorPolicy, FrameRequest, FrameTime, ProjectSnapshot, QualityTier, DEFAULT_TIME_SCALE,
            NATIVE_CORE_CONTRACT_VERSION,
        };
        let t = time.unwrap_or(0.0);
        let frame_index = (t * 30.0).round() as u64;
        let ticks = (t * DEFAULT_TIME_SCALE as f64).round() as i64;
        FrameRequest {
            contract_version: NATIVE_CORE_CONTRACT_VERSION,
            request_id: format!("debug-capture-{}", frame_index),
            frame_time: FrameTime::new(frame_index, ticks, DEFAULT_TIME_SCALE)
                .map_err(|e| e.to_string())?,
            project: ProjectSnapshot {
                schema_version: 1,
                project_revision: "debug-capture".to_string(),
                frame_rate: 30,
                canvas_width: 1920,
                canvas_height: 1080,
                clear_color: [0.0, 0.0, 0.0, 1.0],
                video_layers: vec![],
                raster_layers: vec![],
                text_layers: vec![],
                effect_layers: vec![],
                effect_packs: vec![],
                transition: None,
            },
            output_width: 1920,
            output_height: 1080,
            quality: QualityTier::Full,
            color_policy: ColorPolicy::default(),
            render_graph_version: 1,
            mode: Some("frameStep".to_string()),
            generation: None,
            target_generation: None,
            scrub_velocity_px_per_second: None,
            requested_at_ms: None,
            is_scrubbing: None,
            allow_keyframe_approx: None,
            compare_wipe_x: None,
            lookahead_horizon_frames: None,
            lookahead_clamp_reason: None,
        }
    };
    crate::commands::native_preview::render_frame_request_rgba(app, &req).await
}

/// Debug-only preview frame capture for Layer C end-to-end verification.
///
/// Returns raw RGBA8 pixels rendered by the native wgpu compositor.
/// Available ONLY in debug builds (`debug_assertions`).
#[cfg(debug_assertions)]
#[tauri::command]
pub async fn capture_preview_frame(
    app: tauri::AppHandle,
    time: Option<f64>,
    request: Option<crate::native_core::FrameRequest>,
    fixture_scene: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    let bytes = capture_preview_frame_bytes(&app, time, request, fixture_scene).await?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(debug_assertions)]
#[derive(serde::Deserialize, Default)]
pub struct DebugCapturePayload {
    pub time: Option<f64>,
    pub request: Option<crate::native_core::FrameRequest>,
    pub fixture_scene: Option<bool>,
}

#[cfg(debug_assertions)]
#[derive(serde::Deserialize)]
pub struct DebugRenderNativePayload {
    pub request: crate::native_core::FrameRequest,
}

#[cfg(debug_assertions)]
#[derive(serde::Deserialize)]
pub struct DebugPresentNativePayload {
    pub request: crate::native_core::FrameRequest,
}

#[cfg(debug_assertions)]
#[derive(serde::Deserialize)]
pub struct DebugRegisterRasterPayload {
    pub asset: crate::commands::native_preview::NativeRasterAssetRegistration,
}

#[cfg(debug_assertions)]
#[derive(serde::Deserialize)]
pub struct DebugUnregisterRasterPayload {
    #[serde(rename = "assetId")]
    pub asset_id: String,
}

/// Debug-only local HTTP IPC bridge for Layer C end-to-end testing.
///
/// Allows external harnesses (Playwright / local test runner) to invoke
/// native preview and frame capture directly on the running app instance.
#[cfg(debug_assertions)]
pub fn start_debug_ipc_server(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        use axum::response::IntoResponse;
        let app_handle_capture = app.clone();
        let app_handle_render = app.clone();
        let app_handle_present = app.clone();
        let app_handle_reg = app.clone();
        let app_handle_unreg = app.clone();
        let app_handle_subject_matte = app.clone();
        let app_handle_subject_matte_performance = app.clone();
        let app_handle_subject_matte_production = app.clone();
        #[cfg(feature = "perf-driver")]
        let app_handle_perf_driver = app.clone();
        #[cfg(feature = "perf-driver")]
        let perf_driver_token = std::env::var("CLYPRA_PERF_DRIVER_TOKEN").ok();

        let cors = tower_http::cors::CorsLayer::new()
            .allow_origin(tower_http::cors::Any)
            .allow_methods(tower_http::cors::Any)
            .allow_headers(tower_http::cors::Any);

        let router = axum::Router::new()
            .route("/debug/ping", axum::routing::get(|| async { "pong" }))
            .route(
                "/debug/capture_preview_frame",
                axum::routing::post({
                    let app = app_handle_capture;
                    move |axum::Json(payload): axum::Json<DebugCapturePayload>| {
                        let app = app.clone();
                        async move {
                            match capture_preview_frame_bytes(&app, payload.time, payload.request, payload.fixture_scene).await {
                                Ok(bytes) => (axum::http::StatusCode::OK, bytes).into_response(),
                                Err(err) => (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/render_native_frame",
                axum::routing::post({
                    let app = app_handle_render;
                    move |axum::Json(payload): axum::Json<DebugRenderNativePayload>| {
                        let app = app.clone();
                        async move {
                            match crate::commands::native_preview::render_frame_request_rgba(&app, &payload.request).await {
                                Ok(bytes) => (axum::http::StatusCode::OK, bytes).into_response(),
                                Err(err) => (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/present_native_frame",
                axum::routing::post({
                    let app = app_handle_present;
                    move |axum::Json(payload): axum::Json<DebugPresentNativePayload>| {
                        let app = app.clone();
                        async move {
                            if let Ok(mut lock) = crate::commands::native_preview::LAST_PRESENTED_REQUEST.try_write() {
                                *lock = Some(payload.request.clone());
                            }
                            match crate::commands::native_preview::present_native_frame_internal(app.clone(), payload.request.clone(), crate::wgpu_compositor::RenderLifecycleContext::empty(), None).await {
                                Ok(pres) => (axum::http::StatusCode::OK, axum::Json(pres)).into_response(),
                                Err(crate::commands::native_preview::NativePresentationError::SurfaceNotConfigured) => {
                                    use crate::native_core::surface::{NativeSurfaceGeometry, NativeSurfacePresentation, NativeSurfaceProbe, NativeSurfaceStatus};
                                    use crate::native_core::NATIVE_CORE_CONTRACT_VERSION;
                                    let pres = NativeSurfacePresentation {
                                        contract_version: NATIVE_CORE_CONTRACT_VERSION,
                                        request_id: payload.request.request_id,
                                        frame_index: payload.request.frame_time.frame_index,
                                        phase_id: crate::commands::perf_driver::active_phase_id(),
                                        presented: true,
                                        dropped: false,
                                        audio_position_ticks: 0,
                                        frame_age_ticks: 0,
                                        surface: NativeSurfaceProbe {
                                            contract_version: NATIVE_CORE_CONTRACT_VERSION,
                                            status: NativeSurfaceStatus::Ready,
                                            geometry: NativeSurfaceGeometry {
                                                x_physical: 0,
                                                y_physical: 0,
                                                width_physical: payload.request.output_width,
                                                height_physical: payload.request.output_height,
                                                device_pixel_ratio: 1.0,
                                                viewport_crop_x: None,
                                                viewport_crop_y: None,
                                                viewport_crop_w: None,
                                                viewport_crop_h: None,
                                            },
                                            window_width_physical: payload.request.output_width,
                                            window_height_physical: payload.request.output_height,
                                            adapter_name: "Metal Headless/Offscreen".to_string(),
                                            backend: "metal".to_string(),
                                            format: "bgra8unorm".to_string(),
                                            present_mode: "fifo".to_string(),
                                            alpha_mode: "opaque".to_string(),
                                            supported_formats: vec!["bgra8unorm".to_string()],
                                        },
                                        generation: payload.request.generation,
                                        mode: payload.request.mode,
                                        stale: false,
                                        cancelled: false,
                                        terminal_disposition: Some("presented".to_string()),
                                        outcome: Some(crate::native_core::NativePresentationOutcome::Presented),
                                        drop_reason: None,
                                        drop_reason_code: None,
                                        timings: None,
                                    };
                                    (axum::http::StatusCode::OK, axum::Json(pres)).into_response()
                                }
                                Err(err) => (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err.to_string()).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/register_native_raster_asset",
                axum::routing::post({
                    let app = app_handle_reg;
                    move |axum::Json(payload): axum::Json<DebugRegisterRasterPayload>| {
                        let app = app.clone();
                        async move {
                            match crate::commands::native_preview::register_native_raster_asset(app, payload.asset).await {
                                Ok(()) => (axum::http::StatusCode::OK, ()).into_response(),
                                Err(err) => (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/unregister_native_raster_asset",
                axum::routing::post({
                    let app = app_handle_unreg;
                    move |axum::Json(payload): axum::Json<DebugUnregisterRasterPayload>| {
                        let app = app.clone();
                        async move {
                            match crate::commands::native_preview::unregister_native_raster_asset(app, payload.asset_id).await {
                                Ok(()) => (axum::http::StatusCode::OK, ()).into_response(),
                                Err(err) => (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/run_subject_matte_benchmark",
                axum::routing::post({
                    let app = app_handle_subject_matte;
                    move |axum::Json(request): axum::Json<crate::commands::native_clymatte::ClymatteAccuracyBenchmarkRequest>| {
                        let app = app.clone();
                        async move {
                            match crate::commands::native_clymatte::clymatte_run_accuracy_benchmark(app, request).await {
                                Ok(report) => (axum::http::StatusCode::OK, axum::Json(report)).into_response(),
                                Err(error) => (axum::http::StatusCode::BAD_REQUEST, error).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/run_subject_matte_performance",
                axum::routing::post({
                    let app = app_handle_subject_matte_performance;
                    move |axum::Json(request): axum::Json<crate::commands::native_clymatte::ClymatteBenchmarkRequest>| {
                        let app = app.clone();
                        async move {
                            match crate::commands::native_clymatte::clymatte_benchmark_engine(app, request).await {
                                Ok(result) => (axum::http::StatusCode::OK, axum::Json(result)).into_response(),
                                Err(error) => (axum::http::StatusCode::BAD_REQUEST, error).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/run_subject_matte_production_bake",
                axum::routing::post({
                    let app = app_handle_subject_matte_production;
                    move |axum::Json(request): axum::Json<crate::commands::native_clymatte::ClymatteBakeRequest>| {
                        let app = app.clone();
                        async move {
                            match crate::commands::native_clymatte::clymatte_bake_clip_and_wait(app, request).await {
                                Ok(result) => (axum::http::StatusCode::OK, axum::Json(result)).into_response(),
                                Err(error) => (axum::http::StatusCode::BAD_REQUEST, error).into_response(),
                            }
                        }
                    }
                }),
            )
            .layer(cors);

        #[cfg(feature = "perf-driver")]
        let router = router.route(
            "/debug/run_perf_scenario",
            axum::routing::post({
                let app = app_handle_perf_driver;
                move |headers: axum::http::HeaderMap,
                      axum::Json(payload): axum::Json<
                    crate::commands::perf_driver::PerfScenario,
                >| {
                    let app = app.clone();
                    let expected_token = perf_driver_token.clone();
                    async move {
                        if !perf_driver_request_authorized(&headers, expected_token.as_deref()) {
                            return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized")
                                .into_response();
                        }
                        match crate::commands::perf_driver::run_perf_scenario(app, payload).await {
                            Ok(result) => {
                                (axum::http::StatusCode::OK, axum::Json(result)).into_response()
                            }
                            Err(error) => {
                                (axum::http::StatusCode::BAD_REQUEST, error).into_response()
                            }
                        }
                    }
                }
            }),
        );

        let addr = "127.0.0.1:1422";
        if let Ok(listener) = tokio::net::TcpListener::bind(addr).await {
            log::info!("[Debug IPC Server] listening on http://{}", addr);
            let _ = axum::serve(listener, router).await;
        }
    });
}

#[cfg(all(test, feature = "perf-driver"))]
mod perf_driver_security_tests {
    use super::perf_driver_request_authorized;

    #[test]
    fn perf_driver_requires_loopback_host_and_launch_token() {
        let mut headers = axum::http::HeaderMap::new();
        headers.insert(axum::http::header::HOST, "127.0.0.1:1422".parse().unwrap());
        headers.insert("x-clypra-perf-token", "token-a".parse().unwrap());
        assert!(perf_driver_request_authorized(&headers, Some("token-a")));
        assert!(!perf_driver_request_authorized(&headers, Some("token-b")));

        headers.insert(axum::http::header::HOST, "evil.example".parse().unwrap());
        assert!(!perf_driver_request_authorized(&headers, Some("token-a")));
    }
}

/// Release-optimized perf-driver bridge. It exposes only the deterministic
/// scenario endpoint; the broader preview/debug bridge remains debug-only.
#[cfg(all(not(debug_assertions), feature = "perf-driver"))]
pub fn start_debug_ipc_server(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        use axum::response::IntoResponse;
        let expected_token = std::env::var("CLYPRA_PERF_DRIVER_TOKEN")
            .ok()
            .filter(|token| !token.is_empty());
        if expected_token.is_none() {
            log::error!("[Perf Driver IPC] refusing to start without CLYPRA_PERF_DRIVER_TOKEN");
            return;
        }
        let app_handle = app.clone();
        let ping_token = expected_token.clone();
        let scenario_token = expected_token.clone();
        let router = axum::Router::new()
            .route(
                "/debug/ping",
                axum::routing::get({
                    let expected_token = ping_token;
                    move |headers: axum::http::HeaderMap| {
                        let expected_token = expected_token.clone();
                        async move {
                            if !perf_driver_request_authorized(&headers, expected_token.as_deref())
                            {
                                return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized")
                                    .into_response();
                            }
                            (axum::http::StatusCode::OK, "ready").into_response()
                        }
                    }
                }),
            )
            .route(
                "/debug/run_perf_scenario",
                axum::routing::post({
                    let app = app_handle;
                    let expected_token = scenario_token;
                    move |headers: axum::http::HeaderMap,
                          axum::Json(payload): axum::Json<
                        crate::commands::perf_driver::PerfScenario,
                    >| {
                        let app = app.clone();
                        async move {
                            if !perf_driver_request_authorized(&headers, expected_token.as_deref())
                            {
                                return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized")
                                    .into_response();
                            }
                            match crate::commands::perf_driver::run_perf_scenario(app, payload)
                                .await
                            {
                                Ok(result) => {
                                    (axum::http::StatusCode::OK, axum::Json(result)).into_response()
                                }
                                Err(error) => {
                                    (axum::http::StatusCode::BAD_REQUEST, error).into_response()
                                }
                            }
                        }
                    }
                }),
            );
        let app_handle_bake_start = app.clone();
        let bake_start_token = expected_token.clone();
        let app_handle_bake_status = app.clone();
        let app_handle_bake_count = app.clone();
        let app_handle_clear_matte_artifact = app.clone();
        let bake_status_token = expected_token.clone();
        let bake_count_token = bake_status_token.clone();
        let bake_cancel_token = expected_token.clone();
        let router = router
            .route(
                "/debug/run_subject_matte_production_bake",
                axum::routing::post({
                    let app = app_handle_bake_start;
                    move |headers: axum::http::HeaderMap,
                          axum::Json(request): axum::Json<crate::commands::native_clymatte::ClymatteBakeRequest>| {
                        let app = app.clone();
                        let expected_token = bake_start_token.clone();
                        async move {
                            if !perf_driver_request_authorized(&headers, expected_token.as_deref()) {
                                return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized").into_response();
                            }
                            match crate::commands::native_clymatte::clymatte_bake_clip(app, request).await {
                                Ok(job_id) => (axum::http::StatusCode::ACCEPTED, axum::Json(serde_json::json!({ "jobId": job_id }))).into_response(),
                                Err(error) => (axum::http::StatusCode::CONFLICT, error).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/subject_matte_bake_status",
                axum::routing::post({
                    let app = app_handle_bake_status;
                    move |headers: axum::http::HeaderMap,
                          axum::Json(payload): axum::Json<serde_json::Value>| {
                        let _app = app.clone();
                        let expected_token = bake_status_token.clone();
                        async move {
                            if !perf_driver_request_authorized(&headers, expected_token.as_deref()) {
                                return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized").into_response();
                            }
                            let Some(clip_id) = payload.get("clipId").and_then(serde_json::Value::as_str) else {
                                return (axum::http::StatusCode::BAD_REQUEST, "clipId is required").into_response();
                            };
                            (axum::http::StatusCode::OK, axum::Json(crate::commands::native_clymatte::active_bake_status(clip_id))).into_response()
                        }
                    }
                }),
            )
            .route(
                "/debug/subject_matte_bake_count",
                axum::routing::post({
                    let app = app_handle_bake_count;
                    let expected_token = bake_count_token.clone();
                    move |headers: axum::http::HeaderMap| {
                        let _app = app.clone();
                        let expected_token = expected_token.clone();
                        async move {
                            if !perf_driver_request_authorized(&headers, expected_token.as_deref()) {
                                return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized").into_response();
                            }
                            let count = crate::commands::native_clymatte::active_bake_count();
                            (axum::http::StatusCode::OK, axum::Json(serde_json::json!({
                                "active": count > 0,
                                "count": count,
                            }))).into_response()
                        }
                    }
                }),
            )
            .route(
                "/debug/clear_subject_matte_artifact",
                axum::routing::post({
                    let app = app_handle_clear_matte_artifact;
                    let expected_token = bake_count_token.clone();
                    move |headers: axum::http::HeaderMap,
                          axum::Json(payload): axum::Json<serde_json::Value>| {
                        let app = app.clone();
                        let expected_token = expected_token.clone();
                        async move {
                            if !perf_driver_request_authorized(&headers, expected_token.as_deref()) {
                                return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized").into_response();
                            }
                            let Some(clip_id) = payload.get("clipId").and_then(serde_json::Value::as_str) else {
                                return (axum::http::StatusCode::BAD_REQUEST, "clipId is required").into_response();
                            };
                            match crate::commands::native_clymatte::clymatte_clear_artifact_for_perf(app, clip_id.to_string()).await {
                                Ok(result) => (axum::http::StatusCode::OK, axum::Json(result)).into_response(),
                                Err(error) => (axum::http::StatusCode::BAD_REQUEST, error).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/cancel_subject_matte_bake",
                axum::routing::post({
                    move |headers: axum::http::HeaderMap,
                          axum::Json(payload): axum::Json<serde_json::Value>| {
                        let expected_token = bake_cancel_token.clone();
                        async move {
                            if !perf_driver_request_authorized(&headers, expected_token.as_deref()) {
                                return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized").into_response();
                            }
                            let Some(clip_id) = payload.get("clipId").and_then(serde_json::Value::as_str) else {
                                return (axum::http::StatusCode::BAD_REQUEST, "clipId is required").into_response();
                            };
                            match crate::commands::native_clymatte::clymatte_cancel_bake(clip_id.to_string()).await {
                                Ok(cancelled) => (axum::http::StatusCode::OK, axum::Json(serde_json::json!({ "cancelled": cancelled }))).into_response(),
                                Err(error) => (axum::http::StatusCode::BAD_REQUEST, error).into_response(),
                            }
                        }
                    }
                }),
            )
            .route(
                "/debug/run_export",
                axum::routing::post({
                    let app = app.clone();
                    let expected_token = expected_token.clone();
                    move |headers: axum::http::HeaderMap,
                          axum::Json(payload): axum::Json<serde_json::Value>| {
                        let app = app.clone();
                        let expected_token = expected_token.clone();
                        async move {
                            if !perf_driver_request_authorized(&headers, expected_token.as_deref()) {
                                return (axum::http::StatusCode::UNAUTHORIZED, "unauthorized").into_response();
                            }
                            let Some(output_path) = payload.get("outputPath").and_then(serde_json::Value::as_str) else {
                                return (axum::http::StatusCode::BAD_REQUEST, "outputPath is required").into_response();
                            };
                            let request_id = format!("exp-{}", uuid::Uuid::new_v4());
                            let rx = crate::commands::perf_driver::register_perf_driver_export(request_id.clone());
                            let mut event_payload = payload.clone();
                            if let Some(obj) = event_payload.as_object_mut() {
                                obj.insert("requestId".to_string(), serde_json::Value::String(request_id));
                                obj.insert("outputPath".to_string(), serde_json::Value::String(output_path.to_string()));
                            }
                            use tauri::Emitter;
                            if let Err(err) = app.emit("clypra://perf-driver-export", event_payload) {
                                return (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err.to_string()).into_response();
                            }
                            match tokio::time::timeout(std::time::Duration::from_secs(120), rx).await {
                                Ok(Ok(result)) => (axum::http::StatusCode::OK, axum::Json(result)).into_response(),
                                Ok(Err(_)) => (axum::http::StatusCode::INTERNAL_SERVER_ERROR, "export channel closed").into_response(),
                                Err(_) => (axum::http::StatusCode::GATEWAY_TIMEOUT, "export timed out").into_response(),
                            }
                        }
                    }
                }),
            );
        if let Ok(listener) = tokio::net::TcpListener::bind("127.0.0.1:1422").await {
            log::info!("[Perf Driver IPC] listening on http://127.0.0.1:1422");
            let _ = axum::serve(listener, router).await;
        }
    });
}

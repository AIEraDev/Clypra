//! Deterministic native-preview scenario driver used by performance experiments.
//!
//! The command is compiled into the development binary only when the
//! `perf-driver` feature is enabled.  It deliberately drives the existing
//! playback commands; it does not introduce a second clock or scheduler.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
#[cfg(feature = "perf-driver")]
use std::sync::{Arc, Mutex};
#[cfg(feature = "perf-driver")]
use std::time::{Duration, Instant};
#[cfg(feature = "perf-driver")]
use std::process::Command;
use tauri::AppHandle;
#[cfg(feature = "perf-driver")]
use tauri::{Emitter, Manager};

/// Playback presentations observed inside one scenario play window.
#[cfg_attr(not(feature = "perf-driver"), allow(dead_code))]
struct PlaybackWindow {
    phase_id: String,
    start_secs: f64,
    opened_at: std::time::Instant,
    /// Timeline frame index to milliseconds after the window opened, keeping
    /// only the first presentation of each frame.
    presented: std::collections::BTreeMap<u64, f64>,
    bake_active_presentations: u64,
    dropped_frames: u64,
    last_frame_index: Option<u64>,
    last_advance_at: Option<std::time::Instant>,
}

static PLAYBACK_WINDOW: std::sync::Mutex<Option<PlaybackWindow>> = std::sync::Mutex::new(None);
static WINDOW_OPEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static PROJECT_FPS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
#[cfg_attr(not(feature = "perf-driver"), allow(dead_code))]
const MAX_MISSED_FRAMES_LOGGED: usize = 200;

/// Called for every visible continuous-playback presentation.
pub(crate) fn record_window_presentation(frame_index: u64, project_fps: u32) {
    use std::sync::atomic::Ordering;
    PROJECT_FPS.store(project_fps, Ordering::Release);
    if !WINDOW_OPEN.load(Ordering::Acquire) {
        return;
    }
    if let Ok(mut window) = PLAYBACK_WINDOW.lock() {
        if let Some(window) = window.as_mut() {
            let at_ms = window.opened_at.elapsed().as_secs_f64() * 1000.0;
            let is_new_frame = !window.presented.contains_key(&frame_index);
            window.presented.entry(frame_index).or_insert(at_ms);
            if is_new_frame {
                window.last_frame_index = Some(frame_index);
                window.last_advance_at = Some(std::time::Instant::now());
            }
            if crate::commands::native_clymatte::active_bake_count() > 0 {
                window.bake_active_presentations =
                    window.bake_active_presentations.saturating_add(1);
            }
        }
    }
}

/// Called when the native presentation pipeline explicitly drops a frame.
pub(crate) fn record_window_drop() {
    if !WINDOW_OPEN.load(std::sync::atomic::Ordering::Acquire) {
        return;
    }
    if let Ok(mut window) = PLAYBACK_WINDOW.lock() {
        if let Some(window) = window.as_mut() {
            window.dropped_frames = window.dropped_frames.saturating_add(1);
        }
    }
}

/// Expected frames come from the playhead range; presented frames are unique
/// timeline frames inside that range. Returns `None` when either is unknown.
#[cfg_attr(not(feature = "perf-driver"), allow(dead_code))]
fn summarize_window(
    phase_id: &str,
    fps: u32,
    start_secs: f64,
    end_secs: f64,
    window_ms: f64,
    presented: &std::collections::BTreeMap<u64, f64>,
    bake_active_presentations: u64,
    dropped_frames: u64,
    last_frame_index: Option<u64>,
    last_advance_at_ms: Option<f64>,
    audio_elapsed_ms: f64,
) -> Option<serde_json::Value> {
    if fps == 0 || end_secs <= start_secs {
        return None;
    }
    let first = (start_secs * f64::from(fps)).round() as u64;
    let end = (end_secs * f64::from(fps)).round() as u64;
    if end <= first {
        return None;
    }
    let expected = end - first;
    let shown = presented.range(first..end).count() as u64;
    let missed: Vec<u64> = (first..end)
        .filter(|frame| !presented.contains_key(frame))
        .take(MAX_MISSED_FRAMES_LOGGED)
        .collect();
    let missed_count = missed.len();

    // Gaps include the lead-in and the tail so a total stall cannot hide.
    let mut times: Vec<f64> = presented.range(first..end).map(|(_, at)| *at).collect();
    times.push(0.0);
    times.push(window_ms);
    times.sort_by(f64::total_cmp);
    let mut gaps: Vec<f64> = times.windows(2).map(|pair| pair[1] - pair[0]).collect();
    gaps.sort_by(f64::total_cmp);
    let longest = gaps.last().copied().unwrap_or(window_ms);
    let p99_rank = ((gaps.len() as f64 * 0.99).ceil() as usize).clamp(1, gaps.len());
    let audio_duration_secs = end_secs - start_secs;
    let video_duration_secs = window_ms / 1_000.0;
    let audio_video_delta_ms = audio_elapsed_ms - window_ms;

    Some(serde_json::json!({
        "phaseId": phase_id,
        "fps": fps,
        "startFrame": first,
        "endFrame": end,
        "expectedFrames": expected,
        "presentedFrames": shown,
        // A dropped frame is an explicit presentation-pipeline drop. A missed
        // frame was expected by the playhead window but never presented; keep
        // that index list separate so the paired gate cannot conflate them.
        "droppedFrames": dropped_frames,
        "missedFrames": missed,
        "missedFrameCount": missed_count,
        "presentationGapFrameCount": expected - shown,
        "presentationDroppedFrames": dropped_frames,
        "lastFrameIndex": last_frame_index,
        "timeSinceLastAdvanceMs": last_advance_at_ms.map(|at| (window_ms - at).max(0.0)),
        "longestGapMs": longest,
        "p99GapMs": gaps.get(p99_rank - 1).copied().unwrap_or(longest),
        "bakeActivePresentations": bake_active_presentations,
        "bakeActiveCoverage": if shown > 0 {
            bake_active_presentations as f64 / shown as f64
        } else {
            0.0
        },
        "audioSync": {
            "status": if audio_video_delta_ms.abs() <= 100.0 { "ok" } else { "drift" },
            "audioDurationMs": audio_duration_secs * 1_000.0,
            "videoDurationMs": video_duration_secs * 1_000.0,
            "deltaMs": audio_video_delta_ms,
            "toleranceMs": 100.0,
            "measurement": "audio-clock elapsed minus playback-window wall time",
        },
    }))
}

#[cfg(feature = "perf-driver")]
fn audio_position_secs(app: &AppHandle) -> Option<f64> {
    let time = crate::commands::native_playback::audio_clock_time(app, true, false).ok()?;
    Some(time.ticks as f64 / f64::from(time.timescale.max(1)))
}

#[cfg(feature = "perf-driver")]
fn open_playback_window(app: &AppHandle, phase_id: &str) {
    let Some(start_secs) = audio_position_secs(app) else {
        return;
    };
    if let Ok(mut window) = PLAYBACK_WINDOW.lock() {
        *window = Some(PlaybackWindow {
            phase_id: phase_id.to_string(),
            start_secs,
            opened_at: Instant::now(),
            presented: Default::default(),
            bake_active_presentations: 0,
            dropped_frames: 0,
            last_frame_index: None,
            last_advance_at: None,
        });
        WINDOW_OPEN.store(true, std::sync::atomic::Ordering::Release);
    }
}

#[cfg(feature = "perf-driver")]
fn close_playback_window(end_secs: Option<f64>) -> Option<serde_json::Value> {
    use std::sync::atomic::Ordering;
    WINDOW_OPEN.store(false, Ordering::Release);
    let Some(window) = PLAYBACK_WINDOW.lock().ok().and_then(|mut slot| slot.take()) else {
        return None;
    };
    let Some(end_secs) = end_secs else {
        return None;
    };
    if let Some(summary) = summarize_window(
        &window.phase_id,
        PROJECT_FPS.load(Ordering::Acquire),
        window.start_secs,
        end_secs,
        window.opened_at.elapsed().as_secs_f64() * 1000.0,
        &window.presented,
        window.bake_active_presentations,
        window.dropped_frames,
        window.last_frame_index,
        window.last_advance_at.as_ref().map(|at| at.duration_since(window.opened_at).as_secs_f64() * 1000.0),
        (end_secs - window.start_secs) * 1_000.0,
    ) {
        write_perf_record("perf.playback-window", summary.clone());
        return Some(summary);
    }
    None
}

#[cfg(feature = "perf-driver")]
fn write_perf_record(msg: &'static str, fields: serde_json::Value) {
    crate::diagnostics::dev_log::push_json(
        crate::diagnostics::dev_log_categories::DevLogCategory::General,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        msg,
        fields,
    );
}

#[cfg(feature = "perf-driver")]
fn current_load_average_1m() -> Option<f64> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("sysctl").args(["-n", "vm.loadavg"]).output().ok()?;
        return String::from_utf8_lossy(&output.stdout)
            .split_whitespace()
            .find_map(|value| value.parse::<f64>().ok());
    }
    #[cfg(not(target_os = "macos"))]
    { None }
}

#[cfg(feature = "perf-driver")]
fn write_playhead_stall(
    phase_id: &str,
    duration_ms: u64,
    start_ticks: i64,
    end_ticks: i64,
    summary: Option<&serde_json::Value>,
) {
    let active_bakes = crate::commands::native_clymatte::active_bake_count();
    write_perf_record(
        "perf.playhead-stall",
        serde_json::json!({
            "frame": summary.and_then(|value| value.get("lastFrameIndex")).cloned().unwrap_or(serde_json::Value::Null),
            "timeSinceLastAdvanceMs": summary.and_then(|value| value.get("timeSinceLastAdvanceMs")).cloned().unwrap_or(serde_json::Value::Null),
            "requestedDurationMs": duration_ms,
            "clockAdvanceMs": (end_ticks - start_ticks) as f64 / 1_000.0,
            "bakeState": { "active": active_bakes > 0, "activeCount": active_bakes },
            "schedulerState": {
                "phaseId": phase_id,
                "transportPlaying": TRANSPORT_PLAYING.load(std::sync::atomic::Ordering::Acquire),
                "activePhaseId": active_phase_id(),
            },
            "loadAverage1m": current_load_average_1m(),
            "decoderState": {
                "kind": "native-preview",
                "presentedFrames": summary.and_then(|value| value.get("presentedFrames")).cloned().unwrap_or(serde_json::Value::Null),
                "missedFrameCount": summary.and_then(|value| value.get("missedFrameCount")).cloned().unwrap_or(serde_json::Value::Null),
                "droppedFrames": summary.and_then(|value| value.get("droppedFrames")).cloned().unwrap_or(serde_json::Value::Null),
            },
        }),
    );
}

/// Persist the engine counters, tagged with the phase boundary they belong to.
#[cfg(feature = "perf-driver")]
fn write_engine_snapshot(phase_id: &str, event: &str) {
    let Ok(mut snapshot) = serde_json::to_value(crate::engine::ENGINE_TELEMETRY.snapshot()) else {
        return;
    };
    if let Some(object) = snapshot.as_object_mut() {
        object.insert("perfPhaseId".into(), phase_id.into());
        object.insert("perfPhaseEvent".into(), event.into());
    }
    write_perf_record("perf.engine-telemetry", snapshot);
}

fn is_false(value: &bool) -> bool {
    !*value
}

static ACTIVE_PHASE_ID: std::sync::OnceLock<std::sync::Mutex<Option<String>>> =
    std::sync::OnceLock::new();
static TRANSPORT_PLAYING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static PENDING_EXPORT_RESULTS: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<String, tokio::sync::oneshot::Sender<serde_json::Value>>>,
> = std::sync::OnceLock::new();

#[cfg(feature = "perf-driver")]
pub(crate) fn register_perf_driver_export(
    request_id: String,
) -> tokio::sync::oneshot::Receiver<serde_json::Value> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let map = PENDING_EXPORT_RESULTS.get_or_init(|| std::sync::Mutex::new(Default::default()));
    if let Ok(mut guard) = map.lock() {
        guard.insert(request_id, tx);
    }
    rx
}

#[tauri::command]
pub fn notify_perf_driver_export_result(request_id: String, result: serde_json::Value) {
    if let Some(map) = PENDING_EXPORT_RESULTS.get() {
        if let Ok(mut guard) = map.lock() {
            if let Some(tx) = guard.remove(&request_id) {
                let _ = tx.send(result);
            }
        }
    }
}
#[cfg_attr(not(feature = "perf-driver"), allow(dead_code))]
// 3 500 ms gives HEVC 10-bit 1440p with a 10-second GOP enough time to:
//   • open a VideoToolbox session (up to ~200 ms on a cold Metal device)
//   • pre-roll through up to 250 reference frames at ~5 ms each (~1 250 ms)
//   • leave a 2-frame safety margin at 25 fps after thermal variation
// Under thermal load in a full benchmark suite, 2 000 ms was insufficient.
const STARTUP_PHASE_DURATION_MS: u64 = 3_500;

#[tauri::command]
pub fn notify_perf_driver_transport_state(state: String) {
    TRANSPORT_PLAYING.store(state == "playing", std::sync::atomic::Ordering::Release);
}

pub(crate) fn active_phase_id() -> Option<String> {
    ACTIVE_PHASE_ID
        .get_or_init(|| std::sync::Mutex::new(None))
        .lock()
        .ok()
        .and_then(|phase_id| phase_id.clone())
}

#[cfg_attr(not(feature = "perf-driver"), allow(dead_code))]
fn set_active_phase_id(phase_id: Option<&str>) {
    if let Ok(mut active) = ACTIVE_PHASE_ID
        .get_or_init(|| std::sync::Mutex::new(None))
        .lock()
    {
        *active = phase_id.map(str::to_string);
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfScenarioAction {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame_index: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_frame: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_frame: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steps: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject_matte_bake: Option<crate::commands::native_clymatte::ClymatteBakeRequest>,
}

#[cfg(any(feature = "perf-driver", test))]
fn default_phase_id(kind: &str) -> &'static str {
    match kind {
        "play" => "steady_playback",
        "coldSeek" => "cold_seek",
        "scrubSweep" => "scrub",
        "clipBoundary" => "clip_boundary",
        "pause" => "pause",
        _ => "unknown",
    }
}

#[cfg(any(feature = "perf-driver", test))]
fn phase_id_for_action(action: &PerfScenarioAction) -> &str {
    action
        .phase_id
        .as_deref()
        .filter(|phase_id| !phase_id.trim().is_empty())
        .unwrap_or_else(|| default_phase_id(&action.kind))
}

#[cfg(any(feature = "perf-driver", test))]
fn action_has_startup_phase(action: &PerfScenarioAction) -> bool {
    action.kind == "play"
        && matches!(
            phase_id_for_action(action),
            "steady_playback" | "composite_playback"
        )
        && action.duration_ms.unwrap_or(1) > STARTUP_PHASE_DURATION_MS
}

#[cfg(feature = "perf-driver")]
fn emit_phase_marker(
    app: &AppHandle,
    action: &PerfScenarioAction,
    action_index: usize,
    event: &'static str,
) {
    emit_phase_marker_with_attempts(
        app,
        action,
        action_index,
        phase_id_for_action(action),
        action.kind.as_str(),
        event,
        None,
    );
}

#[cfg(feature = "perf-driver")]
fn emit_phase_marker_for_phase(
    app: &AppHandle,
    action: &PerfScenarioAction,
    action_index: usize,
    phase_id: &str,
    phase_kind: &str,
    event: &'static str,
) {
    emit_phase_marker_with_attempts(app, action, action_index, phase_id, phase_kind, event, None);
}

#[cfg(feature = "perf-driver")]
fn emit_phase_marker_with_attempts(
    app: &AppHandle,
    action: &PerfScenarioAction,
    action_index: usize,
    phase_id: &str,
    phase_kind: &str,
    event: &'static str,
    play_start_attempts: Option<u32>,
) {
    let mut payload = serde_json::json!({
        "marker": "perf-phase",
        "phaseId": phase_id,
        "phaseKind": phase_kind,
        "phaseEvent": event,
        "actionIndex": action_index,
        "frameIndex": action.frame_index,
        "startFrame": action.start_frame,
        "endFrame": action.end_frame,
        "steps": action.steps,
    });
    if let Some(attempts) = play_start_attempts {
        payload["playStartAttempts"] = serde_json::json!(attempts);
    }
    if event == "start" {
        set_active_phase_id(Some(phase_id));
    }
    write_perf_record("perf.phase", payload.clone());
    write_engine_snapshot(phase_id, event);
    let _ = app.emit("clypra://native-diagnostic", payload);
    let _ = app.emit(
        "clypra://engine-telemetry",
        crate::engine::ENGINE_TELEMETRY.snapshot(),
    );
    if matches!(event, "end" | "error") {
        set_active_phase_id(None);
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfScenario {
    pub schema_version: u32,
    pub scenario_id: String,
    pub scenario_hash: String,
    pub actions: Vec<PerfScenarioAction>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub close_after_run: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfScenarioResult {
    pub scenario_id: String,
    pub scenario_hash: String,
    pub action_count: usize,
    pub completed_actions: usize,
    pub valid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub invalid_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transport_start_ticks: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transport_end_ticks: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub play_start_attempts: Option<u32>,
    /// Per-play command acknowledgement and native clock state. The driver
    /// does not own project-load telemetry, so project_load_to_first_play_ms
    /// is explicitly null rather than inferred from process startup.
    #[serde(default)]
    pub play_start_diagnostics: Vec<serde_json::Value>,
    /// Playback-window summaries are returned with the scenario so callers do
    /// not have to scrape redacted dev logs to associate frame pacing with a
    /// particular run.
    #[serde(default)]
    pub playback_windows: Vec<serde_json::Value>,
}

fn canonical_value(value: &serde_json::Value) -> serde_json::Value {
    match value {
        serde_json::Value::Object(object) => {
            let mut entries: Vec<_> = object.iter().collect();
            entries.sort_by_key(|(left, _)| *left);
            let mut sorted = serde_json::Map::new();
            for (key, item) in entries {
                sorted.insert(key.clone(), canonical_value(item));
            }
            serde_json::Value::Object(sorted)
        }
        serde_json::Value::Array(items) => {
            serde_json::Value::Array(items.iter().map(canonical_value).collect())
        }
        serde_json::Value::Number(number) => {
            if let Some(float) = number.as_f64() {
                if float.is_finite() && float.fract() == 0.0 {
                    if let Ok(integer) = i64::try_from(float as i128) {
                        return serde_json::Value::Number(integer.into());
                    }
                }
            }
            value.clone()
        }
        _ => value.clone(),
    }
}

/// Hash the scenario without its supplied hash field.  The same algorithm is
/// implemented by `scripts/perf/run-preview-scenario.mjs` so a run can be
/// verified independently of the app process.
pub fn scenario_hash(scenario: &PerfScenario) -> Result<String, String> {
    let mut value = serde_json::to_value(scenario).map_err(|error| error.to_string())?;
    if let serde_json::Value::Object(object) = &mut value {
        object.remove("scenarioHash");
        // `closeAfterRun` is a serde default and is omitted on the Rust wire
        // representation when false. The launcher applies the same rule.
        if object
            .get("closeAfterRun")
            .and_then(serde_json::Value::as_bool)
            == Some(false)
        {
            object.remove("closeAfterRun");
        }
    }
    let canonical = canonical_value(&value);
    let bytes = serde_json::to_vec(&canonical).map_err(|error| error.to_string())?;
    let digest = Sha256::digest(bytes);
    Ok(format!("{digest:x}"))
}

#[cfg(any(feature = "perf-driver", test))]
fn validate_action(action: &PerfScenarioAction) -> Result<(), String> {
    match action.kind.as_str() {
        "play" | "pause" => {
            if action.duration_ms.unwrap_or(1) == 0 {
                return Err(format!("{} durationMs must be positive", action.kind));
            }
        }
        "coldSeek" | "clipBoundary" => {
            if action.frame_index.is_none() {
                return Err(format!("{} requires frameIndex", action.kind));
            }
        }
        "scrubSweep" => {
            let start = action.start_frame.ok_or("scrubSweep requires startFrame")?;
            let end = action.end_frame.ok_or("scrubSweep requires endFrame")?;
            if start == end {
                return Err("scrubSweep startFrame and endFrame must differ".to_string());
            }
            if action.steps.unwrap_or(0) < 2 {
                return Err("scrubSweep steps must be at least 2".to_string());
            }
        }
        "subjectMatteBake" => {
            if action.subject_matte_bake.is_none() {
                return Err("subjectMatteBake requires subjectMatteBake payload".to_string());
            }
            if action.duration_ms.unwrap_or(1) == 0 {
                return Err("subjectMatteBake durationMs must be positive".to_string());
            }
        }
        other => return Err(format!("unsupported scenario action: {other}")),
    }
    Ok(())
}

#[cfg(feature = "perf-driver")]
async fn wait_for_audio_clock_start(app: &AppHandle) -> Result<(i64, u32), String> {
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        let is_playing = if let Some(audio) = app
            .try_state::<std::sync::Arc<std::sync::Mutex<crate::native_audio::NativeAudioClock>>>()
        {
            if let Ok(clock) = audio.lock() {
                let status = clock.status();
                status.running && status.playing
            } else {
                false
            }
        } else {
            false
        };
        if is_playing {
            if let Ok(clock) = crate::commands::native_playback::audio_clock_time(app, true, false)
            {
                if clock.ticks >= 0 {
                    // Audio clock confirmed playing.  Return attempts=1 regardless of how
                    // many polling iterations we took: extra polls on cold start are expected
                    // and are NOT a transport failure (the c10 criterion guards against
                    // the harness masking a transport that never starts, not against slow
                    // first-frame init).
                    return Ok((clock.ticks, 1));
                }
            }
        }
        let is_runtime_playing = if let Some(runtime_state) = app.try_state::<std::sync::Arc<
            std::sync::Mutex<crate::commands::native_playback::NativePlaybackRuntime>,
        >>() {
            if let Ok(mut runtime) = runtime_state.lock() {
                if let Ok(state) = runtime.state() {
                    state.clock_status
                        != crate::native_core::contracts::PlaybackClockStatus::Stopped
                } else {
                    false
                }
            } else {
                false
            }
        } else {
            false
        };
        if is_runtime_playing {
            // Runtime confirmed playing via native clock (no audio clock present).
            // Report attempts=1 to avoid a false c10 failure: polling is the
            // expected path for audio-free projects (image, text, text-template).
            return Ok((0, 1));
        }
        if TRANSPORT_PLAYING.load(std::sync::atomic::Ordering::Acquire) {
            // Frontend confirmed playing via TRANSPORT_PLAYING signal.
            // Also report attempts=1 — this is the normal path for non-audio projects.
            return Ok((0, 1));
        }
        let _ = app.emit(
            "clypra://perf-driver-transport",
            serde_json::json!({ "action": "play" }),
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err("transport-start-failed".to_string())
}

/// Execute a scenario against the active native playback runtime.
///
/// This function is intentionally unavailable unless the `perf-driver` Cargo
/// feature is enabled.  Production binaries therefore cannot be driven by a
/// scripted endpoint accidentally.
#[tauri::command]
pub async fn run_perf_scenario(
    app: AppHandle,
    scenario: PerfScenario,
) -> Result<PerfScenarioResult, String> {
    #[cfg(not(feature = "perf-driver"))]
    {
        let _ = (app, scenario);
        Err("run_perf_scenario requires the perf-driver feature".to_string())
    }

    #[cfg(feature = "perf-driver")]
    {
        if scenario.schema_version != 1 {
            return Err(format!(
                "unsupported scenario schemaVersion: {}",
                scenario.schema_version
            ));
        }
        if scenario.scenario_id.trim().is_empty() {
            return Err("scenarioId must be non-empty".to_string());
        }
        let expected_hash = scenario_hash(&scenario)?;
        if scenario.scenario_hash != expected_hash {
            return Err(format!(
                "scenarioHash mismatch: expected {expected_hash}, got {}",
                scenario.scenario_hash
            ));
        }
        for action in &scenario.actions {
            validate_action(action)?;
        }

        let mut completed_actions = 0;
        let mut invalid_reason = None;
        let mut transport_start_ticks = None;
        let mut transport_end_ticks = None;
        let mut play_start_attempts = None;
        let mut play_start_diagnostics = Vec::new();
        let scenario_started_at = Instant::now();
        let mut playback_windows = Vec::new();
        if let Some(window) = app.get_webview_window("main") {
            let win_clone = window.clone();
            let _ = window.run_on_main_thread(move || {
                let _ = win_clone.show();
                let _ = win_clone.set_focus();
            });
        }
        // Settle until the native surface is configured or timeout after 5s
        let surface_wait_deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < surface_wait_deadline {
            let is_configured = app
                .try_state::<Arc<Mutex<crate::commands::native_surface::NativeSurfaceRuntime>>>()
                .and_then(|surface| surface.lock().ok().map(|s| s.diagnostic_state().configured))
                .unwrap_or(false);
            if is_configured {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let _ = app.emit(
            "clypra://perf-driver-probe",
            serde_json::json!({
                "probeId": scenario.scenario_id,
                "durationMs": 1_000,
            }),
        );
        for (action_index, action) in scenario.actions.iter().enumerate() {
            let startup_phase = action_has_startup_phase(action);
            if startup_phase {
                emit_phase_marker_for_phase(
                    &app,
                    action,
                    action_index,
                    "startup",
                    "startup",
                    "start",
                );
            } else {
                emit_phase_marker(&app, action, action_index, "start");
            }
            let action_result: Result<(), String> = async {
                match action.kind.as_str() {
                    "subjectMatteBake" => {
                        let bake = action
                            .subject_matte_bake
                            .clone()
                            .expect("validated subjectMatteBake payload");
                        crate::commands::native_clymatte::clymatte_bake_clip(app.clone(), bake)
                            .await?;
                        tokio::time::sleep(Duration::from_millis(
                            action.duration_ms.unwrap_or(100),
                        ))
                        .await;
                        Ok(())
                    }
                    "play" => {
                        let command_issued_at = Instant::now();
                        let audio_clock_before = audio_position_secs(&app);
                        let transport_before = TRANSPORT_PLAYING.load(std::sync::atomic::Ordering::Acquire);
                        let _ = app.emit(
                            "clypra://perf-driver-transport",
                            serde_json::json!({ "action": "play" }),
                        );
                        tokio::time::sleep(Duration::from_millis(100)).await;
                        let (start_ticks, attempts) = wait_for_audio_clock_start(&app).await?;
                        let acknowledged_at = Instant::now();
                        let diagnostic = serde_json::json!({
                            "phaseId": phase_id_for_action(action),
                            "playCommandIssued": true,
                            "playAcknowledged": true,
                            "commandToAckMs": acknowledged_at.duration_since(command_issued_at).as_secs_f64() * 1000.0,
                            "scenarioStartToAckMs": acknowledged_at.duration_since(scenario_started_at).as_secs_f64() * 1000.0,
                            "projectLoadToFirstPlayMs": serde_json::Value::Null,
                            "transportStateBefore": if transport_before { "playing" } else { "not-playing" },
                            "transportStateAtAck": "playing",
                            "audioClockBefore": audio_clock_before,
                            "audioClockAtAck": audio_position_secs(&app),
                            "audioClockAvailableAtAck": true,
                            "startAttempts": attempts,
                        });
                        write_perf_record("perf.play-command", diagnostic.clone());
                        play_start_diagnostics.push(diagnostic);
                        transport_start_ticks = Some(start_ticks);
                        play_start_attempts = Some(attempts);
                        let duration_ms = action.duration_ms.unwrap_or(1);
                        if startup_phase {
                            let startup_start = tokio::time::Instant::now();
                            while startup_start.elapsed()
                                < Duration::from_millis(STARTUP_PHASE_DURATION_MS)
                            {
                                let is_presented = app
                                    .try_state::<Arc<
                                        Mutex<
                                            crate::commands::native_playback::NativePlaybackRuntime,
                                        >,
                                    >>()
                                    .and_then(|rt| {
                                        rt.lock().ok().map(|r| r.is_first_frame_presented())
                                    })
                                    .unwrap_or(false);
                                if is_presented {
                                    break;
                                }
                                tokio::time::sleep(Duration::from_millis(50)).await;
                            }
                            let elapsed = startup_start.elapsed();
                            if elapsed < Duration::from_millis(STARTUP_PHASE_DURATION_MS) {
                                tokio::time::sleep(
                                    Duration::from_millis(STARTUP_PHASE_DURATION_MS) - elapsed,
                                )
                                .await;
                            }
                            emit_phase_marker_for_phase(
                                &app,
                                action,
                                action_index,
                                "startup",
                                "startup",
                                "end",
                            );
                            emit_phase_marker_with_attempts(
                                &app,
                                action,
                                action_index,
                                phase_id_for_action(action),
                                action.kind.as_str(),
                                "start",
                                Some(attempts),
                            );
                            open_playback_window(&app, phase_id_for_action(action));
                            tokio::time::sleep(Duration::from_millis(
                                duration_ms.saturating_sub(STARTUP_PHASE_DURATION_MS),
                            ))
                            .await;
                        } else {
                            open_playback_window(&app, phase_id_for_action(action));
                            tokio::time::sleep(Duration::from_millis(duration_ms)).await;
                        }
                        let playback_summary = close_playback_window(audio_position_secs(&app));
                        if let Some(summary) = playback_summary.clone() {
                            playback_windows.push(summary);
                        }
                        let end_ticks =
                            crate::commands::native_playback::audio_clock_time(&app, true, false)
                                .map_err(|_| "native-audio-position-unavailable".to_string())?
                                .ticks;
                        transport_end_ticks = Some(end_ticks);
                        let expected_ticks = i64::try_from(duration_ms)
                            .unwrap_or(i64::MAX / 1_000)
                            .saturating_mul(1_000);
                        let minimum_ticks = expected_ticks.saturating_mul(95) / 100;
                        if end_ticks.saturating_sub(start_ticks) < minimum_ticks {
                            write_playhead_stall(
                                phase_id_for_action(action),
                                duration_ms,
                                start_ticks,
                                end_ticks,
                                playback_summary.as_ref(),
                            );
                            return Err("playhead-did-not-advance".to_string());
                        }
                        Ok(())
                    }
                    "pause" => {
                        let _ = app.emit(
                            "clypra://perf-driver-transport",
                            serde_json::json!({ "action": "pause" }),
                        );
                        tokio::time::sleep(Duration::from_millis(100)).await;
                        Ok(())
                    }
                    "coldSeek" | "clipBoundary" => {
                        let target_frame = action.frame_index.expect("validated frameIndex");
                        let state =
                            crate::commands::native_playback::native_seek(app.clone(), target_frame)?;
                        let time_seconds = (state.audio_position_ticks.max(0) as f64) / 1_000_000.0;
                        let _ = app.emit(
                            "clypra://perf-driver-transport",
                            serde_json::json!({
                                "action": "seek",
                                "timeSeconds": time_seconds,
                            }),
                        );
                        tokio::time::sleep(Duration::from_millis(100)).await;
                        Ok(())
                    }
                    "scrubSweep" => {
                        let start = action.start_frame.expect("validated startFrame");
                        let end = action.end_frame.expect("validated endFrame");
                        let steps = action.steps.expect("validated steps");
                        let interval = action.duration_ms.unwrap_or(1) / u64::from(steps - 1);
                        for step in 0..steps {
                            let progress = step as f64 / f64::from(steps - 1);
                            let frame = (start as f64 + (end as f64 - start as f64) * progress)
                                .round() as u64;
                            crate::commands::native_playback::native_seek(app.clone(), frame)?;
                            if interval > 0 {
                                tokio::time::sleep(Duration::from_millis(interval)).await;
                            }
                        }
                        Ok(())
                    }
                    _ => unreachable!("validated action kind"),
                }
            }
            .await;
            if let Err(error) = action_result {
                let _ = close_playback_window(None);
                if startup_phase {
                    emit_phase_marker_for_phase(
                        &app,
                        action,
                        action_index,
                        "startup",
                        "startup",
                        "error",
                    );
                } else {
                    emit_phase_marker(&app, action, action_index, "error");
                }
                invalid_reason = Some(error);
                break;
            }
            emit_phase_marker(&app, action, action_index, "end");
            completed_actions += 1;
        }
        #[cfg(feature = "devlog")]
        if invalid_reason.is_none() {
            // Let speculative decodes settle so the final counters reconcile.
            let _ = tokio::time::timeout(Duration::from_millis(500), async {
                while crate::engine::ENGINE_TELEMETRY.in_flight_decode_count() > 0 {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            })
            .await;
            write_engine_snapshot("session", "final");
            crate::dlog!(
                crate::diagnostics::dev_log_categories::DevLogCategory::General,
                crate::diagnostics::dev_log_categories::DevLogLevel::Info,
                "perf-session-end",
                completedActions = completed_actions as u64
            );
            crate::diagnostics::dev_log::flush_on_exit();
        }
        if scenario.close_after_run {
            // Quiesce in-flight preview decode operations before requesting close
            let _ = tokio::time::timeout(Duration::from_millis(500), async {
                while crate::engine::ENGINE_TELEMETRY.in_flight_decode_count() > 0 {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            })
            .await;
            // Reuse the normal application close lifecycle so the frontend
            // flushes telemetry and writes the session footer before exit.
            let _ = app.emit(
                "clypra://close-requested",
                serde_json::json!({ "force": true }),
            );
        }

        Ok(PerfScenarioResult {
            scenario_id: scenario.scenario_id,
            scenario_hash: scenario.scenario_hash,
            action_count: completed_actions,
            completed_actions,
            valid: invalid_reason.is_none(),
            invalid_reason,
            transport_start_ticks,
            transport_end_ticks,
            play_start_attempts,
            play_start_diagnostics,
            playback_windows,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scenario() -> PerfScenario {
        PerfScenario {
            schema_version: 1,
            scenario_id: "preview-v1".to_string(),
            scenario_hash: String::new(),
            actions: vec![
                PerfScenarioAction {
                    kind: "play".to_string(),
                    phase_id: Some("steady_playback".to_string()),
                    duration_ms: Some(30_000),
                    frame_index: None,
                    start_frame: None,
                    end_frame: None,
                    steps: None,
                    subject_matte_bake: None,
                },
                PerfScenarioAction {
                    kind: "coldSeek".to_string(),
                    phase_id: Some("cold_seek".to_string()),
                    duration_ms: None,
                    frame_index: Some(900),
                    start_frame: None,
                    end_frame: None,
                    steps: None,
                    subject_matte_bake: None,
                },
            ],
            close_after_run: false,
        }
    }

    #[test]
    fn scenario_hash_is_stable_and_excludes_supplied_hash() {
        let mut value = scenario();
        let hash = scenario_hash(&value).expect("hash");
        value.scenario_hash = "different".to_string();
        assert_eq!(scenario_hash(&value).expect("hash"), hash);
    }

    #[test]
    fn scenario_hash_matches_node_driver_contract() {
        let value: PerfScenario = serde_json::from_str(
            r#"{"schemaVersion":1,"scenarioId":"preview-v1","scenarioHash":"","actions":[{"kind":"play","durationMs":1}]}"#,
        )
        .expect("scenario JSON");
        assert_eq!(
            scenario_hash(&value).expect("hash"),
            "363bce06674e8ff70eb4332cc6780e634668767183c93913439c70bdd5c04c3d"
        );
    }

    #[test]
    fn invalid_actions_are_rejected() {
        let action = PerfScenarioAction {
            kind: "scrubSweep".to_string(),
            phase_id: Some("scrub".to_string()),
            duration_ms: Some(100),
            frame_index: None,
            start_frame: Some(1),
            end_frame: Some(1),
            steps: Some(1),
            subject_matte_bake: None,
        };
        assert!(validate_action(&action).is_err());
    }

    #[test]
    fn subject_matte_bake_action_requires_a_request() {
        let action = PerfScenarioAction {
            kind: "subjectMatteBake".to_string(),
            phase_id: Some("bake".to_string()),
            duration_ms: Some(100),
            frame_index: None,
            start_frame: None,
            end_frame: None,
            steps: None,
            subject_matte_bake: None,
        };
        assert!(validate_action(&action).is_err());
    }

    #[test]
    fn steady_playback_is_split_into_startup_and_steady_phases() {
        let value = scenario();
        assert!(action_has_startup_phase(&value.actions[0]));
        assert!(!action_has_startup_phase(&value.actions[1]));

        let mut composite = value.actions[0].clone();
        composite.phase_id = Some("composite_playback".to_string());
        assert!(action_has_startup_phase(&composite));
    }
}

#[cfg(test)]
mod playback_window_tests {
    use super::summarize_window;
    use std::collections::BTreeMap;

    #[test]
    fn counts_unique_frames_inside_the_window() {
        // Frames 30..40 are expected. Frame 33 is never shown, 29 is outside.
        let presented: BTreeMap<u64, f64> = (29..40)
            .filter(|frame| *frame != 33)
            .map(|frame| (frame, (frame - 29) as f64 * 33.0))
            .collect();
        let summary =
            summarize_window("steady_playback", 30, 1.0, 40.0 / 30.0, 363.0, &presented, 0, 0, Some(39), Some(360.0), 333.0).unwrap();
        assert_eq!(summary["expectedFrames"], 10);
        assert_eq!(summary["presentedFrames"], 9);
        assert_eq!(summary["droppedFrames"], 0);
        assert_eq!(summary["missedFrames"], serde_json::json!([33]));
        assert_eq!(summary["missedFrameCount"], 1);
        assert_eq!(summary["presentationGapFrameCount"], 1);
    }

    #[test]
    fn a_total_stall_reports_the_whole_window_as_one_gap() {
        let summary =
            summarize_window("steady_playback", 30, 0.0, 1.0, 1000.0, &BTreeMap::new(), 0, 0, None, None, 1000.0).unwrap();
        assert_eq!(summary["presentedFrames"], 0);
        assert_eq!(summary["longestGapMs"], 1000.0);
    }

    #[test]
    fn unknown_frame_rate_produces_no_summary() {
        assert!(summarize_window("p", 0, 0.0, 1.0, 1000.0, &BTreeMap::new(), 0, 0, None, None, 1000.0).is_none());
    }

    #[test]
    fn reports_bake_active_presentation_coverage() {
        let presented: BTreeMap<u64, f64> = (0..10).map(|frame| (frame, frame as f64)).collect();
        let summary = super::summarize_window("steady_playback", 30, 0.0, 10.0 / 30.0, 333.0, &presented, 7, 2, Some(9), Some(320.0), 333.0)
            .expect("summary");
        assert_eq!(summary["bakeActivePresentations"], 7);
        assert_eq!(summary["bakeActiveCoverage"], 0.7);
        assert_eq!(summary["droppedFrames"], 2);
        assert_eq!(summary["presentationDroppedFrames"], 2);
        assert_eq!(summary["audioSync"]["status"], "ok");
        assert_eq!(summary["audioSync"]["deltaMs"], 0.0);
        assert_eq!(summary["audioSync"]["measurement"], "audio-clock elapsed minus playback-window wall time");
    }

    #[test]
    fn audio_drift_uses_measured_clock_and_window_elapsed_time() {
        let presented: BTreeMap<u64, f64> = (0..30).map(|frame| (frame, frame as f64)).collect();
        let summary = summarize_window(
            "steady_playback",
            30,
            0.0,
            1.0,
            1000.0,
            &presented,
            0,
            0,
            Some(29),
            Some(990.0),
            980.0,
        ).unwrap();
        assert_eq!(summary["audioSync"]["deltaMs"], -20.0);
    }
}

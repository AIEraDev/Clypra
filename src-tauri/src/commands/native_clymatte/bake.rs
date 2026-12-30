use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;
use std::time::{SystemTime, UNIX_EPOCH};

use dashmap::DashMap;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{Mutex, OwnedSemaphorePermit, Semaphore};
use tokio_util::sync::CancellationToken;

use crate::ai::birefnet_segmenter::BirefnetSegmenter;
use crate::ai::model_manager::{
    download_model, download_subject_matte_model, model_exists, model_path,
    subject_matte_model_exists, subject_matte_model_path, MediaPipeModel, SubjectMatteModel,
};
use crate::ai::modnet_segmenter::ModnetSegmenter;
use crate::ai::selfie_segmenter::SelfieSegmenter;
use crate::ai::subject_matte_postprocess::{
    TemporalMattePostProcessor, SUBJECT_MATTE_POST_PROCESS_VERSION,
};
use crate::ai::u2net_segmenter::U2netSegmenter;
use crate::clymatte::{ClymatteReader, ClymatteWriter, MattePrefetcher, CODEC_LZ4};
use crate::filmstrip_engine::decoder::get_preview_decoder_for_stream;
use crate::wgpu_compositor::NativePreviewSession;

use super::paths::{model_identity_signature, parse_hash_32, resolve_matte_path};
use super::types::{
    ClymatteAccuracyBenchmarkReport, ClymatteAccuracyBenchmarkRequest, ClymatteAccuracyDecodedFrame,
    ClymatteAccuracyContiguousFlickerResult, ClymatteAccuracyFrameResult, ClymatteAccuracyModelPairClipResult,
    ClymatteAccuracyModelPairFrameResult, ClymatteAccuracyModelSummary, ClymatteBakeRequest,
    ClymatteBenchmarkRequest, ClymatteBenchmarkResult, ClymatteModelIdentity,
    ClymatteCoverageStats, ClymatteProgressPayload, ClymatteStatus, ClymatteWriteRequest,
};

/// Shared registry of active background baking tasks keyed by clip ID.
static ACTIVE_BAKE_TASKS: Lazy<DashMap<String, (String, CancellationToken)>> =
    Lazy::new(DashMap::new);

/// Subject-matte inference is background work and must not be allowed to
/// occupy the Tokio blocking pool concurrently with itself. Playback owns the
/// interactive decoder/render path; one bounded inference permit keeps bake
/// throughput predictable and gives the cooperative playback check below a
/// real scheduling boundary.
const SUBJECT_MATTE_BAKE_INFERENCE_PERMITS: usize = 1;
pub(crate) const SUBJECT_MATTE_EMPTY_FRAME_NO_PERSON_THRESHOLD: f64 = 1.0;
/// Alpha values at or above this level count as confident foreground for
/// coverage/no-person classification. This is deliberately separate from
/// render-time feathering and from the model's soft alpha output.
pub(crate) const SUBJECT_MATTE_CONFIDENT_ALPHA_THRESHOLD: u8 = 128;
/// A frame is empty when confident foreground occupies no more than 0.1% of
/// its pixels. A clip is `no-person` only when every frame is empty.
pub(crate) const SUBJECT_MATTE_EMPTY_FRAME_FOREGROUND_RATIO_THRESHOLD: f64 = 0.001;
static SUBJECT_MATTE_BAKE_INFERENCE: Lazy<Arc<Semaphore>> =
    Lazy::new(|| Arc::new(Semaphore::new(SUBJECT_MATTE_BAKE_INFERENCE_PERMITS)));

pub(crate) fn active_bake_count() -> usize {
    ACTIVE_BAKE_TASKS.len()
}

/// Return the current lifecycle state for a clip bake without waiting on the
/// background task. The performance driver uses this to poll a release build
/// instead of holding an HTTP request open for the whole bake.
#[cfg(all(not(debug_assertions), feature = "perf-driver"))]
pub(crate) fn active_bake_status(clip_id: &str) -> serde_json::Value {
    match ACTIVE_BAKE_TASKS.get(clip_id) {
        Some(entry) => serde_json::json!({
            "active": true,
            "clipId": clip_id,
            "jobId": entry.value().0,
        }),
        None => serde_json::json!({
            "active": false,
            "clipId": clip_id,
        }),
    }
}

fn coverage_reports_no_person(non_empty_frames: u32, total_frames: u32) -> bool {
    if total_frames == 0 {
        return true;
    }
    let empty_fraction = 1.0 - (non_empty_frames as f64 / total_frames as f64);
    empty_fraction >= SUBJECT_MATTE_EMPTY_FRAME_NO_PERSON_THRESHOLD
}

fn foreground_ratio_is_non_empty(foreground_ratio: f64) -> bool {
    foreground_ratio > SUBJECT_MATTE_EMPTY_FRAME_FOREGROUND_RATIO_THRESHOLD
}

fn native_playback_is_active(app: &AppHandle) -> bool {
    if crate::commands::native_playback::runtime::audio_clock_playing_time(app).is_ok() {
        return true;
    }

    crate::commands::native_playback::runtime::runtime(app)
        .ok()
        .and_then(|state| state.lock().ok().and_then(|mut runtime| runtime.state().ok()))
        .map(|state| {
            matches!(
                state.clock_status,
                crate::native_core::PlaybackClockStatus::Audio
                    | crate::native_core::PlaybackClockStatus::MonotonicFallback
            )
        })
        .unwrap_or(false)
}

async fn acquire_bake_inference_permit(
    app: &AppHandle,
    cancel_token: &CancellationToken,
    playback_wait_count: &mut u64,
    playback_wait_ms: &mut u64,
) -> Result<OwnedSemaphorePermit, String> {
    loop {
        if cancel_token.is_cancelled() {
            return Err("Subject matte bake cancelled".to_string());
        }

        if native_playback_is_active(app) {
            *playback_wait_count = playback_wait_count.saturating_add(1);
            let started = Instant::now();
            tokio::select! {
                _ = cancel_token.cancelled() => return Err("Subject matte bake cancelled".to_string()),
                _ = tokio::time::sleep(std::time::Duration::from_millis(16)) => {}
            }
            let waited_ms = started.elapsed().as_millis() as u64;
            *playback_wait_ms = playback_wait_ms.saturating_add(waited_ms);
            continue;
        }

        let permit = tokio::select! {
            _ = cancel_token.cancelled() => return Err("Subject matte bake cancelled".to_string()),
            permit = SUBJECT_MATTE_BAKE_INFERENCE.clone().acquire_owned() => {
                permit.map_err(|_| "Subject matte inference scheduler closed".to_string())?
            }
        };

        // Playback may have started while the permit was queued. Do not begin
        // another inference in that race; release and re-enter the wait path.
        if native_playback_is_active(app) {
            drop(permit);
            *playback_wait_count = playback_wait_count.saturating_add(1);
            let started = Instant::now();
            tokio::select! {
                _ = cancel_token.cancelled() => return Err("Subject matte bake cancelled".to_string()),
                _ = tokio::time::sleep(std::time::Duration::from_millis(16)) => {}
            }
            let waited_ms = started.elapsed().as_millis() as u64;
            *playback_wait_ms = playback_wait_ms.saturating_add(waited_ms);
            continue;
        }

        return Ok(permit);
    }
}

#[derive(Default)]
struct BakeStageSamples {
    decode_ms: Vec<u64>,
    decode_demux_ms: Vec<u64>,
    decode_core_ms: Vec<u64>,
    decode_readback_ms: Vec<u64>,
    decode_convert_ms: Vec<u64>,
    scale_convert_ms: Vec<u64>,
    inference_ms: Vec<u64>,
    post_process_ms: Vec<u64>,
    write_ms: Vec<u64>,
    scheduler_wait_ms: Vec<u64>,
    orchestration_ms: Vec<u64>,
}

fn stage_summary(
    samples: &[u64],
    fallback_total_ms: u64,
    frame_count: u64,
    total_elapsed_ms: u64,
    stall_stage: bool,
) -> serde_json::Value {
    let mut sorted = samples.to_vec();
    sorted.sort_unstable();
    let total_ms = if samples.is_empty() {
        fallback_total_ms
    } else {
        samples.iter().copied().sum()
    };
    let p95_ms = sorted
        .get(((sorted.len().saturating_sub(1) as f64) * 0.95).ceil() as usize)
        .copied()
        .unwrap_or(0);
    serde_json::json!({
        "sum_ms": total_ms,
        "per_frame_mean_ms": if frame_count == 0 { 0.0 } else { total_ms as f64 / frame_count as f64 },
        "per_frame_p95_ms": p95_ms,
        "sample_count": samples.len(),
        "busy_percent": if total_elapsed_ms == 0 { 0.0 } else { (total_ms as f64 / total_elapsed_ms as f64 * 100.0).min(100.0) },
        "stall_percent": if stall_stage && total_elapsed_ms > 0 { (total_ms as f64 / total_elapsed_ms as f64 * 100.0).min(100.0) } else { 0.0 },
    })
}

fn bottleneck_verdict(samples: &BakeStageSamples, playback_wait_ms: u64) -> &'static str {
    let candidates = [
        ("decode", samples.decode_ms.iter().copied().sum::<u64>()),
        ("scale_convert", samples.scale_convert_ms.iter().copied().sum::<u64>()),
        ("inference", samples.inference_ms.iter().copied().sum::<u64>()),
        ("post_process", samples.post_process_ms.iter().copied().sum::<u64>()),
        ("write_encode", samples.write_ms.iter().copied().sum::<u64>()),
        ("scheduler_playback_wait", playback_wait_ms),
        ("orchestration", samples.orchestration_ms.iter().copied().sum::<u64>()),
    ];
    candidates
        .into_iter()
        .max_by_key(|(_, duration)| *duration)
        .map(|(name, _)| name)
        .unwrap_or("unknown")
}

fn stage_accounting(
    samples: &BakeStageSamples,
    playback_wait_ms: u64,
    startup_ms: u64,
    wall_ms: u64,
) -> serde_json::Value {
    let accounted_ms = samples.decode_ms.iter().copied().sum::<u64>()
        + samples.scale_convert_ms.iter().copied().sum::<u64>()
        + samples.inference_ms.iter().copied().sum::<u64>()
        + samples.post_process_ms.iter().copied().sum::<u64>()
        + samples.write_ms.iter().copied().sum::<u64>()
        + playback_wait_ms
        + samples.orchestration_ms.iter().copied().sum::<u64>()
        + startup_ms;
    let unaccounted_ms = wall_ms as i128 - accounted_ms as i128;
    let coverage_percent = if wall_ms == 0 {
        100.0
    } else {
        (accounted_ms as f64 / wall_ms as f64 * 100.0).min(100.0)
    };
    serde_json::json!({
        "accounted_ms": accounted_ms,
        "unaccounted_ms": unaccounted_ms,
        "coverage_percent": coverage_percent,
        "coverage_warning": coverage_percent < 95.0,
    })
}

fn build_profile_snapshot() -> serde_json::Value {
    let debug = cfg!(debug_assertions);
    let mut enabled_features = Vec::new();
    if cfg!(feature = "custom-protocol") {
        enabled_features.push("custom-protocol");
    }
    if cfg!(feature = "perf-driver") {
        enabled_features.push("perf-driver");
    }
    if cfg!(feature = "devlog") {
        enabled_features.push("devlog");
    }
    serde_json::json!({
        "name": if debug { "debug" } else { "release" },
        "opt_level": if debug { "0" } else { "3 (release default)" },
        "performance_valid": !debug,
        "enabled_features": enabled_features,
    })
}

#[cfg(target_os = "macos")]
fn command_output(program: &str, args: &[&str]) -> Option<String> {
    crate::process_util::hidden_command(program)
        .args(args)
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).to_string())
}

fn runtime_environment_snapshot() -> serde_json::Value {
    #[cfg(target_os = "macos")]
    {
        let battery = command_output("pmset", &["-g", "batt"]).unwrap_or_default();
        let power_source = if battery.contains("AC Power") {
            "ac"
        } else if battery.contains("Battery Power") {
            "battery"
        } else {
            "unknown"
        };
        let battery_level_percent = battery
            .split('%')
            .next()
            .and_then(|value| value.rsplit(|character: char| !character.is_ascii_digit() && character != '.').next())
            .and_then(|value| value.parse::<f64>().ok());
        let custom = command_output("pmset", &["-g", "custom"]).unwrap_or_default();
        let low_power_mode = custom
            .lines()
            .find_map(|line| {
                let lower = line.to_ascii_lowercase();
                lower
                    .find("lowpowermode")
                    .and_then(|index| lower[index..].split_whitespace().nth(1))
                    .and_then(|value| match value.trim_matches(':') {
                        "1" => Some(true),
                        "0" => Some(false),
                        _ => None,
                    })
            });
        let thermal_output = command_output("pmset", &["-g", "therm"]).unwrap_or_default();
        let thermal_state = if thermal_output.to_ascii_lowercase().contains("no thermal warning") {
            "nominal"
        } else if thermal_output.is_empty() {
            "unknown"
        } else {
            "warning"
        };
        let load_1m = command_output("sysctl", &["-n", "vm.loadavg"])
            .and_then(|value| value.split_whitespace().find_map(|part| part.parse::<f64>().ok()));
        let memory_pressure_free_percent = command_output("memory_pressure", &["-Q"])
            .and_then(|value| value.lines().find_map(|line| {
                let lower = line.to_ascii_lowercase();
                if !lower.contains("free percentage") {
                    return None;
                }
                line.split_whitespace().find_map(|part| {
                    part.trim_end_matches('%').parse::<f64>().ok()
                })
            }));
        serde_json::json!({
            "power_source": power_source,
            "battery_level_percent": battery_level_percent,
            "low_power_mode": low_power_mode,
            "thermal_state": thermal_state,
            "load_1m": load_1m,
            "memory_pressure_free_percent": memory_pressure_free_percent,
        })
    }

    #[cfg(not(target_os = "macos"))]
    serde_json::json!({
        "power_source": "unknown",
        "battery_level_percent": serde_json::Value::Null,
        "low_power_mode": serde_json::Value::Null,
        "thermal_state": "unknown",
        "load_1m": serde_json::Value::Null,
        "memory_pressure_free_percent": serde_json::Value::Null,
    })
}

fn ort_session_snapshot(engine: &str) -> serde_json::Value {
    serde_json::json!({
        "provider": "CPU",
        "intra_op_threads": "default",
        "inter_op_threads": "default",
        "graph_optimization": "all (ort default)",
        "execution_mode": "sequential (ort default)",
        "input_shape": if engine == "modnet" { [1, 3, 512, 512] } else { [1, 3, 256, 256] },
    })
}

fn sanitize_bake_reason(stage: &str, _error: &str) -> serde_json::Value {
    serde_json::json!({
        "stage": stage,
        "reason": format!("{stage}_failed"),
        "detail": "redacted; see local application log for the non-structured diagnostic",
    })
}

struct DecoderStreamReleaseGuard {
    path: String,
    stream_id: String,
}

impl Drop for DecoderStreamReleaseGuard {
    fn drop(&mut self) {
        crate::filmstrip_engine::decoder::release_decoder_stream(&self.path, &self.stream_id);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct MatteResumeJournal {
    schema_version: u16,
    clip_id: String,
    clip_hash: String,
    model_signature: String,
    post_process_version: String,
    engine: String,
    width: u16,
    height: u16,
    fps_num: u32,
    fps_den: u32,
    start_secs_bits: u64,
    end_secs_bits: u64,
    project_generation: u64,
    next_frame_index: usize,
    last_committed_timestamp_us: u64,
    data_path: String,
    data_offset_bytes: u64,
    index_path: String,
    #[serde(default)]
    tail_checksums: Vec<(usize, u32)>,
    coverage_non_empty_frames: u32,
    coverage_empty_frames: u32,
    coverage_sum: f64,
    coverage_min: f64,
    coverage_max: f64,
}

fn resume_journal_path(partial_path: &std::path::Path) -> PathBuf {
    partial_path.with_file_name(format!(
        "{}.journal",
        partial_path.file_name().and_then(|name| name.to_str()).unwrap_or("clymatte.partial")
    ))
}

fn resume_data_path(partial_path: &std::path::Path) -> PathBuf {
    partial_path.with_file_name(format!(
        "{}.data",
        partial_path.file_name().and_then(|name| name.to_str()).unwrap_or("clymatte.partial")
    ))
}

fn resume_index_path(partial_path: &std::path::Path) -> PathBuf {
    partial_path.with_file_name(format!(
        "{}.index",
        partial_path.file_name().and_then(|name| name.to_str()).unwrap_or("clymatte.partial")
    ))
}

fn signature_hex(signature: &[u8; 32]) -> String {
    signature.iter().map(|byte| format!("{byte:02x}")).collect()
}

const SUBJECT_MATTE_CHECKPOINT_INTERVAL: std::time::Duration = std::time::Duration::from_secs(5);

struct ResumedBakeState {
    next_frame_index: usize,
    data_path: PathBuf,
    index_path: PathBuf,
    last_frame_r8: Option<Vec<u8>>,
    coverage_non_empty_frames: u32,
    coverage_empty_frames: u32,
    coverage_sum: f64,
    coverage_min: f64,
    coverage_max: f64,
}

impl ResumedBakeState {
    fn fresh(data_path: PathBuf, index_path: PathBuf) -> Self {
        Self {
            next_frame_index: 0,
            data_path,
            index_path,
            last_frame_r8: None,
            coverage_non_empty_frames: 0,
            coverage_empty_frames: 0,
            coverage_sum: 0.0,
            coverage_min: 1.0,
            coverage_max: 0.0,
        }
    }
}


#[cfg(any(debug_assertions, feature = "devlog"))]
#[inline]
fn bake_dev_log_push_json(
    cat: crate::diagnostics::dev_log_categories::DevLogCategory,
    level: crate::diagnostics::dev_log_categories::DevLogLevel,
    msg: &'static str,
    fields: serde_json::Value,
) {
    crate::diagnostics::dev_log::push_json(cat, level, msg, fields);
}

#[cfg(not(any(debug_assertions, feature = "devlog")))]
#[inline]
fn bake_dev_log_push_json(
    _cat: crate::diagnostics::dev_log_categories::DevLogCategory,
    _level: crate::diagnostics::dev_log_categories::DevLogLevel,
    _msg: &'static str,
    _fields: serde_json::Value,
) {}

fn emit_resume_rejected(clip_id: &str, reason: &str, detail: serde_json::Value) {
    bake_dev_log_push_json(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Warn,
        "clymatte:bake-resume-rejected",
        serde_json::json!({
            "clip_id": clip_id,
            "reason": reason,
            "detail": detail,
        }),
    );
}

fn write_resume_journal(path: &std::path::Path, journal: &MatteResumeJournal) -> Result<u64, String> {
    let temporary = path.with_extension("journal.tmp");
    let payload = serde_json::to_vec_pretty(journal).map_err(|error| error.to_string())?;
    let bytes = payload.len() as u64;
    let mut file = std::fs::File::create(&temporary).map_err(|error| error.to_string())?;
    std::io::Write::write_all(&mut file, &payload).map_err(|error| error.to_string())?;
    crate::clymatte::durable_sync_file(&file).map_err(|error| error.to_string())?;
    drop(file);
    std::fs::rename(&temporary, path).map_err(|error| error.to_string())?;
    if let Some(parent) = path.parent() {
        crate::clymatte::durable_sync_dir(parent).map_err(|error| error.to_string())?;
    }
    Ok(bytes)
}

fn load_resume_journal(path: &std::path::Path) -> Result<MatteResumeJournal, String> {
    let payload = std::fs::read(path).map_err(|error| error.to_string())?;
    serde_json::from_slice(&payload).map_err(|error| error.to_string())
}

fn cleanup_resume_files(
    journal_path: &std::path::Path,
    data_path: &std::path::Path,
    index_path: &std::path::Path,
    partial_path: &std::path::Path,
) {
    let _ = std::fs::remove_file(journal_path);
    let _ = std::fs::remove_file(index_path);
    let _ = std::fs::remove_file(data_path);
    let _ = std::fs::remove_file(partial_path);
}

fn create_or_resume_writer(
    partial_path: &std::path::Path,
    journal_path: &std::path::Path,
    clip_id: &str,
    clip_hash: &str,
    model_signature: [u8; 32],
    engine: &str,
    width: u16,
    height: u16,
    fps_num: u32,
    fps_den: u32,
    start_secs: f64,
    end_secs: f64,
    project_generation: u64,
) -> Result<(ClymatteWriter, ResumedBakeState), String> {
    let default_data_path = resume_data_path(partial_path);
    let default_index_path = resume_index_path(partial_path);
    let fresh = || {
        ClymatteWriter::create_at_data_path(
            partial_path,
            &default_data_path,
            width,
            height,
            fps_num,
            fps_den,
            model_signature,
            parse_hash_32(Some(clip_hash)),
            CODEC_LZ4,
        )
        .map(|writer| (writer, ResumedBakeState::fresh(default_data_path.clone(), default_index_path.clone())))
        .map_err(|error| error.to_string())
    };
    if !journal_path.exists() {
        return fresh();
    }
    let journal = match load_resume_journal(journal_path) {
        Ok(journal) => journal,
        Err(error) => {
            emit_resume_rejected(clip_id, "journal_parse_error", serde_json::json!({ "error": error }));
            cleanup_resume_files(journal_path, &default_data_path, &default_index_path, partial_path);
            return fresh();
        }
    };
    let mut mismatched_fields: Vec<&'static str> = Vec::new();
    let expected_sig = signature_hex(&model_signature);
    if journal.schema_version != 3 { mismatched_fields.push("schema_version"); }
    if journal.clip_id != clip_id { mismatched_fields.push("clip_id"); }
    if journal.clip_hash != clip_hash { mismatched_fields.push("clip_hash"); }
    if journal.model_signature != expected_sig { mismatched_fields.push("model_signature"); }
    if journal.post_process_version != SUBJECT_MATTE_POST_PROCESS_VERSION { mismatched_fields.push("post_process_version"); }
    if journal.engine != engine { mismatched_fields.push("engine"); }
    if journal.width != width { mismatched_fields.push("width"); }
    if journal.height != height { mismatched_fields.push("height"); }
    if journal.fps_num != fps_num { mismatched_fields.push("fps_num"); }
    if journal.fps_den != fps_den { mismatched_fields.push("fps_den"); }
    if journal.start_secs_bits != start_secs.to_bits() { mismatched_fields.push("start_secs"); }
    if journal.end_secs_bits != end_secs.to_bits() { mismatched_fields.push("end_secs"); }
    if journal.project_generation != project_generation { mismatched_fields.push("project_generation"); }
    let data_path = PathBuf::from(&journal.data_path);
    let index_path = PathBuf::from(&journal.index_path);
    if !mismatched_fields.is_empty() {
        emit_resume_rejected(
            clip_id,
            "identity_mismatch",
            serde_json::json!({ "mismatched_fields": mismatched_fields }),
        );
        cleanup_resume_files(journal_path, &data_path, &index_path, partial_path);
        return fresh();
    }
    if !data_path.exists() || !index_path.exists() {
        emit_resume_rejected(
            clip_id,
            "watermark_files_missing",
            serde_json::json!({
                "data_exists": data_path.exists(),
                "index_exists": index_path.exists(),
            }),
        );
        cleanup_resume_files(journal_path, &data_path, &index_path, partial_path);
        return fresh();
    }
    let entries = match ClymatteWriter::read_index_watermark(&index_path) {
        Ok(entries) => entries,
        Err(error) => {
            emit_resume_rejected(clip_id, "index_read_error", serde_json::json!({ "error": error.to_string() }));
            cleanup_resume_files(journal_path, &data_path, &index_path, partial_path);
            return fresh();
        }
    };
    if entries.len() != journal.next_frame_index || entries.is_empty() {
        emit_resume_rejected(
            clip_id,
            "index_frame_count_mismatch",
            serde_json::json!({
                "index_len": entries.len(),
                "journal_next_frame_index": journal.next_frame_index,
            }),
        );
        cleanup_resume_files(journal_path, &data_path, &index_path, partial_path);
        return fresh();
    }
    let (valid_entries, valid_offset, trimmed_tail_frames, last_frame) =
        match ClymatteWriter::validate_and_trim_watermark_tail(
            &data_path,
            entries,
            width,
            height,
            CODEC_LZ4,
            &journal.tail_checksums,
        ) {
            Ok(result) => result,
            Err(error) => {
                emit_resume_rejected(clip_id, "tail_validation_error", serde_json::json!({ "error": error.to_string() }));
                cleanup_resume_files(journal_path, &data_path, &index_path, partial_path);
                return fresh();
            }
        };
    if valid_entries.is_empty() {
        emit_resume_rejected(
            clip_id,
            "all_tail_frames_corrupt",
            serde_json::json!({ "trimmed_tail_frames": trimmed_tail_frames }),
        );
        cleanup_resume_files(journal_path, &data_path, &index_path, partial_path);
        return fresh();
    }
    let resumed_count = valid_entries.len();
    let last_committed_ts = valid_entries.last().map(|e| e.timestamp_us).unwrap_or(0);
    let writer = match ClymatteWriter::open_append_from_watermark(
        partial_path,
        &data_path,
        width,
        height,
        fps_num,
        fps_den,
        model_signature,
        parse_hash_32(Some(clip_hash)),
        CODEC_LZ4,
        valid_offset,
        valid_entries,
    ) {
        Ok(writer) => writer,
        Err(error) => {
            emit_resume_rejected(clip_id, "watermark_open_error", serde_json::json!({ "error": error.to_string() }));
            cleanup_resume_files(journal_path, &data_path, &index_path, partial_path);
            return fresh();
        }
    };
    let resumed = ResumedBakeState {
        next_frame_index: resumed_count,
        data_path: data_path.clone(),
        index_path: index_path.clone(),
        last_frame_r8: last_frame,
        coverage_non_empty_frames: journal.coverage_non_empty_frames.min(resumed_count as u32),
        coverage_empty_frames: journal.coverage_empty_frames.min(resumed_count as u32),
        coverage_sum: journal.coverage_sum,
        coverage_min: journal.coverage_min,
        coverage_max: journal.coverage_max,
    };
    bake_dev_log_push_json(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "clymatte:bake-resume-accepted",
        serde_json::json!({
            "clip_id": clip_id,
            "mode": "append_only_watermark",
            "resume_from_frame": resumed.next_frame_index,
            "trimmed_tail_frames": trimmed_tail_frames,
            "data_offset_bytes": valid_offset,
            "last_committed_timestamp_us": last_committed_ts,
        }),
    );
    Ok((writer, resumed))
}

#[allow(clippy::too_many_arguments)]
fn persist_resume_checkpoint(
    writer: &mut ClymatteWriter,
    journal_path: &std::path::Path,
    data_path: &std::path::Path,
    index_path: &std::path::Path,
    request: &ClymatteBakeRequest,
    model_signature: [u8; 32],
    engine: &str,
    width: u16,
    height: u16,
    fps_num: u32,
    fps_den: u32,
    start_secs: f64,
    end_secs: f64,
    project_generation: u64,
    coverage_non_empty_frames: u32,
    coverage_empty_frames: u32,
    coverage_sum: f64,
    coverage_min: f64,
    coverage_max: f64,
) -> Result<u64, String> {
    if writer.frame_count() == 0 {
        return Ok(0);
    }
    let (data_offset_bytes, index_bytes, tail_checksums) = writer
        .write_index_watermark(index_path)
        .map_err(|error| error.to_string())?;
    let journal_bytes = write_resume_journal(journal_path, &MatteResumeJournal {
        schema_version: 3,
        clip_id: request.clip_id.clone(),
        clip_hash: request.clip_hash.clone().unwrap_or_default(),
        model_signature: signature_hex(&model_signature),
        post_process_version: SUBJECT_MATTE_POST_PROCESS_VERSION.to_string(),
        engine: engine.to_string(),
        width,
        height,
        fps_num,
        fps_den,
        start_secs_bits: start_secs.to_bits(),
        end_secs_bits: end_secs.to_bits(),
        project_generation,
        next_frame_index: writer.frame_count(),
        last_committed_timestamp_us: writer.last_timestamp_us().unwrap_or(0),
        data_path: data_path.to_string_lossy().into_owned(),
        data_offset_bytes,
        index_path: index_path.to_string_lossy().into_owned(),
        tail_checksums,
        coverage_non_empty_frames,
        coverage_empty_frames,
        coverage_sum,
        coverage_min,
        coverage_max,
    })?;
    Ok(index_bytes.saturating_add(journal_bytes))
}

fn remove_active_bake(clip_id: &str, job_id: &str) {
    let _ = ACTIVE_BAKE_TASKS.remove_if(clip_id, |_key, value| value.0 == job_id);
}

/// Owns the registry entry for one detached bake task.  The bake has many
/// early-return error paths and is intentionally detached from the command
/// invocation, so cleanup must also happen if the task unwinds after a panic
/// in completion/telemetry code.
struct ActiveBakeCleanup {
    clip_id: String,
    job_id: String,
}

impl ActiveBakeCleanup {
    fn new(clip_id: impl Into<String>, job_id: impl Into<String>) -> Self {
        Self {
            clip_id: clip_id.into(),
            job_id: job_id.into(),
        }
    }
}

impl Drop for ActiveBakeCleanup {
    fn drop(&mut self) {
        remove_active_bake(&self.clip_id, &self.job_id);
    }
}

enum NativeSegmenter {
    MediaPipe(SelfieSegmenter),
    Modnet(ModnetSegmenter),
    Birefnet(BirefnetSegmenter),
    U2net(U2netSegmenter),
}

impl NativeSegmenter {
    async fn segment_rgba(
        &self,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<Vec<u8>, String> {
        match self {
            Self::MediaPipe(segmenter) => segmenter.segment_rgba(rgba, width, height).await,
            Self::Modnet(segmenter) => segmenter.segment_rgba(rgba, width, height).await,
            Self::Birefnet(segmenter) => segmenter.segment_rgba(rgba, width, height).await,
            Self::U2net(segmenter) => segmenter.segment_rgba(rgba, width, height).await,
        }
    }

    async fn segment_rgba_timed(
        &self,
        rgba: Vec<u8>,
        width: u32,
        height: u32,
    ) -> Result<(Vec<u8>, u64, u64), String> {
        match self {
            Self::MediaPipe(segmenter) => segmenter.segment_rgba_timed(rgba, width, height).await,
            Self::Modnet(segmenter) => segmenter.segment_rgba_timed(rgba, width, height).await,
            Self::Birefnet(segmenter) => {
                let started_at = Instant::now();
                segmenter.segment_rgba(rgba, width, height).await.map(|mask| (mask, 0, started_at.elapsed().as_millis() as u64))
            }
            Self::U2net(segmenter) => {
                let started_at = Instant::now();
                segmenter.segment_rgba(rgba, width, height).await.map(|mask| (mask, 0, started_at.elapsed().as_millis() as u64))
            }
        }
    }
}

fn benchmark_percentile(values: &mut [f64], percentile: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_by(f64::total_cmp);
    let index = ((values.len() - 1) as f64 * percentile.clamp(0.0, 1.0)).ceil() as usize;
    values[index.min(values.len() - 1)]
}

fn mask_difference_score(previous: &[u8], current: &[u8]) -> f64 {
    if previous.len() != current.len() || previous.is_empty() {
        return 0.0;
    }
    let difference = previous
        .iter()
        .zip(current)
        .map(|(left, right)| (*left as f64 - *right as f64).abs())
        .sum::<f64>()
        / previous.len() as f64;
    (1.0 - difference / 255.0).clamp(0.0, 1.0)
}

fn text_edge_flicker(previous: &[u8], current: &[u8], width: u32, height: u32) -> f64 {
    let width = width as usize;
    let height = height as usize;
    if previous.len() != width.saturating_mul(height)
        || current.len() != previous.len()
        || width < 3
        || height < 3
    {
        return 0.0;
    }
    // This matches the sample text-behind evidence region: centered text with
    // a generous vertical band. It measures matte changes at the rendered
    // text boundary, not a new accuracy metric.
    let min_x = width / 20;
    let max_x = width.saturating_sub(width / 20);
    let min_y = height * 2 / 5;
    let max_y = height * 2 / 3;
    let mut total = 0.0;
    let mut samples = 0usize;
    for y in min_y.max(1)..max_y.min(height.saturating_sub(1)) {
        for x in min_x.max(1)..max_x.min(width.saturating_sub(1)) {
            let index = y * width + x;
            let boundary = |mask: &[u8]| {
                let value = mask[index] >= 128;
                value != (mask[index - 1] >= 128)
                    || value != (mask[index + 1] >= 128)
                    || value != (mask[index - width] >= 128)
                    || value != (mask[index + width] >= 128)
            };
            if boundary(previous) || boundary(current) {
                total += (previous[index] as f64 - current[index] as f64).abs() / 255.0;
                samples += 1;
            }
        }
    }
    if samples == 0 { 0.0 } else { total / samples as f64 }
}

/// This is a model-output proxy, not ground-truth segmentation accuracy. It
/// rewards masks whose alpha boundary changes smoothly between neighboring
/// pixels while keeping the result deterministic and cheap to measure.
fn mask_edge_consistency_score(mask: &[u8], width: u32, height: u32) -> f64 {
    let width = width as usize;
    let height = height as usize;
    if width < 2 || height < 2 || mask.len() != width.saturating_mul(height) {
        return 0.0;
    }
    let mut total = 0.0;
    let mut samples = 0usize;
    for y in 0..height {
        for x in 0..width {
            let index = y * width + x;
            if x + 1 < width {
                total += (mask[index] as f64 - mask[index + 1] as f64).abs();
                samples += 1;
            }
            if y + 1 < height {
                total += (mask[index] as f64 - mask[index + width] as f64).abs();
                samples += 1;
            }
        }
    }
    if samples == 0 {
        return 0.0;
    }
    (1.0 - total / samples as f64 / 255.0).clamp(0.0, 1.0)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccuracyManifest {
    schema_version: u32,
    manifest_id: String,
    app_commit: String,
    decision_rule: AccuracyDecisionRule,
    run_config: AccuracyRunConfig,
    models: Vec<AccuracyModel>,
    clips: Vec<AccuracyClip>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccuracyDecisionRule {
    boundary_tolerance_px: usize,
    edge_band_width_fraction_of_short_side: f64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
struct AccuracyRunConfig {
    evaluation_width: u32,
    evaluation_height: u32,
    sample_warmup_frames: u32,
    minimum_clips: Option<usize>,
    history_regression_threshold: Option<f64>,
    triage_worst_frames: Option<usize>,
    accuracy_parallelism: Option<usize>,
    performance_serial: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccuracyModel {
    id: String,
    checkpoint_sha256: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccuracyClip {
    id: String,
    split: String,
    reference_tier: String,
    source_sha256: String,
    source: AccuracySource,
    width: u32,
    height: u32,
    duration_us: u64,
    fps: f64,
    categories: Vec<String>,
    #[serde(default)]
    reference_status: Option<String>,
    /// Optional private paths to artifacts produced by the real Subject bake,
    /// keyed by model id. When present, production scoring reads these files
    /// instead of writing a candidate mask round-trip artifact.
    #[serde(default)]
    production_artifacts: HashMap<String, String>,
    frames: Vec<AccuracyReferenceFrame>,
}

#[derive(Debug, Deserialize)]
struct AccuracySource {
    path: String,
    owner: String,
    license: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccuracyReferenceFrame {
    timestamp_us: u64,
    reference: Option<AccuracyReference>,
    decoded_frame: Option<AccuracyDecodedFrameMetadata>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccuracyDecodedFrameMetadata {
    frame_index: u64,
    path: String,
    sha256: String,
    width: u32,
    height: u32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccuracyReference {
    path: String,
    sha256: String,
    width: u32,
    height: u32,
}

fn validate_accuracy_manifest(manifest: &AccuracyManifest) -> Result<(), String> {
    if manifest.schema_version != 1 {
        return Err("Subject matte accuracy runner requires manifest schema version 1".to_string());
    }
    if manifest.models.len() < 2 || manifest.clips.len() < 5 {
        return Err(
            "Subject matte accuracy runner requires at least two models and five clips".to_string(),
        );
    }
    if !manifest.clips.iter().any(|clip| clip.split == "holdout") {
        return Err("Subject matte accuracy runner requires a holdout clip".to_string());
    }
    if manifest.run_config.evaluation_width < 16 || manifest.run_config.evaluation_height < 16 {
        return Err("Subject matte evaluation dimensions are too small".to_string());
    }
    if let Some(minimum_clips) = manifest.run_config.minimum_clips {
        if minimum_clips < 5 { return Err("Subject matte minimum clip count is too small".to_string()); }
    }
    if let Some(threshold) = manifest.run_config.history_regression_threshold {
        if !threshold.is_finite() || !(0.0..=1.0).contains(&threshold) {
            return Err("Subject matte history regression threshold is invalid".to_string());
        }
    }
    if let Some(parallelism) = manifest.run_config.accuracy_parallelism {
        if !(1..=32).contains(&parallelism) { return Err("Subject matte accuracy parallelism is invalid".to_string()); }
    }
    if manifest.run_config.performance_serial == Some(false) {
        return Err("Subject matte performance runs must be serial".to_string());
    }
    for model in &manifest.models {
        if model.id != "mediapipe"
            && model.id != "modnet"
            && model.id != "birefnet"
            && model.id != "u2net"
        {
            return Err(format!(
                "Accuracy runner does not support model '{}'",
                model.id
            ));
        }
        if model.checkpoint_sha256.len() != 64 {
            return Err(format!(
                "Model '{}' has an invalid checkpoint hash",
                model.id
            ));
        }
    }
    for clip in &manifest.clips {
        if !["provisional", "human-preference", "keyed", "hand-made"]
            .contains(&clip.reference_tier.as_str())
        {
            return Err(format!("Clip '{}' has an invalid reference tier", clip.id));
        }
        if clip.width < 16 || clip.height < 16 || !clip.fps.is_finite() || clip.fps <= 0.0 || clip.source_sha256.len() != 64 {
            return Err(format!(
                "Clip '{}' has invalid dimensions or source hash",
                clip.id
            ));
        }
        if clip.source.path.trim().is_empty()
            || clip.source.owner.trim().is_empty()
            || clip.source.license.trim().is_empty()
        {
            return Err(format!("Clip '{}' is missing source provenance", clip.id));
        }
        if clip.frames.is_empty() {
            return Err(format!("Clip '{}' has no reference frames", clip.id));
        }
        for frame in &clip.frames {
            if let Some(decoded_frame) = &frame.decoded_frame {
                if decoded_frame.width != manifest.run_config.evaluation_width
                    || decoded_frame.height != manifest.run_config.evaluation_height
                    || decoded_frame.path.trim().is_empty()
                    || decoded_frame.sha256.len() != 64
                {
                    return Err(format!(
                        "Clip '{}' has an invalid saved decoded frame",
                        clip.id
                    ));
                }
            }
            if let Some(reference) = &frame.reference {
                if reference.width != clip.width || reference.height != clip.height {
                    return Err(format!(
                        "Clip '{}' has a reference frame with mismatched dimensions",
                        clip.id
                    ));
                }
            } else if matches!(clip.reference_tier.as_str(), "keyed" | "hand-made") {
                return Err(format!("Clip '{}' is missing an authoritative reference frame", clip.id));
            }
            if let Some(reference) = &frame.reference {
                if reference.sha256.len() != 64 || reference.path.trim().is_empty() {
                    return Err(format!("Clip '{}' has an invalid reference frame", clip.id));
                }
            }
        }
    }
    Ok(())
}

fn alpha_from_png(path: &std::path::Path, width: u32, height: u32) -> Result<Vec<u8>, String> {
    let image = image::open(path).map_err(|error| {
        format!(
            "Failed to decode reference matte '{}': {error}",
            path.display()
        )
    })?;
    if image.width() != width || image.height() != height {
        return Err(format!(
            "Reference matte '{}' dimensions are {}x{}, expected {}x{}",
            path.display(),
            image.width(),
            image.height(),
            width,
            height
        ));
    }
    match image.color() {
        image::ColorType::L8 | image::ColorType::L16 => Ok(image.to_luma8().into_raw()),
        image::ColorType::La8
        | image::ColorType::La16
        | image::ColorType::Rgba8
        | image::ColorType::Rgba16
        | image::ColorType::Rgba32F => Ok(image.to_rgba8().pixels().map(|pixel| pixel[3]).collect()),
        _ => Err(format!(
            "Reference matte '{}' must be grayscale or contain an alpha channel; found {:?}",
            path.display(),
            image.color()
        )),
    }
}

fn alpha_foreground(value: u8) -> bool {
    value >= 128
}

fn validate_non_constant_reference(reference: &[u8], clip_id: &str, timestamp_us: u64) -> Result<(), String> {
    if reference.is_empty() || reference.iter().all(|value| *value == reference[0]) {
        return Err(format!(
            "Clip '{}' reference at {}us is constant; measurement is invalid",
            clip_id, timestamp_us
        ));
    }
    Ok(())
}

fn alpha_boundary(mask: &[u8], width: usize, height: usize, index: usize) -> bool {
    if !alpha_foreground(mask[index]) {
        return false;
    }
    let x = index % width;
    let y = index / width;
    x == 0
        || y == 0
        || x + 1 == width
        || y + 1 == height
        || !alpha_foreground(mask[index - 1])
        || !alpha_foreground(mask[index + 1])
        || !alpha_foreground(mask[index - width])
        || !alpha_foreground(mask[index + width])
}

fn boundary_near(
    mask: &[u8],
    width: usize,
    height: usize,
    x: usize,
    y: usize,
    tolerance: usize,
) -> bool {
    let min_x = x.saturating_sub(tolerance);
    let min_y = y.saturating_sub(tolerance);
    let max_x = (x + tolerance).min(width - 1);
    let max_y = (y + tolerance).min(height - 1);
    for neighbor_y in min_y..=max_y {
        for neighbor_x in min_x..=max_x {
            let index = neighbor_y * width + neighbor_x;
            if alpha_boundary(mask, width, height, index) {
                return true;
            }
        }
    }
    false
}

fn accuracy_soft_iou(reference: &[u8], candidate: &[u8]) -> f64 {
    let mut intersection = 0.0;
    let mut union = 0.0;
    for (reference, candidate) in reference.iter().zip(candidate) {
        intersection += f64::from((*reference).min(*candidate));
        union += f64::from((*reference).max(*candidate));
    }
    if union == 0.0 {
        1.0
    } else {
        intersection / union
    }
}

fn accuracy_thresholded_iou(reference: &[u8], candidate: &[u8]) -> f64 {
    let mut intersection = 0usize;
    let mut union = 0usize;
    for (reference, candidate) in reference.iter().zip(candidate) {
        let reference_foreground = alpha_foreground(*reference);
        let candidate_foreground = alpha_foreground(*candidate);
        if reference_foreground && candidate_foreground {
            intersection += 1;
        }
        if reference_foreground || candidate_foreground {
            union += 1;
        }
    }
    if union == 0 {
        1.0
    } else {
        intersection as f64 / union as f64
    }
}

fn accuracy_boundary_f_score(
    reference: &[u8],
    candidate: &[u8],
    width: usize,
    height: usize,
    tolerance: usize,
) -> f64 {
    let mut reference_count = 0usize;
    let mut candidate_count = 0usize;
    let mut matched_reference = 0usize;
    let mut matched_candidate = 0usize;
    for index in 0..reference.len() {
        if alpha_boundary(reference, width, height, index) {
            reference_count += 1;
        }
        if alpha_boundary(candidate, width, height, index) {
            candidate_count += 1;
        }
    }
    if reference_count == 0 && candidate_count == 0 {
        return 1.0;
    }
    if reference_count == 0 || candidate_count == 0 {
        return 0.0;
    }
    for index in 0..reference.len() {
        let x = index % width;
        let y = index / width;
        if alpha_boundary(candidate, width, height, index)
            && boundary_near(reference, width, height, x, y, tolerance)
        {
            matched_candidate += 1;
        }
        if alpha_boundary(reference, width, height, index)
            && boundary_near(candidate, width, height, x, y, tolerance)
        {
            matched_reference += 1;
        }
    }
    let precision = matched_candidate as f64 / candidate_count as f64;
    let recall = matched_reference as f64 / reference_count as f64;
    if precision + recall == 0.0 {
        0.0
    } else {
        2.0 * precision * recall / (precision + recall)
    }
}

fn accuracy_edge_band_error(
    reference: &[u8],
    candidate: &[u8],
    width: usize,
    height: usize,
    band_width: usize,
) -> f64 {
    let mut error = 0.0;
    let mut samples = 0usize;
    for index in 0..reference.len() {
        let x = index % width;
        let y = index / width;
        if boundary_near(reference, width, height, x, y, band_width) {
            error += f64::from(
                (i16::from(reference[index]) - i16::from(candidate[index])).unsigned_abs(),
            ) / 255.0;
            samples += 1;
        }
    }
    if samples == 0 {
        0.0
    } else {
        error / samples as f64
    }
}

fn accuracy_false_area(reference: &[u8], candidate: &[u8]) -> (f64, f64) {
    let mut false_foreground = 0usize;
    let mut false_background = 0usize;
    for (reference, candidate) in reference.iter().zip(candidate) {
        if alpha_foreground(*candidate) && !alpha_foreground(*reference) {
            false_foreground += 1;
        }
        if !alpha_foreground(*candidate) && alpha_foreground(*reference) {
            false_background += 1;
        }
    }
    let total = reference.len() as f64;
    (
        false_foreground as f64 / total,
        false_background as f64 / total,
    )
}

fn median(values: &mut [f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    if values.len().is_multiple_of(2) {
        Some((values[middle - 1] + values[middle]) / 2.0)
    } else {
        Some(values[middle])
    }
}

fn lower_quantile(values: &mut [f64], probability: f64) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(f64::total_cmp);
    let index = ((values.len() as f64 * probability).floor() as usize).min(values.len() - 1);
    Some(values[index])
}

fn sha256_file(path: &std::path::Path) -> Result<String, String> {
    let bytes = std::fs::read(path)
        .map_err(|error| format!("Failed to read '{}': {error}", path.display()))?;
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    Ok(format!("{:x}", hasher.finalize()))
}

fn resolve_manifest_resource(manifest_path: &std::path::Path, resource: &str) -> PathBuf {
    let path = PathBuf::from(resource);
    if path.is_absolute() {
        path
    } else {
        manifest_path
            .parent()
            .unwrap_or_else(|| std::path::Path::new("."))
            .join(path)
    }
}

fn resize_alpha(
    alpha: &[u8],
    width: u32,
    height: u32,
    target_width: u32,
    target_height: u32,
) -> Result<Vec<u8>, String> {
    let image = image::GrayImage::from_raw(width, height, alpha.to_vec())
        .ok_or_else(|| "Reference alpha buffer does not match its dimensions".to_string())?;
    if width == target_width && height == target_height {
        return Ok(alpha.to_vec());
    }
    Ok(image::imageops::resize(
        &image,
        target_width,
        target_height,
        image::imageops::FilterType::Triangle,
    )
    .into_raw())
}

fn accuracy_temporal_flicker(
    reference_previous: &[u8],
    reference_current: &[u8],
    candidate_previous: &[u8],
    candidate_current: &[u8],
) -> f64 {
    if reference_previous.len() != reference_current.len()
        || reference_previous.len() != candidate_previous.len()
        || reference_previous.len() != candidate_current.len()
        || reference_previous.is_empty()
    {
        return 0.0;
    }
    let residual = reference_previous
        .iter()
        .zip(reference_current)
        .zip(candidate_previous.iter().zip(candidate_current))
        .map(
            |((reference_previous, reference_current), (candidate_previous, candidate_current))| {
                let reference_change = *reference_current as f64 - *reference_previous as f64;
                let candidate_change = *candidate_current as f64 - *candidate_previous as f64;
                (candidate_change - reference_change).abs() / 255.0
            },
        )
        .sum::<f64>();
    residual / reference_previous.len() as f64
}

fn subject_matte_sanity_flags(
    mask: &[u8],
    rgba: &[u8],
    width: u32,
    height: u32,
    previous_area_ratio: Option<f64>,
) -> (f64, Vec<String>) {
    let width = width as usize;
    let height = height as usize;
    let pixel_count = width.saturating_mul(height);
    if mask.len() != pixel_count || rgba.len() != pixel_count.saturating_mul(4) || pixel_count == 0 {
        return (0.0, vec!["invalid-buffer".to_string()]);
    }
    let foreground = mask
        .iter()
        .filter(|alpha| **alpha >= SUBJECT_MATTE_CONFIDENT_ALPHA_THRESHOLD)
        .count();
    let area_ratio = foreground as f64 / pixel_count as f64;
    let mut flags = Vec::new();
    if !(0.01..=0.99).contains(&area_ratio) {
        flags.push("area-ratio-outside-plausible-range".to_string());
    }
    if let Some(previous) = previous_area_ratio {
        if (area_ratio - previous).abs() > 0.25 {
            flags.push("sudden-area-jump".to_string());
        }
    }
    let mut isolated = 0usize;
    for y in 1..height.saturating_sub(1) {
        for x in 1..width.saturating_sub(1) {
            let index = y * width + x;
            if mask[index] < 16 { continue; }
            let neighbors = [index - 1, index + 1, index - width, index + width]
                .iter()
                .filter(|neighbor| mask[**neighbor] >= 16)
                .count();
            if neighbors == 0 { isolated += 1; }
        }
    }
    if isolated > pixel_count / 1000 {
        flags.push("isolated-foreground-blobs".to_string());
    }
    let mut edge_samples = 0usize;
    let mut aligned_edges = 0usize;
    for y in 1..height.saturating_sub(1) {
        for x in 1..width.saturating_sub(1) {
            let index = y * width + x;
            if mask[index].abs_diff(mask[index - 1]) < 16 && mask[index].abs_diff(mask[index + 1]) < 16 { continue; }
            edge_samples += 1;
            let left = rgba[(index - 1) * 4] as i32;
            let right = rgba[(index + 1) * 4] as i32;
            let up = rgba[(index - width) * 4] as i32;
            let down = rgba[(index + width) * 4] as i32;
            if (left - right).abs() + (up - down).abs() > 24 { aligned_edges += 1; }
        }
    }
    if edge_samples > 20 && aligned_edges as f64 / (edge_samples as f64) < 0.1 {
        flags.push("weak-edge-gradient-alignment".to_string());
    }
    (area_ratio, flags)
}

fn write_accuracy_contact_sheet(
    path: &std::path::Path,
    rgba: &[u8],
    reference: &[u8],
    candidate: &[u8],
    width: u32,
    height: u32,
) -> Result<(), String> {
    let original = image::RgbaImage::from_raw(width, height, rgba.to_vec()).ok_or_else(|| {
        "Decoded frame buffer does not match contact-sheet dimensions".to_string()
    })?;
    let mut reference_panel = image::RgbaImage::new(width, height);
    let mut candidate_panel = image::RgbaImage::new(width, height);
    let mut difference_panel = image::RgbaImage::new(width, height);
    for index in 0..reference.len() {
        let alpha = reference[index];
        reference_panel.as_mut()[index * 4..index * 4 + 4]
            .copy_from_slice(&[alpha, alpha, alpha, 255]);
        let candidate_alpha = candidate[index];
        candidate_panel.as_mut()[index * 4..index * 4 + 4].copy_from_slice(&[
            candidate_alpha,
            candidate_alpha,
            candidate_alpha,
            255,
        ]);
        let reference_foreground = alpha_foreground(alpha);
        let candidate_foreground = alpha_foreground(candidate_alpha);
        let color = match (reference_foreground, candidate_foreground) {
            (false, true) => [255, 0, 0, 255],
            (true, false) => [0, 96, 255, 255],
            (true, true) => [0, 0, 0, 255],
            (false, false) => [0, 0, 0, 255],
        };
        difference_panel.as_mut()[index * 4..index * 4 + 4].copy_from_slice(&color);
    }
    let mut sheet = image::RgbaImage::new(width.saturating_mul(4), height);
    image::imageops::replace(&mut sheet, &original, 0, 0);
    image::imageops::replace(&mut sheet, &reference_panel, i64::from(width), 0);
    image::imageops::replace(
        &mut sheet,
        &candidate_panel,
        i64::from(width.saturating_mul(2)),
        0,
    );
    image::imageops::replace(
        &mut sheet,
        &difference_panel,
        i64::from(width.saturating_mul(3)),
        0,
    );
    sheet.save(path).map_err(|error| {
        format!(
            "Failed to write contact sheet '{}': {error}",
            path.display()
        )
    })
}

fn png_data_url(image: &image::RgbaImage) -> Result<String, String> {
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image.clone())
        .write_to(&mut bytes, image::ImageFormat::Png)
        .map_err(|error| format!("Failed to encode text-behind evidence image: {error}"))?;
    Ok(format!(
        "data:image/png;base64,{}",
        base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            bytes.into_inner()
        )
    ))
}

fn write_accuracy_text_behind_render(
    path: &std::path::Path,
    rgba: &[u8],
    candidate: &[u8],
    width: u32,
    height: u32,
) -> Result<(), String> {
    let original = image::RgbaImage::from_raw(width, height, rgba.to_vec())
        .ok_or_else(|| "Decoded frame buffer does not match text-behind dimensions".to_string())?;
    let mut background = original.clone();
    let mut foreground = image::RgbaImage::new(width, height);
    for (index, &alpha) in candidate.iter().enumerate() {
        let pixel = original.as_raw()[index * 4..index * 4 + 4].to_vec();
        let background_pixel = if alpha >= 128 {
            [12, 14, 18, 255]
        } else {
            [pixel[0], pixel[1], pixel[2], 255]
        };
        background.as_mut()[index * 4..index * 4 + 4].copy_from_slice(&background_pixel);
        let foreground_alpha = ((u16::from(pixel[3]) * u16::from(alpha)) / 255) as u8;
        foreground.as_mut()[index * 4..index * 4 + 4].copy_from_slice(&[
            pixel[0],
            pixel[1],
            pixel[2],
            foreground_alpha,
        ]);
    }
    let background_url = png_data_url(&background)?;
    let foreground_url = png_data_url(&foreground)?;
    let svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {width} {height}\">\n  <image href=\"{background_url}\" width=\"{width}\" height=\"{height}\"/>\n  <text x=\"50%\" y=\"54%\" text-anchor=\"middle\" dominant-baseline=\"middle\" fill=\"#f4b942\" font-family=\"Arial, sans-serif\" font-size=\"{font_size}px\" font-weight=\"700\" letter-spacing=\"4\">SUBJECT MATTE</text>\n  <image href=\"{foreground_url}\" width=\"{width}\" height=\"{height}\"/>\n</svg>\n",
        font_size = (width.min(height) / 8).max(24),
    );
    std::fs::write(path, svg.as_bytes()).map_err(|error| {
        format!(
            "Failed to write text-behind render '{}': {error}",
            path.display()
        )
    })
}

struct AccuracyAccumulator {
    frame_count: usize,
    clip_ids: HashSet<String>,
    soft_iou: Vec<f64>,
    thresholded_iou: Vec<f64>,
    boundary_f_score: Vec<f64>,
    edge_band_alpha_error: Vec<f64>,
    false_foreground_fraction: Vec<f64>,
    false_background_fraction: Vec<f64>,
    latency_ms: Vec<f64>,
    temporal_flicker: Vec<f64>,
}

impl AccuracyAccumulator {
    fn new() -> Self {
        Self {
            frame_count: 0,
            clip_ids: HashSet::new(),
            soft_iou: Vec::new(),
            thresholded_iou: Vec::new(),
            boundary_f_score: Vec::new(),
            edge_band_alpha_error: Vec::new(),
            false_foreground_fraction: Vec::new(),
            false_background_fraction: Vec::new(),
            latency_ms: Vec::new(),
            temporal_flicker: Vec::new(),
        }
    }

    fn summary(mut self, model: String) -> ClymatteAccuracyModelSummary {
        ClymatteAccuracyModelSummary {
            model,
            frame_count: self.frame_count,
            clip_count: self.clip_ids.len(),
            median_soft_iou: median(&mut self.soft_iou),
            worst10_percent_soft_iou: lower_quantile(&mut self.soft_iou, 0.1),
            median_thresholded_iou: median(&mut self.thresholded_iou),
            median_boundary_f_score: median(&mut self.boundary_f_score),
            median_edge_band_alpha_error: median(&mut self.edge_band_alpha_error),
            median_false_foreground_fraction: median(&mut self.false_foreground_fraction),
            median_false_background_fraction: median(&mut self.false_background_fraction),
            mean_temporal_flicker_score: if self.temporal_flicker.is_empty() {
                None
            } else {
                Some(self.temporal_flicker.iter().sum::<f64>() / self.temporal_flicker.len() as f64)
            },
            median_latency_ms: median(&mut self.latency_ms),
        }
    }
}

fn benchmark_model_path(app: &AppHandle, engine: &str) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to resolve model directory: {error}"))?;
    let path = match engine {
        "mediapipe" => {
            let model = MediaPipeModel::SelfieSegmenter;
            if !model_exists(&app_data_dir, &model) {
                return Err("MediaPipe model is not installed or verified".to_string());
            }
            model_path(&app_data_dir, &model)
        }
        "modnet" => {
            let model = SubjectMatteModel::ModnetPhotographic;
            if !subject_matte_model_exists(&app_data_dir, model) {
                return Err("MODNet model is not installed or verified".to_string());
            }
            subject_matte_model_path(&app_data_dir, model)
        }
        "birefnet" => {
            let model = SubjectMatteModel::BirefnetOnnxFp16;
            if !subject_matte_model_exists(&app_data_dir, model) {
                return Err("BiRefNet model is not installed or verified".to_string());
            }
            subject_matte_model_path(&app_data_dir, model)
        }
        "u2net" => {
            let model = SubjectMatteModel::U2netOnnx;
            if !subject_matte_model_exists(&app_data_dir, model) {
                return Err("U²-Net model is not installed or verified".to_string());
            }
            subject_matte_model_path(&app_data_dir, model)
        }
        _ => {
            return Err(format!(
                "Subject matte benchmark does not support '{engine}'"
            ))
        }
    };
    Ok(path)
}

const SUBJECT_MATTE_PIPELINE_VERSION: &str = "2";

fn benchmark_model_identity(model: &AccuracyModel) -> ClymatteModelIdentity {
    let (model_id, preprocessing) = match model.id.as_str() {
        "mediapipe" => ("mediapipe-selfie-segmentation", "rgb-0-1-nearest-v1-256"),
        "modnet" => ("modnet-photographic", "rgb-minus1-1-nearest-v1-512"),
        _ => (model.id.as_str(), "native-segmenter-input-v1"),
    };
    ClymatteModelIdentity {
        schema_version: 1,
        model_id: model_id.to_string(),
        checkpoint_sha256: model.checkpoint_sha256.clone(),
        runtime: "onnxruntime-cpu".to_string(),
        preprocessing: preprocessing.to_string(),
        post_process_version: SUBJECT_MATTE_POST_PROCESS_VERSION.to_string(),
        quality_profile: "balanced".to_string(),
    }
}

fn production_round_trip_masks(
    path: &std::path::Path,
    timestamps: &[u64],
    masks: &[Vec<u8>],
    width: u32,
    height: u32,
    fps: f64,
    model_signature: [u8; 32],
    source_clip_hash: [u8; 32],
) -> Result<(Vec<Vec<u8>>, bool), String> {
    if timestamps.len() != masks.len() || timestamps.is_empty() {
        return Err("Production matte round-trip requires matching non-empty frames".to_string());
    }
    let expected_len = (width * height) as usize;
    if masks.iter().any(|mask| mask.len() != expected_len) {
        return Err("Production matte round-trip received an invalid mask size".to_string());
    }
    let fps_num = (fps * 1000.0).round().max(1.0) as u32;
    let fps_den = 1000u32;
    let read_existing = || -> Result<Option<Vec<Vec<u8>>>, String> {
        if !path.exists() {
            return Ok(None);
        }
        let reader = ClymatteReader::open(path)
            .map_err(|error| format!("Failed to open production matte artifact: {error}"))?;
        if reader.header.width as u32 != width
            || reader.header.height as u32 != height
            || reader.header.model_signature != model_signature
            || reader.header.source_clip_hash != source_clip_hash
            || reader.index.len() < timestamps.len()
        {
            return Ok(None);
        }
        let mut decoded = Vec::with_capacity(timestamps.len());
        for timestamp in timestamps {
            let entry = reader
                .find_entry(*timestamp, 0)
                .ok_or_else(|| "Production matte artifact is missing a requested frame".to_string())?;
            decoded.push(
                reader
                    .decode_entry(entry)
                    .map_err(|error| format!("Failed to decode production matte frame: {error}"))?,
            );
        }
        Ok(Some(decoded))
    };
    if let Some(decoded) = read_existing()? {
        return Ok((decoded, true));
    }
    let mut writer = ClymatteWriter::create(
        path,
        width as u16,
        height as u16,
        fps_num,
        fps_den,
        model_signature,
        source_clip_hash,
        CODEC_LZ4,
    )
    .map_err(|error| format!("Failed to create production matte artifact: {error}"))?;
    for (timestamp, mask) in timestamps.iter().zip(masks) {
        writer
            .append_frame(*timestamp, mask)
            .map_err(|error| format!("Failed to write production matte frame: {error}"))?;
    }
    writer
        .finish()
        .map_err(|error| format!("Failed to finalize production matte artifact: {error}"))?;
    let decoded = read_existing()?
        .ok_or_else(|| "Production matte artifact was not readable after writing".to_string())?;
    Ok((decoded, false))
}

fn configured_production_artifact(
    manifest_path: &std::path::Path,
    clip: &AccuracyClip,
    model_id: &str,
) -> Result<Option<PathBuf>, String> {
    let Some(configured) = clip.production_artifacts.get(model_id) else {
        return Ok(None);
    };
    let resolved = resolve_manifest_resource(manifest_path, configured);
    let validated = crate::commands::security::sanitize_and_validate_path(&resolved.to_string_lossy())?;
    if !validated.exists() {
        return Err(format!(
            "Configured production artifact for clip '{}' and model '{}' does not exist",
            clip.id, model_id
        ));
    }
    Ok(Some(validated))
}

fn subject_matte_benchmark_cache_root(
    app: &AppHandle,
    manifest_id: &str,
) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("Failed to resolve benchmark cache directory: {error}"))?
        .join("subject-matte-benchmark")
        .join(manifest_id);
    std::fs::create_dir_all(&root)
        .map_err(|error| format!("Failed to create benchmark cache directory: {error}"))?;
    Ok(root)
}

fn subject_matte_benchmark_cache_key(
    stage: &str,
    clip_hash: &str,
    timestamp_us: u64,
    model_checkpoint_hash: Option<&str>,
    preprocessing: &str,
    runtime: &str,
    width: u32,
    height: u32,
) -> String {
    let mut hasher = Sha256::new();
    for value in [
        SUBJECT_MATTE_PIPELINE_VERSION,
        stage,
        clip_hash,
        &timestamp_us.to_string(),
        model_checkpoint_hash.unwrap_or(""),
        preprocessing,
        runtime,
        &width.to_string(),
        &height.to_string(),
    ] {
        hasher.update(value.as_bytes());
        hasher.update([0]);
    }
    format!("{:x}", hasher.finalize())
}

fn read_or_write_subject_matte_cache(
    path: &std::path::Path,
    compute: impl FnOnce() -> Result<Vec<u8>, String>,
) -> Result<(Vec<u8>, bool), String> {
    if path.exists() {
        return std::fs::read(path)
            .map(|bytes| (bytes, true))
            .map_err(|error| format!("Failed to read benchmark cache '{}': {error}", path.display()));
    }
    let bytes = compute()?;
    let temporary_path = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&temporary_path, &bytes).map_err(|error| {
        format!("Failed to write benchmark cache '{}': {error}", temporary_path.display())
    })?;
    std::fs::rename(&temporary_path, path).map_err(|error| {
        let _ = std::fs::remove_file(&temporary_path);
        format!("Failed to commit benchmark cache '{}': {error}", path.display())
    })?;
    Ok((bytes, false))
}

fn normalize_benchmark_rgba(
    rgba: Vec<u8>,
    source_width: u32,
    source_height: u32,
    target_width: u32,
    target_height: u32,
) -> Result<Vec<u8>, String> {
    if source_width == target_width && source_height == target_height {
        return Ok(rgba);
    }
    let image = image::RgbaImage::from_raw(source_width, source_height, rgba)
        .ok_or_else(|| "Decoded benchmark frame dimensions do not match its buffer".to_string())?;
    Ok(image::imageops::resize(
        &image,
        target_width,
        target_height,
        image::imageops::FilterType::Triangle,
    )
    .into_raw())
}

fn read_saved_benchmark_frame(
    path: &std::path::Path,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, String> {
    let image = image::open(path).map_err(|error| {
        format!("Failed to decode saved benchmark frame '{}': {error}", path.display())
    })?;
    if image.width() != width || image.height() != height {
        return Err(format!(
            "Saved benchmark frame '{}' dimensions are {}x{}, expected {}x{}",
            path.display(),
            image.width(),
            image.height(),
            width,
            height
        ));
    }
    Ok(image.to_rgba8().into_raw())
}

fn write_saved_benchmark_frame(
    path: &std::path::Path,
    rgba: &[u8],
    width: u32,
    height: u32,
) -> Result<(), String> {
    let image = image::RgbaImage::from_raw(width, height, rgba.to_vec())
        .ok_or_else(|| "Decoded benchmark frame buffer does not match its dimensions".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| {
            format!("Failed to create saved benchmark frame directory '{}': {error}", parent.display())
        })?;
    }
    let temporary_path = path.with_extension("png.tmp");
    image.save_with_format(&temporary_path, image::ImageFormat::Png).map_err(|error| {
        format!("Failed to write saved benchmark frame '{}': {error}", temporary_path.display())
    })?;
    std::fs::rename(&temporary_path, path).map_err(|error| {
        let _ = std::fs::remove_file(&temporary_path);
        format!("Failed to commit saved benchmark frame '{}': {error}", path.display())
    })
}

/// Measure the same native decode and segmentation path used by baking without
/// writing or registering a matte artifact.
#[tauri::command]
pub async fn clymatte_benchmark_engine(
    app: AppHandle,
    request: ClymatteBenchmarkRequest,
) -> Result<ClymatteBenchmarkResult, String> {
    let video_path = crate::commands::security::sanitize_and_validate_path(&request.video_path)?;
    if request.source_fingerprint.trim().is_empty() || request.model_fingerprint.trim().is_empty() {
        return Err("Benchmark fingerprints cannot be empty".to_string());
    }
    if request.clip_id.trim().is_empty() {
        return Err("Benchmark clip ID cannot be empty".to_string());
    }

    let start_secs = request.start_secs.unwrap_or(0.0);
    let end_secs = request.end_secs.unwrap_or(start_secs + 10.0);
    if !start_secs.is_finite() || !end_secs.is_finite() || end_secs <= start_secs {
        return Err("Benchmark time range is invalid".to_string());
    }
    let sample_count = request.sample_count.unwrap_or(12).clamp(2, 120);
    // Performance qualification includes a 1440p profile. Keep the request
    // dimensions intact up to the supported native benchmark ceiling so the
    // launcher cannot silently measure a lower-resolution workload.
    let width = request.width.unwrap_or(512).clamp(16, 4096) as u32;
    let height = request.height.unwrap_or(288).clamp(16, 4096) as u32;
    let model_path = benchmark_model_path(&app, &request.engine)?;
    let model_path = model_path
        .to_str()
        .ok_or_else(|| "Benchmark model path is not valid UTF-8".to_string())?;
    let segmenter = match request.engine.as_str() {
        "mediapipe" => SelfieSegmenter::new(model_path).map(NativeSegmenter::MediaPipe),
        "modnet" => ModnetSegmenter::new(model_path).map(NativeSegmenter::Modnet),
        "birefnet" => BirefnetSegmenter::new(model_path).map(NativeSegmenter::Birefnet),
        _ => unreachable!("benchmark_model_path validates the engine"),
    }?;
    let decoder = tokio::time::timeout(
        std::time::Duration::from_secs(30),
        get_preview_decoder_for_stream(&video_path.to_string_lossy(), &request.clip_id),
    )
    .await
    .map_err(|_| "Timed out while acquiring the benchmark decoder".to_string())??;

    let mut latencies = Vec::with_capacity(sample_count as usize);
    let mut previous_mask: Option<Vec<u8>> = None;
    let mut post_processor = TemporalMattePostProcessor::new();
    let mut temporal_scores = Vec::with_capacity(sample_count.saturating_sub(1) as usize);
    let mut edge_scores = Vec::with_capacity(sample_count as usize);
    for index in 0..sample_count {
        let fraction = index as f64 / (sample_count - 1) as f64;
        let timestamp_secs = start_secs + (end_secs - start_secs) * fraction;
        let decoded = {
            let mut guard = decoder.lock().await;
            guard.decode_frame(timestamp_secs, width, height)?
        };
        let started = Instant::now();
        let raw_mask = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            segmenter.segment_rgba(decoded, width, height),
        )
        .await
        .map_err(|_| "Timed out during subject matte benchmark inference".to_string())??;
        let mask = post_processor.process(&raw_mask)?;
        latencies.push(started.elapsed().as_secs_f64() * 1000.0);
        edge_scores.push(mask_edge_consistency_score(&mask, width, height));
        if let Some(previous) = previous_mask.as_deref() {
            temporal_scores.push(mask_difference_score(previous, &mask));
        }
        previous_mask = Some(mask);
    }

    let measured_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "System clock is before UNIX epoch".to_string())?
        .as_millis() as u64;
    let temporal_stability_score = if temporal_scores.is_empty() {
        1.0
    } else {
        temporal_scores.iter().sum::<f64>() / temporal_scores.len() as f64
    };
    let edge_quality_score = edge_scores.iter().sum::<f64>() / edge_scores.len() as f64;
    let result = ClymatteBenchmarkResult {
        source_fingerprint: request.source_fingerprint,
        model_fingerprint: request.model_fingerprint,
        model: request.engine,
        measured_at,
        sample_count,
        temporal_stability_score,
        edge_quality_score,
        latency_p95_ms: benchmark_percentile(&mut latencies, 0.95),
    };
    let model_for_log: &'static str = match result.model.as_str() {
        "mediapipe" => "mediapipe",
        "modnet" => "modnet",
        _ => "unknown",
    };
    bake_dev_log_push_json(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "clymatte:benchmark-complete",
        serde_json::json!({
            "model": model_for_log,
            "sample_count": result.sample_count,
            "timing_scope": "native_adapter_inference_and_post_process",
            "ort_session": ort_session_snapshot(&result.model),
            "build_profile": build_profile_snapshot(),
            "latency_p95_ms": result.latency_p95_ms,
            "temporal_stability_score": result.temporal_stability_score,
            "edge_quality_score": result.edge_quality_score,
        }),
    );
    Ok(result)
}

/// Run the manifest-driven accuracy benchmark against the exact native model
/// implementations. This command never writes a project matte artifact.
#[tauri::command]
pub async fn clymatte_run_accuracy_benchmark(
    app: AppHandle,
    request: ClymatteAccuracyBenchmarkRequest,
) -> Result<ClymatteAccuracyBenchmarkReport, String> {
    let manifest_path =
        crate::commands::security::sanitize_and_validate_path(&request.manifest_path)?;
    let manifest_bytes = std::fs::read(&manifest_path)
        .map_err(|error| format!("Failed to read benchmark manifest: {error}"))?;
    let manifest: AccuracyManifest = serde_json::from_slice(&manifest_bytes)
        .map_err(|error| format!("Failed to parse benchmark manifest: {error}"))?;
    validate_accuracy_manifest(&manifest)?;

    let pipeline_started = Instant::now();
    let benchmark_cache_root = subject_matte_benchmark_cache_root(&app, &manifest.manifest_id)?;
    let mut stage_timings_ms = HashMap::new();
    let mut cache_hits = 0usize;
    let mut cache_misses = 0usize;
    let app_commit = manifest.app_commit.clone();
    let seed = manifest
        .manifest_id
        .bytes()
        .fold(2_166_136_261u32, |hash, byte| {
            (hash ^ u32::from(byte)).wrapping_mul(16_777_619)
        }) as u64;
    let evaluation_width = manifest.run_config.evaluation_width;
    let evaluation_height = manifest.run_config.evaluation_height;
    let edge_band_width = ((evaluation_width.min(evaluation_height) as f64)
        * manifest
            .decision_rule
            .edge_band_width_fraction_of_short_side)
        .ceil()
        .max(1.0) as usize;
    let evidence_dir = request
        .evidence_dir
        .as_deref()
        .map(crate::commands::security::sanitize_and_validate_path)
        .transpose()?;
    if let Some(path) = evidence_dir.as_ref() {
        std::fs::create_dir_all(path)
            .map_err(|error| format!("Failed to create benchmark evidence directory: {error}"))?;
    }
    let mut contact_sheet_paths = Vec::new();
    let mut text_behind_render_paths = Vec::new();
    let decoded_frames_dir = evidence_dir
        .clone()
        .unwrap_or_else(|| benchmark_cache_root.join("decoded-frames"))
        .join("decoded-frames");
    let mut decoded_frame_records = Vec::new();
    let mut model_pairwise_clip_results = Vec::new();
    let mut contiguous_flicker = Vec::new();
    let mut production_contiguous_flicker = Vec::new();
    let mut production_accumulators: HashMap<String, AccuracyAccumulator> = manifest
        .models
        .iter()
        .map(|model| (model.id.clone(), AccuracyAccumulator::new()))
        .collect();
    let production_enabled = request.production_round_trip.unwrap_or(false);
    let production_artifact_root = benchmark_cache_root.join("production-artifacts");
    if production_enabled {
        std::fs::create_dir_all(&production_artifact_root)
            .map_err(|error| format!("Failed to create production artifact cache: {error}"))?;
    }
    let mut production_artifact_frame_count = 0usize;
    let mut production_artifact_cache_hits = 0usize;
    let mut production_artifact_cache_misses = 0usize;
    let mut accumulators: HashMap<String, AccuracyAccumulator> = manifest
        .models
        .iter()
        .map(|model| (model.id.clone(), AccuracyAccumulator::new()))
        .collect();
    let mut frame_results = Vec::new();
    let mut decode_duration_ms = 0u64;
    let mut candidate_duration_ms = 0u64;
    let mut evidence_duration_ms = 0u64;
    let mut flicker_duration_ms = 0u64;

    for clip in &manifest.clips {
        let source_path = resolve_manifest_resource(&manifest_path, &clip.source.path);
        let source_path =
            crate::commands::security::sanitize_and_validate_path(&source_path.to_string_lossy())?;
        let source_hash = sha256_file(&source_path)?;
        if source_hash != clip.source_sha256 {
            return Err(format!(
                "Clip '{}' source hash does not match the manifest",
                clip.id
            ));
        }

        let decoder = tokio::time::timeout(
            std::time::Duration::from_secs(30),
            get_preview_decoder_for_stream(&source_path.to_string_lossy(), &clip.id),
        )
        .await
        .map_err(|_| format!("Timed out acquiring decoder for clip '{}'", clip.id))??;

        let mut decoded_frames = Vec::with_capacity(clip.frames.len());
        let mut decoded_frame_metadata = Vec::with_capacity(clip.frames.len());
        let mut reference_frames = Vec::with_capacity(clip.frames.len());
        let decode_started = Instant::now();
        for frame in &clip.frames {
            let frame_index = ((frame.timestamp_us as f64 / 1_000_000.0) * clip.fps).round() as u64;
            let (decoded, decoded_metadata) = if let Some(saved) = &frame.decoded_frame {
                let saved_path = resolve_manifest_resource(&manifest_path, &saved.path);
                let saved_path = crate::commands::security::sanitize_and_validate_path(
                    &saved_path.to_string_lossy(),
                )?;
                let saved_hash = sha256_file(&saved_path)?;
                if saved_hash != saved.sha256 {
                    return Err(format!(
                        "Clip '{}' saved decoded frame hash does not match the manifest",
                        clip.id
                    ));
                }
                let decoded = read_saved_benchmark_frame(
                    &saved_path,
                    evaluation_width,
                    evaluation_height,
                )?;
                (
                    decoded,
                    ClymatteAccuracyDecodedFrame {
                        clip_id: clip.id.clone(),
                        timestamp_us: frame.timestamp_us,
                        frame_index: saved.frame_index,
                        path: saved_path.to_string_lossy().into_owned(),
                        sha256: saved_hash,
                        width: evaluation_width,
                        height: evaluation_height,
                    },
                )
            } else {
                let cache_key = subject_matte_benchmark_cache_key(
                    "decode",
                    &clip.source_sha256,
                    frame.timestamp_us,
                    None,
                    "rgba8",
                    "native-decoder",
                    evaluation_width,
                    evaluation_height,
                );
                let cache_path = benchmark_cache_root.join(format!("{cache_key}.bin"));
                let decoded = if cache_path.exists() {
                    let cached = std::fs::read(&cache_path).map_err(|error| {
                        format!("Failed to read decoded benchmark frame '{}': {error}", cache_path.display())
                    })?;
                    if cached.len() == (evaluation_width * evaluation_height * 4) as usize {
                        cache_hits += 1;
                        cached
                    } else {
                        let _ = std::fs::remove_file(&cache_path);
                        cache_misses += 1;
                        let timestamp_secs = frame.timestamp_us as f64 / 1_000_000.0;
                        let (decoded, decoded_width, decoded_height) = {
                            let mut guard = decoder.lock().await;
                            guard.decode_frame_scaled(timestamp_secs, evaluation_width, evaluation_height)?
                        };
                        let decoded = normalize_benchmark_rgba(decoded, decoded_width, decoded_height, evaluation_width, evaluation_height)?;
                        let _ = read_or_write_subject_matte_cache(&cache_path, || Ok(decoded.clone()))?;
                        decoded
                    }
                } else {
                    cache_misses += 1;
                    let timestamp_secs = frame.timestamp_us as f64 / 1_000_000.0;
                    let (decoded, decoded_width, decoded_height) = {
                        let mut guard = decoder.lock().await;
                        guard.decode_frame_scaled(timestamp_secs, evaluation_width, evaluation_height)?
                    };
                    let decoded = normalize_benchmark_rgba(decoded, decoded_width, decoded_height, evaluation_width, evaluation_height)?;
                    let _ = read_or_write_subject_matte_cache(&cache_path, || Ok(decoded.clone()))?;
                    decoded
                };
                let decoded_path = decoded_frames_dir.join(format!(
                    "{}-{}-{}.png",
                    clip.id, frame_index, frame.timestamp_us
                ));
                if !decoded_path.exists() {
                    write_saved_benchmark_frame(
                        &decoded_path,
                        &decoded,
                        evaluation_width,
                        evaluation_height,
                    )?;
                }
                let decoded_hash = sha256_file(&decoded_path)?;
                (
                    decoded,
                    ClymatteAccuracyDecodedFrame {
                        clip_id: clip.id.clone(),
                        timestamp_us: frame.timestamp_us,
                        frame_index,
                        path: decoded_path.to_string_lossy().into_owned(),
                        sha256: decoded_hash,
                        width: evaluation_width,
                        height: evaluation_height,
                    },
                )
            };
            if decoded.len() != (evaluation_width * evaluation_height * 4) as usize {
                return Err(format!("Decoded benchmark frame has an invalid RGBA buffer for clip '{}'", clip.id));
            }
            let reference = if let Some(reference_metadata) = &frame.reference {
                let reference_path = resolve_manifest_resource(&manifest_path, &reference_metadata.path);
                let reference_hash = sha256_file(&reference_path)?;
                if reference_hash != reference_metadata.sha256 {
                    return Err(format!(
                        "Clip '{}' reference hash does not match the manifest",
                        clip.id
                    ));
                }
                let reference = alpha_from_png(
                    &reference_path,
                    reference_metadata.width,
                    reference_metadata.height,
                )?;
                resize_alpha(
                    &reference,
                    reference_metadata.width,
                    reference_metadata.height,
                    evaluation_width,
                    evaluation_height,
                )?
            } else {
                vec![0u8; (evaluation_width * evaluation_height) as usize]
            };
            if matches!(clip.reference_tier.as_str(), "keyed" | "hand-made")
                && clip.reference_status.as_deref() != Some("reference-limited")
            {
                validate_non_constant_reference(&reference, &clip.id, frame.timestamp_us)?;
            }
            decoded_frames.push(decoded);
            decoded_frame_records.push(decoded_metadata.clone());
            decoded_frame_metadata.push(decoded_metadata);
            reference_frames.push((frame.timestamp_us, reference));
        }
        decode_duration_ms += decode_started.elapsed().as_millis() as u64;

        let contiguous_frames = if matches!(clip.reference_tier.as_str(), "keyed" | "hand-made") {
            let started = Instant::now();
            let output_dir = evidence_dir
                .clone()
                .unwrap_or_else(|| benchmark_cache_root.clone())
                .join("contiguous-flicker");
            std::fs::create_dir_all(&output_dir)
                .map_err(|error| format!("Failed to create contiguous flicker directory: {error}"))?;
            let start_frame = clip
                .frames
                .first()
                .map(|frame| ((frame.timestamp_us as f64 / 1_000_000.0) * clip.fps).round() as u64)
                .unwrap_or(0);
            let mut frames = Vec::with_capacity(48);
            for offset in 0..48u64 {
                let frame_index = start_frame + offset;
                let timestamp_us = ((frame_index as f64 / clip.fps) * 1_000_000.0).round() as u64;
                if timestamp_us >= clip.duration_us { break; }
                let decoded = {
                    let mut guard = decoder.lock().await;
                    guard.decode_frame_scaled(
                        timestamp_us as f64 / 1_000_000.0,
                        evaluation_width,
                        evaluation_height,
                    )?
                };
                let decoded = normalize_benchmark_rgba(
                    decoded.0,
                    decoded.1,
                    decoded.2,
                    evaluation_width,
                    evaluation_height,
                )?;
                let path = output_dir.join(format!("{}-{}.png", clip.id, frame_index));
                if !path.exists() {
                    write_saved_benchmark_frame(&path, &decoded, evaluation_width, evaluation_height)?;
                }
                frames.push((timestamp_us, decoded, path.to_string_lossy().into_owned()));
            }
            flicker_duration_ms += started.elapsed().as_millis() as u64;
            frames
        } else {
            Vec::new()
        };

        let candidate_started = Instant::now();
        let mut model_candidate_frames: HashMap<String, Vec<Vec<u8>>> = HashMap::new();
        for model in &manifest.models {
            let model_path = benchmark_model_path(&app, &model.id)?;
            let actual_model_hash = sha256_file(&model_path)?;
            if actual_model_hash != model.checkpoint_sha256 {
                return Err(format!(
                    "Model '{}' checkpoint hash does not match the manifest",
                    model.id
                ));
            }
            let model_path = model_path
                .to_str()
                .ok_or_else(|| format!("Model '{}' path is not valid UTF-8", model.id))?;
            let segmenter = match model.id.as_str() {
                "mediapipe" => SelfieSegmenter::new(model_path).map(NativeSegmenter::MediaPipe),
                "modnet" => ModnetSegmenter::new(model_path).map(NativeSegmenter::Modnet),
                "birefnet" => BirefnetSegmenter::new(model_path).map(NativeSegmenter::Birefnet),
                "u2net" => U2netSegmenter::new(model_path).map(NativeSegmenter::U2net),
                _ => return Err(format!("Unsupported model '{}'", model.id)),
            }?;
            let mut post_processor = TemporalMattePostProcessor::new();
            let accumulator = accumulators
                .get_mut(&model.id)
                .ok_or_else(|| format!("Missing accumulator for model '{}'", model.id))?;
            accumulator.clip_ids.insert(clip.id.clone());
            let mut candidate_frames = Vec::with_capacity(decoded_frames.len());

            if let Some(first_frame) = decoded_frames.first() {
                for _ in 0..manifest.run_config.sample_warmup_frames {
                    let _ = tokio::time::timeout(
                        std::time::Duration::from_secs(10),
                        segmenter.segment_rgba(
                            first_frame.clone(),
                            evaluation_width,
                            evaluation_height,
                        ),
                    )
                    .await
                    .map_err(|_| format!("Timed out warming model '{}'", model.id))??;
                }
            }

            let mut previous_area_ratio = None;
            for (frame_index, decoded) in decoded_frames.iter().enumerate() {
                let timestamp_us = reference_frames[frame_index].0;
                let cache_key = subject_matte_benchmark_cache_key(
                    "candidate",
                    &format!(
                        "{}:{}",
                        clip.source_sha256, decoded_frame_metadata[frame_index].sha256
                    ),
                    timestamp_us,
                    Some(&model.checkpoint_sha256),
                    &model.id,
                    SUBJECT_MATTE_POST_PROCESS_VERSION,
                    evaluation_width,
                    evaluation_height,
                );
                let cache_path = benchmark_cache_root.join(format!("{cache_key}.bin"));
                let candidate = if cache_path.exists() {
                    let cached = std::fs::read(&cache_path).map_err(|error| {
                        format!("Failed to read candidate benchmark mask '{}': {error}", cache_path.display())
                    })?;
                    if cached.len() == (evaluation_width * evaluation_height) as usize {
                        cache_hits += 1;
                        post_processor.accept_cached(&cached)?;
                        cached
                    } else {
                        let _ = std::fs::remove_file(&cache_path);
                        cache_misses += 1;
                        let raw_candidate = tokio::time::timeout(
                            std::time::Duration::from_secs(10),
                            segmenter.segment_rgba(decoded.clone(), evaluation_width, evaluation_height),
                        )
                        .await
                        .map_err(|_| format!("Timed out running model '{}'", model.id))??;
                        let candidate = post_processor.process(&raw_candidate)?;
                        let _ = read_or_write_subject_matte_cache(&cache_path, || Ok(candidate.clone()))?;
                        candidate
                    }
                } else {
                    cache_misses += 1;
                    let raw_candidate = tokio::time::timeout(
                        std::time::Duration::from_secs(10),
                        segmenter.segment_rgba(decoded.clone(), evaluation_width, evaluation_height),
                    )
                    .await
                    .map_err(|_| format!("Timed out running model '{}'", model.id))??;
                    let candidate = post_processor.process(&raw_candidate)?;
                    let _ = read_or_write_subject_matte_cache(&cache_path, || Ok(candidate.clone()))?;
                    candidate
                };
                if candidate.len() != (evaluation_width * evaluation_height) as usize {
                    return Err(format!(
                        "Model '{}' returned an invalid alpha buffer",
                        model.id
                    ));
                }
                let (area_ratio, sanity_flags) = subject_matte_sanity_flags(
                    &candidate,
                    decoded,
                    evaluation_width,
                    evaluation_height,
                    previous_area_ratio,
                );
                previous_area_ratio = Some(area_ratio);
                let (timestamp_us, reference) = &reference_frames[frame_index];
                let authoritative = matches!(clip.reference_tier.as_str(), "keyed" | "hand-made")
                    && clip.reference_status.as_deref() != Some("reference-limited");
                let metrics = authoritative.then(|| {
                    let (false_foreground_fraction, false_background_fraction) =
                        accuracy_false_area(reference, &candidate);
                    (
                        accuracy_soft_iou(reference, &candidate),
                        accuracy_thresholded_iou(reference, &candidate),
                        accuracy_boundary_f_score(
                            reference,
                            &candidate,
                            evaluation_width as usize,
                            evaluation_height as usize,
                            manifest.decision_rule.boundary_tolerance_px,
                        ),
                        accuracy_edge_band_error(
                            reference,
                            &candidate,
                            evaluation_width as usize,
                            evaluation_height as usize,
                            edge_band_width,
                        ),
                        false_foreground_fraction,
                        false_background_fraction,
                    )
                });
                let result = ClymatteAccuracyFrameResult {
                    clip_id: clip.id.clone(),
                    split: clip.split.clone(),
                    reference_tier: clip.reference_tier.clone(),
                    categories: clip.categories.clone(),
                    model: model.id.clone(),
                    timestamp_us: *timestamp_us,
                    decoded_frame_index: decoded_frame_metadata[frame_index].frame_index,
                    decoded_frame_path: decoded_frame_metadata[frame_index].path.clone(),
                    decoded_frame_sha256: decoded_frame_metadata[frame_index].sha256.clone(),
                    soft_iou: metrics.as_ref().map(|value| value.0),
                    thresholded_iou: metrics.as_ref().map(|value| value.1),
                    boundary_f_score: metrics.as_ref().map(|value| value.2),
                    edge_band_alpha_error: metrics.as_ref().map(|value| value.3),
                    false_foreground_fraction: metrics.as_ref().map(|value| value.4),
                    false_background_fraction: metrics.as_ref().map(|value| value.5),
                    confident_foreground_area_fraction: area_ratio,
                    latency_ms: None,
                    sanity_flags,
                };
                accumulator.frame_count += 1;
                if let Some(value) = result.soft_iou { accumulator.soft_iou.push(value); }
                if let Some(value) = result.thresholded_iou { accumulator.thresholded_iou.push(value); }
                if let Some(value) = result.boundary_f_score { accumulator.boundary_f_score.push(value); }
                if let Some(value) = result.edge_band_alpha_error { accumulator.edge_band_alpha_error.push(value); }
                if let Some(value) = result.false_foreground_fraction { accumulator.false_foreground_fraction.push(value); }
                if let Some(value) = result.false_background_fraction { accumulator.false_background_fraction.push(value); }
                candidate_frames.push(candidate);
                frame_results.push(result);
            }
            if !contiguous_frames.is_empty() {
                let mut previous = None;
                let mut post_processor = TemporalMattePostProcessor::new();
                let mut flicker_values = Vec::with_capacity(contiguous_frames.len().saturating_sub(1));
                let mut text_edge_values = Vec::with_capacity(contiguous_frames.len().saturating_sub(1));
                let mut contiguous_candidate_frames = Vec::with_capacity(contiguous_frames.len());
                for (_, decoded, _) in &contiguous_frames {
                    let raw_candidate = tokio::time::timeout(
                        std::time::Duration::from_secs(10),
                        segmenter.segment_rgba(decoded.clone(), evaluation_width, evaluation_height),
                    )
                    .await
                    .map_err(|_| format!("Timed out running contiguous flicker model '{}'", model.id))??;
                    let candidate = post_processor.process(&raw_candidate)?;
                    if let Some(previous_mask) = previous.as_deref() {
                        flicker_values.push(1.0 - mask_difference_score(previous_mask, &candidate));
                        text_edge_values.push(text_edge_flicker(previous_mask, &candidate, evaluation_width, evaluation_height));
                    }
                    contiguous_candidate_frames.push(candidate.clone());
                    previous = Some(candidate);
                }
                contiguous_flicker.push(ClymatteAccuracyContiguousFlickerResult {
                    clip_id: clip.id.clone(),
                    split: clip.split.clone(),
                    reference_tier: clip.reference_tier.clone(),
                    model: model.id.clone(),
                    frame_count: contiguous_frames.len(),
                    saved_frame_paths: contiguous_frames.iter().map(|(_, _, path)| path.clone()).collect(),
                    median_flicker: median(&mut flicker_values),
                    median_text_edge_flicker: median(&mut text_edge_values),
                });
                if production_enabled {
                    let identity = benchmark_model_identity(model);
                    let signature = model_identity_signature(&identity)?;
                    let artifact_key = subject_matte_benchmark_cache_key(
                        "production-contiguous",
                        &clip.source_sha256,
                        contiguous_frames.first().map(|frame| frame.0).unwrap_or(0),
                        Some(&model.checkpoint_sha256),
                        &model.id,
                        SUBJECT_MATTE_POST_PROCESS_VERSION,
                        evaluation_width,
                        evaluation_height,
                    );
                    let artifact_path = configured_production_artifact(&manifest_path, clip, &model.id)?
                        .unwrap_or_else(|| production_artifact_root.join(format!("{artifact_key}.clymatte")));
                    let timestamps = contiguous_frames.iter().map(|frame| frame.0).collect::<Vec<_>>();
                    let masks = contiguous_candidate_frames;
                    let (decoded_masks, cache_hit) = production_round_trip_masks(
                        &artifact_path,
                        &timestamps,
                        &masks,
                        evaluation_width,
                        evaluation_height,
                        clip.fps,
                        signature,
                        parse_hash_32(Some(&clip.source_sha256)),
                    )?;
                    production_artifact_frame_count += decoded_masks.len();
                    if cache_hit { production_artifact_cache_hits += 1; } else { production_artifact_cache_misses += 1; }
                    let mut production_flicker = Vec::with_capacity(decoded_masks.len().saturating_sub(1));
                    let mut production_text_edge_flicker = Vec::with_capacity(decoded_masks.len().saturating_sub(1));
                    for pair in decoded_masks.windows(2) {
                        production_flicker.push(1.0 - mask_difference_score(&pair[0], &pair[1]));
                        production_text_edge_flicker.push(text_edge_flicker(
                            &pair[0], &pair[1], evaluation_width, evaluation_height,
                        ));
                    }
                    production_contiguous_flicker.push(ClymatteAccuracyContiguousFlickerResult {
                        clip_id: clip.id.clone(),
                        split: clip.split.clone(),
                        reference_tier: clip.reference_tier.clone(),
                        model: model.id.clone(),
                        frame_count: decoded_masks.len(),
                        saved_frame_paths: contiguous_frames.iter().map(|(_, _, path)| path.clone()).collect(),
                        median_flicker: median(&mut production_flicker),
                        median_text_edge_flicker: median(&mut production_text_edge_flicker),
                    });
                }
            }
            if let Some(evidence_dir) = evidence_dir.as_ref() {
                let evidence_started = Instant::now();
                let result_start = frame_results.len().saturating_sub(candidate_frames.len());
                let mut evidence_indices = (0..candidate_frames.len()).collect::<Vec<_>>();
                evidence_indices.sort_by(|left, right| {
                    let left_result = &frame_results[result_start + *left];
                    let right_result = &frame_results[result_start + *right];
                    let left_flagged = !left_result.sanity_flags.is_empty();
                    let right_flagged = !right_result.sanity_flags.is_empty();
                    right_flagged.cmp(&left_flagged).then_with(|| {
                        left_result
                            .soft_iou
                            .unwrap_or(f64::INFINITY)
                            .total_cmp(&right_result.soft_iou.unwrap_or(f64::INFINITY))
                    })
                });
                evidence_indices.truncate(
                    manifest
                        .run_config
                        .triage_worst_frames
                        .unwrap_or(candidate_frames.len()),
                );
                for frame_index in evidence_indices {
                    let candidate = &candidate_frames[frame_index];
                    let timestamp_us = reference_frames[frame_index].0;
                    let sheet_path =
                        evidence_dir.join(format!("{}-{}-{}.png", clip.id, model.id, timestamp_us));
                    write_accuracy_contact_sheet(
                        &sheet_path,
                        &decoded_frames[frame_index],
                        &reference_frames[frame_index].1,
                        candidate,
                        evaluation_width,
                        evaluation_height,
                    )?;
                    contact_sheet_paths.push(sheet_path.to_string_lossy().into_owned());
                    let render_path = evidence_dir.join(format!(
                        "{}-{}-{}-text-behind.svg",
                        clip.id, model.id, timestamp_us
                    ));
                    write_accuracy_text_behind_render(
                        &render_path,
                        &decoded_frames[frame_index],
                        candidate,
                        evaluation_width,
                        evaluation_height,
                    )?;
                    text_behind_render_paths.push(render_path.to_string_lossy().into_owned());
                }
                evidence_duration_ms += evidence_started.elapsed().as_millis() as u64;
            }
            if matches!(clip.reference_tier.as_str(), "keyed" | "hand-made")
                && clip.reference_status.as_deref() != Some("reference-limited")
            {
                for index in 1..candidate_frames.len() {
                    accumulator.temporal_flicker.push(accuracy_temporal_flicker(
                        &reference_frames[index - 1].1,
                        &reference_frames[index].1,
                        &candidate_frames[index - 1],
                        &candidate_frames[index],
                    ));
                }
            }
            model_candidate_frames.insert(model.id.clone(), candidate_frames);

            if production_enabled {
                let identity = benchmark_model_identity(model);
                let signature = model_identity_signature(&identity)?;
                let artifact_key = subject_matte_benchmark_cache_key(
                    "production-pinned",
                    &clip.source_sha256,
                    clip.frames.first().map(|frame| frame.timestamp_us).unwrap_or(0),
                    Some(&model.checkpoint_sha256),
                    &model.id,
                    SUBJECT_MATTE_POST_PROCESS_VERSION,
                    evaluation_width,
                    evaluation_height,
                );
                let artifact_path = configured_production_artifact(&manifest_path, clip, &model.id)?
                    .unwrap_or_else(|| production_artifact_root.join(format!("{artifact_key}.clymatte")));
                let timestamps = reference_frames.iter().map(|frame| frame.0).collect::<Vec<_>>();
                let (decoded_masks, cache_hit) = production_round_trip_masks(
                    &artifact_path,
                    &timestamps,
                    model_candidate_frames.get(&model.id).expect("candidate frames inserted"),
                    evaluation_width,
                    evaluation_height,
                    clip.fps,
                    signature,
                    parse_hash_32(Some(&clip.source_sha256)),
                )?;
                production_artifact_frame_count += decoded_masks.len();
                if cache_hit { production_artifact_cache_hits += 1; } else { production_artifact_cache_misses += 1; }
                if let Some(accumulator) = production_accumulators.get_mut(&model.id) {
                    accumulator.clip_ids.insert(clip.id.clone());
                    for (index, candidate) in decoded_masks.iter().enumerate() {
                        if clip.reference_status.as_deref() == Some("reference-limited")
                            || !matches!(clip.reference_tier.as_str(), "keyed" | "hand-made")
                        {
                            continue;
                        }
                        let reference = &reference_frames[index].1;
                        let (false_foreground, false_background) = accuracy_false_area(reference, candidate);
                        accumulator.frame_count += 1;
                        accumulator.soft_iou.push(accuracy_soft_iou(reference, candidate));
                        accumulator.thresholded_iou.push(accuracy_thresholded_iou(reference, candidate));
                        accumulator.boundary_f_score.push(accuracy_boundary_f_score(
                            reference, candidate, evaluation_width as usize, evaluation_height as usize,
                            manifest.decision_rule.boundary_tolerance_px,
                        ));
                        accumulator.edge_band_alpha_error.push(accuracy_edge_band_error(
                            reference, candidate, evaluation_width as usize, evaluation_height as usize,
                            edge_band_width,
                        ));
                        accumulator.false_foreground_fraction.push(false_foreground);
                        accumulator.false_background_fraction.push(false_background);
                    }
                    for (index, pair) in decoded_masks.windows(2).enumerate() {
                        accumulator.temporal_flicker.push(accuracy_temporal_flicker(
                            &reference_frames[index].1,
                            &reference_frames[index + 1].1,
                            &pair[0],
                            &pair[1],
                        ));
                    }
                }
            }
        }
        for left_index in 0..manifest.models.len() {
            for right_index in (left_index + 1)..manifest.models.len() {
                let left_model = &manifest.models[left_index];
                let right_model = &manifest.models[right_index];
                let Some(left_frames) = model_candidate_frames.get(&left_model.id) else { continue };
                let Some(right_frames) = model_candidate_frames.get(&right_model.id) else { continue };
                let frame_ious = left_frames
                    .iter()
                    .zip(right_frames)
                    .enumerate()
                    .map(|(index, (left, right))| ClymatteAccuracyModelPairFrameResult {
                        timestamp_us: clip.frames[index].timestamp_us,
                        iou: accuracy_soft_iou(left, right),
                    })
                    .collect::<Vec<_>>();
                let mut values = frame_ious.iter().map(|frame| frame.iou).collect::<Vec<_>>();
                model_pairwise_clip_results.push(ClymatteAccuracyModelPairClipResult {
                    clip_id: clip.id.clone(),
                    split: clip.split.clone(),
                    reference_tier: clip.reference_tier.clone(),
                    model_a: left_model.id.clone(),
                    model_b: right_model.id.clone(),
                    median_iou: median(&mut values),
                    frame_ious,
                });
            }
        }
        candidate_duration_ms += candidate_started.elapsed().as_millis() as u64;
    }

    let measured_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "System clock is before UNIX epoch".to_string())?
        .as_millis() as u64;
    let model_summaries = accumulators
        .into_iter()
        .map(|(model, accumulator)| accumulator.summary(model))
        .collect::<Vec<_>>();
    let production_model_summaries = if production_enabled {
        production_accumulators
            .into_iter()
            .map(|(model, accumulator)| accumulator.summary(model))
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    stage_timings_ms.insert("decode".to_string(), decode_duration_ms);
    stage_timings_ms.insert("candidates".to_string(), candidate_duration_ms);
    stage_timings_ms.insert("triage".to_string(), evidence_duration_ms);
    stage_timings_ms.insert("contiguousFlicker".to_string(), flicker_duration_ms);
    stage_timings_ms.insert("total".to_string(), pipeline_started.elapsed().as_millis() as u64);
    let report = ClymatteAccuracyBenchmarkReport {
        schema_version: 1,
        manifest_id: manifest.manifest_id,
        app_commit,
        measured_at,
        frame_results,
        model_summaries,
        production_model_summaries,
        decoded_frames: decoded_frame_records,
        model_pairwise_clip_results,
        contiguous_flicker,
        production_contiguous_flicker,
        production_artifact_frame_count,
        production_artifact_cache_hits,
        production_artifact_cache_misses,
        contact_sheet_paths,
        text_behind_render_paths,
        pipeline_version: SUBJECT_MATTE_PIPELINE_VERSION.to_string(),
        seed,
        stage_timings_ms,
        cache_hits,
        cache_misses,
        minimum_clips: manifest.run_config.minimum_clips.unwrap_or(5),
        inconclusive: manifest.clips.len() < manifest.run_config.minimum_clips.unwrap_or(5)
            || !manifest
                .clips
                .iter()
                .any(|clip| matches!(clip.reference_tier.as_str(), "keyed" | "hand-made")),
    };
    if let Some(report_path) = request.report_path {
        let report_path = crate::commands::security::sanitize_and_validate_path(&report_path)?;
        let temporary_path = report_path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(&report)
            .map_err(|error| format!("Failed to serialize benchmark report: {error}"))?;
        std::fs::write(&temporary_path, bytes)
            .map_err(|error| format!("Failed to write benchmark report: {error}"))?;
        std::fs::rename(&temporary_path, &report_path)
            .map_err(|error| format!("Failed to commit benchmark report: {error}"))?;
    }
    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "clymatte:accuracy-benchmark-complete",
        frame_count = report.frame_results.len(),
        model_count = report.model_summaries.len(),
    );
    Ok(report)
}

fn emit_bake_progress(
    app: &AppHandle,
    job_id: &str,
    clip_id: &str,
    progress: f32,
    elapsed_ms: u64,
    stage: impl Into<String>,
) {
    let stage = stage.into();
    let _ = app.emit(
        "clymatte-progress",
        ClymatteProgressPayload {
            job_id: job_id.to_string(),
            clip_id: clip_id.to_string(),
            progress,
            elapsed_ms,
            stage: stage.clone(),
            clip_hash: None,
            artifact_path: None,
            coverage: None,
        },
    );
    bake_dev_log_push_json(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "clymatte:bake-progress",
        serde_json::json!({
            "job_id": job_id,
            "clip_id": clip_id,
            "progress": progress,
            "elapsed_ms": elapsed_ms,
            "stage": stage,
        }),
    );
    if stage == "cancelled" {
        bake_dev_log_push_json(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Warn,
            "clymatte:bake-cancel",
            serde_json::json!({
                "job_id": job_id,
                "clip_id": clip_id,
                "elapsed_ms": elapsed_ms,
                "reason": "cancelled",
            }),
        );
    }
}

fn emit_bake_failure(
    app: &AppHandle,
    job_id: &str,
    clip_id: &str,
    started_at: Instant,
    stage: &str,
    error: &str,
) {
    log::error!("[ClymatteBake] {stage}: {error}");
    bake_dev_log_push_json(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Error,
        "clymatte:bake-fail",
        serde_json::json!({
            "job_id": job_id,
            "clip_id": clip_id,
            "elapsed_ms": started_at.elapsed().as_millis() as u64,
            "failure": sanitize_bake_reason(stage, error),
        }),
    );
    emit_bake_progress(
        app,
        job_id,
        clip_id,
        0.0,
        started_at.elapsed().as_millis() as u64,
        format!("error:{stage}"),
    );
}

fn emit_structured_decoder_failure(
    job_id: &str,
    clip_id: &str,
    started_at: Instant,
    frame_index: usize,
    requested_pts: i64,
    failure: Option<crate::filmstrip_engine::decoder::SequentialDecodeFailure>,
) {
    let mut payload = failure
        .and_then(|failure| serde_json::to_value(failure).ok())
        .unwrap_or_else(|| serde_json::json!({
            "kind": "decoder",
            "subkind": "unknown",
            "status_code": serde_json::Value::Null,
            "stage": "decode",
            "pts": requested_pts,
            "decoder": "unknown",
        }));
    if let Some(object) = payload.as_object_mut() {
        object.insert("frame_index".to_string(), serde_json::json!(frame_index));
        object.insert("requested_pts".to_string(), serde_json::json!(requested_pts));
    }
    bake_dev_log_push_json(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Error,
        "clymatte:bake-decoder-failure",
        serde_json::json!({
            "job_id": job_id,
            "clip_id": clip_id,
            "elapsed_ms": started_at.elapsed().as_millis() as u64,
            "failure": payload,
        }),
    );
}

fn emit_bake_complete(
    app: &AppHandle,
    job_id: &str,
    clip_id: &str,
    clip_hash: Option<String>,
    artifact_path: String,
    elapsed_ms: u64,
    coverage: ClymatteCoverageStats,
) {
    let _ = app.emit(
        "clymatte-progress",
        ClymatteProgressPayload {
            job_id: job_id.to_string(),
            clip_id: clip_id.to_string(),
            progress: 1.0,
            elapsed_ms,
            stage: "complete".to_string(),
            clip_hash,
            artifact_path: Some(artifact_path),
            coverage: Some(coverage),
        },
    );
}

/// Deliberately conservative cold-start estimate used only for user-facing
/// expectations. It is not a performance measurement and is replaced by the
/// actual bake duration in the completion event.
fn conservative_bake_estimate_ms(duration_secs: f64, engine: &str, width: u16, height: u16) -> u64 {
    let pixels_scale = (f64::from(width) * f64::from(height) / (512.0 * 288.0)).max(1.0);
    let realtime_factor = if engine == "modnet" { 12.0 } else { 4.0 } * pixels_scale.sqrt();
    (duration_secs.max(0.1) * 1_000.0 * realtime_factor)
        .max(5_000.0)
        .round() as u64
}

/// Write a batch of R8 frames directly into a single `.clymatte` binary container.
/// Automatically applies LZ4 compression and builds the fast binary index table.
#[tauri::command]
pub async fn clymatte_write_frames(
    app: AppHandle,
    request: ClymatteWriteRequest,
) -> Result<ClymatteStatus, String> {
    let started_at = Instant::now();
    let path = resolve_matte_path(&app, &request.clip_id, Some(&request.clip_hash))?;
    let model_sig = if let Some(identity) = request.model_identity.as_ref() {
        let signature = model_identity_signature(identity)?;
        if let Some(provided) = request.model_signature.as_deref() {
            if parse_hash_32(Some(provided)) != signature {
                return Err("Model signature does not match model identity".to_string());
            }
        }
        signature
    } else {
        parse_hash_32(request.model_signature.as_deref())
    };
    let clip_hash_bytes = parse_hash_32(Some(&request.clip_hash));

    let mut writer = ClymatteWriter::create(
        &path,
        request.width,
        request.height,
        request.fps_num,
        request.fps_den,
        model_sig,
        clip_hash_bytes,
        CODEC_LZ4,
    )
    .map_err(|e| format!("Failed to create .clymatte writer: {e}"))?;

    for frame in &request.frames {
        writer
            .append_frame(frame.timestamp_us, &frame.r8_data)
            .map_err(|e| format!("Failed to append frame at {}: {e}", frame.timestamp_us))?;
    }

    writer
        .finish()
        .map_err(|e| format!("Failed to finalize .clymatte file: {e}"))?;

    // Auto-register immediately so preview switches over seamlessly
    let reader = Arc::new(
        ClymatteReader::open(&path)
            .map_err(|e| format!("Failed to open newly created .clymatte file: {e}"))?,
    );
    let status = ClymatteStatus {
        exists: true,
        path: Some(path.to_string_lossy().into_owned()),
        frame_count: reader.header.frame_count,
        width: reader.header.width,
        height: reader.header.height,
        fps_num: reader.header.fps_num,
        fps_den: reader.header.fps_den,
        file_size_bytes: std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
    };

    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "clymatte:write-complete",
        frame_count = reader.header.frame_count as u64,
        file_size_bytes = status.file_size_bytes,
        duration_ms = started_at.elapsed().as_millis() as u64,
    );

    let prefetcher = Arc::new(MattePrefetcher::new(reader));
    if let Some(session_state) = app.try_state::<Arc<Mutex<NativePreviewSession>>>() {
        let mut session = session_state.lock().await;
        session.register_matte_prefetcher(request.clip_id.clone(), prefetcher);
    }

    Ok(status)
}

fn validate_bake_request_bounds(request: &ClymatteBakeRequest) -> Result<(), String> {
    if let Some(w) = request.width {
        if !(16..=4096).contains(&w) {
            return Err(format!("Invalid matte bake width {w}: expected 16..=4096"));
        }
    }
    if let Some(h) = request.height {
        if !(16..=4096).contains(&h) {
            return Err(format!("Invalid matte bake height {h}: expected 16..=4096"));
        }
    }
    if let Some(fps) = request.fps {
        if !fps.is_finite() || !(1.0..=240.0).contains(&fps) {
            return Err(format!("Invalid matte bake fps {fps}: expected finite 1.0..=240.0"));
        }
    }
    let start_secs = request.start_secs.unwrap_or(0.0);
    if !start_secs.is_finite() || start_secs < 0.0 {
        return Err(format!("Invalid matte bake start_secs {start_secs}"));
    }
    if let Some(end_secs) = request.end_secs {
        if !end_secs.is_finite() || end_secs <= start_secs || (end_secs - start_secs) > 14_400.0 {
            return Err(format!(
                "Invalid matte bake range ({start_secs}..{end_secs}): expected finite positive duration <= 14400s"
            ));
        }
    }
    Ok(())
}

/// Spawns a background task that iterates through the clip, decodes frames,
/// generates segmentation masks, and writes the `.clymatte` file while emitting progress events.
#[tauri::command]
pub async fn clymatte_bake_clip(
    app: AppHandle,
    request: ClymatteBakeRequest,
) -> Result<String, String> {
    validate_bake_request_bounds(&request)?;
    let clip_id = request.clip_id.clone();
    let job_id = request.job_id.clone();
    let cancel_token = CancellationToken::new();
    match ACTIVE_BAKE_TASKS.entry(clip_id.clone()) {
        dashmap::mapref::entry::Entry::Occupied(_) => {
            return Err(format!(
                "A matte bake is already active for clip '{clip_id}'"
            ));
        }
        dashmap::mapref::entry::Entry::Vacant(slot) => {
            slot.insert((request.job_id.clone(), cancel_token.clone()));
        }
    }

    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let _active_bake_cleanup = ActiveBakeCleanup::new(&request.clip_id, &request.job_id);
        let started_at = Instant::now();
        emit_bake_progress(
            &app_handle,
            &request.job_id,
            &request.clip_id,
            0.0,
            0,
            "preparing:path",
        );
        let target_path =
            resolve_matte_path(&app_handle, &request.clip_id, request.clip_hash.as_deref());
        let path = match target_path {
            Ok(p) => p,
            Err(e) => {
                emit_bake_failure(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    started_at,
                    "path",
                    &e.to_string(),
                );
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }
        };
        let partial_path = path.with_extension("clymatte.partial");
        let journal_path = resume_journal_path(&partial_path);

        let width = request.width.unwrap_or(512);
        let height = request.height.unwrap_or(288);
        let fps = request.fps.unwrap_or(30.0);
        let fps_num = (fps * 1000.0).round() as u32;
        let fps_den = 1000u32;
        let start_secs = request.start_secs.unwrap_or(0.0);
        let end_secs = request.end_secs.unwrap_or(start_secs + 10.0);
        let duration = (end_secs - start_secs).max(0.1);
        let total_frames = ((duration * fps).ceil() as usize).max(1);

        let engine = request
            .engine
            .clone()
            .unwrap_or_else(|| "mediapipe".to_string());
        if engine != "mediapipe" && engine != "modnet" {
            emit_bake_failure(
                &app_handle,
                &request.job_id,
                &request.clip_id,
                started_at,
                "engine",
                &format!("Subject matte engine '{engine}' is not installed or supported yet"),
            );
            remove_active_bake(&request.clip_id, &request.job_id);
            return;
        }

        let model_sig = match request.model_identity.as_ref() {
            Some(identity) => match model_identity_signature(identity) {
                Ok(signature) => {
                    if let Some(provided) = request.model_signature.as_deref() {
                        if parse_hash_32(Some(provided)) != signature {
                            emit_bake_failure(
                                &app_handle,
                                &request.job_id,
                                &request.clip_id,
                                started_at,
                                "model-identity",
                                "Model signature does not match model identity",
                            );
                            remove_active_bake(&request.clip_id, &request.job_id);
                            return;
                        }
                    }
                    signature
                }
                Err(error) => {
                    emit_bake_failure(
                        &app_handle,
                        &request.job_id,
                        &request.clip_id,
                        started_at,
                        "model-identity",
                        &error,
                    );
                    remove_active_bake(&request.clip_id, &request.job_id);
                    return;
                }
            },
            None => parse_hash_32(request.model_signature.as_deref()),
        };
        let app_data_dir = match app_handle.path().app_data_dir() {
            Ok(path) => path,
            Err(error) => {
                log::error!("[ClymatteBake] Failed to resolve model directory: {error}");
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }
        };
        let model_path = if engine == "mediapipe" {
            let model = MediaPipeModel::SelfieSegmenter;
            if model_exists(&app_data_dir, &model) {
                model_path(&app_data_dir, &model)
            } else {
                emit_bake_progress(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    0.0,
                    started_at.elapsed().as_millis() as u64,
                    "preparing:model",
                );
                match tokio::time::timeout(
                    std::time::Duration::from_secs(120),
                    download_model(&app_handle, &model),
                )
                .await
                {
                    Ok(Ok(path)) => path,
                    Ok(Err(error)) => {
                        emit_bake_failure(
                            &app_handle,
                            &request.job_id,
                            &request.clip_id,
                            started_at,
                            "model",
                            &error.to_string(),
                        );
                        remove_active_bake(&request.clip_id, &request.job_id);
                        return;
                    }
                    Err(_) => {
                        emit_bake_failure(
                            &app_handle,
                            &request.job_id,
                            &request.clip_id,
                            started_at,
                            "model-timeout",
                            "Timed out while downloading the segmentation model",
                        );
                        remove_active_bake(&request.clip_id, &request.job_id);
                        return;
                    }
                }
            }
        } else {
            let model = SubjectMatteModel::ModnetPhotographic;
            if subject_matte_model_exists(&app_data_dir, model) {
                subject_matte_model_path(&app_data_dir, model)
            } else {
                emit_bake_progress(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    0.0,
                    started_at.elapsed().as_millis() as u64,
                    "preparing:model:modnet",
                );
                match tokio::time::timeout(
                    std::time::Duration::from_secs(120),
                    download_subject_matte_model(&app_handle, model),
                )
                .await
                {
                    Ok(Ok(path)) => path,
                    Ok(Err(error)) => {
                        emit_bake_failure(
                            &app_handle,
                            &request.job_id,
                            &request.clip_id,
                            started_at,
                            "model-modnet",
                            &error.to_string(),
                        );
                        remove_active_bake(&request.clip_id, &request.job_id);
                        return;
                    }
                    Err(_) => {
                        emit_bake_failure(
                            &app_handle,
                            &request.job_id,
                            &request.clip_id,
                            started_at,
                            "model-modnet-timeout",
                            "Timed out while downloading the MODNet model",
                        );
                        remove_active_bake(&request.clip_id, &request.job_id);
                        return;
                    }
                }
            }
        };
        let model_path_string = match model_path.to_str() {
            Some(path) => path.to_string(),
            None => {
                emit_bake_failure(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    started_at,
                    "model-path",
                    "Subject matte model path is not valid UTF-8",
                );
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }
        };
        emit_bake_progress(
            &app_handle,
            &request.job_id,
            &request.clip_id,
            0.0,
            started_at.elapsed().as_millis() as u64,
            "preparing:segmenter",
        );
        let segmenter_result = match engine.as_str() {
            "mediapipe" => SelfieSegmenter::new(&model_path_string).map(NativeSegmenter::MediaPipe),
            "modnet" => ModnetSegmenter::new(&model_path_string).map(NativeSegmenter::Modnet),
            _ => Err("Unsupported subject matte engine".to_string()),
        };
        let segmenter = match segmenter_result {
            Ok(segmenter) => segmenter,
            Err(error) => {
                emit_bake_failure(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    started_at,
                    "model",
                    &error.to_string(),
                );
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }
        };
        let mut post_processor = TemporalMattePostProcessor::new();

        let project_generation = request.project_generation.unwrap_or(0);
        let (mut writer, resumed_state) = match create_or_resume_writer(
            &partial_path,
            &journal_path,
            &request.clip_id,
            request.clip_hash.as_deref().unwrap_or_default(),
            model_sig,
            &engine,
            width,
            height,
            fps_num,
            fps_den,
            start_secs,
            end_secs,
            project_generation,
        ) {
            Ok(w) => w,
            Err(e) => {
                emit_bake_failure(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    started_at,
                    "writer",
                    &e.to_string(),
                );
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }
        };
        let resume_frame_count = resumed_state.next_frame_index;
        let resume_data_file = resumed_state.data_path;
        let resume_index_file = resumed_state.index_path;
        if let Some(last_frame) = resumed_state.last_frame_r8.as_deref() {
            let _ = post_processor.accept_cached(last_frame);
        }

        let mut checkpoint_bytes_written = 0_u64;
        let mut checkpoint_count = 0_u64;
        let mut checkpoint_ms = 0_u64;
        let mut last_checkpoint_at = Instant::now();

        let mut coverage_non_empty_frames = resumed_state.coverage_non_empty_frames;
        let mut coverage_empty_frames = resumed_state.coverage_empty_frames;
        let mut coverage_sum = resumed_state.coverage_sum;
        let mut coverage_min = resumed_state.coverage_min;
        let mut coverage_max = resumed_state.coverage_max;
        let decoder_stream_id = format!("subject-matte-bake:{}:{}", request.clip_id, request.job_id);
        let _decoder_stream_release = DecoderStreamReleaseGuard {
            path: request.video_path.clone(),
            stream_id: decoder_stream_id.clone(),
        };
        let mut playback_wait_count = 0_u64;
        let mut playback_wait_ms = 0_u64;
        let mut stage_samples = BakeStageSamples::default();
        let mut decoder_seek_count = 0_u64;
        let mut decoder_frames_decoded = 0_u64;
        let mut decoder_hardware_downloads = 0_u64;
        let mut decoder_served_from: HashMap<String, u64> = HashMap::new();
        let mut decoder_seek_reasons: HashMap<String, u64> = HashMap::new();
        let sequential_reader_enabled = std::env::var("CLYPRA_SUBJECT_MATTE_SEQUENTIAL_READER")
            .map(|value| value != "0")
            .unwrap_or(true);
        let mut legacy_fallback_active = !sequential_reader_enabled;
        let mut sequential_fallback_used = false;
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "clymatte:bake-scheduling-start",
            inference_permits = SUBJECT_MATTE_BAKE_INFERENCE_PERMITS as u64,
            decoder_stream_isolated = true,
            playback_active = native_playback_is_active(&app_handle),
        );

        // Try to obtain a decoder lease for reading the clip frames
        let decoder_lease_started_at = Instant::now();
        let decoder_lease = match tokio::time::timeout(
            std::time::Duration::from_secs(30),
            get_preview_decoder_for_stream(&request.video_path, &decoder_stream_id),
        )
        .await
        {
            Ok(result) => result,
            Err(_) => Err("Timed out while acquiring the preview decoder".to_string()),
        };
        let decoder_lease_wait_ms = decoder_lease_started_at.elapsed().as_millis() as u64;
        if let Err(error) = &decoder_lease {
            emit_bake_failure(
                &app_handle,
                &request.job_id,
                &request.clip_id,
                started_at,
                "decoder",
                &error.to_string(),
            );
            remove_active_bake(&request.clip_id, &request.job_id);
            return;
        }

        // Matte baking is a forward scan, not preview timestamp lookup. Keep
        // the sequential reader behind a runtime switch; a single reader
        // failure may fall back to the legacy random-access path.
        if sequential_reader_enabled {
            if let Ok(decoder) = &decoder_lease {
                let mut guard = decoder.lock().await;
                if let Err(error) = guard.begin_sequential_reader(start_secs) {
                    emit_bake_failure(
                        &app_handle,
                        &request.job_id,
                        &request.clip_id,
                        started_at,
                        "decoder",
                        &error,
                    );
                    remove_active_bake(&request.clip_id, &request.job_id);
                    return;
                }
            }
        }

        let source_metadata = match &decoder_lease {
            Ok(decoder) => {
                let guard = decoder.lock().await;
                guard.metadata()
            }
            Err(_) => crate::filmstrip_engine::decoder::VideoStreamMetadata::default(),
        };
        let decoder_backend = match &decoder_lease {
            Ok(decoder) => {
                let guard = decoder.lock().await;
                if guard.is_hardware_accelerated() {
                    guard.hw_device_type().unwrap_or("hardware")
                } else {
                    "software"
                }
            }
            Err(_) => "unknown",
        };
        let source_fps = if source_metadata.nominal_frame_rate_den != 0 {
            source_metadata.nominal_frame_rate_num as f64
                / source_metadata.nominal_frame_rate_den as f64
        } else if source_metadata.average_frame_rate_den != 0 {
            source_metadata.average_frame_rate_num as f64
                / source_metadata.average_frame_rate_den as f64
        } else {
            fps
        };
        let source_info = serde_json::json!({
            "width": source_metadata.width.max(width.into()),
            "height": source_metadata.height.max(height.into()),
            "fps": source_fps,
            "codec": source_metadata.codec_name,
            "container": source_metadata.container_format,
            "pixel_format": source_metadata.pixel_format_code,
            "decoder": decoder_backend,
            "hardware_accelerated": source_metadata.is_hardware_accelerated,
            "output_format": "RGBA8",
            "color_conversion": "FFmpeg decoder scale_colorspace stage",
            "decode_access": "sequential-forward when within decoder window; seek otherwise",
            "decoder_lease_wait_ms": decoder_lease_wait_ms,
        });
        let quality = request
            .model_identity
            .as_ref()
            .map(|identity| identity.quality_profile.clone())
            .unwrap_or_else(|| "unspecified".to_string());
        bake_dev_log_push_json(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "clymatte:bake-start",
            serde_json::json!({
                "job_id": request.job_id.clone(),
                "clip_id": request.clip_id.clone(),
                "engine": engine.clone(),
                "checkpoint_sha256": request.model_identity.as_ref().map(|identity| identity.checkpoint_sha256.clone()),
                "runtime": request.model_identity.as_ref().map(|identity| identity.runtime.clone()),
                "preprocessing": request.model_identity.as_ref().map(|identity| identity.preprocessing.clone()),
                "post_process_version": request.model_identity.as_ref().map(|identity| identity.post_process_version.clone()),
                "quality": quality,
                "baked_range": { "start_secs": start_secs, "end_secs": end_secs },
                "needed_range": {
                    "start_secs": request.needed_start_secs.unwrap_or(start_secs),
                    "end_secs": request.needed_end_secs.unwrap_or(end_secs),
                },
                "ort_session": ort_session_snapshot(&engine),
                "source": source_info,
                "environment": runtime_environment_snapshot(),
                "build_profile": build_profile_snapshot(),
            }),
        );
        emit_bake_progress(
            &app_handle,
            &request.job_id,
            &request.clip_id,
            0.0,
            started_at.elapsed().as_millis() as u64,
            "preparing:decoder",
        );

        // The time before this point is fixed startup (model resolution,
        // segmenter construction, and decoder acquisition). Keep it separate
        // from steady-state processing for short benchmark clips.
        let inference_started_at = Instant::now();
        let frame_step_secs = 1.0 / fps;
        for frame_idx in resume_frame_count..total_frames {
            let frame_started_at = Instant::now();
            if cancel_token.is_cancelled() {
                log::info!(
                    "[ClymatteBake] Bake cancelled for clip '{}'",
                    request.clip_id
                );
                emit_bake_progress(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    0.0,
                    started_at.elapsed().as_millis() as u64,
                    "cancelled",
                );
                let _ = persist_resume_checkpoint(
                    &mut writer, &journal_path, &resume_data_file, &resume_index_file, &request, model_sig, &engine, width, height,
                    fps_num, fps_den, start_secs, end_secs, project_generation,
                    coverage_non_empty_frames, coverage_empty_frames, coverage_sum, coverage_min, coverage_max,
                );
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }

            let current_time_secs = start_secs + (frame_idx as f64) * frame_step_secs;
            let timestamp_us = (current_time_secs * 1_000_000.0).round() as u64;

            // Hold the single bake permit across decode and inference. Waiting
            // only before inference still lets a bake decoder compete with the
            // interactive preview while playback is active.
            let scheduler_wait_before_ms = playback_wait_ms;
            let inference_permit = match acquire_bake_inference_permit(
                &app_handle,
                &cancel_token,
                &mut playback_wait_count,
                &mut playback_wait_ms,
            )
            .await
            {
                Ok(permit) => permit,
                Err(_error) if cancel_token.is_cancelled() => {
                    emit_bake_progress(
                        &app_handle,
                        &request.job_id,
                        &request.clip_id,
                        0.0,
                        started_at.elapsed().as_millis() as u64,
                        "cancelled",
                    );
                    let _ = persist_resume_checkpoint(
                        &mut writer, &journal_path, &resume_data_file, &resume_index_file, &request, model_sig, &engine, width, height,
                        fps_num, fps_den, start_secs, end_secs, project_generation,
                        coverage_non_empty_frames, coverage_empty_frames, coverage_sum, coverage_min, coverage_max,
                    );
                    remove_active_bake(&request.clip_id, &request.job_id);
                    return;
                }
                Err(error) => {
                    emit_bake_failure(
                        &app_handle,
                        &request.job_id,
                        &request.clip_id,
                        started_at,
                        "scheduler",
                        &format!("frame {frame_idx}: {error}"),
                    );
                    drop(writer);
                    remove_active_bake(&request.clip_id, &request.job_id);
                    return;
                }
            };
            stage_samples
                .scheduler_wait_ms
                .push(playback_wait_ms.saturating_sub(scheduler_wait_before_ms));

            let decode_started_at = Instant::now();
            let (decoded_rgba, decoder_substages) = match &decoder_lease {
                Ok(decoder) => {
                    let mut guard = decoder.lock().await;
                    let decode_result = if legacy_fallback_active {
                        guard
                            .decode_frame(current_time_secs, width as u32, height as u32)
                            .map(|rgba| Some((rgba, width as u32, height as u32)))
                    } else {
                        let mut result = guard.next_frame_at_or_after(
                            current_time_secs,
                            width as u32,
                            height as u32,
                        );
                        let should_fallback = !sequential_fallback_used
                            && (result.is_err()
                                || result
                                    .as_ref()
                                    .ok()
                                    .is_some_and(|frame| frame.is_none()));
                        if should_fallback {
                            let failure = guard.take_sequential_failure();
                            emit_structured_decoder_failure(
                                &request.job_id,
                                &request.clip_id,
                                started_at,
                                frame_idx,
                                (current_time_secs * fps) as i64,
                                failure,
                            );
                            bake_dev_log_push_json(
                                crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                                crate::diagnostics::dev_log_categories::DevLogLevel::Warn,
                                "clymatte:bake-sequential-fallback",
                                serde_json::json!({
                                    "job_id": request.job_id,
                                    "clip_id": request.clip_id,
                                    "frame_index": frame_idx,
                                    "reason": "sequential_decode_failed",
                                }),
                            );
                            guard.reset_sequential_reader_for_legacy_fallback();
                            legacy_fallback_active = true;
                            sequential_fallback_used = true;
                            bake_dev_log_push_json(
                                crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
                                crate::diagnostics::dev_log_categories::DevLogLevel::Error,
                                "clymatte:bake-legacy-fallback-active",
                                serde_json::json!({
                                    "job_id": request.job_id,
                                    "clip_id": request.clip_id,
                                    "frame_index": frame_idx,
                                    "timestamp_secs": current_time_secs,
                                    "note": "legacy decode_frame fallback engaged; sequential reader must succeed for canonical parity",
                                }),
                            );
                            result = guard
                                .decode_frame(current_time_secs, width as u32, height as u32)
                                .map(|rgba| Some((rgba, width as u32, height as u32)));
                        }
                        result
                    };
                    match decode_result {
                        Ok(Some(decoded)) => {
                            let decode_elapsed_ms = decode_started_at.elapsed().as_millis() as u64;
                            let demux_ms = u64::from(guard.last_demux_us()) / 1_000;
                            let (
                                seek_count,
                                _seek_time_us,
                                frames_decoded,
                                hardware_download_us,
                                scale_colorspace_us,
                                hardware_frames_downloaded,
                                served_from,
                                _hw_device,
                            ) = guard.last_decode_activity();
                            let readback_ms = hardware_download_us.unwrap_or(0) / 1_000;
                            let convert_ms = scale_colorspace_us / 1_000;
                            let decoder_core_ms = decode_elapsed_ms
                                .saturating_sub(demux_ms.saturating_add(readback_ms).saturating_add(convert_ms));
                            decoder_seek_count = decoder_seek_count.saturating_add(seek_count as u64);
                            if seek_count > 0 {
                                *decoder_seek_reasons
                                    .entry(guard.last_scaled_seek_reason().to_string())
                                    .or_default() += u64::from(seek_count);
                            }
                            decoder_frames_decoded = decoder_frames_decoded.saturating_add(frames_decoded as u64);
                            decoder_hardware_downloads = decoder_hardware_downloads
                                .saturating_add(hardware_frames_downloaded as u64);
                            *decoder_served_from
                                .entry(format!("{served_from:?}"))
                                .or_default() += 1;
                            (decoded.0, (demux_ms, decoder_core_ms, readback_ms, convert_ms))
                        }
                        Ok(None) => {
                            emit_structured_decoder_failure(
                                &request.job_id,
                                &request.clip_id,
                                started_at,
                                frame_idx,
                                (current_time_secs * fps) as i64,
                                guard.take_sequential_failure(),
                            );
                            emit_bake_failure(
                                &app_handle,
                                &request.job_id,
                                &request.clip_id,
                                started_at,
                                "decode",
                                &format!("frame {frame_idx}: sequential reader reached EOF"),
                            );
                            drop(writer);
                            remove_active_bake(&request.clip_id, &request.job_id);
                            return;
                        }
                        Err(error) => {
                            emit_structured_decoder_failure(
                                &request.job_id,
                                &request.clip_id,
                                started_at,
                                frame_idx,
                                (current_time_secs * fps) as i64,
                                guard.take_sequential_failure(),
                            );
                            emit_bake_failure(
                                &app_handle,
                                &request.job_id,
                                &request.clip_id,
                                started_at,
                                "decode",
                                &format!("frame {frame_idx}: {error}"),
                            );
                            drop(writer);
                            remove_active_bake(&request.clip_id, &request.job_id);
                            return;
                        }
                    }
                }
                Err(error) => {
                    emit_bake_failure(
                        &app_handle,
                        &request.job_id,
                        &request.clip_id,
                        started_at,
                        "decoder",
                        &error.to_string(),
                    );
                    drop(writer);
                    remove_active_bake(&request.clip_id, &request.job_id);
                    return;
                }
            };
            stage_samples.decode_ms.push(decode_started_at.elapsed().as_millis() as u64);
            stage_samples.decode_demux_ms.push(decoder_substages.0);
            stage_samples.decode_core_ms.push(decoder_substages.1);
            stage_samples.decode_readback_ms.push(decoder_substages.2);
            stage_samples.decode_convert_ms.push(decoder_substages.3);

            let (raw_r8_mask, scale_convert_ms, inference_ms) = match tokio::time::timeout(
                std::time::Duration::from_secs(10),
                segmenter.segment_rgba_timed(decoded_rgba, width as u32, height as u32),
            )
            .await
            {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => {
                    emit_bake_failure(
                        &app_handle,
                        &request.job_id,
                        &request.clip_id,
                        started_at,
                        "segment",
                        &format!("frame {frame_idx}: {error}"),
                    );
                    drop(writer);
                    remove_active_bake(&request.clip_id, &request.job_id);
                    return;
                }
                Err(error) => {
                    emit_bake_failure(
                        &app_handle,
                        &request.job_id,
                        &request.clip_id,
                        started_at,
                        "segment-timeout",
                        &format!("frame {frame_idx}: {error}"),
                    );
                    drop(writer);
                    remove_active_bake(&request.clip_id, &request.job_id);
                    return;
                }
            };
            stage_samples.scale_convert_ms.push(scale_convert_ms);
            stage_samples.inference_ms.push(inference_ms);
            drop(inference_permit);
            let post_started_at = Instant::now();
            let r8_mask = match post_processor.process(&raw_r8_mask) {
                Ok(mask) => mask,
                Err(error) => {
                    emit_bake_failure(
                        &app_handle,
                        &request.job_id,
                        &request.clip_id,
                        started_at,
                        "post-process",
                        &format!("frame {frame_idx}: {error}"),
                    );
                    drop(writer);
                    remove_active_bake(&request.clip_id, &request.job_id);
                    return;
                }
            };
            stage_samples.post_process_ms.push(post_started_at.elapsed().as_millis() as u64);

            let foreground_pixels = r8_mask
                .iter()
                .filter(|alpha| **alpha >= SUBJECT_MATTE_CONFIDENT_ALPHA_THRESHOLD)
                .count();
            let pixel_count = (width as usize).saturating_mul(height as usize).max(1);
            let foreground_ratio = foreground_pixels as f64 / pixel_count as f64;
            if foreground_ratio_is_non_empty(foreground_ratio) {
                coverage_non_empty_frames = coverage_non_empty_frames.saturating_add(1);
            } else {
                coverage_empty_frames = coverage_empty_frames.saturating_add(1);
            }
            coverage_sum += foreground_ratio;
            coverage_min = coverage_min.min(foreground_ratio);
            coverage_max = coverage_max.max(foreground_ratio);

            let write_started_at = Instant::now();
            if let Err(e) = writer.append_frame(timestamp_us, &r8_mask) {
                emit_bake_failure(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    started_at,
                    "write",
                    &e.to_string(),
                );
                drop(writer);
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }
            let should_checkpoint =
                last_checkpoint_at.elapsed() >= SUBJECT_MATTE_CHECKPOINT_INTERVAL
                    || frame_idx + 1 == total_frames;
            if should_checkpoint {
                let ckpt_started_at = Instant::now();
                match persist_resume_checkpoint(
                    &mut writer, &journal_path, &resume_data_file, &resume_index_file, &request, model_sig, &engine, width, height,
                    fps_num, fps_den, start_secs, end_secs, project_generation,
                    coverage_non_empty_frames, coverage_empty_frames, coverage_sum, coverage_min, coverage_max,
                ) {
                    Ok(bytes) => {
                        last_checkpoint_at = Instant::now();
                        checkpoint_bytes_written = checkpoint_bytes_written.saturating_add(bytes);
                        checkpoint_count = checkpoint_count.saturating_add(1);
                        checkpoint_ms = checkpoint_ms.saturating_add(ckpt_started_at.elapsed().as_millis() as u64);
                    }
                    Err(error) => {
                        emit_bake_failure(
                            &app_handle,
                            &request.job_id,
                            &request.clip_id,
                            started_at,
                            "checkpoint",
                            &error,
                        );
                        remove_active_bake(&request.clip_id, &request.job_id);
                        return;
                    }
                }
            }
            stage_samples.write_ms.push(write_started_at.elapsed().as_millis() as u64);

            let frame_wall_ms = frame_started_at.elapsed().as_millis() as u64;
            let known_frame_ms = stage_samples.scheduler_wait_ms.last().copied().unwrap_or(0)
                + stage_samples.decode_ms.last().copied().unwrap_or(0)
                + stage_samples.scale_convert_ms.last().copied().unwrap_or(0)
                + stage_samples.inference_ms.last().copied().unwrap_or(0)
                + stage_samples.post_process_ms.last().copied().unwrap_or(0)
                + stage_samples.write_ms.last().copied().unwrap_or(0);
            stage_samples
                .orchestration_ms
                .push(frame_wall_ms.saturating_sub(known_frame_ms));

            let progress = (frame_idx + 1) as f32 / total_frames as f32;
            let elapsed_ms = started_at.elapsed().as_millis() as u64;

            emit_bake_progress(
                &app_handle,
                &request.job_id,
                &request.clip_id,
                progress,
                elapsed_ms,
                "segmenting",
            );

            // Yield cooperatively to keep render loop unaffected
            tokio::task::yield_now().await;
        }

        emit_bake_progress(
            &app_handle,
            &request.job_id,
            &request.clip_id,
            1.0,
            started_at.elapsed().as_millis() as u64,
            "finalizing",
        );
        let finish_started_at = Instant::now();
        if let Err(e) = writer.finish() {
            emit_bake_failure(
                &app_handle,
                &request.job_id,
                &request.clip_id,
                started_at,
                "finalize",
                &e.to_string(),
            );
            remove_active_bake(&request.clip_id, &request.job_id);
            return;
        }
        stage_samples.write_ms.push(finish_started_at.elapsed().as_millis() as u64);

        if let Err(first_error) = std::fs::rename(&partial_path, &path) {
            // Windows does not replace an existing destination with rename.
            // The artifact is a rebuildable cache, so retry after removing only
            // the old validated matte rather than failing the bake silently.
            let promoted = if path.exists() {
                std::fs::remove_file(&path).and_then(|_| std::fs::rename(&partial_path, &path))
            } else {
                Err(first_error)
            };
            if let Err(error) = promoted {
                emit_bake_failure(
                    &app_handle,
                    &request.job_id,
                    &request.clip_id,
                    started_at,
                    "promote",
                    &error.to_string(),
                );
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }
        }
        let _ = std::fs::remove_file(&journal_path);
        let _ = std::fs::remove_file(&resume_index_file);

        let coverage = ClymatteCoverageStats {
            frame_count: total_frames as u32,
            non_empty_frame_count: coverage_non_empty_frames,
            empty_frame_count: coverage_empty_frames,
            min_foreground_ratio: coverage_min,
            max_foreground_ratio: coverage_max,
            mean_foreground_ratio: coverage_sum / (total_frames.max(1) as f64),
            no_person_found: coverage_reports_no_person(
                coverage_non_empty_frames,
                total_frames as u32,
            ),
        };

        // Auto-register newly baked file
        if let Ok(reader) = ClymatteReader::open(&path) {
            let prefetcher = Arc::new(MattePrefetcher::new(Arc::new(reader)));
            if let Some(session_state) = app_handle.try_state::<Arc<Mutex<NativePreviewSession>>>()
            {
                let mut session = session_state.lock().await;
                session.register_matte_prefetcher(request.clip_id.clone(), prefetcher);
            }
        }

        let artifact_validated = ClymatteReader::open(&path)
            .map(|reader| reader.header.frame_count as usize == total_frames)
            .unwrap_or(false);
        let elapsed_ms = started_at.elapsed().as_millis() as u64;
        emit_bake_complete(
            &app_handle,
            &request.job_id,
            &request.clip_id,
            request.clip_hash.clone(),
            path.to_string_lossy().into_owned(),
            elapsed_ms,
            coverage.clone(),
        );

        log::info!(
            "[ClymatteBake] Successfully baked {} frames in {:.2}s into {:?}",
            total_frames,
            started_at.elapsed().as_secs_f32(),
            path
        );
        let elapsed_ms = started_at.elapsed().as_millis() as u64;
        let fixed_startup_ms = inference_started_at
            .duration_since(started_at)
            .as_millis() as u64;
        let processing_fps = if elapsed_ms > 0 {
            total_frames as f64 / (elapsed_ms as f64 / 1_000.0)
        } else {
            0.0
        };
        let estimated_ms = conservative_bake_estimate_ms(duration, &engine, width, height);
        bake_dev_log_push_json(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "clymatte:bake-complete",
            serde_json::json!({
                "engine": engine.clone(),
                "engine_modnet": engine == "modnet",
                "resolution_width": width,
                "resolution_height": height,
                "video_duration_secs": duration,
                "baked_range": { "start_secs": start_secs, "end_secs": end_secs },
                "needed_range": {
                    "start_secs": request.needed_start_secs.unwrap_or(start_secs),
                    "end_secs": request.needed_end_secs.unwrap_or(end_secs),
                },
                "frame_count": total_frames,
                "resume_from_frame": resume_frame_count,
                "checkpoint": {
                    "mode": "append_only_watermark",
                    "count": checkpoint_count,
                    "metadata_bytes_written": checkpoint_bytes_written,
                    "data_bytes_copied": 0,
                    "total_ms": checkpoint_ms,
                    "artifact_bytes": std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
                },
                "artifact_validated": artifact_validated,
                "actual_ms": elapsed_ms,
                "estimated_ms": estimated_ms,
                "estimate_kind": "conservative_cold_start",
                "duration_ms": elapsed_ms,
                "fixed_startup_ms": fixed_startup_ms,
                "processing_fps": processing_fps,
                "real_time_factor": if elapsed_ms == 0 { 0.0 } else { duration / (elapsed_ms as f64 / 1_000.0) },
                "performance_validity": if cfg!(debug_assertions) { "not valid for performance" } else { "release-build" },
                "build_profile": build_profile_snapshot(),
                "source": source_info.clone(),
                "decoder_telemetry": {
                    "backend": decoder_backend,
                    "seek_count": decoder_seek_count,
                    "seek_reasons": decoder_seek_reasons,
                    "frames_decoded": decoder_frames_decoded,
                    "hardware_frame_downloads": decoder_hardware_downloads,
                    "served_from": decoder_served_from,
                    "sequential_or_seek": if decoder_seek_count == 0 { "sequential" } else { "mixed_or_seek" },
                    "reader_mode": if !sequential_reader_enabled {
                        "legacy_random_access"
                    } else if sequential_fallback_used {
                        "sequential_then_legacy_fallback"
                    } else {
                        "sequential"
                    },
                    "sequential_reader_enabled": sequential_reader_enabled,
                    "legacy_fallback_used": sequential_fallback_used,
                    "fallback_reason": if sequential_fallback_used { Some("sequential_decode_failed") } else { None::<&str> },
                    "backward_seek_samples": match &decoder_lease {
                        Ok(decoder) => decoder.lock().await.backward_seek_samples().into_iter().map(|(requested_pts, cursor_pts, delta_pts)| {
                            serde_json::json!({ "requested_pts": requested_pts, "cursor_pts": cursor_pts, "delta_pts": delta_pts })
                        }).collect::<Vec<_>>(),
                        Err(_) => Vec::new(),
                    },
                },
                "qos": {
                    "bake_task": "tokio async task default QoS",
                    "decoder": "tokio async task default QoS",
                    "inference": "tokio spawn_blocking default QoS",
                    "scheduler_priority_lowered": false,
                    "inference_permits": SUBJECT_MATTE_BAKE_INFERENCE_PERMITS,
                    "decode_inference_overlap": false,
                    "contention_model": "decoder and inference are serialized by the bake permit; playback may delay admission",
                },
                "bottleneck_verdict": bottleneck_verdict(&stage_samples, playback_wait_ms),
                "stage_accounting": stage_accounting(&stage_samples, playback_wait_ms, fixed_startup_ms, elapsed_ms),
                "stage_timings": {
                    "startup": stage_summary(&[fixed_startup_ms], fixed_startup_ms, 1, elapsed_ms, false),
                    "decode": stage_summary(&stage_samples.decode_ms, 0, total_frames as u64, elapsed_ms, false),
                    "decode_substages": {
                        "demux": stage_summary(&stage_samples.decode_demux_ms, 0, total_frames as u64, elapsed_ms, false),
                        "decoder_core": stage_summary(&stage_samples.decode_core_ms, 0, total_frames as u64, elapsed_ms, false),
                        "readback": stage_summary(&stage_samples.decode_readback_ms, 0, total_frames as u64, elapsed_ms, false),
                        "convert": stage_summary(&stage_samples.decode_convert_ms, 0, total_frames as u64, elapsed_ms, false),
                    },
                    "scale_convert": stage_summary(&stage_samples.scale_convert_ms, 0, total_frames as u64, elapsed_ms, false),
                    "inference": stage_summary(&stage_samples.inference_ms, 0, total_frames as u64, elapsed_ms, false),
                    "post_process": stage_summary(&stage_samples.post_process_ms, 0, total_frames as u64, elapsed_ms, false),
                    "write_encode": stage_summary(&stage_samples.write_ms, 0, total_frames as u64, elapsed_ms, false),
                    "scheduler_playback_wait": stage_summary(&stage_samples.scheduler_wait_ms, playback_wait_ms, total_frames as u64, elapsed_ms, true),
                    "orchestration": stage_summary(&stage_samples.orchestration_ms, 0, total_frames as u64, elapsed_ms, false),
                },
                "job_id": request.job_id.clone(),
                "clip_id": request.clip_id.clone(),
                "no_person_found": coverage.no_person_found,
            }),
        );
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "clymatte:bake-scheduling-complete",
            playback_wait_count = playback_wait_count,
            playback_wait_ms = playback_wait_ms,
            inference_permits = SUBJECT_MATTE_BAKE_INFERENCE_PERMITS as u64,
            decoder_stream_isolated = true,
        );

        remove_active_bake(&request.clip_id, &request.job_id);
    });

    Ok(job_id)
}

/// Debug/performance-only wrapper that waits for the production bake task to
/// commit its artifact. The editor command intentionally remains fire-and-
/// forget; this wrapper exists so a timing harness cannot confuse scheduling
/// latency with complete production-bake time.
#[cfg(any(debug_assertions, feature = "perf-driver"))]
pub async fn clymatte_bake_clip_and_wait(
    app: AppHandle,
    request: ClymatteBakeRequest,
) -> Result<serde_json::Value, String> {
    let clip_id = request.clip_id.clone();
    let job_id = clymatte_bake_clip(app.clone(), request.clone()).await?;
    let started = Instant::now();
    let timeout = std::time::Duration::from_secs(30 * 60);
    while ACTIVE_BAKE_TASKS
        .get(&clip_id)
        .is_some_and(|entry| entry.value().0 == job_id)
    {
        if started.elapsed() >= timeout {
            return Err(format!("Timed out waiting for production bake '{job_id}'"));
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    let path = resolve_matte_path(&app, &clip_id, request.clip_hash.as_deref())
        .map_err(|error| error.to_string())?;
    if !path.exists() {
        return Err(format!("Production bake '{job_id}' completed without an artifact"));
    }
    Ok(serde_json::json!({
        "jobId": job_id,
        "durationMs": started.elapsed().as_millis() as u64,
        "artifactPath": path.to_string_lossy(),
        "completed": true,
    }))
}

/// Cancel an ongoing background clip bake.
#[tauri::command]
pub async fn clymatte_cancel_bake(clip_id: String) -> Result<bool, String> {
    if let Some(entry) = ACTIVE_BAKE_TASKS.get(&clip_id) {
        let token = entry.value().1.clone();
        token.cancel();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[cfg(test)]
mod benchmark_tests {
    use tokio_util::sync::CancellationToken;
    use crate::ai::modnet_segmenter::ModnetSegmenter;
    use crate::ai::selfie_segmenter::SelfieSegmenter;
    use super::{
        accuracy_boundary_f_score, accuracy_false_area, accuracy_soft_iou,
        accuracy_temporal_flicker, accuracy_thresholded_iou, benchmark_percentile,
        mask_difference_score, mask_edge_consistency_score,
        subject_matte_sanity_flags, alpha_from_png, production_round_trip_masks,
        stage_accounting, BakeStageSamples,
        validate_non_constant_reference, NativeSegmenter,
        coverage_reports_no_person, foreground_ratio_is_non_empty,
        SUBJECT_MATTE_CONFIDENT_ALPHA_THRESHOLD,
        ACTIVE_BAKE_TASKS, ActiveBakeCleanup,
        SUBJECT_MATTE_EMPTY_FRAME_FOREGROUND_RATIO_THRESHOLD,
        SUBJECT_MATTE_EMPTY_FRAME_NO_PERSON_THRESHOLD,
        create_or_resume_writer, persist_resume_checkpoint, resume_journal_path,
        validate_bake_request_bounds,
    };
    use crate::commands::native_clymatte::types::ClymatteBakeRequest;
    use crate::clymatte::ClymatteReader;

    fn resume_fixture() -> (std::path::PathBuf, ClymatteBakeRequest, [u8; 32], String) {
        let directory = std::env::temp_dir().join(format!("clypra-resume-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let clip_hash = "22".repeat(32);
        let request = ClymatteBakeRequest {
            job_id: "resume-test".into(),
            clip_id: "resume-clip".into(),
            video_path: "private-test-fixture".into(),
            engine: Some("modnet".into()),
            clip_hash: Some(clip_hash.clone()),
            model_signature: None,
            model_identity: None,
            needed_start_secs: Some(0.0),
            needed_end_secs: Some(2.0),
            start_secs: Some(0.0),
            end_secs: Some(2.0),
            fps: Some(30.0),
            width: Some(4),
            height: Some(4),
            project_generation: Some(7),
        };
        (directory, request, [0x11; 32], clip_hash)
    }

    #[test]
    fn resumable_checkpoint_survives_cancel_and_process_termination() {
        let (directory, request, signature, clip_hash) = resume_fixture();
        let partial = directory.join("matte.clymatte.partial");
        let journal = resume_journal_path(&partial);
        let (mut writer, resumed) = create_or_resume_writer(&partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 7).unwrap();
        assert_eq!(resumed.next_frame_index, 0);
        writer.append_frame(0, &[255; 16]).unwrap();
        let meta_bytes = persist_resume_checkpoint(
            &mut writer, &journal, &resumed.data_path, &resumed.index_path, &request, signature,
            "modnet", 4, 4, 30, 1, 0.0, 2.0, 7, 1, 0, 1.0, 1.0, 1.0,
        ).unwrap();
        assert!(meta_bytes > 0);
        assert!(resumed.data_path.exists());
        assert!(resumed.index_path.exists());
        // Simulate torn bytes appended past the committed watermark before SIGKILL.
        let mut torn = std::fs::OpenOptions::new().append(true).open(&resumed.data_path).unwrap();
        std::io::Write::write_all(&mut torn, &[0xDE, 0xAD, 0xBE, 0xEF, 0x42]).unwrap();
        drop(torn);
        drop(writer);
        let (mut resumed_writer, resumed_after) = create_or_resume_writer(&partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 7).unwrap();
        assert_eq!(resumed_after.next_frame_index, 1);
        assert_eq!(resumed_after.last_frame_r8.as_deref(), Some(&[255; 16][..]));
        assert_eq!(resumed_after.coverage_non_empty_frames, 1);
        assert_eq!(resumed_after.coverage_sum, 1.0);
        resumed_writer.append_frame(33_333, &[128; 16]).unwrap();
        resumed_writer.finish().unwrap();
        let reader = ClymatteReader::open(&partial).unwrap();
        assert_eq!(reader.header.frame_count, 2);
        assert_eq!(reader.decode_entry(&reader.index[0]).unwrap(), vec![255; 16]);
        assert_eq!(reader.decode_entry(&reader.index[1]).unwrap(), vec![128; 16]);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn watermark_resume_trims_zero_filled_tail_inside_watermark() {
        let (directory, request, signature, clip_hash) = resume_fixture();
        let partial = directory.join("matte.clymatte.partial");
        let journal = resume_journal_path(&partial);
        let (mut writer, resumed) = create_or_resume_writer(
            &partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 7,
        ).unwrap();
        let frames: [[u8; 16]; 4] = [[10; 16], [20; 16], [30; 16], [40; 16]];
        for (i, frame) in frames.iter().enumerate() {
            writer.append_frame((i as u64) * 33_333, frame).unwrap();
        }
        let last_entry = *writer.last_entry().unwrap();
        persist_resume_checkpoint(
            &mut writer, &journal, &resumed.data_path, &resumed.index_path, &request, signature,
            "modnet", 4, 4, 30, 1, 0.0, 2.0, 7, 0, 4, 0.0, 0.0, 0.0,
        ).unwrap();
        drop(writer);
        // Zero-fill inside the last committed frame (inside the watermark!).
        let mut data_file = std::fs::OpenOptions::new().read(true).write(true).open(&resumed.data_path).unwrap();
        std::io::Seek::seek(&mut data_file, std::io::SeekFrom::Start(last_entry.byte_offset)).unwrap();
        std::io::Write::write_all(&mut data_file, &vec![0u8; last_entry.byte_length as usize]).unwrap();
        crate::clymatte::durable_sync_file(&data_file).unwrap();
        drop(data_file);

        let (mut resumed_writer, resumed_after) = create_or_resume_writer(
            &partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 7,
        ).unwrap();
        assert_eq!(resumed_after.next_frame_index, 3, "must trim zero-filled frame 3 and resume from frame 2");
        assert_eq!(resumed_after.last_frame_r8.as_deref(), Some(&[30; 16][..]));
        resumed_writer.append_frame(3 * 33_333, &[40; 16]).unwrap();
        resumed_writer.finish().unwrap();
        let reader = ClymatteReader::open(&partial).unwrap();
        assert_eq!(reader.header.frame_count, 4);
        assert_eq!(reader.decode_entry(&reader.index[3]).unwrap(), vec![40; 16]);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn watermark_resume_trims_truncated_tail_inside_watermark() {
        let (directory, request, signature, clip_hash) = resume_fixture();
        let partial = directory.join("matte.clymatte.partial");
        let journal = resume_journal_path(&partial);
        let (mut writer, resumed) = create_or_resume_writer(
            &partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 7,
        ).unwrap();
        for i in 0..4u64 {
            writer.append_frame(i * 33_333, &[((i + 1) * 50) as u8; 16]).unwrap();
        }
        let last_entry = *writer.last_entry().unwrap();
        persist_resume_checkpoint(
            &mut writer, &journal, &resumed.data_path, &resumed.index_path, &request, signature,
            "modnet", 4, 4, 30, 1, 0.0, 2.0, 7, 2, 2, 1.0, 0.0, 1.0,
        ).unwrap();
        drop(writer);
        // Truncate inside the last committed frame (shorter than watermark!).
        let data_file = std::fs::OpenOptions::new().write(true).open(&resumed.data_path).unwrap();
        data_file.set_len(last_entry.byte_offset + 2).unwrap();
        crate::clymatte::durable_sync_file(&data_file).unwrap();
        drop(data_file);

        let (mut resumed_writer, resumed_after) = create_or_resume_writer(
            &partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 7,
        ).unwrap();
        assert_eq!(resumed_after.next_frame_index, 3, "must trim truncated frame 3 and resume from frame 2");
        assert_eq!(resumed_after.last_frame_r8.as_deref(), Some(&[150; 16][..]));
        resumed_writer.append_frame(3 * 33_333, &[200; 16]).unwrap();
        resumed_writer.finish().unwrap();
        let reader = ClymatteReader::open(&partial).unwrap();
        assert_eq!(reader.header.frame_count, 4);
        assert_eq!(reader.decode_entry(&reader.index[3]).unwrap(), vec![200; 16]);
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn resumable_checkpoint_rejects_stale_generation_and_recovers_corrupt_journal() {
        let (directory, request, signature, clip_hash) = resume_fixture();
        let partial = directory.join("matte.clymatte.partial");
        let journal = resume_journal_path(&partial);
        let (mut writer, resumed) = create_or_resume_writer(&partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 7).unwrap();
        writer.append_frame(0, &[255; 16]).unwrap();
        persist_resume_checkpoint(
            &mut writer, &journal, &resumed.data_path, &resumed.index_path, &request, signature,
            "modnet", 4, 4, 30, 1, 0.0, 2.0, 7, 1, 0, 1.0, 1.0, 1.0,
        ).unwrap();
        drop(writer);
        let (_, resumed_stale) = create_or_resume_writer(&partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 8).unwrap();
        assert_eq!(resumed_stale.next_frame_index, 0);
        std::fs::write(&journal, b"not-json").unwrap();
        let (_, resumed_corrupt) = create_or_resume_writer(&partial, &journal, &request.clip_id, &clip_hash, signature, "modnet", 4, 4, 30, 1, 0.0, 2.0, 7).unwrap();
        assert_eq!(resumed_corrupt.next_frame_index, 0);
        assert!(!journal.exists());
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn grayscale_reference_png_is_read_as_alpha_luma() {
        let path = std::env::temp_dir().join(format!("clypra-reference-{}.png", uuid::Uuid::new_v4()));
        image::GrayImage::from_raw(2, 2, vec![0, 64, 128, 255])
            .unwrap()
            .save(&path)
            .unwrap();
        let result = alpha_from_png(&path, 2, 2).unwrap();
        let _ = std::fs::remove_file(path);
        assert_eq!(result, vec![0, 64, 128, 255]);
    }

    #[test]
    fn rgba_reference_png_preserves_alpha_channel() {
        let path = std::env::temp_dir().join(format!("clypra-reference-{}.png", uuid::Uuid::new_v4()));
        image::RgbaImage::from_raw(2, 2, vec![255, 0, 0, 0, 0, 255, 0, 64, 0, 0, 255, 128, 255, 255, 255, 255])
            .unwrap()
            .save(&path)
            .unwrap();
        let result = alpha_from_png(&path, 2, 2).unwrap();
        let _ = std::fs::remove_file(path);
        assert_eq!(result, vec![0, 64, 128, 255]);
    }

    #[test]
    fn constant_authoritative_reference_is_rejected() {
        assert!(validate_non_constant_reference(&[0, 0, 0, 0], "clip", 1000).is_err());
        assert!(validate_non_constant_reference(&[255, 255, 255, 255], "clip", 1000).is_err());
        assert!(validate_non_constant_reference(&[0, 255, 0, 255], "clip", 1000).is_ok());
    }

    #[test]
    fn stage_accounting_flags_wall_time_not_explained_by_stages() {
        let samples = BakeStageSamples {
            decode_ms: vec![20, 20],
            inference_ms: vec![20, 20],
            ..BakeStageSamples::default()
        };
        let accounting = stage_accounting(&samples, 0, 0, 100);
        assert_eq!(accounting["accounted_ms"], 80);
        assert_eq!(accounting["unaccounted_ms"], 20);
        assert_eq!(accounting["coverage_warning"], true);

        let accounting = stage_accounting(&samples, 0, 0, 200);
        assert_eq!(accounting["unaccounted_ms"], 120);
        assert_eq!(accounting["coverage_warning"], true);
    }

    #[test]
    fn production_round_trip_decodes_the_same_masks_and_hits_cache() {
        let path = std::env::temp_dir().join(format!("clypra-production-{}.clymatte", uuid::Uuid::new_v4()));
        let timestamps = vec![0, 33_333];
        let masks = vec![vec![0, 255, 128, 64], vec![255, 0, 64, 32]];
        let (first, first_cached) = production_round_trip_masks(
            &path,
            &timestamps,
            &masks,
            2,
            2,
            30.0,
            [0x11; 32],
            [0x22; 32],
        )
        .unwrap();
        let (second, second_cached) = production_round_trip_masks(
            &path,
            &timestamps,
            &masks,
            2,
            2,
            30.0,
            [0x11; 32],
            [0x22; 32],
        )
        .unwrap();
        let _ = std::fs::remove_file(path);
        assert!(!first_cached);
        assert!(second_cached);
        assert_eq!(first, masks);
        assert_eq!(second, masks);
    }

    #[test]
    fn late_entry_person_is_not_classified_as_no_person() {
        assert_eq!(SUBJECT_MATTE_EMPTY_FRAME_NO_PERSON_THRESHOLD, 1.0);
        assert_eq!(SUBJECT_MATTE_CONFIDENT_ALPHA_THRESHOLD, 128);
        assert_eq!(SUBJECT_MATTE_EMPTY_FRAME_FOREGROUND_RATIO_THRESHOLD, 0.001);
        assert!(!foreground_ratio_is_non_empty(0.001));
        assert!(foreground_ratio_is_non_empty(0.0011));
        assert!(coverage_reports_no_person(0, 30));
        assert!(!coverage_reports_no_person(1, 30));
        assert!(!coverage_reports_no_person(30, 30));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn active_bake_cleanup_runs_when_completion_returns_under_tokio() {
        let clip_id = "cleanup-tokio-clip";
        let job_id = "cleanup-tokio-job";
        ACTIVE_BAKE_TASKS.insert(
            clip_id.to_string(),
            (job_id.to_string(), CancellationToken::new()),
        );

        let task_clip_id = clip_id.to_string();
        let task_job_id = job_id.to_string();
        let task = tokio::spawn(async move {
            let _cleanup = ActiveBakeCleanup::new(task_clip_id, task_job_id);
            tokio::task::yield_now().await;
        });
        task.await.expect("cleanup task must complete");
        assert!(!ACTIVE_BAKE_TASKS.contains_key(clip_id));
    }

    #[test]
    fn active_bake_cleanup_runs_when_completion_callback_panics() {
        let clip_id = "cleanup-panic-clip";
        let job_id = "cleanup-panic-job";
        ACTIVE_BAKE_TASKS.insert(
            clip_id.to_string(),
            (job_id.to_string(), CancellationToken::new()),
        );

        let result = std::panic::catch_unwind(|| {
            let _cleanup = ActiveBakeCleanup::new(clip_id, job_id);
            panic!("simulated completion callback panic");
        });
        assert!(result.is_err());
        assert!(!ACTIVE_BAKE_TASKS.contains_key(clip_id));
    }

    /// Run with a real empty/no-person clip and installed native checkpoints:
    /// `CLYPRA_NO_PERSON_CLIP=/private/path/empty.mp4`
    /// `CLYPRA_MEDIAPIPE_MODEL=/private/path/selfie-segmenter.onnx`
    /// `CLYPRA_MODNET_MODEL=/private/path/modnet.onnx`
    #[test]
    #[ignore = "requires a user-provided real no-person clip and installed native checkpoints"]
    fn real_no_person_clip_is_empty_through_both_native_adapters() {
        let clip = std::env::var("CLYPRA_NO_PERSON_CLIP").expect("CLYPRA_NO_PERSON_CLIP");
        let mediapipe = std::env::var("CLYPRA_MEDIAPIPE_MODEL").expect("CLYPRA_MEDIAPIPE_MODEL");
        let modnet = std::env::var("CLYPRA_MODNET_MODEL").expect("CLYPRA_MODNET_MODEL");
        let frame_path = std::env::temp_dir().join(format!("clypra-no-person-{}.png", uuid::Uuid::new_v4()));
        let status = std::process::Command::new("ffmpeg")
            .args(["-y", "-v", "error", "-i", &clip, "-frames:v", "1"])
            .arg(&frame_path)
            .status()
            .expect("ffmpeg must be installed");
        assert!(status.success());
        let frame = image::open(&frame_path).unwrap().to_rgba8();
        let (width, height) = frame.dimensions();
        let rgba = frame.into_raw();
        let runtime = tokio::runtime::Runtime::new().unwrap();
        for (name, model_path) in [("mediapipe", mediapipe), ("modnet", modnet)] {
            let segmenter = match name {
                "mediapipe" => NativeSegmenter::MediaPipe(SelfieSegmenter::new(&model_path).unwrap()),
                _ => NativeSegmenter::Modnet(ModnetSegmenter::new(&model_path).unwrap()),
            };
            let mask = runtime.block_on(segmenter.segment_rgba(rgba.clone(), width, height)).unwrap();
            let confident_pixels = mask.iter().filter(|alpha| **alpha >= SUBJECT_MATTE_CONFIDENT_ALPHA_THRESHOLD).count();
            let ratio = confident_pixels as f64 / (width as usize * height as usize) as f64;
            assert!(!foreground_ratio_is_non_empty(ratio), "{name} classified no-person frame as foreground: {ratio}");
        }
        let _ = std::fs::remove_file(frame_path);
    }

    #[test]
    fn computes_nearest_upper_p95_without_mutating_the_contract() {
        let mut values = [4.0, 1.0, 3.0, 2.0];
        assert_eq!(benchmark_percentile(&mut values, 0.95), 4.0);
        assert_eq!(values, [1.0, 2.0, 3.0, 4.0]);
    }

    #[test]
    fn identical_masks_are_temporally_stable() {
        let mask = [0, 32, 128, 255];
        assert_eq!(mask_difference_score(&mask, &mask), 1.0);
        assert!(mask_difference_score(&mask, &[255, 128, 32, 0]) < 1.0);
    }

    #[test]
    fn constant_masks_have_maximum_edge_consistency() {
        assert_eq!(mask_edge_consistency_score(&[128; 4], 2, 2), 1.0);
        assert!(mask_edge_consistency_score(&[0, 255, 255, 0], 2, 2) < 1.0);
    }

    #[test]
    fn sanity_checks_flag_implausible_area_and_area_jumps() {
        let mask = [0u8; 16];
        let rgba = [0u8; 64];
        let (_, flags) = subject_matte_sanity_flags(&mask, &rgba, 4, 4, None);
        assert!(flags.iter().any(|flag| flag == "area-ratio-outside-plausible-range"));
        let full = [255u8; 16];
        let (_, flags) = subject_matte_sanity_flags(&full, &rgba, 4, 4, Some(0.0));
        assert!(flags.iter().any(|flag| flag == "sudden-area-jump"));
    }

    #[test]
    fn accuracy_iou_rejects_an_all_background_candidate() {
        let reference = [255, 255, 0, 0];
        let candidate = [0, 0, 0, 0];
        assert_eq!(accuracy_soft_iou(&reference, &candidate), 0.0);
        assert_eq!(accuracy_thresholded_iou(&reference, &candidate), 0.0);
    }

    #[test]
    fn accuracy_boundary_tolerance_is_explicit() {
        let reference = [
            0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        ];
        let shifted = [
            0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        ];
        assert_eq!(
            accuracy_boundary_f_score(&reference, &shifted, 5, 5, 0),
            0.0
        );
        assert_eq!(
            accuracy_boundary_f_score(&reference, &shifted, 5, 5, 1),
            1.0
        );
    }

    #[test]
    fn accuracy_temporal_flicker_is_zero_for_static_masks_and_positive_for_noise() {
        let reference_previous = [0, 255, 0, 255];
        let reference_current = [0, 255, 0, 255];
        let stable_previous = [0, 255, 0, 255];
        let stable_current = [0, 255, 0, 255];
        let noisy_current = [0, 240, 0, 255];
        assert_eq!(
            accuracy_temporal_flicker(
                &reference_previous,
                &reference_current,
                &stable_previous,
                &stable_current
            ),
            0.0
        );
        assert!(
            accuracy_temporal_flicker(
                &reference_previous,
                &reference_current,
                &stable_previous,
                &noisy_current
            ) > 0.0
        );
    }

    #[test]
    fn false_area_reports_missing_foreground() {
        let reference = [255, 255, 0, 0];
        let candidate = [255, 0, 0, 0];
        let (false_foreground, false_background) = accuracy_false_area(&reference, &candidate);
        assert_eq!(false_foreground, 0.0);
        assert_eq!(false_background, 0.25);
    }

    #[test]
    fn validate_bake_request_bounds_rejects_invalid_values() {
        let (_, mut req, _, _) = resume_fixture();
        req.width = Some(512);
        req.height = Some(288);
        assert!(validate_bake_request_bounds(&req).is_ok());

        req.width = Some(0);
        assert!(validate_bake_request_bounds(&req).is_err());

        req.width = Some(512);
        req.fps = Some(f64::INFINITY);
        assert!(validate_bake_request_bounds(&req).is_err());

        req.fps = Some(30.0);
        req.start_secs = Some(-1.0);
        assert!(validate_bake_request_bounds(&req).is_err());

        req.start_secs = Some(2.0);
        req.end_secs = Some(1.0);
        assert!(validate_bake_request_bounds(&req).is_err());

        req.start_secs = Some(0.0);
        req.end_secs = Some(20_000.0);
        assert!(validate_bake_request_bounds(&req).is_err());
    }
}

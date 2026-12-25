use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;
use std::time::{SystemTime, UNIX_EPOCH};

use dashmap::DashMap;
use once_cell::sync::Lazy;
use serde::Deserialize;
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
static SUBJECT_MATTE_BAKE_INFERENCE: Lazy<Arc<Semaphore>> =
    Lazy::new(|| Arc::new(Semaphore::new(SUBJECT_MATTE_BAKE_INFERENCE_PERMITS)));

pub(crate) fn active_bake_count() -> usize {
    ACTIVE_BAKE_TASKS.len()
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
            *playback_wait_ms = playback_wait_ms
                .saturating_add(started.elapsed().as_millis() as u64);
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
            *playback_wait_ms = playback_wait_ms
                .saturating_add(started.elapsed().as_millis() as u64);
            continue;
        }

        return Ok(permit);
    }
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

struct TempMatteGuard {
    path: PathBuf,
    committed: bool,
}

impl TempMatteGuard {
    fn new(path: PathBuf) -> Self {
        Self {
            path,
            committed: false,
        }
    }

    fn commit(&mut self) {
        self.committed = true;
    }
}

impl Drop for TempMatteGuard {
    fn drop(&mut self) {
        if !self.committed {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

fn remove_active_bake(clip_id: &str, job_id: &str) {
    let _ = ACTIVE_BAKE_TASKS.remove_if(clip_id, |_key, value| value.0 == job_id);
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
    let foreground = mask.iter().filter(|alpha| **alpha >= 16).count();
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
            || reader.index.len() != timestamps.len()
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
    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "clymatte:benchmark-complete",
        model = model_for_log,
        latency_p95_ms = result.latency_p95_ms,
        temporal_stability_score = result.temporal_stability_score,
        edge_quality_score = result.edge_quality_score,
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
                    let artifact_path = production_artifact_root.join(format!("{artifact_key}.clymatte"));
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
                let artifact_path = production_artifact_root.join(format!("{artifact_key}.clymatte"));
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
    let _ = app.emit(
        "clymatte-progress",
        ClymatteProgressPayload {
            job_id: job_id.to_string(),
            clip_id: clip_id.to_string(),
            progress,
            elapsed_ms,
            stage: stage.into(),
            clip_hash: None,
            artifact_path: None,
            coverage: None,
        },
    );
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
    emit_bake_progress(
        app,
        job_id,
        clip_id,
        0.0,
        started_at.elapsed().as_millis() as u64,
        format!("error:{stage}"),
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

/// Spawns a background task that iterates through the clip, decodes frames,
/// generates segmentation masks, and writes the `.clymatte` file while emitting progress events.
#[tauri::command]
pub async fn clymatte_bake_clip(
    app: AppHandle,
    request: ClymatteBakeRequest,
) -> Result<String, String> {
    let clip_id = request.clip_id.clone();
    let job_id = request.job_id.clone();
    let cancel_token = CancellationToken::new();
    if ACTIVE_BAKE_TASKS.contains_key(&clip_id) {
        return Err(format!(
            "A matte bake is already active for clip '{clip_id}'"
        ));
    }
    ACTIVE_BAKE_TASKS.insert(
        clip_id.clone(),
        (request.job_id.clone(), cancel_token.clone()),
    );

    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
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
        let temp_path = path.with_extension(format!("clymatte.tmp.{}", request.job_id));
        let mut temp_guard = TempMatteGuard::new(temp_path.clone());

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
        let clip_hash_bytes = parse_hash_32(request.clip_hash.as_deref());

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

        let mut writer = match ClymatteWriter::create(
            &temp_path,
            width,
            height,
            fps_num,
            fps_den,
            model_sig,
            clip_hash_bytes,
            CODEC_LZ4,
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

        let mut coverage_non_empty_frames = 0_u32;
        let mut coverage_empty_frames = 0_u32;
        let mut coverage_sum = 0.0_f64;
        let mut coverage_min = 1.0_f64;
        let mut coverage_max = 0.0_f64;
        let decoder_stream_id = format!("subject-matte-bake:{}:{}", request.clip_id, request.job_id);
        let _decoder_stream_release = DecoderStreamReleaseGuard {
            path: request.video_path.clone(),
            stream_id: decoder_stream_id.clone(),
        };
        let mut playback_wait_count = 0_u64;
        let mut playback_wait_ms = 0_u64;
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "clymatte:bake-scheduling-start",
            inference_permits = SUBJECT_MATTE_BAKE_INFERENCE_PERMITS as u64,
            decoder_stream_isolated = true,
            playback_active = native_playback_is_active(&app_handle),
        );

        // Try to obtain a decoder lease for reading the clip frames
        let decoder_lease = match tokio::time::timeout(
            std::time::Duration::from_secs(30),
            get_preview_decoder_for_stream(&request.video_path, &decoder_stream_id),
        )
        .await
        {
            Ok(result) => result,
            Err(_) => Err("Timed out while acquiring the preview decoder".to_string()),
        };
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
        emit_bake_progress(
            &app_handle,
            &request.job_id,
            &request.clip_id,
            0.0,
            started_at.elapsed().as_millis() as u64,
            "preparing:decoder",
        );

        let frame_step_secs = 1.0 / fps;
        for frame_idx in 0..total_frames {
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
                drop(writer);
                let _ = std::fs::remove_file(&temp_path);
                remove_active_bake(&request.clip_id, &request.job_id);
                return;
            }

            let current_time_secs = start_secs + (frame_idx as f64) * frame_step_secs;
            let timestamp_us = (current_time_secs * 1_000_000.0).round() as u64;

            // Hold the single bake permit across decode and inference. Waiting
            // only before inference still lets a bake decoder compete with the
            // interactive preview while playback is active.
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
                    drop(writer);
                    let _ = std::fs::remove_file(&temp_path);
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

            let decoded_rgba = match &decoder_lease {
                Ok(decoder) => {
                    let mut guard = decoder.lock().await;
                    match guard.decode_frame(current_time_secs, width as u32, height as u32) {
                        Ok(decoded) => decoded,
                        Err(error) => {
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

            let raw_r8_mask = match tokio::time::timeout(
                std::time::Duration::from_secs(10),
                segmenter.segment_rgba(decoded_rgba, width as u32, height as u32),
            )
            .await
            {
                Ok(Ok(mask)) => mask,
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
            drop(inference_permit);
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

            let foreground_pixels = r8_mask.iter().filter(|alpha| **alpha >= 16).count();
            let pixel_count = (width as usize).saturating_mul(height as usize).max(1);
            let foreground_ratio = foreground_pixels as f64 / pixel_count as f64;
            if foreground_pixels > 0 {
                coverage_non_empty_frames = coverage_non_empty_frames.saturating_add(1);
            } else {
                coverage_empty_frames = coverage_empty_frames.saturating_add(1);
            }
            coverage_sum += foreground_ratio;
            coverage_min = coverage_min.min(foreground_ratio);
            coverage_max = coverage_max.max(foreground_ratio);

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

        if let Err(first_error) = std::fs::rename(&temp_path, &path) {
            // Windows does not replace an existing destination with rename.
            // The artifact is a rebuildable cache, so retry after removing only
            // the old validated matte rather than failing the bake silently.
            let promoted = if path.exists() {
                std::fs::remove_file(&path).and_then(|_| std::fs::rename(&temp_path, &path))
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
        temp_guard.commit();

        let coverage = ClymatteCoverageStats {
            frame_count: total_frames as u32,
            non_empty_frame_count: coverage_non_empty_frames,
            empty_frame_count: coverage_empty_frames,
            min_foreground_ratio: coverage_min,
            max_foreground_ratio: coverage_max,
            mean_foreground_ratio: coverage_sum / (total_frames.max(1) as f64),
            no_person_found: coverage_non_empty_frames == 0,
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
        crate::dlog!(
            crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
            crate::diagnostics::dev_log_categories::DevLogLevel::Info,
            "clymatte:bake-complete",
            engine_modnet = engine == "modnet",
            frame_count = total_frames as u64,
            duration_ms = started_at.elapsed().as_millis() as u64,
            no_person_found = coverage.no_person_found,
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

/// Cancel an ongoing background clip bake.
#[tauri::command]
pub async fn clymatte_cancel_bake(clip_id: String) -> Result<bool, String> {
    if let Some((_, (_, token))) = ACTIVE_BAKE_TASKS.remove(&clip_id) {
        token.cancel();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[cfg(test)]
mod benchmark_tests {
    use super::{
        accuracy_boundary_f_score, accuracy_false_area, accuracy_soft_iou,
        accuracy_temporal_flicker, accuracy_thresholded_iou, benchmark_percentile,
        mask_difference_score, mask_edge_consistency_score,
        subject_matte_sanity_flags, alpha_from_png, production_round_trip_masks,
        validate_non_constant_reference,
    };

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
}

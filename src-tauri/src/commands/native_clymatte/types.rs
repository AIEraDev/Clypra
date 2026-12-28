use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteStatus {
    pub exists: bool,
    pub path: Option<String>,
    pub frame_count: u32,
    pub width: u16,
    pub height: u16,
    pub fps_num: u32,
    pub fps_den: u32,
    pub file_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteFrameResponse {
    pub timestamp_us: u64,
    pub width: u16,
    pub height: u16,
    pub r8_data: Vec<u8>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteFrameInput {
    pub timestamp_us: u64,
    pub r8_data: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteModelIdentity {
    pub schema_version: u16,
    pub model_id: String,
    pub checkpoint_sha256: String,
    pub runtime: String,
    pub preprocessing: String,
    pub post_process_version: String,
    pub quality_profile: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteWriteRequest {
    pub clip_id: String,
    pub clip_hash: String,
    pub width: u16,
    pub height: u16,
    pub fps_num: u32,
    pub fps_den: u32,
    pub model_signature: Option<String>,
    pub model_identity: Option<ClymatteModelIdentity>,
    pub frames: Vec<ClymatteFrameInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteBakeRequest {
    pub job_id: String,
    pub clip_id: String,
    pub video_path: String,
    /// Resolved segmentation engine. Unsupported engines fail explicitly rather than falling back silently.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_signature: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_identity: Option<ClymatteModelIdentity>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needed_start_secs: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needed_end_secs: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_secs: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_secs: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fps: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_generation: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteBenchmarkRequest {
    pub source_fingerprint: String,
    pub model_fingerprint: String,
    pub video_path: String,
    pub clip_id: String,
    pub engine: String,
    pub start_secs: Option<f64>,
    pub end_secs: Option<f64>,
    pub sample_count: Option<u32>,
    pub width: Option<u16>,
    pub height: Option<u16>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteBenchmarkResult {
    pub source_fingerprint: String,
    pub model_fingerprint: String,
    pub model: String,
    pub measured_at: u64,
    pub sample_count: u32,
    pub temporal_stability_score: f64,
    /// Proxy for mask edge consistency, not a ground-truth accuracy score.
    pub edge_quality_score: f64,
    pub latency_p95_ms: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteAccuracyBenchmarkRequest {
    pub manifest_path: String,
    pub report_path: Option<String>,
    pub evidence_dir: Option<String>,
    pub production_round_trip: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteAccuracyBenchmarkReport {
    pub schema_version: u32,
    pub manifest_id: String,
    pub app_commit: String,
    pub measured_at: u64,
    pub frame_results: Vec<ClymatteAccuracyFrameResult>,
    pub model_summaries: Vec<ClymatteAccuracyModelSummary>,
    pub production_model_summaries: Vec<ClymatteAccuracyModelSummary>,
    pub decoded_frames: Vec<ClymatteAccuracyDecodedFrame>,
    pub model_pairwise_clip_results: Vec<ClymatteAccuracyModelPairClipResult>,
    pub contiguous_flicker: Vec<ClymatteAccuracyContiguousFlickerResult>,
    pub production_contiguous_flicker: Vec<ClymatteAccuracyContiguousFlickerResult>,
    pub production_artifact_frame_count: usize,
    pub production_artifact_cache_hits: usize,
    pub production_artifact_cache_misses: usize,
    pub contact_sheet_paths: Vec<String>,
    pub text_behind_render_paths: Vec<String>,
    pub pipeline_version: String,
    pub seed: u64,
    pub stage_timings_ms: std::collections::HashMap<String, u64>,
    pub cache_hits: usize,
    pub cache_misses: usize,
    pub minimum_clips: usize,
    pub inconclusive: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteAccuracyContiguousFlickerResult {
    pub clip_id: String,
    pub split: String,
    pub reference_tier: String,
    pub model: String,
    pub frame_count: usize,
    pub saved_frame_paths: Vec<String>,
    pub median_flicker: Option<f64>,
    pub median_text_edge_flicker: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteAccuracyDecodedFrame {
    pub clip_id: String,
    pub timestamp_us: u64,
    pub frame_index: u64,
    pub path: String,
    pub sha256: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteAccuracyModelPairClipResult {
    pub clip_id: String,
    pub split: String,
    pub reference_tier: String,
    pub model_a: String,
    pub model_b: String,
    pub frame_ious: Vec<ClymatteAccuracyModelPairFrameResult>,
    pub median_iou: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteAccuracyModelPairFrameResult {
    pub timestamp_us: u64,
    pub iou: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteAccuracyFrameResult {
    pub clip_id: String,
    pub split: String,
    pub reference_tier: String,
    pub categories: Vec<String>,
    pub model: String,
    pub timestamp_us: u64,
    pub decoded_frame_index: u64,
    pub decoded_frame_path: String,
    pub decoded_frame_sha256: String,
    pub soft_iou: Option<f64>,
    pub thresholded_iou: Option<f64>,
    pub boundary_f_score: Option<f64>,
    pub edge_band_alpha_error: Option<f64>,
    pub false_foreground_fraction: Option<f64>,
    pub false_background_fraction: Option<f64>,
    pub confident_foreground_area_fraction: f64,
    /// Accuracy runs do not measure performance. This remains N/A by design.
    pub latency_ms: Option<f64>,
    pub sanity_flags: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteAccuracyModelSummary {
    pub model: String,
    pub frame_count: usize,
    pub clip_count: usize,
    pub median_soft_iou: Option<f64>,
    pub worst10_percent_soft_iou: Option<f64>,
    pub median_thresholded_iou: Option<f64>,
    pub median_boundary_f_score: Option<f64>,
    pub median_edge_band_alpha_error: Option<f64>,
    pub median_false_foreground_fraction: Option<f64>,
    pub median_false_background_fraction: Option<f64>,
    pub mean_temporal_flicker_score: Option<f64>,
    pub median_latency_ms: Option<f64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteCoverageStats {
    pub frame_count: u32,
    pub non_empty_frame_count: u32,
    pub empty_frame_count: u32,
    pub min_foreground_ratio: f64,
    pub max_foreground_ratio: f64,
    pub mean_foreground_ratio: f64,
    pub no_person_found: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteProgressPayload {
    pub job_id: String,
    pub clip_id: String,
    pub progress: f32,
    pub elapsed_ms: u64,
    pub stage: String,
    pub clip_hash: Option<String>,
    pub artifact_path: Option<String>,
    pub coverage: Option<ClymatteCoverageStats>,
}

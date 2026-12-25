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
    pub frames: Vec<ClymatteFrameInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClymatteBakeRequest {
    pub job_id: String,
    pub clip_id: String,
    pub video_path: String,
    /// Resolved segmentation engine. Unsupported engines fail explicitly rather than falling back silently.
    pub engine: Option<String>,
    pub clip_hash: Option<String>,
    pub model_signature: Option<String>,
    pub start_secs: Option<f64>,
    pub end_secs: Option<f64>,
    pub fps: Option<f64>,
    pub width: Option<u16>,
    pub height: Option<u16>,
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
pub struct ClymatteAccuracyFrameResult {
    pub clip_id: String,
    pub split: String,
    pub reference_tier: String,
    pub categories: Vec<String>,
    pub model: String,
    pub timestamp_us: u64,
    pub soft_iou: Option<f64>,
    pub thresholded_iou: Option<f64>,
    pub boundary_f_score: Option<f64>,
    pub edge_band_alpha_error: Option<f64>,
    pub false_foreground_fraction: Option<f64>,
    pub false_background_fraction: Option<f64>,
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
pub struct ClymatteProgressPayload {
    pub job_id: String,
    pub clip_id: String,
    pub progress: f32,
    pub elapsed_ms: u64,
    pub stage: String,
    pub clip_hash: Option<String>,
    pub artifact_path: Option<String>,
}

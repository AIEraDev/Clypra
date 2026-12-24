//! IPC commands for the on-device AI inference pipeline.
//!
//! Exposes MediaPipe face tracking and model management to the frontend
//! via Tauri's typed command system.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tauri::Manager;
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

use crate::ai::{
    birefnet_segmenter::BirefnetSegmenter,
    mediapipe_tracker::{BoundingBox, MediaPipeFaceTracker},
    model_manager::{self, MediaPipeModel, SubjectMatteModel},
    modnet_segmenter::ModnetSegmenter,
    u2net_segmenter::U2netSegmenter,
};

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------

/// Active face-tracking cancellation tokens, keyed by clip ID.
pub type TrackingTasks = Arc<Mutex<HashMap<String, CancellationToken>>>;

/// Call once during `app.setup()` to register the shared state.
pub fn init_ai_state() -> TrackingTasks {
    Arc::new(Mutex::new(HashMap::new()))
}

// ---------------------------------------------------------------------------
// Tracking commands
// ---------------------------------------------------------------------------

/// Describes a single decoded frame ready for inference.
#[derive(Debug, Deserialize)]
pub struct FrameInput {
    /// Timestamp of this frame in milliseconds.
    pub timestamp_ms: u64,
    /// Flat CHW pixel buffer, normalised to [0.0, 1.0].
    /// Expected shape: `[3 × width × height]`.
    pub pixels: Vec<f32>,
    pub width: usize,
    pub height: usize,
}

/// One tracking result for a single frame.
#[derive(Debug, Serialize)]
pub struct TrackingResult {
    pub timestamp_ms: u64,
    pub bounding_box: Option<BoundingBox>,
}

/// Run face/subject detection over a sequence of pre-decoded frames.
///
/// Frames should be downscaled to 256×256 or 512×512 before calling this.
/// The command is non-blocking — inference runs on a dedicated thread pool.
/// Cancel at any time with [`cancel_face_tracking`].
#[tauri::command]
pub async fn run_face_tracking(
    app: tauri::AppHandle,
    clip_id: String,
    model_name: String,
    frames: Vec<FrameInput>,
) -> Result<Vec<TrackingResult>, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;

    // Resolve model path
    let model_enum = parse_model_name(&model_name)?;
    let model_file = model_manager::model_path(&app_data_dir, &model_enum);

    if !model_file.exists() {
        return Err(format!(
            "Model '{model_name}' not found. Download it first with download_mediapipe_model."
        ));
    }

    // Create tracker (loads ONNX session)
    let tracker = MediaPipeFaceTracker::new(model_file.to_str().unwrap_or_default())?;

    // Register cancellation token
    let cancel_token = CancellationToken::new();
    {
        let tasks: TrackingTasks = app.state::<TrackingTasks>().inner().clone();
        let mut map = tasks.lock().await;
        map.insert(clip_id.clone(), cancel_token.clone());
    }

    // Convert frame inputs
    let frames_data: Vec<(u64, Vec<f32>, (usize, usize))> = frames
        .into_iter()
        .map(|f| (f.timestamp_ms, f.pixels, (f.width, f.height)))
        .collect();

    // Run inference
    let raw_results = tracker
        .track_sequence(frames_data, cancel_token.clone())
        .await;

    // Deregister token
    {
        let tasks: TrackingTasks = app.state::<TrackingTasks>().inner().clone();
        let mut map = tasks.lock().await;
        map.remove(&clip_id);
    }

    let results = raw_results?
        .into_iter()
        .map(|(ts, bbox)| TrackingResult {
            timestamp_ms: ts,
            bounding_box: bbox,
        })
        .collect();

    Ok(results)
}

/// Cancel an ongoing face-tracking job for the given clip.
#[tauri::command]
pub async fn cancel_face_tracking(app: tauri::AppHandle, clip_id: String) -> Result<(), String> {
    let tasks: TrackingTasks = app.state::<TrackingTasks>().inner().clone();
    let map = tasks.lock().await;
    if let Some(token) = map.get(&clip_id) {
        token.cancel();
    }
    Ok(())
}

/// Convert a planar CHW `[0, 1]` RGB frame into grayscale luminance.
fn chw_rgb_to_luma(pixels: &[f32], width: usize, height: usize) -> Vec<f32> {
    let plane = width.saturating_mul(height);
    if pixels.len() < plane.saturating_mul(3) {
        return Vec::new();
    }
    let mut luma = Vec::with_capacity(plane);
    for i in 0..plane {
        let r = pixels[i];
        let g = pixels[plane + i];
        let b = pixels[plane * 2 + i];
        luma.push(0.299 * r + 0.587 * g + 0.114 * b);
    }
    luma
}

/// Pure SAD template-matching object tracker operating on planar CHW RGB frames.
/// Requires zero external ML model downloads and supports cancellation.
pub fn track_object_template_sequence(
    frames: &[FrameInput],
    initial_box: &BoundingBox,
    cancel_token: &CancellationToken,
) -> Result<Vec<TrackingResult>, String> {
    if frames.is_empty() {
        return Ok(Vec::new());
    }
    let first = &frames[0];
    if first.width == 0 || first.height == 0 {
        return Err("Invalid frame dimensions for object tracking".to_string());
    }
    let first_luma = chw_rgb_to_luma(&first.pixels, first.width, first.height);
    if first_luma.is_empty() {
        return Err("Invalid frame pixel buffer for object tracking".to_string());
    }

    let fw = first.width;
    let fh = first.height;
    let mut cur_w = ((initial_box.width.clamp(0.05, 0.8) * fw as f32).round() as usize).max(4).min(fw);
    let mut cur_h = ((initial_box.height.clamp(0.05, 0.8) * fh as f32).round() as usize).max(4).min(fh);
    let mut cur_x = ((initial_box.x.clamp(0.0, 1.0) * fw as f32).round() as usize).min(fw - cur_w);
    let mut cur_y = ((initial_box.y.clamp(0.0, 1.0) * fh as f32).round() as usize).min(fh - cur_h);

    // Extract initial grayscale template
    let mut template = vec![0.0_f32; cur_w * cur_h];
    for ty in 0..cur_h {
        let src_row = (cur_y + ty) * fw + cur_x;
        let dst_row = ty * cur_w;
        template[dst_row..dst_row + cur_w].copy_from_slice(&first_luma[src_row..src_row + cur_w]);
    }

    let mut results = Vec::with_capacity(frames.len());
    results.push(TrackingResult {
        timestamp_ms: first.timestamp_ms,
        bounding_box: Some(BoundingBox {
            x: cur_x as f32 / fw as f32,
            y: cur_y as f32 / fh as f32,
            width: cur_w as f32 / fw as f32,
            height: cur_h as f32 / fh as f32,
            confidence: 1.0,
        }),
    });

    // Search window around previous center (keeps matching fast & robust)
    let search_radius_x = (fw / 6).max(8);
    let search_radius_y = (fh / 6).max(8);

    for frame in &frames[1..] {
        if cancel_token.is_cancelled() {
            return Err("Object tracking cancelled".to_string());
        }
        if frame.width != fw || frame.height != fh {
            results.push(TrackingResult {
                timestamp_ms: frame.timestamp_ms,
                bounding_box: None,
            });
            continue;
        }
        let luma = chw_rgb_to_luma(&frame.pixels, fw, fh);
        if luma.is_empty() {
            results.push(TrackingResult {
                timestamp_ms: frame.timestamp_ms,
                bounding_box: None,
            });
            continue;
        }

        let max_x = fw - cur_w;
        let max_y = fh - cur_h;
        let min_sx = cur_x.saturating_sub(search_radius_x);
        let max_sx = (cur_x + search_radius_x).min(max_x);
        let min_sy = cur_y.saturating_sub(search_radius_y);
        let max_sy = (cur_y + search_radius_y).min(max_y);

        let mut best_x = cur_x;
        let mut best_y = cur_y;
        let mut best_sad = f32::INFINITY;
        let step_xy = if cur_w * cur_h > 400 { 2 } else { 1 };

        let mut sy = min_sy;
        while sy <= max_sy {
            let mut sx = min_sx;
            while sx <= max_sx {
                let mut sad = 0.0_f32;
                let mut ty = 0;
                while ty < cur_h {
                    let row_frame = (sy + ty) * fw + sx;
                    let row_tmpl = ty * cur_w;
                    let mut tx = 0;
                    while tx < cur_w {
                        sad += (luma[row_frame + tx] - template[row_tmpl + tx]).abs();
                        tx += step_xy;
                    }
                    ty += step_xy;
                }
                if sad < best_sad {
                    best_sad = sad;
                    best_x = sx;
                    best_y = sy;
                }
                sx += 2;
            }
            sy += 2;
        }

        cur_x = best_x;
        cur_y = best_y;
        cur_w = cur_w.min(fw - cur_x);
        cur_h = cur_h.min(fh - cur_y);

        // Normalize mean absolute difference into a [0, 1] confidence score.
        let sampled_pixels = (((cur_w + step_xy - 1) / step_xy) * ((cur_h + step_xy - 1) / step_xy)).max(1) as f32;
        let mean_diff = best_sad / sampled_pixels;
        let confidence = (1.0 - mean_diff).clamp(0.0, 1.0);

        results.push(TrackingResult {
            timestamp_ms: frame.timestamp_ms,
            bounding_box: Some(BoundingBox {
                x: cur_x as f32 / fw as f32,
                y: cur_y as f32 / fh as f32,
                width: cur_w as f32 / fw as f32,
                height: cur_h as f32 / fh as f32,
                confidence,
            }),
        });
    }

    Ok(results)
}

/// Run model-free SAD template-matching object tracking over downscaled frames.
/// Shares the `TrackingTasks` cancellation registry with `cancel_face_tracking`.
#[tauri::command]
pub async fn run_object_tracking(
    app: tauri::AppHandle,
    clip_id: String,
    initial_box: BoundingBox,
    frames: Vec<FrameInput>,
) -> Result<Vec<TrackingResult>, String> {
    let cancel_token = CancellationToken::new();
    {
        let tasks: TrackingTasks = app.state::<TrackingTasks>().inner().clone();
        let mut map = tasks.lock().await;
        map.insert(clip_id.clone(), cancel_token.clone());
    }

    let token_for_task = cancel_token.clone();
    let result = tokio::task::spawn_blocking(move || {
        track_object_template_sequence(&frames, &initial_box, &token_for_task)
    })
    .await
    .map_err(|e| format!("Object tracking worker panicked: {e}"))?;

    {
        let tasks: TrackingTasks = app.state::<TrackingTasks>().inner().clone();
        let mut map = tasks.lock().await;
        map.remove(&clip_id);
    }

    result
}

// ---------------------------------------------------------------------------
// Model management commands
// ---------------------------------------------------------------------------

/// Download a MediaPipe ONNX model to `<app_data_dir>/models/mediapipe/`.
///
/// Emits `mediapipe_model_progress` events during download.
#[tauri::command]
pub async fn download_mediapipe_model(
    app: tauri::AppHandle,
    model_name: String,
) -> Result<(), String> {
    let model = parse_model_name(&model_name)?;
    model_manager::download_model(&app, &model).await?;
    Ok(())
}

/// Check whether a MediaPipe model is already downloaded.
#[tauri::command]
pub async fn verify_mediapipe_model(
    app: tauri::AppHandle,
    model_name: String,
) -> Result<bool, String> {
    let model = parse_model_name(&model_name)?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;
    Ok(model_manager::model_exists(&app_data_dir, &model))
}

/// Delete a downloaded MediaPipe model.
#[tauri::command]
pub async fn delete_mediapipe_model(
    app: tauri::AppHandle,
    model_name: String,
) -> Result<(), String> {
    let model = parse_model_name(&model_name)?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;

    let path = model_manager::model_path(&app_data_dir, &model);
    if path.exists() {
        tokio::fs::remove_file(&path)
            .await
            .map_err(|e| format!("Failed to delete model: {e}"))?;
    }
    Ok(())
}

/// Download the verified MODNet portrait-matting model to the local app cache.
#[tauri::command]
pub async fn download_subject_matte_model(
    app: tauri::AppHandle,
    model_name: String,
) -> Result<(), String> {
    let model = parse_subject_matte_model_name(&model_name)?;
    model_manager::download_subject_matte_model(&app, model).await?;
    Ok(())
}

/// Check whether a verified subject-matting model is available locally.
#[tauri::command]
pub async fn verify_subject_matte_model(
    app: tauri::AppHandle,
    model_name: String,
) -> Result<bool, String> {
    let model = parse_subject_matte_model_name(&model_name)?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;
    let path = model_manager::subject_matte_model_path(&app_data_dir, model);
    if !model_manager::subject_matte_model_exists(&app_data_dir, model) {
        return Ok(false);
    }
    if model_manager::verify_sha256(&path, model.expected_sha256())
        .await
        .is_err()
    {
        return Ok(false);
    }

    let model_path = path
        .to_str()
        .ok_or_else(|| "Subject matte model path is not valid UTF-8".to_string())?;
    let valid = match model {
        SubjectMatteModel::ModnetPhotographic => ModnetSegmenter::new(model_path).is_ok(),
        SubjectMatteModel::BirefnetOnnxFp16 => BirefnetSegmenter::new(model_path).is_ok(),
        SubjectMatteModel::U2netOnnx => U2netSegmenter::new(model_path).is_ok(),
    };
    Ok(valid)
}

/// Delete a downloaded subject-matting model.
#[tauri::command]
pub async fn delete_subject_matte_model(
    app: tauri::AppHandle,
    model_name: String,
) -> Result<(), String> {
    let model = parse_subject_matte_model_name(&model_name)?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;
    let path = model_manager::subject_matte_model_path(&app_data_dir, model);
    if path.exists() {
        tokio::fs::remove_file(&path)
            .await
            .map_err(|e| format!("Failed to delete subject matte model: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn parse_model_name(name: &str) -> Result<MediaPipeModel, String> {
    match name {
        "face-detector-short-range" => Ok(MediaPipeModel::FaceDetectorShortRange),
        "face-detector-full-range" => Ok(MediaPipeModel::FaceDetectorFullRange),
        "selfie-segmenter" => Ok(MediaPipeModel::SelfieSegmenter),
        _ => Err(format!("Unknown MediaPipe model: '{name}'")),
    }
}

fn parse_subject_matte_model_name(name: &str) -> Result<SubjectMatteModel, String> {
    match name {
        "modnet-photographic" => Ok(SubjectMatteModel::ModnetPhotographic),
        "birefnet-onnx-fp16" => Ok(SubjectMatteModel::BirefnetOnnxFp16),
        "u2net-onnx" => Ok(SubjectMatteModel::U2netOnnx),
        _ => Err(format!("Unknown subject matte model: '{name}'")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_square_frame(ts_ms: u64, w: usize, h: usize, sq_x: usize, sq_y: usize, sq_size: usize) -> FrameInput {
        let plane = w * h;
        let mut pixels = vec![0.0_f32; plane * 3];
        for y in sq_y..(sq_y + sq_size).min(h) {
            for x in sq_x..(sq_x + sq_size).min(w) {
                let idx = y * w + x;
                pixels[idx] = 1.0;
                pixels[plane + idx] = 1.0;
                pixels[plane * 2 + idx] = 1.0;
            }
        }
        FrameInput {
            timestamp_ms: ts_ms,
            pixels,
            width: w,
            height: h,
        }
    }

    #[test]
    fn test_object_tracker_follows_moving_target() {
        let w = 64;
        let h = 64;
        let frames = vec![
            make_square_frame(0, w, h, 16, 20, 8),
            make_square_frame(100, w, h, 20, 20, 8),
            make_square_frame(200, w, h, 24, 22, 8),
        ];
        let initial_box = BoundingBox {
            x: 16.0 / w as f32,
            y: 20.0 / h as f32,
            width: 8.0 / w as f32,
            height: 8.0 / h as f32,
            confidence: 1.0,
        };
        let cancel = CancellationToken::new();
        let results = track_object_template_sequence(&frames, &initial_box, &cancel)
            .expect("object tracking should succeed");
        assert_eq!(results.len(), 3);
        let b2 = results[2].bounding_box.as_ref().expect("frame 2 bbox");
        assert!(
            (b2.x * w as f32 - 24.0).abs() <= 2.0 && (b2.y * h as f32 - 22.0).abs() <= 2.0,
            "expected tracked box near (24,22), got ({}, {})",
            b2.x * w as f32,
            b2.y * h as f32
        );
        assert!(b2.confidence > 0.9);
    }

    #[test]
    fn test_object_tracker_respects_cancellation() {
        let frames = vec![
            make_square_frame(0, 32, 32, 8, 8, 6),
            make_square_frame(100, 32, 32, 10, 8, 6),
        ];
        let initial_box = BoundingBox {
            x: 0.25,
            y: 0.25,
            width: 0.2,
            height: 0.2,
            confidence: 1.0,
        };
        let cancel = CancellationToken::new();
        cancel.cancel();
        let err = track_object_template_sequence(&frames, &initial_box, &cancel);
        assert!(err.is_err());
    }
}

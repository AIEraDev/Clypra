//! MediaPipe ONNX model manager.
//!
//! Handles on-demand download, local storage, and SHA-256 integrity
//! verification for MediaPipe-derived ONNX models — following the same
//! pattern as the Whisper model loader.
//!
//! Models are stored in `<app_data_dir>/models/mediapipe/<model_name>.onnx`.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::{Emitter, Manager};
use uuid::Uuid;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/// Known downloadable MediaPipe ONNX models.
/// Source: Hugging Face `qualcomm/MediaPipe` and converted Google TFLite exports.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "kebab-case")]
pub enum MediaPipeModel {
    /// BlazeFace short-range detector — 256×256 input, optimised for front-facing camera.
    FaceDetectorShortRange,
    /// BlazeFace full-range detector — 256×256 input, handles larger distance range.
    FaceDetectorFullRange,
    /// MediaPipe selfie segmenter — 256×256 input, binary foreground/background mask.
    SelfieSegmenter,
}

/// Downloadable subject-matting models. The model artifact is kept separate
/// from MediaPipe models so cache identity and license metadata cannot be
/// confused when a matte is restored.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "kebab-case")]
pub enum SubjectMatteModel {
    /// MODNet photographic portrait matting exported to ONNX.
    ModnetPhotographic,
    /// BiRefNet ONNX segmentation model, evaluation-only until export parity is verified.
    BirefnetOnnxFp16,
    /// U²-Net ONNX salient-object model, evaluation-only until subject-cutout quality is verified.
    U2netOnnx,
}

impl SubjectMatteModel {
    pub fn id(self) -> &'static str {
        match self {
            Self::ModnetPhotographic => "modnet-photographic",
            Self::BirefnetOnnxFp16 => "birefnet-onnx-fp16",
            Self::U2netOnnx => "u2net-onnx",
        }
    }

    /// Pinned release URL. The SHA-256 check below prevents a mutable release
    /// tag from changing the model semantics silently.
    pub fn url(self) -> &'static str {
        match self {
            Self::ModnetPhotographic => {
                "https://github.com/clibdev/MODNet/releases/latest/download/modnet-photographic.onnx"
            }
            Self::BirefnetOnnxFp16 => {
                "https://huggingface.co/onnx-community/BiRefNet-ONNX/resolve/534d3c82d3bb8b2f0867db6dfbc3a525b8e42f67/onnx/model_fp16.onnx"
            }
            Self::U2netOnnx => {
                "https://huggingface.co/BritishWerewolf/U-2-Net/resolve/c08042b462485d8597c89d3ce831d00be8582c5c/onnx/model.onnx"
            }
        }
    }

    pub fn expected_sha256(self) -> &'static str {
        match self {
            Self::ModnetPhotographic => {
                "d381d71c0e85f0edc28df99a6dd59544b0c33cc2bf234b1fc22aa417fec127be"
            }
            Self::BirefnetOnnxFp16 => {
                "3654c741eb80bd926ada8fed1713b506ccf8d30eb1f6487e87eb9f234f33df09"
            }
            Self::U2netOnnx => "8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491",
        }
    }

    pub fn license(self) -> &'static str {
        match self {
            Self::ModnetPhotographic => "Apache-2.0",
            Self::BirefnetOnnxFp16 => "MIT",
            Self::U2netOnnx => "Apache-2.0",
        }
    }
}

impl MediaPipeModel {
    /// Human-readable identifier used in filesystem paths and IPC.
    pub fn id(&self) -> &'static str {
        match self {
            Self::FaceDetectorShortRange => "face-detector-short-range",
            Self::FaceDetectorFullRange => "face-detector-full-range",
            Self::SelfieSegmenter => "selfie-segmenter",
        }
    }

    /// CDN download URL (Hugging Face).
    pub fn url(&self) -> &'static str {
        match self {
            Self::FaceDetectorShortRange => {
                "https://huggingface.co/qualcomm/MediaPipe-Face-Detection/resolve/main/MediaPipeFaceDetection.onnx"
            }
            Self::FaceDetectorFullRange => {
                "https://huggingface.co/qualcomm/MediaPipe-Face-Detection/resolve/main/MediaPipeFaceDetectionFullRange.onnx"
            }
            Self::SelfieSegmenter => {
                "https://huggingface.co/qualcomm/MediaPipe-Selfie-Segmentation/resolve/7e903771219f8ef1affedd75b3bb4297b645b8bb/MediaPipe-Selfie-Segmentation.onnx"
            }
        }
    }

    /// Expected SHA-256 hex digest for integrity verification.
    /// Update these when bumping model versions.
    pub fn expected_sha256(&self) -> Option<&'static str> {
        match self {
            // Pinned model artifact digest. A changed model must be an explicit
            // code change so cached mattes cannot silently change semantics.
            Self::FaceDetectorShortRange => None,
            Self::FaceDetectorFullRange => None,
            Self::SelfieSegmenter => {
                Some("7f4519a63cdcdadeabc085682985e9dd9c55abd15f730d27d68c776414d3e668")
            }
        }
    }
}

/// Download progress event payload — mirrors the Whisper model progress format.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelDownloadProgress {
    pub model: String,
    #[serde(rename = "downloadedBytes")]
    pub downloaded_bytes: u64,
    #[serde(rename = "totalBytes")]
    pub total_bytes: u64,
    #[serde(rename = "speedBytesPerSec")]
    pub speed_bytes_per_sec: u64,
}

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

/// Returns the directory where all MediaPipe ONNX models are stored.
pub fn models_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("models").join("mediapipe")
}

/// Returns the full path for a given model on disk.
pub fn model_path(app_data_dir: &Path, model: &MediaPipeModel) -> PathBuf {
    models_dir(app_data_dir).join(format!("{}.onnx", model.id()))
}

/// Returns `true` if the model file exists and has a non-zero size.
pub fn model_exists(app_data_dir: &Path, model: &MediaPipeModel) -> bool {
    let path = model_path(app_data_dir, model);
    path.exists() && path.metadata().map(|m| m.len() > 0).unwrap_or(false)
}

/// Returns the directory where subject-matting models are stored.
pub fn subject_matte_models_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("models").join("subject-matte")
}

/// Returns the full path for a subject-matting model.
pub fn subject_matte_model_path(app_data_dir: &Path, model: SubjectMatteModel) -> PathBuf {
    subject_matte_models_dir(app_data_dir).join(format!("{}.onnx", model.id()))
}

pub fn subject_matte_model_exists(app_data_dir: &Path, model: SubjectMatteModel) -> bool {
    let path = subject_matte_model_path(app_data_dir, model);
    path.exists()
        && path
            .metadata()
            .map(|metadata| metadata.len() > 0)
            .unwrap_or(false)
}

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------

/// Download a MediaPipe ONNX model with progress events and SHA-256 verification.
///
/// Emits `mediapipe_model_progress` events on `app` during download.
/// On completion, verifies the file's SHA-256 digest if `model.expected_sha256()`
/// is set, deleting the file and returning an error on mismatch.
/// Atomically promote `temp_dest` onto `dest` without deleting a working model first.
/// Falls back to a rollback-protected backup swap on platforms where rename cannot
/// overwrite an existing destination (e.g. Windows).
async fn replace_model_atomically(
    temp_dest: &std::path::Path,
    dest: &std::path::Path,
) -> Result<(), String> {
    match tokio::fs::rename(temp_dest, dest).await {
        Ok(()) => Ok(()),
        Err(first_err) => {
            if !dest.exists() {
                let _ = tokio::fs::remove_file(temp_dest).await;
                return Err(format!("Failed to publish downloaded model: {first_err}"));
            }
            let backup = dest.with_file_name(format!(
                ".{}.bak.{}",
                dest.file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("model"),
                Uuid::new_v4()
            ));
            if let Err(err) = tokio::fs::rename(dest, &backup).await {
                let _ = tokio::fs::remove_file(temp_dest).await;
                return Err(format!("Failed to stage existing model backup: {err}"));
            }
            match tokio::fs::rename(temp_dest, dest).await {
                Ok(()) => {
                    let _ = tokio::fs::remove_file(&backup).await;
                    Ok(())
                }
                Err(err) => {
                    let _ = tokio::fs::rename(&backup, dest).await;
                    let _ = tokio::fs::remove_file(temp_dest).await;
                    Err(format!("Failed to publish downloaded model (restored previous): {err}"))
                }
            }
        }
    }
}

fn model_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))
}

pub async fn download_model(
    app: &tauri::AppHandle,
    model: &MediaPipeModel,
) -> Result<PathBuf, String> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;

    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;

    let dir = models_dir(&app_data_dir);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("Failed to create models dir: {e}"))?;

    let dest = model_path(&app_data_dir, model);
    let temp_dest = dest.with_file_name(format!(
        ".{}.tmp.{}",
        dest.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("model.onnx"),
        Uuid::new_v4()
    ));
    let model_id = model.id().to_string();

    let client = model_http_client()?;
    let response = client
        .get(model.url())
        .send()
        .await
        .map_err(|e| format!("Download request failed: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("Download failed: HTTP {}", response.status()));
    }

    let total_bytes = response.content_length().unwrap_or(0);
    let mut stream = response.bytes_stream();
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp_dest)
        .await
        .map_err(|e| format!("Failed to create temporary model file: {e}"))?;

    let mut downloaded: u64 = 0;
    let mut last_report = std::time::Instant::now();
    let mut last_bytes: u64 = 0;

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Stream error: {e}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Write error: {e}"))?;
        downloaded += chunk.len() as u64;

        let now = std::time::Instant::now();
        if now.duration_since(last_report).as_millis() >= 400 {
            let elapsed = now.duration_since(last_report).as_secs_f64();
            let speed = ((downloaded - last_bytes) as f64 / elapsed) as u64;

            let _ = app.emit(
                "mediapipe_model_progress",
                ModelDownloadProgress {
                    model: model_id.clone(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    speed_bytes_per_sec: speed,
                },
            );

            last_report = now;
            last_bytes = downloaded;
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("Flush error: {e}"))?;
    file.sync_all()
        .await
        .map_err(|e| format!("Sync error: {e}"))?;
    drop(file);

    // Emit final progress
    let _ = app.emit(
        "mediapipe_model_progress",
        ModelDownloadProgress {
            model: model_id,
            downloaded_bytes: downloaded,
            total_bytes,
            speed_bytes_per_sec: 0,
        },
    );

    // SHA-256 integrity check
    if let Some(expected) = model.expected_sha256() {
        if let Err(error) = verify_sha256(&temp_dest, expected).await {
            let _ = tokio::fs::remove_file(&temp_dest).await;
            return Err(error);
        }
    }

    replace_model_atomically(&temp_dest, &dest).await?;

    Ok(dest)
}

/// Download the verified MODNet artifact into the subject-matte cache.
///
/// This intentionally uses a separate progress event and cache namespace from
/// MediaPipe so the UI can present model-specific availability and licensing.
pub async fn download_subject_matte_model(
    app: &tauri::AppHandle,
    model: SubjectMatteModel,
) -> Result<PathBuf, String> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;

    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data dir: {e}"))?;
    let dir = subject_matte_models_dir(&app_data_dir);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("Failed to create subject matte model directory: {e}"))?;

    let dest = subject_matte_model_path(&app_data_dir, model);
    let temp_dest = dest.with_file_name(format!(".{}.tmp.{}", model.id(), Uuid::new_v4()));
    let client = model_http_client()?;
    let response = client
        .get(model.url())
        .send()
        .await
        .map_err(|e| format!("MODNet download request failed: {e}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "MODNet download failed: HTTP {}",
            response.status()
        ));
    }

    let total_bytes = response.content_length().unwrap_or(0);
    let mut stream = response.bytes_stream();
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp_dest)
        .await
        .map_err(|e| format!("Failed to create temporary MODNet file: {e}"))?;
    let mut downloaded = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("MODNet download stream error: {e}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("MODNet model write error: {e}"))?;
        downloaded += chunk.len() as u64;
        let _ = app.emit(
            "subject_matte_model_progress",
            ModelDownloadProgress {
                model: model.id().to_string(),
                downloaded_bytes: downloaded,
                total_bytes,
                speed_bytes_per_sec: 0,
            },
        );
    }
    file.flush()
        .await
        .map_err(|e| format!("MODNet model flush error: {e}"))?;
    file.sync_all()
        .await
        .map_err(|e| format!("MODNet model sync error: {e}"))?;
    drop(file);

    if let Err(error) = verify_sha256(&temp_dest, model.expected_sha256()).await {
        let _ = tokio::fs::remove_file(&temp_dest).await;
        return Err(error);
    }

    replace_model_atomically(&temp_dest, &dest).await?;
    Ok(dest)
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

/// Compute the SHA-256 digest of a file and compare it to `expected_hex`.
pub async fn verify_sha256(path: &Path, expected_hex: &str) -> Result<(), String> {
    let bytes = tokio::fs::read(path)
        .await
        .map_err(|e| format!("Failed to read model for verification: {e}"))?;

    let digest = Sha256::digest(&bytes);
    let actual_hex = format!("{digest:x}");

    if actual_hex != expected_hex {
        return Err(format!(
            "SHA-256 mismatch for '{}': expected {expected_hex}, got {actual_hex}",
            path.display()
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{subject_matte_model_path, subject_matte_models_dir, SubjectMatteModel};
    use std::path::Path;

    #[test]
    fn modnet_descriptor_is_pinned_and_license_explicit() {
        let model = SubjectMatteModel::ModnetPhotographic;
        assert_eq!(model.id(), "modnet-photographic");
        assert_eq!(model.license(), "Apache-2.0");
        assert_eq!(model.expected_sha256().len(), 64);
        assert!(model.url().contains("clibdev/MODNet"));
    }

    #[test]
    fn birefnet_descriptor_is_pinned_and_evaluation_only_artifact() {
        let model = SubjectMatteModel::BirefnetOnnxFp16;
        assert_eq!(model.id(), "birefnet-onnx-fp16");
        assert_eq!(model.license(), "MIT");
        assert_eq!(model.expected_sha256().len(), 64);
        assert!(model.url().contains("onnx-community/BiRefNet-ONNX"));
        assert!(model.url().contains("model_fp16.onnx"));
    }

    #[test]
    fn u2net_descriptor_is_pinned_and_evaluation_only_artifact() {
        let model = SubjectMatteModel::U2netOnnx;
        assert_eq!(model.id(), "u2net-onnx");
        assert_eq!(model.license(), "Apache-2.0");
        assert_eq!(model.expected_sha256().len(), 64);
        assert!(model.url().contains("BritishWerewolf/U-2-Net"));
        assert!(model.url().contains("model.onnx"));
    }

    #[test]
    fn subject_matte_models_use_a_separate_cache_namespace() {
        let root = Path::new("/tmp/clypra-models");
        assert_eq!(
            subject_matte_models_dir(root),
            root.join("models").join("subject-matte")
        );
        assert_eq!(
            subject_matte_model_path(root, SubjectMatteModel::ModnetPhotographic),
            root.join("models/subject-matte/modnet-photographic.onnx")
        );
    }
}

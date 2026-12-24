use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use dashmap::DashMap;
use once_cell::sync::Lazy;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

use crate::ai::model_manager::{
    download_model, download_subject_matte_model, model_exists, model_path,
    subject_matte_model_exists, subject_matte_model_path, MediaPipeModel, SubjectMatteModel,
};
use crate::ai::modnet_segmenter::ModnetSegmenter;
use crate::ai::selfie_segmenter::SelfieSegmenter;
use crate::clymatte::{ClymatteReader, ClymatteWriter, MattePrefetcher, CODEC_LZ4};
use crate::filmstrip_engine::decoder::get_preview_decoder_for_stream;
use crate::wgpu_compositor::NativePreviewSession;

use super::paths::{parse_hash_32, resolve_matte_path};
use super::types::{
    ClymatteBakeRequest, ClymatteProgressPayload, ClymatteStatus, ClymatteWriteRequest,
};

/// Shared registry of active background baking tasks keyed by clip ID.
static ACTIVE_BAKE_TASKS: Lazy<DashMap<String, (String, CancellationToken)>> =
    Lazy::new(DashMap::new);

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
        }
    }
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
    let model_sig = parse_hash_32(request.model_signature.as_deref());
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

        let model_sig = parse_hash_32(request.model_signature.as_deref());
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
        let segmenter = match if engine == "mediapipe" {
            SelfieSegmenter::new(&model_path_string).map(NativeSegmenter::MediaPipe)
        } else {
            ModnetSegmenter::new(&model_path_string).map(NativeSegmenter::Modnet)
        } {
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

        // Try to obtain a decoder lease for reading the clip frames
        let decoder_lease = match tokio::time::timeout(
            std::time::Duration::from_secs(30),
            get_preview_decoder_for_stream(&request.video_path, &request.clip_id),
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

            let r8_mask = match tokio::time::timeout(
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

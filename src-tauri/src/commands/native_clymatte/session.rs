use std::sync::Arc;
use tauri::{AppHandle, Manager};
use tokio::sync::Mutex;

use crate::clymatte::{ClymatteReader, MattePrefetcher};
use crate::wgpu_compositor::NativePreviewSession;

use super::paths::{model_signature_matches, resolve_matte_path, validate_custom_matte_path};
use super::types::ClymatteStatus;

/// Check whether a valid, non-corrupted `.clymatte` file exists on disk for the clip.
#[tauri::command]
pub async fn clymatte_check_status(
    app: AppHandle,
    clip_id: String,
    clip_hash: Option<String>,
    model_signature: Option<String>,
) -> Result<ClymatteStatus, String> {
    let path = resolve_matte_path(&app, &clip_id, clip_hash.as_deref())?;
    if !path.exists() {
        return Ok(ClymatteStatus {
            exists: false,
            path: None,
            frame_count: 0,
            width: 0,
            height: 0,
            fps_num: 0,
            fps_den: 0,
            file_size_bytes: 0,
        });
    }

    match ClymatteReader::open(&path) {
        Ok(reader) => {
            let file_size_bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if !model_signature_matches(&reader.header.model_signature, model_signature.as_deref()) {
                log::info!(
                    "[Clymatte] Ignoring stale artifact for clip '{}': model identity mismatch",
                    clip_id
                );
                return Ok(ClymatteStatus {
                    exists: false,
                    path: Some(path.to_string_lossy().into_owned()),
                    frame_count: 0,
                    width: 0,
                    height: 0,
                    fps_num: 0,
                    fps_den: 0,
                    file_size_bytes,
                });
            }
            Ok(ClymatteStatus {
                exists: true,
                path: Some(path.to_string_lossy().into_owned()),
                frame_count: reader.header.frame_count,
                width: reader.header.width,
                height: reader.header.height,
                fps_num: reader.header.fps_num,
                fps_den: reader.header.fps_den,
                file_size_bytes,
            })
        }
        Err(e) => {
            log::warn!(
                "Found invalid or outdated .clymatte file at {:?}: {e}",
                path
            );
            Ok(ClymatteStatus {
                exists: false,
                path: Some(path.to_string_lossy().into_owned()),
                frame_count: 0,
                width: 0,
                height: 0,
                fps_num: 0,
                fps_den: 0,
                file_size_bytes: 0,
            })
        }
    }
}

/// Register an existing `.clymatte` container into the active `NativePreviewSession`.
/// Enables sequential prefetching and $O(\log N)$ seeks without lock contention.
#[tauri::command]
pub async fn clymatte_register_active_matte(
    app: AppHandle,
    clip_id: String,
    file_path: Option<String>,
    clip_hash: Option<String>,
    model_signature: Option<String>,
) -> Result<ClymatteStatus, String> {
    let path = if let Some(custom_path) = file_path {
        validate_custom_matte_path(&app, &custom_path)?
    } else {
        resolve_matte_path(&app, &clip_id, clip_hash.as_deref())?
    };

    if !path.exists() {
        return Err(format!("Matte file does not exist: {:?}", path));
    }

    let reader = Arc::new(
        ClymatteReader::open(&path).map_err(|e| format!("Failed to open .clymatte file: {e}"))?,
    );
    if !model_signature_matches(&reader.header.model_signature, model_signature.as_deref()) {
        return Err("Matte artifact model identity is stale; rebuild required".to_string());
    }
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

    let prefetcher = Arc::new(MattePrefetcher::new(reader));

    if let Some(session_state) = app.try_state::<Arc<Mutex<NativePreviewSession>>>() {
        let mut session = session_state.lock().await;
        session.register_matte_prefetcher(clip_id.clone(), Arc::clone(&prefetcher));
        log::info!(
            "[Clymatte] Registered prefetcher for clip '{}' ({} frames, {}x{})",
            clip_id,
            status.frame_count,
            status.width,
            status.height
        );
    }

    Ok(status)
}

/// Read the nearest baked R8 matte frame for any preview presenter.
///
/// Returns a binary `tauri::ipc::Response` to avoid serializing hundreds of
/// thousands of R8 bytes as a JSON number array (which previously cost ~55 ms
/// per 1024×576 frame in WebView IPC).
///
/// Wire format (little-endian):
/// - empty payload (0 bytes): frame not found
/// - bytes `0..8`: `timestamp_us` (`u64`)
/// - bytes `8..10`: `width` (`u16`)
/// - bytes `10..12`: `height` (`u16`)
/// - bytes `12..`: raw R8 alpha bytes (`width * height`)
///
/// The active native prefetcher is preferred so canvas and native preview use
/// the same decoded artifact/cache. Opening the reader directly is the cold
/// fallback for a canvas-only session or after a session restart.
#[tauri::command]
pub async fn clymatte_read_frame(
    app: AppHandle,
    clip_id: String,
    clip_hash: Option<String>,
    timestamp_us: u64,
    tolerance_us: Option<u64>,
) -> Result<tauri::ipc::Response, String> {
    let started = std::time::Instant::now();
    let tolerance_us = tolerance_us.unwrap_or(50_000);
    let active_prefetcher = app
        .try_state::<Arc<Mutex<NativePreviewSession>>>()
        .map(|state| state.inner().clone());
    let prefetcher = if let Some(state) = active_prefetcher {
        state.lock().await.get_matte_prefetcher(&clip_id)
    } else {
        None
    };

    let frame = if let Some(prefetcher) = prefetcher {
        prefetcher
            .get_or_decode_with_timestamp(timestamp_us, tolerance_us)
            .map(|(selected_timestamp_us, data)| {
                (
                    selected_timestamp_us,
                    prefetcher.width(),
                    prefetcher.height(),
                    data.to_vec(),
                )
            })
    } else {
        let path = resolve_matte_path(&app, &clip_id, clip_hash.as_deref())?;
        if !path.exists() {
            None
        } else {
            let reader = ClymatteReader::open(&path)
                .map_err(|error| format!("Failed to open .clymatte file: {error}"))?;
            reader
                .find_entry(timestamp_us, tolerance_us)
                .map(|entry| {
                    let selected_timestamp_us = entry.timestamp_us;
                    let data = reader
                        .decode_entry(entry)
                        .map_err(|error| format!("Failed to decode matte frame: {error}"))?;
                    Ok::<(u64, u16, u16, Vec<u8>), String>((
                        selected_timestamp_us,
                        reader.header.width,
                        reader.header.height,
                        data,
                    ))
                })
                .transpose()?
        }
    };

    let (found, bytes, payload) = match frame {
        Some((selected_timestamp_us, width, height, r8_data)) => {
            let byte_len = r8_data.len();
            let mut buf = Vec::with_capacity(12 + byte_len);
            buf.extend_from_slice(&selected_timestamp_us.to_le_bytes());
            buf.extend_from_slice(&width.to_le_bytes());
            buf.extend_from_slice(&height.to_le_bytes());
            buf.extend_from_slice(&r8_data);
            (true, byte_len, buf)
        }
        None => (false, 0, Vec::new()),
    };

    crate::dlog!(
        crate::diagnostics::dev_log_categories::DevLogCategory::Preview,
        crate::diagnostics::dev_log_categories::DevLogLevel::Info,
        "clymatte.read-frame",
        timestamp_us = timestamp_us,
        found = found,
        bytes = bytes,
        duration_us = started.elapsed().as_micros().min(u64::MAX as u128) as u64,
    );

    Ok(tauri::ipc::Response::new(payload))
}

/// Unregister an active matte prefetcher when the effect is toggled off or clip removed.
#[tauri::command]
pub async fn clymatte_unregister_active_matte(
    app: AppHandle,
    clip_id: String,
) -> Result<(), String> {
    if let Some(session_state) = app.try_state::<Arc<Mutex<NativePreviewSession>>>() {
        let mut session = session_state.lock().await;
        session.unregister_matte_prefetcher(&clip_id);
        log::info!(
            "[Clymatte] Unregistered matte prefetcher for clip '{}'",
            clip_id
        );
    }
    Ok(())
}

/// Remove only the explicitly requested clip's cached matte. This is used by
/// the perf-driver to guarantee that each bake arm measures a fresh artifact;
/// it never performs broad cache cleanup.
#[cfg(all(not(debug_assertions), feature = "perf-driver"))]
pub(crate) async fn clymatte_clear_artifact_for_perf(
    app: AppHandle,
    clip_id: String,
) -> Result<serde_json::Value, String> {
    if let Some(session_state) = app.try_state::<Arc<Mutex<NativePreviewSession>>>() {
        let mut session = session_state.lock().await;
        session.unregister_matte_prefetcher(&clip_id);
    }
    let path = resolve_matte_path(&app, &clip_id, None)?;
    let partial_path = path.with_extension("clymatte.partial");
    let journal_path = partial_path.with_file_name(
        format!(
            "{}.journal",
            partial_path.file_name().and_then(|name| name.to_str()).unwrap_or("clymatte.partial")
        ),
    );
    let removed = [path, partial_path, journal_path]
        .into_iter()
        .filter(|candidate| candidate.exists())
        .map(|candidate| std::fs::remove_file(candidate).map(|_| 1usize).map_err(|error| error.to_string()))
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .sum::<usize>();
    Ok(serde_json::json!({ "clipId": clip_id, "removedFiles": removed }))
}

use std::collections::HashMap;
use std::io::SeekFrom;
use std::net::SocketAddr;

use axum::body::Body;
use axum::extract::{ConnectInfo, Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use tauri::Emitter;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::transfer::device::DiscoveredDevice;
use crate::transfer::session::{IncomingFile, SessionState, TransferSession};

use super::network::{sanitize_filename, unix_secs};
use super::template::render_upload_page;
use super::types::{
    AppState, CancelledEventPayload, CompleteEventPayload, IncomingEventPayload, IncomingFileBrief,
    PrepareUploadRequest, ProgressEventPayload, SessionQuery, StagedFileDto, StagedFileQuery,
    UploadQuery,
};
use super::upload::{receive_upload_chunk, upload_status, ChunkOutcome, UploadError};

pub async fn get_upload_page(State(state): State<AppState>) -> impl IntoResponse {
    let theme = state.service.get_theme_colors();
    let html = render_upload_page(&theme);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .body(Body::from(html))
        .unwrap()
}

/// Returns current editor theme colors as JSON for client-side live theme sync.
pub async fn get_theme(State(state): State<AppState>) -> Json<HashMap<String, String>> {
    Json(state.service.get_theme_colors())
}

/// LocalSend v2 standard device info endpoint (scanned by peers during subnet scan).
pub async fn get_localsend_info(State(state): State<AppState>) -> Json<Value> {
    Json(serde_json::to_value(&state.service.device_info).unwrap_or_else(|_| json!({})))
}

/// LocalSend v2 peer registration endpoint.
pub async fn post_register(
    State(state): State<AppState>,
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    body: Option<Json<Value>>,
) -> Json<Value> {
    if let Some(Json(val)) = body {
        if let (Some(alias), Some(fingerprint)) = (
            val.get("alias").and_then(|v| v.as_str()),
            val.get("fingerprint").and_then(|v| v.as_str()),
        ) {
            if fingerprint != state.service.device_info.fingerprint {
                // Peer IP is strictly derived from the genuine TCP socket peer address,
                // never from client-supplied proxy headers (e.g. X-Forwarded-For) to prevent SSRF.
                let sender_ip = peer_addr.ip().to_string();

                let port = val
                    .get("port")
                    .and_then(|v| v.as_u64())
                    .filter(|&p| p > 0 && p <= 65535)
                    .unwrap_or(53317) as u16;
                let device_type = val
                    .get("deviceType")
                    .and_then(|v| v.as_str())
                    .map(|s| s.chars().take(32).collect::<String>());
                let safe_alias = alias.chars().take(64).collect::<String>();

                let now = unix_secs();
                state.service.discovered_devices.insert(
                    fingerprint.to_string(),
                    DiscoveredDevice {
                        alias: safe_alias,
                        device_type,
                        ip: sender_ip,
                        port,
                        fingerprint: fingerprint.to_string(),
                        last_seen_secs: now,
                    },
                );
            }
        }
    }
    Json(serde_json::to_value(&state.service.device_info).unwrap_or_else(|_| json!({})))
}

fn is_authorized(
    headers: &HeaderMap,
    query_token: Option<&str>,
    service: &crate::transfer::TransferService,
) -> bool {
    let token = query_token.or_else(|| {
        headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|h| h.strip_prefix("Bearer ").or(Some(h)))
    });
    service.is_token_valid(token)
}

fn parse_single_range(value: &str, size: u64) -> Option<(u64, u64)> {
    let value = value.strip_prefix("bytes=")?.trim();
    if value.contains(',') || size == 0 {
        return None;
    }
    let (start, end) = value.split_once('-')?;
    if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?.min(size);
        if suffix == 0 {
            return None;
        }
        return Some((size - suffix, size - 1));
    }
    let start = start.parse::<u64>().ok()?;
    if start >= size {
        return None;
    }
    let end = if end.is_empty() {
        size - 1
    } else {
        end.parse::<u64>().ok()?.min(size - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

/// Returns list of files staged on laptop for mobile download (internal file paths redacted).
pub async fn get_staged_files(
    State(state): State<AppState>,
    Query(query): Query<StagedFileQuery>,
    headers: HeaderMap,
) -> Response {
    if !is_authorized(&headers, query.token.as_deref(), &state.service) {
        return (StatusCode::UNAUTHORIZED, "Unauthorized").into_response();
    }

    let mut files: Vec<StagedFileDto> = state
        .service
        .staged_files
        .iter()
        .map(|e| {
            let f = e.value();
            StagedFileDto {
                id: f.id.clone(),
                file_name: f.file_name.clone(),
                size: f.size,
                mime_type: f.mime_type.clone(),
                created_at: f.created_at,
            }
        })
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.created_at));
    Json(files).into_response()
}

/// Streams a staged file to the mobile device for direct download.
pub async fn download_staged_file(
    State(state): State<AppState>,
    Path(file_id): Path<String>,
    Query(query): Query<StagedFileQuery>,
    headers: HeaderMap,
) -> Response {
    if !is_authorized(&headers, query.token.as_deref(), &state.service) {
        return (StatusCode::UNAUTHORIZED, "Unauthorized").into_response();
    }

    let file = match state.service.staged_files.get(&file_id) {
        Some(f) => f.clone(),
        None => return (StatusCode::NOT_FOUND, "File not found in staged list").into_response(),
    };

    let path = std::path::PathBuf::from(&file.file_path);
    if !path.exists() {
        return (StatusCode::NOT_FOUND, "File missing from disk").into_response();
    }

    let metadata = match tokio::fs::metadata(&path).await {
        Ok(metadata) => metadata,
        Err(_) => return (StatusCode::NOT_FOUND, "File missing from disk").into_response(),
    };
    let file_size = metadata.len();
    let requested_range = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| parse_single_range(value, file_size));
    if headers.get(header::RANGE).is_some() && requested_range.is_none() {
        return Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{file_size}"))
            .body(Body::empty())
            .unwrap_or_else(|_| StatusCode::RANGE_NOT_SATISFIABLE.into_response());
    }

    let opened = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(e) => {
            log::error!("[Transfer] Failed to open staged file {:?}: {e}", path);
            return (StatusCode::INTERNAL_SERVER_ERROR, "Cannot open file").into_response();
        }
    };

    let (status, content_length, content_range, body) = if let Some((start, end)) = requested_range
    {
        let length = end - start + 1;
        let mut file = opened;
        if file.seek(SeekFrom::Start(start)).await.is_err() {
            return (StatusCode::INTERNAL_SERVER_ERROR, "Cannot seek file").into_response();
        }
        (
            StatusCode::PARTIAL_CONTENT,
            length,
            Some(format!("bytes {start}-{end}/{file_size}")),
            Body::from_stream(ReaderStream::new(file.take(length))),
        )
    } else {
        (
            StatusCode::OK,
            file_size,
            None,
            Body::from_stream(ReaderStream::new(opened)),
        )
    };

    let mime = if file.mime_type.is_empty() {
        "application/octet-stream".to_string()
    } else {
        file.mime_type.clone()
    };

    let filename_header = format!(
        "attachment; filename=\"{}\"",
        file.file_name.replace('"', "")
    );

    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_DISPOSITION, filename_header)
        .header(header::CONTENT_LENGTH, content_length.to_string())
        .header(header::ACCEPT_RANGES, "bytes");
    if let Some(content_range) = content_range {
        builder = builder.header(header::CONTENT_RANGE, content_range);
    }
    builder.body(body).unwrap_or_else(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Response construction failed",
        )
            .into_response()
    })
}

/// Streams a staged file to the mobile device for inline viewing / playing in browser without download prompt.
pub async fn view_staged_file(
    State(state): State<AppState>,
    Path(file_id): Path<String>,
    Query(query): Query<StagedFileQuery>,
    headers: HeaderMap,
) -> Response {
    if !is_authorized(&headers, query.token.as_deref(), &state.service) {
        return (StatusCode::UNAUTHORIZED, "Unauthorized").into_response();
    }

    let file = match state.service.staged_files.get(&file_id) {
        Some(f) => f.clone(),
        None => return (StatusCode::NOT_FOUND, "File not found in staged list").into_response(),
    };

    let path = std::path::PathBuf::from(&file.file_path);
    if !path.exists() {
        return (StatusCode::NOT_FOUND, "File missing from disk").into_response();
    }

    let opened = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(e) => {
            log::error!("[Transfer] Failed to open staged file {:?}: {e}", path);
            return (StatusCode::INTERNAL_SERVER_ERROR, "Cannot open file").into_response();
        }
    };

    let stream = ReaderStream::new(opened);
    let body = Body::from_stream(stream);

    let mime = if file.mime_type.is_empty() {
        "application/octet-stream".to_string()
    } else {
        file.mime_type.clone()
    };

    let filename_header = format!("inline; filename=\"{}\"", file.file_name.replace('"', ""));

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_DISPOSITION, filename_header)
        .header(header::CONTENT_LENGTH, file.size.to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .body(body)
        .unwrap_or_else(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Response construction failed",
            )
                .into_response()
        })
}

#[cfg(test)]
mod tests {
    use super::parse_single_range;

    #[test]
    fn parses_open_ended_and_suffix_ranges() {
        assert_eq!(parse_single_range("bytes=10-", 100), Some((10, 99)));
        assert_eq!(parse_single_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_single_range("bytes=-8", 100), Some((92, 99)));
    }

    #[test]
    fn rejects_invalid_or_multi_ranges() {
        assert_eq!(parse_single_range("bytes=100-", 100), None);
        assert_eq!(parse_single_range("bytes=20-10", 100), None);
        assert_eq!(parse_single_range("bytes=1-2,4-5", 100), None);
        assert_eq!(parse_single_range("bytes=-0", 100), None);
        assert_eq!(parse_single_range("bytes=0-0", 0), None);
    }
}

pub async fn post_prepare_upload(
    State(state): State<AppState>,
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    Json(body): Json<PrepareUploadRequest>,
) -> Response {
    if body.files.is_empty() {
        return (StatusCode::BAD_REQUEST, "File list cannot be empty").into_response();
    }
    if body.files.len() > 100 {
        return (
            StatusCode::BAD_REQUEST,
            "Too many files in transfer request (max 100)",
        )
            .into_response();
    }

    state.service.prune_stale_sessions();

    let pending_count = state
        .service
        .sessions
        .iter()
        .filter(|s| matches!(s.state, SessionState::Pending))
        .count();
    if pending_count >= 5 {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            "Too many pending transfer requests",
        )
            .into_response();
    }

    // Peer IP is strictly derived from the genuine TCP socket peer address,
    // never from client-supplied proxy headers (e.g. X-Forwarded-For) to prevent SSRF.
    let sender_ip = peer_addr.ip().to_string();

    let session_id = Uuid::new_v4().to_string();

    let mut files: Vec<IncomingFile> = body
        .files
        .values()
        .map(|fm| {
            let truncated_id = fm.id.chars().take(64).collect::<String>();
            let safe_name = sanitize_filename(&fm.file_name);
            let truncated_name = safe_name.chars().take(255).collect::<String>();
            IncomingFile {
                id: truncated_id,
                file_name: truncated_name,
                size: fm.size,
                file_type: fm.file_type.chars().take(64).collect::<String>(),
            }
        })
        .collect();
    files.sort_by(|a, b| a.id.cmp(&b.id));

    let total_bytes: u64 = files.iter().map(|f| f.size).sum();
    let safe_alias = body.info.alias.chars().take(64).collect::<String>();

    let session = TransferSession {
        session_id: session_id.clone(),
        sender_alias: safe_alias.clone(),
        sender_ip: sender_ip.clone(),
        state: SessionState::Pending,
        files: files.clone(),
        received_files: vec![],
        bytes_received: 0,
        total_bytes,
    };
    state.service.sessions.insert(session_id.clone(), session);

    let (tx, rx) = tokio::sync::oneshot::channel::<bool>();
    state.service.consent_senders.insert(session_id.clone(), tx);

    let brief_files: Vec<IncomingFileBrief> = files
        .iter()
        .map(|f| IncomingFileBrief {
            id: f.id.clone(),
            name: f.file_name.clone(),
            size: f.size,
        })
        .collect();
    let _ = state.app_handle.emit(
        "clypra://transfer-incoming",
        IncomingEventPayload {
            session_id: session_id.clone(),
            sender_alias: safe_alias,
            files: brief_files,
        },
    );

    let accepted = tokio::time::timeout(std::time::Duration::from_secs(60), rx)
        .await
        .unwrap_or(Ok(false))
        .unwrap_or(false);

    state.service.consent_senders.remove(&session_id);

    if !accepted {
        state.service.sessions.remove(&session_id);
        return (StatusCode::FORBIDDEN, Json(json!({"message": "Declined"}))).into_response();
    }

    let mut token_map: HashMap<String, String> = HashMap::new();
    for file in &files {
        token_map.insert(file.id.clone(), Uuid::new_v4().to_string());
    }

    if let Some(mut s) = state.service.sessions.get_mut(&session_id) {
        s.state = SessionState::Accepted;
    }
    for (file_id, token) in &token_map {
        state
            .service
            .file_tokens
            .insert(format!("{}:{}", session_id, file_id), token.clone());
    }

    (
        StatusCode::OK,
        Json(json!({ "sessionId": session_id, "files": token_map })),
    )
        .into_response()
}

fn upload_error_response(err: UploadError) -> Response {
    match err {
        UploadError::Forbidden => (StatusCode::FORBIDDEN, "Invalid token").into_response(),
        UploadError::NotFound(m) => (StatusCode::NOT_FOUND, m).into_response(),
        UploadError::Conflict { received } => {
            (StatusCode::CONFLICT, Json(json!({ "received": received }))).into_response()
        }
        UploadError::InFlight => {
            (StatusCode::CONFLICT, "Upload already in progress").into_response()
        }
        UploadError::TooLarge => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "Upload body exceeded declared file size",
        )
            .into_response(),
        UploadError::BadBody => (StatusCode::BAD_REQUEST, "Body read error").into_response(),
        UploadError::Io(m) => (StatusCode::INTERNAL_SERVER_ERROR, m).into_response(),
    }
}

/// Reports how many bytes of a file the laptop already persisted so a phone can resume.
pub async fn get_upload_status(
    State(state): State<AppState>,
    Query(params): Query<UploadQuery>,
) -> Response {
    match upload_status(&state.service, &params).await {
        Ok((received, total)) => {
            Json(json!({ "received": received, "total": total })).into_response()
        }
        Err(e) => upload_error_response(e),
    }
}

pub async fn post_upload(
    State(state): State<AppState>,
    Query(params): Query<UploadQuery>,
    req: axum::extract::Request,
) -> Response {
    let app = state.app_handle.clone();
    let sid = params.session_id.clone();
    let fid = params.file_id.clone();
    let stream = req.into_body().into_data_stream();

    let outcome = receive_upload_chunk(&state.service, &params, stream, |received, total| {
        let _ = app.emit(
            "clypra://transfer-progress",
            ProgressEventPayload {
                session_id: sid.clone(),
                file_id: fid.clone(),
                bytes_received: received,
                total_bytes: total,
            },
        );
    })
    .await;

    match outcome {
        Ok(ChunkOutcome::Partial { received }) => {
            Json(json!({ "received": received })).into_response()
        }
        Ok(ChunkOutcome::Complete {
            session_complete,
            all_paths,
        }) => {
            if session_complete {
                state.service.prune_stale_sessions();
                let _ = state.app_handle.emit(
                    "clypra://transfer-complete",
                    CompleteEventPayload {
                        session_id: params.session_id.clone(),
                        file_paths: all_paths,
                    },
                );
            }
            StatusCode::NO_CONTENT.into_response()
        }
        Err(e) => {
            log::warn!("[Transfer] Upload chunk rejected: {e:?}");
            upload_error_response(e)
        }
    }
}

pub async fn post_cancel(
    State(state): State<AppState>,
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(params): Query<SessionQuery>,
) -> StatusCode {
    let session_id = &params.session_id;
    let peer_ip = peer_addr.ip().to_string();
    let authorized = {
        let Some(session) = state.service.sessions.get(session_id) else {
            return StatusCode::NOT_FOUND;
        };
        session.sender_ip == peer_ip || is_authorized(&headers, None, &state.service)
    };
    if !authorized {
        return StatusCode::FORBIDDEN;
    }
    state.service.cancel_session(session_id);
    let _ = state.app_handle.emit(
        "clypra://transfer-cancelled",
        CancelledEventPayload {
            session_id: session_id.clone(),
        },
    );
    StatusCode::NO_CONTENT
}

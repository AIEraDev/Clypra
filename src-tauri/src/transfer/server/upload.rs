//! Resumable phone → laptop upload core.
//!
//! A phone browser can suspend page scripts when the screen locks, which kills
//! any in-flight `fetch`. To survive that, the page uploads each file in
//! sequential chunks (`offset` query parameter) and, after any failure or
//! return from the lock screen, asks `upload-status` how many bytes the
//! laptop already persisted and continues from there.
//!
//! This module has no Tauri dependency so the resume logic is unit-testable.

use axum::body::Bytes;
use futures_util::{Stream, StreamExt};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::AsyncWriteExt;

use crate::transfer::server::network::get_non_colliding_path;
use crate::transfer::server::types::UploadQuery;
use crate::transfer::session::SessionState;
use crate::transfer::TransferService;

/// Result of a successfully handled chunk.
#[derive(Debug, PartialEq, Eq)]
pub enum ChunkOutcome {
    /// More bytes are still needed; `received` bytes are persisted.
    Partial { received: u64 },
    /// File is complete. `session_complete` is true when it was the last file.
    Complete {
        session_complete: bool,
        all_paths: Vec<String>,
    },
}

#[derive(Debug, PartialEq, Eq)]
pub enum UploadError {
    Forbidden,
    NotFound(&'static str),
    /// Client offset disagrees with persisted bytes; client must resume from `received`.
    Conflict {
        received: u64,
    },
    /// Another request for the same file is still being written.
    InFlight,
    TooLarge,
    BadBody,
    Io(&'static str),
}

/// Pure offset negotiation. `None` is the legacy whole-file upload (restart at 0).
pub fn decide_offset(persisted: u64, requested: Option<u64>) -> Result<u64, u64> {
    match requested {
        None => Ok(0),
        Some(o) if o == persisted => Ok(o),
        Some(_) => Err(persisted),
    }
}

struct InFlightGuard {
    map: Arc<dashmap::DashMap<String, ()>>,
    key: String,
}

impl InFlightGuard {
    fn acquire(map: &Arc<dashmap::DashMap<String, ()>>, key: &str) -> Option<Self> {
        match map.entry(key.to_string()) {
            dashmap::mapref::entry::Entry::Occupied(_) => None,
            dashmap::mapref::entry::Entry::Vacant(v) => {
                v.insert(());
                Some(Self {
                    map: map.clone(),
                    key: key.to_string(),
                })
            }
        }
    }
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        self.map.remove(&self.key);
    }
}

fn token_key(params: &UploadQuery) -> String {
    format!("{}:{}", params.session_id, params.file_id)
}

fn validate(
    service: &TransferService,
    params: &UploadQuery,
    allow_complete: bool,
) -> Result<(String, u64), UploadError> {
    let valid = service
        .file_tokens
        .get(&token_key(params))
        .map(|t| t.value().as_str() == params.token.as_str())
        .unwrap_or(false);
    if !valid {
        return Err(UploadError::Forbidden);
    }
    let session = service
        .sessions
        .get(&params.session_id)
        .ok_or(UploadError::NotFound("Session not found"))?;
    let state_allowed = matches!(
        session.state,
        SessionState::Accepted | SessionState::InProgress
    ) || (allow_complete && session.state == SessionState::Complete);
    if !state_allowed {
        return Err(UploadError::Forbidden);
    }
    session
        .files
        .iter()
        .find(|f| f.id == params.file_id)
        .map(|f| (f.file_name.clone(), f.size))
        .ok_or(UploadError::NotFound("File not found in session"))
}

async fn persisted_len(service: &TransferService, key: &str) -> u64 {
    let path = service.partial_uploads.get(key).map(|p| p.value().clone());
    match path {
        Some(p) => tokio::fs::metadata(&p).await.map(|m| m.len()).unwrap_or(0),
        None => 0,
    }
}

/// Bytes already persisted for a file (for resume) and its declared size.
pub async fn upload_status(
    service: &TransferService,
    params: &UploadQuery,
) -> Result<(u64, u64), UploadError> {
    let (_, total) = validate(service, params, true)?;
    let key = token_key(params);
    if service.completed_uploads.contains_key(&key) {
        return Ok((total, total));
    }
    Ok((persisted_len(service, &key).await, total))
}

/// Receives one chunk (or a whole legacy file) and appends it at the negotiated offset.
/// Bytes persisted before a dropped connection are kept so the client can resume.
pub async fn receive_upload_chunk<S, E>(
    service: &TransferService,
    params: &UploadQuery,
    mut stream: S,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<ChunkOutcome, UploadError>
where
    S: Stream<Item = Result<Bytes, E>> + Unpin,
{
    let (file_name, total) = validate(service, params, true)?;
    let key = token_key(params);
    let _guard =
        InFlightGuard::acquire(&service.uploads_in_flight, &key).ok_or(UploadError::InFlight)?;

    if service.completed_uploads.contains_key(&key) {
        // Replay after a lost final response: never re-complete the file.
        return Err(UploadError::Conflict { received: total });
    }
    // Reject new writes to a session that is already complete for any other reason.
    if service
        .sessions
        .get(&params.session_id)
        .map(|s| s.state == SessionState::Complete)
        .unwrap_or(true)
    {
        return Err(UploadError::Forbidden);
    }
    let persisted = persisted_len(service, &key).await;
    let offset = decide_offset(persisted, params.offset)
        .map_err(|received| UploadError::Conflict { received })?;
    if offset > total {
        return Err(UploadError::Conflict {
            received: persisted,
        });
    }

    let dest_path: PathBuf = match service.partial_uploads.get(&key).map(|p| p.value().clone()) {
        Some(p) => p,
        None => {
            let dir = service.get_inbox_dir();
            tokio::fs::create_dir_all(&dir)
                .await
                .map_err(|_| UploadError::Io("Cannot create destination directory"))?;
            let p = get_non_colliding_path(&dir, &file_name);
            if !p.starts_with(&dir) {
                return Err(UploadError::BadBody);
            }
            service.partial_uploads.insert(key.clone(), p.clone());
            p
        }
    };

    if let Some(mut s) = service.sessions.get_mut(&params.session_id) {
        s.state = SessionState::InProgress;
        if offset == 0 && persisted > 0 {
            // Legacy restart discards previously counted bytes.
            s.bytes_received = s.bytes_received.saturating_sub(persisted);
        }
    }

    let mut file = if offset == 0 {
        tokio::fs::File::create(&dest_path).await
    } else {
        tokio::fs::OpenOptions::new()
            .append(true)
            .open(&dest_path)
            .await
    }
    .map_err(|_| UploadError::Io("Cannot open file"))?;

    let mut position = offset;
    while let Some(chunk) = stream.next().await {
        let data = match chunk {
            Ok(d) => d,
            Err(_) => {
                // Connection dropped (e.g. phone locked): keep what we have.
                let _ = file.flush().await;
                return Err(UploadError::BadBody);
            }
        };
        if position + data.len() as u64 > total {
            drop(file);
            let _ = tokio::fs::remove_file(&dest_path).await;
            service.partial_uploads.remove(&key);
            return Err(UploadError::TooLarge);
        }
        if file.write_all(&data).await.is_err() {
            let _ = file.flush().await;
            return Err(UploadError::Io("Write failed"));
        }
        position += data.len() as u64;
        if let Some(mut s) = service.sessions.get_mut(&params.session_id) {
            s.bytes_received += data.len() as u64;
        }
        on_progress(position, total);
    }
    let _ = file.flush().await;
    drop(file);

    if position < total {
        return Ok(ChunkOutcome::Partial { received: position });
    }

    let dest_str = dest_path.to_string_lossy().to_string();
    let (session_complete, all_paths) = match service.sessions.get_mut(&params.session_id) {
        Some(mut s) => {
            s.received_files.push(dest_str);
            let done = s.received_files.len() >= s.files.len();
            if done {
                s.state = SessionState::Complete;
            }
            (done, s.received_files.clone())
        }
        None => (false, vec![]),
    };
    service.partial_uploads.remove(&key);
    service.completed_uploads.insert(key, ());
    Ok(ChunkOutcome::Complete {
        session_complete,
        all_paths,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transfer::session::{IncomingFile, TransferSession};
    use futures_util::stream;

    type Chunks = Vec<Result<Bytes, std::io::Error>>;

    fn ok(b: &[u8]) -> Result<Bytes, std::io::Error> {
        Ok(Bytes::copy_from_slice(b))
    }

    fn setup(total: u64) -> (TransferService, UploadQuery, PathBuf) {
        let dir = std::env::temp_dir().join(format!("clypra_upload_{}", uuid::Uuid::new_v4()));
        let svc = TransferService::new();
        svc.set_inbox_dir(dir.clone());
        svc.sessions.insert(
            "s1".into(),
            TransferSession {
                session_id: "s1".into(),
                sender_alias: "t".into(),
                sender_ip: "127.0.0.1".into(),
                state: SessionState::Accepted,
                files: vec![IncomingFile {
                    id: "file-0".into(),
                    file_name: "clip.mp4".into(),
                    size: total,
                    file_type: "video/mp4".into(),
                }],
                received_files: vec![],
                bytes_received: 0,
                total_bytes: total,
            },
        );
        svc.file_tokens.insert("s1:file-0".into(), "tok".into());
        let q = UploadQuery {
            session_id: "s1".into(),
            file_id: "file-0".into(),
            token: "tok".into(),
            offset: Some(0),
        };
        (svc, q, dir)
    }

    fn at(q: &UploadQuery, offset: Option<u64>) -> UploadQuery {
        UploadQuery {
            session_id: q.session_id.clone(),
            file_id: q.file_id.clone(),
            token: q.token.clone(),
            offset,
        }
    }

    #[test]
    fn offset_negotiation() {
        assert_eq!(decide_offset(0, None), Ok(0));
        assert_eq!(decide_offset(100, None), Ok(0)); // legacy restart
        assert_eq!(decide_offset(100, Some(100)), Ok(100));
        assert_eq!(decide_offset(100, Some(40)), Err(100));
        assert_eq!(decide_offset(100, Some(160)), Err(100));
    }

    #[tokio::test]
    async fn chunks_assemble_into_complete_file() {
        let (svc, q, dir) = setup(10);
        let a: Chunks = vec![ok(b"hello")];
        let r = receive_upload_chunk(&svc, &at(&q, Some(0)), stream::iter(a), |_, _| {}).await;
        assert_eq!(r, Ok(ChunkOutcome::Partial { received: 5 }));
        let b: Chunks = vec![ok(b"wor"), ok(b"ld")];
        let r = receive_upload_chunk(&svc, &at(&q, Some(5)), stream::iter(b), |_, _| {}).await;
        match r {
            Ok(ChunkOutcome::Complete {
                session_complete,
                all_paths,
            }) => {
                assert!(session_complete);
                assert_eq!(std::fs::read(&all_paths[0]).unwrap(), b"helloworld");
            }
            other => panic!("unexpected {other:?}"),
        }
        assert!(svc.partial_uploads.is_empty());
        // Lost final response: status reports done and a replay cannot re-complete.
        assert_eq!(upload_status(&svc, &q).await, Ok((10, 10)));
        let replay: Chunks = vec![];
        let r =
            receive_upload_chunk(&svc, &at(&q, Some(10)), stream::iter(replay), |_, _| {}).await;
        assert_eq!(r, Err(UploadError::Conflict { received: 10 }));
        assert_eq!(svc.sessions.get("s1").unwrap().received_files.len(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn dropped_connection_keeps_bytes_and_resumes_without_loss() {
        let (svc, q, dir) = setup(10);
        // Phone locks mid-request: 4 bytes arrive, then the body errors.
        let broken: Chunks = vec![
            ok(b"abcd"),
            Err(std::io::Error::new(
                std::io::ErrorKind::ConnectionReset,
                "lock",
            )),
        ];
        let r = receive_upload_chunk(&svc, &at(&q, Some(0)), stream::iter(broken), |_, _| {}).await;
        assert_eq!(r, Err(UploadError::BadBody));

        // After unlock the page asks for status and resumes from there.
        let (received, total) = upload_status(&svc, &q).await.unwrap();
        assert_eq!((received, total), (4, 10));
        // A stale offset is refused with the truth, never corrupting the file.
        let stale: Chunks = vec![ok(b"XXXXXX")];
        let r = receive_upload_chunk(&svc, &at(&q, Some(0)), stream::iter(stale), |_, _| {}).await;
        assert_eq!(r, Err(UploadError::Conflict { received: 4 }));
        let rest: Chunks = vec![ok(b"efghij")];
        let r = receive_upload_chunk(&svc, &at(&q, Some(4)), stream::iter(rest), |_, _| {}).await;
        match r {
            Ok(ChunkOutcome::Complete { all_paths, .. }) => {
                assert_eq!(std::fs::read(&all_paths[0]).unwrap(), b"abcdefghij");
            }
            other => panic!("unexpected {other:?}"),
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn oversize_body_is_rejected_and_discarded() {
        let (svc, q, dir) = setup(3);
        let big: Chunks = vec![ok(b"toolong")];
        let r = receive_upload_chunk(&svc, &at(&q, Some(0)), stream::iter(big), |_, _| {}).await;
        assert_eq!(r, Err(UploadError::TooLarge));
        assert!(svc.partial_uploads.is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn bad_token_is_forbidden_and_concurrent_writer_is_refused() {
        let (svc, q, dir) = setup(4);
        let mut bad = at(&q, Some(0));
        bad.token = "nope".into();
        let r = receive_upload_chunk(
            &svc,
            &bad,
            stream::iter(Vec::<Result<Bytes, std::io::Error>>::new()),
            |_, _| {},
        )
        .await;
        assert_eq!(r, Err(UploadError::Forbidden));

        let _held = InFlightGuard::acquire(&svc.uploads_in_flight, "s1:file-0").unwrap();
        let r = receive_upload_chunk(
            &svc,
            &q,
            stream::iter(Vec::<Result<Bytes, std::io::Error>>::new()),
            |_, _| {},
        )
        .await;
        assert_eq!(r, Err(UploadError::InFlight));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn empty_file_completes_in_one_request() {
        let (svc, q, dir) = setup(0);
        let r = receive_upload_chunk(
            &svc,
            &at(&q, Some(0)),
            stream::iter(Vec::<Result<Bytes, std::io::Error>>::new()),
            |_, _| {},
        )
        .await;
        assert!(matches!(
            r,
            Ok(ChunkOutcome::Complete {
                session_complete: true,
                ..
            })
        ));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn cancelled_or_rejected_session_refuses_uploads() {
        for bad_state in [
            SessionState::Cancelled,
            SessionState::Rejected,
            SessionState::Pending,
            SessionState::Complete,
        ] {
            let (svc, q, dir) = setup(4);
            svc.sessions.get_mut("s1").unwrap().state = bad_state.clone();
            let chunk: Chunks = vec![ok(b"abcd")];
            let r = receive_upload_chunk(&svc, &at(&q, Some(0)), stream::iter(chunk), |_, _| {}).await;
            assert_eq!(r, Err(UploadError::Forbidden), "state {bad_state:?} must reject upload");
            assert_eq!(svc.sessions.get("s1").unwrap().state, bad_state);
            assert!(svc.partial_uploads.is_empty());
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

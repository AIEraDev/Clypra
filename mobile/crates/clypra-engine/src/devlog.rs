//! End-to-end structured JSONL `dev_logs` writer for mobile (`events.jsonl` +
//! `latest` pointer + path redaction + size rotation), aligned with desktop
//! `src-tauri/src/diagnostics/dev_log.rs` and `AGENTS.md` Invariant 14.

use clypra_engine_api::redact_paths;
use parking_lot::Mutex;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use web_time::{Instant, SystemTime, UNIX_EPOCH};

const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_SESSIONS: usize = 5;

struct DevLogState {
    origin: Instant,
    session_dir: PathBuf,
    writer: BufWriter<File>,
    bytes_written: u64,
    rotation_idx: u32,
}

static DEVLOG: OnceLock<Mutex<Option<DevLogState>>> = OnceLock::new();

fn slot() -> &'static Mutex<Option<DevLogState>> {
    DEVLOG.get_or_init(|| Mutex::new(None))
}

/// Initializes a new JSONL session under `<root_dir>/dev_logs/<session_id>/events.jsonl`
/// and updates `<root_dir>/dev_logs/latest`. Safe to call multiple times (no-op once open).
pub fn init_devlog(root_dir: &str) -> Result<String, String> {
    let mut guard = slot().lock();
    if let Some(state) = guard.as_ref() {
        return Ok(state.session_dir.to_string_lossy().into_owned());
    }

    let dev_logs_root = Path::new(root_dir).join("dev_logs");
    fs::create_dir_all(&dev_logs_root)
        .map_err(|e| format!("Failed to create dev_logs root: {e}"))?;

    let epoch_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let session_name = format!("session-{epoch_ms}");
    let session_dir = dev_logs_root.join(&session_name);
    fs::create_dir_all(&session_dir)
        .map_err(|e| format!("Failed to create dev_logs session dir: {e}"))?;

    let _ = fs::write(dev_logs_root.join("latest"), &session_name);
    prune_old_sessions(&dev_logs_root, &session_name);

    let events_path = session_dir.join("events.jsonl");
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&events_path)
        .map_err(|e| format!("Failed to open events.jsonl: {e}"))?;

    *guard = Some(DevLogState {
        origin: Instant::now(),
        session_dir: session_dir.clone(),
        writer: BufWriter::new(file),
        bytes_written: 0,
        rotation_idx: 0,
    });
    drop(guard);

    log_json("lifecycle", "info", "devlog_session_started", "{}");
    Ok(session_dir.to_string_lossy().into_owned())
}

/// Appends one redacted JSONL event line sharing the session monotonic clock.
pub fn log_json(category: &str, level: &str, msg: &str, fields_json: &str) {
    let mut guard = slot().lock();
    let Some(state) = guard.as_mut() else {
        return;
    };

    let t_ms = state.origin.elapsed().as_secs_f64() * 1000.0;
    let safe_msg = redact_paths(msg).replace('"', "'").replace('\n', " ");
    let safe_fields = if fields_json.trim().starts_with('{') {
        redact_paths(fields_json).replace('\n', " ")
    } else {
        "{}".to_string()
    };

    let line = format!(
        "{{\"t_ms\":{t_ms:.2},\"cat\":\"{category}\",\"lvl\":\"{level}\",\"msg\":\"{safe_msg}\",\"fields\":{safe_fields}}}\n"
    );

    if state.bytes_written + (line.len() as u64) > MAX_FILE_BYTES {
        let _ = state.writer.flush();
        state.rotation_idx += 1;
        let rotated = state
            .session_dir
            .join(format!("events.{}.jsonl", state.rotation_idx));
        let _ = fs::rename(state.session_dir.join("events.jsonl"), rotated);
        if let Ok(new_file) = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(state.session_dir.join("events.jsonl"))
        {
            state.writer = BufWriter::new(new_file);
            state.bytes_written = 0;
        }
    }

    if state.writer.write_all(line.as_bytes()).is_ok() {
        state.bytes_written += line.len() as u64;
        // Flush errors/warn and lifecycle immediately so crashes keep the tail
        if matches!(level, "error" | "warn") || category == "lifecycle" {
            let _ = state.writer.flush();
        } else if state.bytes_written % 4096 < line.len() as u64 {
            let _ = state.writer.flush();
        }
    }
}

/// Returns the active session directory path if initialized.
pub fn active_session_dir() -> Option<String> {
    slot()
        .lock()
        .as_ref()
        .map(|s| s.session_dir.to_string_lossy().into_owned())
}

fn prune_old_sessions(root: &Path, active: &str) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let mut sessions: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| name.starts_with("session-") && name != active)
        .collect();
    sessions.sort();
    while sessions.len() >= MAX_SESSIONS {
        let oldest = sessions.remove(0);
        let _ = fs::remove_dir_all(root.join(oldest));
    }
}

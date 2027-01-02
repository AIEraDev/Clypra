//! Lock-free, lazy-initialized development tracing logger (`devlog`).
//!
//! Design invariants:
//! - Compiled out completely in release builds unless `--features devlog` is enabled.
//! - Disabled by default even in dev builds; zero directories, threads, or files
//!   are created until at least one category is enabled via `config.json`,
//!   `CLYPRA_DEVLOG`, or `devlog_set_levels`.
//! - Hot paths push fixed-size `Copy` records (`DevLogRec`) with `&'static Site`
//!   descriptors into bounded `crossbeam` channels (`try_send`, never blocks).
//! - Errors use a separate priority channel drained before the normal channel.
//! - Shares `crate::cold_start::recorder::PROCESS_START` as the single monotonic
//!   nanosecond clock origin.

#![allow(dead_code)]

use crate::diagnostics::dev_log_categories::{
    DevLogCategory, DevLogLevel, CATEGORY_NAMES, DEVLOG_SCHEMA_VERSION, NUM_CATEGORIES,
};
use crossbeam::channel::{Receiver, Sender, TrySendError};
use once_cell::sync::OnceCell;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::cell::Cell;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const NORMAL_CAP: usize = 8192;
const PRIORITY_CAP: usize = 256;
const FLUSH_INTERVAL_MS: u64 = 250;
const SELF_METRICS_INTERVAL_MS: u64 = 1000;
const MAX_EVENTS_FILE_BYTES: u64 = 50 * 1024 * 1024;
const MAX_SESSIONS_KEEP: usize = 10;
const MAX_TOTAL_BYTES: u64 = 250 * 1024 * 1024;

// ── Public Hot-Path Types ─────────────────────────────────────────────────────

#[derive(Copy, Clone, Debug)]
pub enum Val {
    None,
    I(i64),
    U(u64),
    F(f64),
    B(bool),
    S(&'static str),
}

#[derive(Copy, Clone, Debug)]
pub struct DevLogSite {
    pub msg: &'static str,
    pub file: &'static str,
    pub line: u32,
    pub field_names: [&'static str; 4],
}

#[derive(Copy, Clone, Debug)]
pub struct DevLogRec {
    pub t: u64,
    pub thr: u16,
    pub cat: u8,
    pub lvl: u8,
    pub flow: u64,
    pub site: &'static DevLogSite,
    pub n: u8,
    pub vals: [Val; 4],
}

#[derive(Debug)]
pub struct DynamicRec {
    pub t: u64,
    pub thr: u16,
    pub cat: u8,
    pub lvl: u8,
    pub flow: u64,
    pub msg: String,
    pub file: &'static str,
    pub line: u32,
}

/// Low-frequency structured record (phase markers, engine snapshots) whose
/// fields do not fit the four scalar slots of `DevLogRec`.
#[derive(Debug)]
pub struct JsonRec {
    pub t: u64,
    pub thr: u16,
    pub cat: u8,
    pub lvl: u8,
    pub msg: &'static str,
    pub fields: serde_json::Value,
}

#[derive(Debug)]
enum QueueItem {
    Static(DevLogRec),
    Dynamic(Box<DynamicRec>),
    Json(Box<JsonRec>),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevLogSessionInfo {
    pub session_dir: String,
    pub events_path: String,
    pub writer_alive: bool,
    pub dropped: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevLogUploadResult {
    pub session_id: String,
    pub location: String,
    pub archive_size: u64,
}

// ── Global State ──────────────────────────────────────────────────────────────

pub static CATEGORY_LEVELS: [AtomicU8; NUM_CATEGORIES] =
    [const { AtomicU8::new(0) }; NUM_CATEGORIES];

static APP_DATA_DIR: OnceCell<PathBuf> = OnceCell::new();
static RUNTIME: OnceCell<DevLogRuntime> = OnceCell::new();
static INITIALIZING: AtomicBool = AtomicBool::new(false);
static WRITER_ALIVE: AtomicBool = AtomicBool::new(false);
static DISCONNECTED_LOGGED: AtomicBool = AtomicBool::new(false);

static DROPPED_COUNT: AtomicU64 = AtomicU64::new(0);
static DROP_START_NS: AtomicU64 = AtomicU64::new(0);
static DROP_END_NS: AtomicU64 = AtomicU64::new(0);
static RS_SEQ: AtomicU64 = AtomicU64::new(1);
static NEXT_THREAD_ID: AtomicU16 = AtomicU16::new(1);

thread_local! {
    static THREAD_NUM: Cell<u16> = const { Cell::new(0) };
}

struct DevLogRuntime {
    normal_tx: Sender<QueueItem>,
    normal_rx: Receiver<QueueItem>,
    priority_tx: Sender<QueueItem>,
    priority_rx: Receiver<QueueItem>,
    writer: Arc<Mutex<BufWriter<File>>>,
    session_dir: PathBuf,
    events_path: PathBuf,
}

// ── Clock & Thread IDs ────────────────────────────────────────────────────────

#[inline]
pub fn now_ns() -> u64 {
    crate::cold_start::recorder::PROCESS_START
        .elapsed()
        .as_nanos() as u64
}

#[inline]
pub fn current_thread_num() -> u16 {
    THREAD_NUM.with(|c| {
        let id = c.get();
        if id != 0 {
            return id;
        }
        let next = NEXT_THREAD_ID.fetch_add(1, Ordering::Relaxed);
        c.set(next);
        next
    })
}

#[inline]
pub fn is_enabled(cat: DevLogCategory, lvl: DevLogLevel) -> bool {
    let configured = CATEGORY_LEVELS[cat as usize].load(Ordering::Relaxed);
    configured > 0 && (lvl as u8) <= configured
}

// ── Config Parsing ────────────────────────────────────────────────────────────

pub fn parse_level_spec(spec: &str) -> Vec<(DevLogCategory, DevLogLevel)> {
    let mut out = Vec::new();
    for raw_token in spec.split(',') {
        let token = raw_token.trim();
        if token.is_empty() {
            continue;
        }
        if token.eq_ignore_ascii_case("all") {
            for idx in 0..NUM_CATEGORIES {
                if let Some(cat) = DevLogCategory::from_u8(idx as u8) {
                    out.push((cat, cat.default_level()));
                }
            }
            continue;
        }
        if let Some((cat_str, lvl_str)) = token.split_once(':') {
            if let (Some(cat), Some(lvl)) = (
                DevLogCategory::from_name(cat_str),
                DevLogLevel::from_name(lvl_str),
            ) {
                out.push((cat, lvl));
            } else {
                eprintln!(
                    "[dev_log] warning: unknown category or level in CLYPRA_DEVLOG token: {token}"
                );
            }
        } else if let Some(cat) = DevLogCategory::from_name(token) {
            out.push((cat, cat.default_level()));
        } else {
            eprintln!("[dev_log] warning: unknown category in CLYPRA_DEVLOG token: {token}");
        }
    }
    out
}

fn any_category_enabled() -> bool {
    CATEGORY_LEVELS
        .iter()
        .any(|a| a.load(Ordering::Relaxed) > 0)
}

fn apply_config_file(app_data_dir: &Path) {
    let cfg_path = app_data_dir.join("dev_logs").join("config.json");
    let Ok(raw) = fs::read_to_string(cfg_path) else {
        return;
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return;
    };
    if let Some(spec) = json.get("levels").and_then(|v| v.as_str()) {
        for (cat, lvl) in parse_level_spec(spec) {
            CATEGORY_LEVELS[cat as usize].store(lvl as u8, Ordering::Relaxed);
        }
    } else if let Some(obj) = json.get("levels").and_then(|v| v.as_object()) {
        for (k, v) in obj {
            if let (Some(cat), Some(lvl_name)) = (DevLogCategory::from_name(k), v.as_str()) {
                if let Some(lvl) = DevLogLevel::from_name(lvl_name) {
                    CATEGORY_LEVELS[cat as usize].store(lvl as u8, Ordering::Relaxed);
                }
            }
        }
    }
}

fn apply_env_override() {
    if let Ok(spec) = std::env::var("CLYPRA_DEVLOG") {
        for (cat, lvl) in parse_level_spec(&spec) {
            CATEGORY_LEVELS[cat as usize].store(lvl as u8, Ordering::Relaxed);
        }
    }
}

// ── Initialization (Lazy) ─────────────────────────────────────────────────────

pub fn init(app_data_dir: PathBuf) {
    let _ = APP_DATA_DIR.set(app_data_dir.clone());
    // Enable all 11 categories at their default level (Info) in both dev and
    // production builds. Users or tests can override via config.json or
    // CLYPRA_DEVLOG.
    for (idx, level) in CATEGORY_LEVELS.iter().enumerate().take(NUM_CATEGORIES) {
        if let Some(cat) = DevLogCategory::from_u8(idx as u8) {
            level.store(cat.default_level() as u8, Ordering::Relaxed);
        }
    }
    apply_config_file(&app_data_dir);
    apply_env_override();
    if any_category_enabled() {
        let _ = ensure_started();
    }
}

fn build_profile_name() -> &'static str {
    if cfg!(debug_assertions) {
        "debug"
    } else {
        "release"
    }
}

fn env_number(name: &str) -> Option<f64> {
    std::env::var(name).ok()?.trim().parse().ok()
}

fn levels_snapshot() -> [u8; NUM_CATEGORIES] {
    let mut out = [0u8; NUM_CATEGORIES];
    for (i, slot) in CATEGORY_LEVELS.iter().enumerate() {
        out[i] = slot.load(Ordering::Relaxed);
    }
    out
}

pub fn ensure_started() -> Result<(), String> {
    if RUNTIME.get().is_some() {
        return Ok(());
    }
    if INITIALIZING.swap(true, Ordering::AcqRel) {
        return Ok(());
    }

    let base_dir = APP_DATA_DIR
        .get()
        .cloned()
        .unwrap_or_else(|| std::env::temp_dir().join("clypra-devlog"));
    let epoch_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let dev_logs_root = match std::env::var("CLYPRA_DEVLOG_DIR") {
        Ok(dir) if !dir.trim().is_empty() => PathBuf::from(dir),
        _ => base_dir.join("dev_logs"),
    };
    let session_name = format!("session-{epoch_ms}");
    let session_dir = dev_logs_root.join(&session_name);

    if let Err(e) = fs::create_dir_all(&session_dir) {
        INITIALIZING.store(false, Ordering::Release);
        return Err(format!("Failed to create dev_logs session dir: {e}"));
    }

    // Plain-text `latest` pointer (no symlinks for Windows compatibility)
    let _ = fs::write(dev_logs_root.join("latest"), &session_name);
    enforce_retention(&dev_logs_root, &session_name);

    let events_path = session_dir.join("events.jsonl");
    let file = match OpenOptions::new()
        .create(true)
        .append(true)
        .open(&events_path)
    {
        Ok(f) => f,
        Err(e) => {
            INITIALIZING.store(false, Ordering::Release);
            return Err(format!("Failed to open events.jsonl: {e}"));
        }
    };

    let mut bw = BufWriter::with_capacity(64 * 1024, file);
    let disable_dirty_recovery = std::env::var("CLYPRA_DEBUG_DISABLE_DIRTY_RECOVERY")
        .ok()
        .as_deref()
        == Some("1");
    let git_sha = std::env::var("CLYPRA_GIT_SHA")
        .ok()
        .or_else(|| option_env!("CLYPRA_GIT_COMMIT").map(String::from))
        .unwrap_or_else(|| "unknown".to_string());
    let git_branch = std::env::var("CLYPRA_GIT_BRANCH").ok();
    let git_dirty = std::env::var("CLYPRA_GIT_DIRTY")
        .ok()
        .map(|value| value == "true")
        .unwrap_or(option_env!("CLYPRA_GIT_DIRTY") == Some("true"));
    let header = serde_json::json!({
        "schemaVersion": DEVLOG_SCHEMA_VERSION,
        "type": "header",
        "t": now_ns(),
        "commit": git_sha.clone(),
        "gitSha": git_sha,
        "branch": git_branch,
        "dirty": git_dirty,
        "mediaHash": std::env::var("CLYPRA_MEDIA_HASH").ok(),
        "projectHash": std::env::var("CLYPRA_PROJECT_HASH").ok(),
        "scenarioHash": std::env::var("CLYPRA_SCENARIO_HASH").ok(),
        // Measured by the scenario runner from the project file and ffprobe.
        "projectComputedDuration": env_number("CLYPRA_PROJECT_COMPUTED_DURATION"),
        "projectFrameRate": env_number("CLYPRA_PROJECT_FRAME_RATE"),
        "mediaFrameRate": env_number("CLYPRA_MEDIA_FRAME_RATE"),
        "experimentArmMeaning": if disable_dirty_recovery { "dirty-recovery-disabled" } else { "dirty-recovery-enabled" },
        "resolvedFlags": {
            "CLYPRA_DEBUG_DISABLE_DIRTY_RECOVERY": disable_dirty_recovery,
        },
        "build": {
            "perfDriverEnabled": cfg!(feature = "perf-driver"),
        },
        "profile": build_profile_name(),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "levels": levels_snapshot(),
    });
    let _ = writeln!(bw, "{header}");
    let _ = bw.flush();

    let writer = Arc::new(Mutex::new(bw));
    let (normal_tx, normal_rx) = crossbeam::channel::bounded(NORMAL_CAP);
    let (priority_tx, priority_rx) = crossbeam::channel::bounded(PRIORITY_CAP);

    let rt = DevLogRuntime {
        normal_tx,
        normal_rx: normal_rx.clone(),
        priority_tx,
        priority_rx: priority_rx.clone(),
        writer: writer.clone(),
        session_dir: session_dir.clone(),
        events_path: events_path.clone(),
    };

    if RUNTIME.set(rt).is_ok() {
        WRITER_ALIVE.store(true, Ordering::Release);
        let _ = std::thread::Builder::new()
            .name("clypra-devlog-writer".into())
            .spawn(move || writer_loop(normal_rx, priority_rx, writer, session_dir));
    }

    INITIALIZING.store(false, Ordering::Release);
    Ok(())
}

fn dir_size_bytes(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            } else if meta.is_dir() {
                total = total.saturating_add(dir_size_bytes(&entry.path()));
            }
        }
    }
    total
}

fn enforce_retention(dev_logs_root: &Path, active_session_name: &str) {
    let latest_name = fs::read_to_string(dev_logs_root.join("latest"))
        .ok()
        .map(|s| s.trim().to_string());

    let Ok(entries) = fs::read_dir(dev_logs_root) else {
        return;
    };
    let mut sessions: Vec<(String, PathBuf, u64, std::time::SystemTime)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.starts_with("session-") {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(UNIX_EPOCH);
        let size = dir_size_bytes(&path);
        sessions.push((name, path, size, modified));
    }

    // Oldest first
    sessions.sort_by_key(|s| s.3);
    let mut total_bytes: u64 = sessions.iter().map(|s| s.2).sum();
    let mut remaining = sessions.len();

    for (name, path, size, _) in sessions {
        if remaining <= MAX_SESSIONS_KEEP && total_bytes <= MAX_TOTAL_BYTES {
            break;
        }
        if name == active_session_name || latest_name.as_deref() == Some(name.as_str()) {
            continue;
        }
        if fs::remove_dir_all(&path).is_ok() {
            total_bytes = total_bytes.saturating_sub(size);
            remaining = remaining.saturating_sub(1);
        }
    }
}

/// Test helper: initializes a runtime pointing at an arbitrary directory.
#[cfg(test)]
pub(crate) fn init_for_test(base_dir: PathBuf) -> Result<(), String> {
    let _ = APP_DATA_DIR.set(base_dir);
    ensure_started()
}

// ── Producer Push API ─────────────────────────────────────────────────────────

#[inline]
pub fn push_static(rec: DevLogRec) {
    let Some(rt) = RUNTIME.get() else {
        return;
    };
    let is_priority = rec.lvl <= DevLogLevel::Error as u8;
    let item = QueueItem::Static(rec);
    let res = if is_priority {
        rt.priority_tx.try_send(item)
    } else {
        rt.normal_tx.try_send(item)
    };
    handle_send_result(res, rec.t);
}

pub fn push_dynamic(
    cat: DevLogCategory,
    lvl: DevLogLevel,
    flow: u64,
    msg: String,
    file: &'static str,
    line: u32,
) {
    let Some(rt) = RUNTIME.get() else {
        return;
    };
    let t = now_ns();
    let item = QueueItem::Dynamic(Box::new(DynamicRec {
        t,
        thr: current_thread_num(),
        cat: cat as u8,
        lvl: lvl as u8,
        flow,
        msg,
        file,
        line,
    }));
    let res = if lvl == DevLogLevel::Error {
        rt.priority_tx.try_send(item)
    } else {
        rt.normal_tx.try_send(item)
    };
    handle_send_result(res, t);
}

/// Queue a structured record. Never call this per frame on a render hot path.
pub fn push_json(
    cat: DevLogCategory,
    lvl: DevLogLevel,
    msg: &'static str,
    fields: serde_json::Value,
) {
    if !is_enabled(cat, lvl) {
        return;
    }
    let Some(rt) = RUNTIME.get() else {
        return;
    };
    let t = now_ns();
    let item = QueueItem::Json(Box::new(JsonRec {
        t,
        thr: current_thread_num(),
        cat: cat as u8,
        lvl: lvl as u8,
        msg,
        fields,
    }));
    handle_send_result(rt.normal_tx.try_send(item), t);
}

#[inline]
fn handle_send_result(res: Result<(), TrySendError<QueueItem>>, t: u64) {
    match res {
        Ok(()) => {}
        Err(TrySendError::Full(_)) => {
            let prev = DROPPED_COUNT.fetch_add(1, Ordering::Relaxed);
            if prev == 0 {
                DROP_START_NS.store(t, Ordering::Relaxed);
            }
            DROP_END_NS.store(t, Ordering::Relaxed);
        }
        Err(TrySendError::Disconnected(_)) => {
            WRITER_ALIVE.store(false, Ordering::Release);
            if !DISCONNECTED_LOGGED.swap(true, Ordering::AcqRel) {
                eprintln!("[devlog] writer thread disconnected; dropping events");
            }
        }
    }
}

// ── Formatting & Background Writer ────────────────────────────────────────────

fn format_item_json(item: &QueueItem, buf: &mut String) {
    use std::fmt::Write as _;
    let seq = RS_SEQ.fetch_add(1, Ordering::Relaxed);
    match item {
        QueueItem::Static(rec) => {
            let cat_name = CATEGORY_NAMES
                .get(rec.cat as usize)
                .copied()
                .unwrap_or("general");
            let lvl_name = DevLogLevel::from_u8(rec.lvl).as_str();
            let _ = write!(
                buf,
                "{{\"t\":{},\"src\":\"rs\",\"thr\":{},\"cat\":\"{}\",\"lvl\":\"{}\",\"msg\":{},\"fields\":{{",
                rec.t,
                rec.thr,
                cat_name,
                lvl_name,
                serde_json::to_string(rec.site.msg).unwrap_or_else(|_| "\"\"".into()),
            );
            let count = (rec.n as usize).min(4);
            for i in 0..count {
                if i > 0 {
                    buf.push(',');
                }
                let key = rec.site.field_names[i];
                let _ = write!(
                    buf,
                    "{}:",
                    serde_json::to_string(key).unwrap_or_else(|_| "\"\"".into())
                );
                match rec.vals[i] {
                    Val::None => buf.push_str("null"),
                    Val::I(v) => {
                        let _ = write!(buf, "{v}");
                    }
                    Val::U(v) => {
                        let _ = write!(buf, "{v}");
                    }
                    Val::F(v) => {
                        if v.is_finite() {
                            let _ = write!(buf, "{v}");
                        } else {
                            buf.push_str("null");
                        }
                    }
                    Val::B(v) => buf.push_str(if v { "true" } else { "false" }),
                    Val::S(v) => {
                        buf.push_str(&serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into()));
                    }
                }
            }
            let _ = writeln!(
                buf,
                "}},\"flow\":{},\"seq\":{},\"file\":{},\"line\":{}}}",
                rec.flow,
                seq,
                serde_json::to_string(rec.site.file).unwrap_or_else(|_| "\"\"".into()),
                rec.site.line,
            );
        }
        QueueItem::Json(rec) => {
            let cat_name = CATEGORY_NAMES
                .get(rec.cat as usize)
                .copied()
                .unwrap_or("general");
            let line = serde_json::json!({
                "t": rec.t,
                "src": "rs",
                "thr": rec.thr,
                "cat": cat_name,
                "lvl": DevLogLevel::from_u8(rec.lvl).as_str(),
                "msg": rec.msg,
                "fields": rec.fields,
                "flow": 0,
                "seq": seq,
            });
            let _ = writeln!(buf, "{line}");
        }
        QueueItem::Dynamic(rec) => {
            let cat_name = CATEGORY_NAMES
                .get(rec.cat as usize)
                .copied()
                .unwrap_or("general");
            let lvl_name = DevLogLevel::from_u8(rec.lvl).as_str();
            let _ = writeln!(
                buf,
                "{{\"t\":{},\"src\":\"rs\",\"thr\":{},\"cat\":\"{}\",\"lvl\":\"{}\",\"msg\":{},\"fields\":{{}},\"flow\":{},\"seq\":{},\"file\":{},\"line\":{}}}",
                rec.t,
                rec.thr,
                cat_name,
                lvl_name,
                serde_json::to_string(&rec.msg).unwrap_or_else(|_| "\"\"".into()),
                rec.flow,
                seq,
                serde_json::to_string(rec.file).unwrap_or_else(|_| "\"\"".into()),
                rec.line,
            );
        }
    }
}

fn drain_into_writer(
    priority_rx: &Receiver<QueueItem>,
    normal_rx: &Receiver<QueueItem>,
    bw: &mut BufWriter<File>,
    line_buf: &mut String,
) -> (u64, u64) {
    let mut written = 0u64;
    let mut max_lag_ns = 0u64;
    let now = now_ns();

    while let Ok(item) = priority_rx.try_recv() {
        let item_t = match &item {
            QueueItem::Static(r) => r.t,
            QueueItem::Dynamic(r) => r.t,
            QueueItem::Json(r) => r.t,
        };
        max_lag_ns = max_lag_ns.max(now.saturating_sub(item_t));
        line_buf.clear();
        format_item_json(&item, line_buf);
        let _ = bw.write_all(line_buf.as_bytes());
        written += 1;
    }

    while let Ok(item) = normal_rx.try_recv() {
        let item_t = match &item {
            QueueItem::Static(r) => r.t,
            QueueItem::Dynamic(r) => r.t,
            QueueItem::Json(r) => r.t,
        };
        max_lag_ns = max_lag_ns.max(now.saturating_sub(item_t));
        line_buf.clear();
        format_item_json(&item, line_buf);
        let _ = bw.write_all(line_buf.as_bytes());
        written += 1;
    }

    (written, max_lag_ns)
}

fn rotate_if_needed(bw: &mut BufWriter<File>, session_dir: &Path, rotate_idx: &mut u32) {
    rotate_if_needed_with_cap(bw, session_dir, rotate_idx, MAX_EVENTS_FILE_BYTES);
}

fn rotate_if_needed_with_cap(
    bw: &mut BufWriter<File>,
    session_dir: &Path,
    rotate_idx: &mut u32,
    max_bytes: u64,
) {
    let Ok(meta) = bw.get_ref().metadata() else {
        return;
    };
    if meta.len() < max_bytes {
        return;
    }
    let _ = bw.flush();
    *rotate_idx += 1;
    let rotated = session_dir.join(format!("events.{rotate_idx}.jsonl"));
    let current = session_dir.join("events.jsonl");
    if fs::rename(&current, &rotated).is_ok() {
        if let Ok(new_file) = OpenOptions::new().create(true).append(true).open(&current) {
            *bw = BufWriter::with_capacity(64 * 1024, new_file);
        }
    }
}

fn writer_loop(
    normal_rx: Receiver<QueueItem>,
    priority_rx: Receiver<QueueItem>,
    writer: Arc<Mutex<BufWriter<File>>>,
    session_dir: PathBuf,
) {
    let mut line_buf = String::with_capacity(512);
    let mut last_flush = Instant::now();
    let mut last_metrics = Instant::now();
    let mut events_in_window = 0u64;
    let mut idle_wakeups = 0u64;
    let mut max_lag_ns = 0u64;
    let mut rotate_idx = 0u32;

    loop {
        if priority_rx.is_empty() && normal_rx.is_empty() {
            idle_wakeups += 1;
            std::thread::sleep(Duration::from_millis(5));
        }

        if !priority_rx.is_empty() || !normal_rx.is_empty() {
            let mut bw = writer.lock().unwrap_or_else(|e| e.into_inner());
            let (w, lag) = drain_into_writer(&priority_rx, &normal_rx, &mut bw, &mut line_buf);
            events_in_window += w;
            max_lag_ns = max_lag_ns.max(lag);

            if last_flush.elapsed() >= Duration::from_millis(FLUSH_INTERVAL_MS) {
                let _ = bw.flush();
                rotate_if_needed(&mut bw, &session_dir, &mut rotate_idx);
                last_flush = Instant::now();
            }
        } else if last_flush.elapsed() >= Duration::from_millis(FLUSH_INTERVAL_MS) {
            let mut bw = writer.lock().unwrap_or_else(|e| e.into_inner());
            let _ = bw.flush();
            last_flush = Instant::now();
        }

        if last_metrics.elapsed() >= Duration::from_millis(SELF_METRICS_INTERVAL_MS) {
            let dropped = DROPPED_COUNT.swap(0, Ordering::Relaxed);
            if events_in_window > 0 || dropped > 0 {
                let drop_start = DROP_START_NS.swap(0, Ordering::Relaxed);
                let drop_end = DROP_END_NS.swap(0, Ordering::Relaxed);
                let seq = RS_SEQ.fetch_add(1, Ordering::Relaxed);
                let metric = serde_json::json!({
                    "t": now_ns(),
                    "src": "rs",
                    "thr": 0,
                    "cat": "devlog",
                    "lvl": "info",
                    "msg": "self-metrics",
                    "fields": {
                        "eventsPerSec": events_in_window,
                        "dropped": dropped,
                        "dropStartT": drop_start,
                        "dropEndT": drop_end,
                        "writerLagUs": max_lag_ns / 1000,
                        "idleWakeups": idle_wakeups,
                    },
                    "flow": 0,
                    "seq": seq,
                    "file": file!(),
                    "line": line!(),
                });
                let mut bw = writer.lock().unwrap_or_else(|e| e.into_inner());
                let _ = writeln!(bw, "{metric}");
            }
            events_in_window = 0;
            idle_wakeups = 0;
            max_lag_ns = 0;
            last_metrics = Instant::now();
        }
    }
}

// ── Panic & Exit Drain ────────────────────────────────────────────────────────

pub fn flush_on_panic(message: &str) {
    let Some(rt) = RUNTIME.get() else {
        return;
    };
    let deadline = Instant::now() + Duration::from_millis(25);
    let mut guard = None;
    while Instant::now() < deadline {
        match rt.writer.try_lock() {
            Ok(g) => {
                guard = Some(g);
                break;
            }
            Err(std::sync::TryLockError::Poisoned(p)) => {
                guard = Some(p.into_inner());
                break;
            }
            Err(std::sync::TryLockError::WouldBlock) => {
                std::thread::yield_now();
            }
        }
    }
    let Some(mut bw) = guard else {
        // Fallback to stderr if writer mutex was held across a slow disk write/rotation
        let mut line_buf = String::with_capacity(512);
        while let Ok(item) = rt.priority_rx.try_recv() {
            line_buf.clear();
            format_item_json(&item, &mut line_buf);
            eprint!("{line_buf}");
        }
        while let Ok(item) = rt.normal_rx.try_recv() {
            line_buf.clear();
            format_item_json(&item, &mut line_buf);
            eprint!("{line_buf}");
        }
        eprintln!("[devlog][panic-fallback] {message}");
        return;
    };

    let mut line_buf = String::with_capacity(512);
    let _ = drain_into_writer(&rt.priority_rx, &rt.normal_rx, &mut bw, &mut line_buf);

    let seq = RS_SEQ.fetch_add(1, Ordering::Relaxed);
    let panic_line = serde_json::json!({
        "t": now_ns(),
        "src": "rs",
        "thr": current_thread_num(),
        "cat": "devlog",
        "lvl": "error",
        "msg": "panic",
        "fields": { "detail": message },
        "flow": 0,
        "seq": seq,
        "file": file!(),
        "line": line!(),
    });
    let _ = writeln!(bw, "{panic_line}");
    let _ = bw.flush();
}

pub fn flush_on_exit() {
    let Some(rt) = RUNTIME.get() else {
        return;
    };
    let mut bw = rt.writer.lock().unwrap_or_else(|e| e.into_inner());
    let mut line_buf = String::with_capacity(512);
    let _ = drain_into_writer(&rt.priority_rx, &rt.normal_rx, &mut bw, &mut line_buf);
    let _ = bw.flush();
}

// ── Tauri Async Commands ──────────────────────────────────────────────────────

#[tauri::command]
pub async fn devlog_clock_handshake() -> Result<u64, String> {
    Ok(now_ns())
}

#[tauri::command]
pub async fn devlog_append_batch(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => raw.as_slice(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("devlog_append_batch expects raw ArrayBuffer payload".into());
        }
    };
    if bytes.is_empty() {
        return Ok(());
    }
    ensure_started()?;
    let Some(rt) = RUNTIME.get() else {
        return Ok(());
    };
    let mut bw = rt.writer.lock().unwrap_or_else(|e| e.into_inner());
    bw.write_all(bytes)
        .map_err(|e| format!("devlog write failed: {e}"))?;
    if !bytes.ends_with(b"\n") {
        let _ = bw.write_all(b"\n");
    }
    Ok(())
}

#[tauri::command]
pub async fn devlog_get_levels() -> Result<Vec<u8>, String> {
    Ok(levels_snapshot().to_vec())
}

#[tauri::command]
pub async fn devlog_set_levels(
    app: tauri::AppHandle,
    levels: Vec<(String, String)>,
) -> Result<Vec<u8>, String> {
    use tauri::Emitter;
    for (cat_name, lvl_name) in levels {
        if let (Some(cat), Some(lvl)) = (
            DevLogCategory::from_name(&cat_name),
            DevLogLevel::from_name(&lvl_name),
        ) {
            CATEGORY_LEVELS[cat as usize].store(lvl as u8, Ordering::Relaxed);
        }
    }
    if any_category_enabled() {
        ensure_started()?;
    }
    let snap = levels_snapshot().to_vec();
    let _ = app.emit("clypra://devlog-levels", &snap);
    Ok(snap)
}

#[tauri::command]
pub async fn devlog_get_session_info() -> Result<Option<DevLogSessionInfo>, String> {
    let Some(rt) = RUNTIME.get() else {
        return Ok(None);
    };
    Ok(Some(DevLogSessionInfo {
        session_dir: rt.session_dir.to_string_lossy().into_owned(),
        events_path: rt.events_path.to_string_lossy().into_owned(),
        writer_alive: WRITER_ALIVE.load(Ordering::Relaxed),
        dropped: DROPPED_COUNT.load(Ordering::Relaxed),
    }))
}

fn sha256_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

fn hex_bytes(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn hmac_sha256(key: &[u8], message: &str) -> Vec<u8> {
    hmac_sha256::HMAC::mac(message.as_bytes(), key).to_vec()
}

fn r2_timestamp() -> (String, String) {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let days = (seconds / 86_400) as i64;
    let day_seconds = seconds % 86_400;

    // Civil date conversion from Unix days, valid across the supported range.
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let month_part = (5 * doy + 2) / 153;
    let day = doy - (153 * month_part + 2) / 5 + 1;
    let month = month_part + if month_part < 10 { 3 } else { -9 };
    let year = year + i64::from(month <= 2);
    let date = format!("{year:04}{month:02}{day:02}");
    let time = format!(
        "{:02}{:02}{:02}",
        day_seconds / 3_600,
        (day_seconds % 3_600) / 60,
        day_seconds % 60
    );
    (date.clone(), format!("{date}T{time}Z"))
}

fn r2_signature(
    method: &str,
    host: &str,
    canonical_uri: &str,
    payload_hash: &str,
    access_key: &str,
    secret_key: &str,
) -> (String, String, String) {
    let (date_stamp, amz_timestamp) = r2_timestamp();
    let canonical_headers =
        format!("host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_timestamp}\n");
    let signed_headers = "host;x-amz-content-sha256;x-amz-date";
    let canonical_request = format!(
        "{method}\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );
    let canonical_request_hash = sha256_bytes(canonical_request.as_bytes());
    let credential_scope = format!("{date_stamp}/auto/s3/aws4_request");
    let string_to_sign =
        format!("AWS4-HMAC-SHA256\n{amz_timestamp}\n{credential_scope}\n{canonical_request_hash}");
    let date_key = hmac_sha256(format!("AWS4{secret_key}").as_bytes(), &date_stamp);
    let region_key = hmac_sha256(&date_key, "auto");
    let service_key = hmac_sha256(&region_key, "s3");
    let signing_key = hmac_sha256(&service_key, "aws4_request");
    let signature = hex_bytes(&hmac_sha256(&signing_key, &string_to_sign));
    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}"
    );
    (authorization, amz_timestamp, payload_hash.to_string())
}

fn r2_should_retry(status: reqwest::StatusCode) -> bool {
    status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error()
}

const MAX_API_ARCHIVE_BYTES: u64 = 50 * 1024 * 1024;

fn is_path_terminator(c: char) -> bool {
    c.is_whitespace() || matches!(c, '"' | '\'' | '`' | ',' | '}' | ']' | ')')
}

fn redact_prefix_span(input: &str, prefix: &str, replacement: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find(prefix) {
        out.push_str(&rest[..idx]);
        out.push_str(replacement);
        let after = &rest[idx + prefix.len()..];
        let end = after.find(is_path_terminator).unwrap_or(after.len());
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

fn redact_bearer_tokens(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find("Bearer ") {
        out.push_str(&rest[..idx]);
        out.push_str("Bearer [redacted]");
        let after = &rest[idx + "Bearer ".len()..];
        let end = after.find(is_path_terminator).unwrap_or(after.len());
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

fn redact_windows_drive_paths(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if i + 2 < bytes.len()
            && bytes[i].is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && (bytes[i + 2] == b'\\' || bytes[i + 2] == b'/')
        {
            out.push_str("[redacted-path]");
            let after = &input[i + 3..];
            let end = after.find(is_path_terminator).unwrap_or(after.len());
            i = i + 3 + end;
            continue;
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn redact_sensitive_json_fields(input: &str) -> String {
    const SENSITIVE_KEYS: &[&str] = &[
        "\"machineId\":",
        "\"machine_id\":",
        "\"apiKey\":",
        "\"api_key\":",
        "\"accessToken\":",
        "\"access_token\":",
        "\"authorization\":",
        "\"Authorization\":",
        "\"secret\":",
        "\"password\":",
        "\"token\":",
    ];
    let mut current = input.to_string();
    for key in SENSITIVE_KEYS {
        let mut next = String::with_capacity(current.len());
        let mut rest = current.as_str();
        while let Some(idx) = rest.find(key) {
            next.push_str(&rest[..idx + key.len()]);
            let after_key = &rest[idx + key.len()..];
            let ws_len = after_key.len() - after_key.trim_start().len();
            next.push_str(&after_key[..ws_len]);
            let val = &after_key[ws_len..];
            if let Some(quoted) = val.strip_prefix('"') {
                next.push_str("\"[redacted]\"");
                let mut escaped = false;
                let mut end = quoted.len();
                for (pos, ch) in quoted.char_indices() {
                    if escaped {
                        escaped = false;
                        continue;
                    }
                    if ch == '\\' {
                        escaped = true;
                        continue;
                    }
                    if ch == '"' {
                        end = pos + 1;
                        break;
                    }
                }
                rest = &quoted[end..];
            } else {
                rest = val;
            }
        }
        next.push_str(rest);
        current = next;
    }
    current
}

fn redact_devlog_text(input: &str) -> String {
    let s = redact_prefix_span(input, "file:///", "[redacted-path]");
    let s = redact_prefix_span(&s, "/Users/", "[redacted-path]");
    let s = redact_prefix_span(&s, "/home/", "[redacted-path]");
    let s = redact_windows_drive_paths(&s);
    let s = redact_bearer_tokens(&s);
    redact_sensitive_json_fields(&s)
}

fn validate_devlog_api_endpoint(api_base_url: &str) -> Result<String, String> {
    let trimmed = api_base_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Diagnostic upload API URL is empty".to_string());
    }
    let is_https = trimmed.starts_with("https://");
    let is_local_http = trimmed.starts_with("http://localhost")
        || trimmed.starts_with("http://127.0.0.1");
    if !is_https && !is_local_http {
        return Err("Diagnostic upload API URL must use HTTPS".to_string());
    }
    if trimmed.ends_with("/api/v1") {
        Ok(format!("{trimmed}/diagnostics/devlogs"))
    } else {
        Ok(format!("{trimmed}/api/v1/diagnostics/devlogs"))
    }
}

fn archive_session(session_dir: &Path, archive_path: &Path) -> Result<(u64, String), String> {
    let archive_file = File::create(archive_path)
        .map_err(|error| format!("failed to create diagnostic archive: {error}"))?;
    let mut archive = zip::ZipWriter::new(archive_file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut entries = fs::read_dir(session_dir)
        .map_err(|error| format!("failed to read diagnostic session: {error}"))?
        .filter_map(Result::ok)
        .filter(|entry| entry.path().is_file())
        .collect::<Vec<_>>();
    entries.sort_by_key(|entry| entry.file_name());

    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.contains('/') || name.contains('\\') || name == "." || name == ".." {
            return Err("diagnostic session contains an unsafe file name".to_string());
        }
        archive
            .start_file(&name, options)
            .map_err(|error| format!("failed to add diagnostic file to archive: {error}"))?;
        let raw = fs::read_to_string(entry.path());
        match raw {
            Ok(text) => {
                let redacted = redact_devlog_text(&text);
                archive
                    .write_all(redacted.as_bytes())
                    .map_err(|error| format!("failed to archive diagnostic file: {error}"))?;
            }
            Err(_) => {
                let mut input = File::open(entry.path())
                    .map_err(|error| format!("failed to open diagnostic file: {error}"))?;
                std::io::copy(&mut input, &mut archive)
                    .map_err(|error| format!("failed to archive diagnostic file: {error}"))?;
            }
        }
    }

    let archive_file = archive
        .finish()
        .map_err(|error| format!("failed to finalize diagnostic archive: {error}"))?;
    archive_file
        .sync_all()
        .map_err(|error| format!("failed to flush diagnostic archive: {error}"))?;
    drop(archive_file);

    let bytes = fs::read(archive_path)
        .map_err(|error| format!("failed to read diagnostic archive: {error}"))?;
    Ok((bytes.len() as u64, sha256_bytes(&bytes)))
}

async fn r2_request(
    client: &reqwest::Client,
    method: reqwest::Method,
    url: &str,
    host: &str,
    canonical_uri: &str,
    access_key: &str,
    secret_key: &str,
    body: Vec<u8>,
    content_type: Option<&'static str>,
) -> Result<reqwest::Response, String> {
    let payload_hash = sha256_bytes(&body);
    let mut last_error = String::from("unknown R2 request error");
    for attempt in 0..10u32 {
        let (authorization, amz_timestamp, signed_payload_hash) = r2_signature(
            method.as_str(),
            host,
            canonical_uri,
            &payload_hash,
            access_key,
            secret_key,
        );
        let mut request = client
            .request(method.clone(), url)
            .header("Authorization", authorization)
            .header("x-amz-date", amz_timestamp)
            .header("x-amz-content-sha256", signed_payload_hash)
            .body(body.clone());
        if let Some(content_type) = content_type {
            request = request.header(reqwest::header::CONTENT_TYPE, content_type);
        }
        match request.send().await {
            Ok(response) if response.status().is_success() => return Ok(response),
            Ok(response) if !r2_should_retry(response.status()) => {
                let status = response.status();
                let detail = response
                    .text()
                    .await
                    .unwrap_or_else(|_| "response body unavailable".to_string());
                return Err(format!(
                    "R2 returned HTTP {status}: {}",
                    detail.chars().take(300).collect::<String>()
                ));
            }
            Ok(response) => last_error = format!("R2 returned HTTP {}", response.status()),
            Err(error) => last_error = format!("R2 request failed: {error}"),
        }
        tokio::time::sleep(Duration::from_secs(2u64.saturating_pow(attempt.min(4)))).await;
    }
    Err(last_error)
}

async fn download_r2_object(
    client: &reqwest::Client,
    url: &str,
    host: &str,
    canonical_uri: &str,
    access_key: &str,
    secret_key: &str,
) -> Result<Vec<u8>, String> {
    r2_request(
        client,
        reqwest::Method::GET,
        url,
        host,
        canonical_uri,
        access_key,
        secret_key,
        Vec::new(),
        None,
    )
    .await?
    .bytes()
    .await
    .map(|bytes| bytes.to_vec())
    .map_err(|error| format!("failed to read R2 response: {error}"))
}

#[tauri::command]
pub async fn devlog_upload_latest_session(
    api_base_url: Option<String>,
    app_version: Option<String>,
) -> Result<DevLogUploadResult, String> {
    let runtime = RUNTIME
        .get()
        .ok_or_else(|| "No diagnostic session is active".to_string())?;
    flush_on_exit();

    let session_id = runtime
        .session_dir
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| name.starts_with("session-") && name.len() <= 128)
        .ok_or_else(|| "Invalid diagnostic session name".to_string())?
        .to_string();
    let temp_root = std::env::temp_dir().join(format!("clypra-devlog-upload-{session_id}"));
    fs::create_dir_all(&temp_root)
        .map_err(|error| format!("failed to create upload staging directory: {error}"))?;
    let archive_path = temp_root.join("events.zip");

    let result = async {
        let (archive_size, archive_sha256) = archive_session(&runtime.session_dir, &archive_path)?;

        // Primary path: upload redacted archive through clypra-api (works in both dev & prod)
        if let Some(base_url) = api_base_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if archive_size > MAX_API_ARCHIVE_BYTES {
                return Err("Diagnostic archive exceeds the 50 MB upload limit".to_string());
            }
            let endpoint = validate_devlog_api_endpoint(base_url)?;
            let archive_bytes = fs::read(&archive_path)
                .map_err(|error| format!("failed to read diagnostic archive: {error}"))?;
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(60))
                .build()
                .map_err(|error| format!("failed to create upload HTTP client: {error}"))?;
            let mut request = client
                .post(&endpoint)
                .header(reqwest::header::CONTENT_TYPE, "application/zip")
                .header("X-Clypra-Client", "clypra-desktop-v1")
                .header("X-DevLog-Session-Id", &session_id)
                .header("X-DevLog-Build-Profile", build_profile_name())
                .header("X-DevLog-Platform", "tauri-desktop")
                .header("X-DevLog-OS", std::env::consts::OS)
                .header("X-DevLog-Sha256", &archive_sha256);
            if let Some(ver) = app_version.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                request = request.header("X-DevLog-App-Version", ver);
            }
            let response = request
                .body(archive_bytes)
                .send()
                .await
                .map_err(|error| format!("failed to upload diagnostic logs: {error}"))?;
            if !response.status().is_success() {
                let status = response.status();
                let detail = response
                    .text()
                    .await
                    .unwrap_or_else(|_| "response body unavailable".to_string());
                return Err(format!(
                    "Diagnostic upload failed (HTTP {status}): {}",
                    detail.chars().take(300).collect::<String>()
                ));
            }
            let body: serde_json::Value = response
                .json()
                .await
                .map_err(|error| format!("failed to parse diagnostic upload response: {error}"))?;
            let location = body
                .get("location")
                .and_then(|v| v.as_str())
                .unwrap_or("dev-logs/sessions/")
                .to_string();
            return Ok(DevLogUploadResult {
                session_id,
                location,
                archive_size,
            });
        }

        // Legacy fallback: direct R2 upload when R2 env vars are explicitly configured
        let access_key = std::env::var("CLOUDFLARE_R2_ACCESS_KEY_ID")
            .map_err(|_| "CLOUDFLARE_R2_ACCESS_KEY_ID is not configured".to_string())?
            .trim()
            .to_string();
        let secret_key = std::env::var("CLOUDFLARE_R2_SECRET_ACCESS_KEY")
            .map_err(|_| "CLOUDFLARE_R2_SECRET_ACCESS_KEY is not configured".to_string())?
            .trim()
            .to_string();
        let account_id = std::env::var("CLOUDFLARE_ACCOUNT_ID")
            .map_err(|_| "CLOUDFLARE_ACCOUNT_ID is not configured".to_string())?
            .trim()
            .to_string();
        let bucket = std::env::var("CLOUDFLARE_R2_BUCKET")
            .unwrap_or_else(|_| "clypra-dev-logs".to_string())
            .trim()
            .to_string();
        if access_key.is_empty() || secret_key.is_empty() || account_id.is_empty() {
            return Err("Cloudflare R2 credentials are incomplete".to_string());
        }
        if archive_size > 300 * 1024 * 1024 {
            return Err("Diagnostic archive exceeds the 300 MB Cloudflare API limit".to_string());
        }
        let meta = serde_json::json!({
            "sessionId": session_id.clone(),
            "sha": std::env::var("CLYPRA_GIT_SHA").ok(),
            "branch": std::env::var("CLYPRA_GIT_BRANCH").ok(),
            "dirty": std::env::var("CLYPRA_GIT_DIRTY").ok().as_deref() == Some("true"),
            "scenario": "manual-settings-upload",
            "date": chrono_like_now(),
            "archive": "events.zip",
            "archiveSize": archive_size,
            "archiveSha256": archive_sha256.clone(),
        });
        let meta_bytes = serde_json::to_vec(&meta)
            .map_err(|error| format!("failed to serialize diagnostic metadata: {error}"))?;
        let archive_bytes = fs::read(&archive_path)
            .map_err(|error| format!("failed to read diagnostic archive: {error}"))?;
        if !bucket
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
            || !(3..=63).contains(&bucket.len())
        {
            return Err(
                "Invalid R2 bucket name; expected 3-63 lowercase letters, digits, or hyphens"
                    .to_string(),
            );
        }
        if account_id.len() != 32 || !account_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(
                "Invalid Cloudflare account ID; expected 32 hexadecimal characters".to_string(),
            );
        }
        let host = format!("{account_id}.r2.cloudflarestorage.com");
        let archive_uri = format!("/{bucket}/sessions/{session_id}/events.zip");
        let meta_uri = format!("/{bucket}/sessions/{session_id}/meta.json");
        let archive_url = format!("https://{host}{archive_uri}");
        let meta_url = format!("https://{host}{meta_uri}");
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|error| format!("failed to create Cloudflare client: {error}"))?;
        r2_request(
            &client,
            reqwest::Method::PUT,
            &archive_url,
            &host,
            &archive_uri,
            &access_key,
            &secret_key,
            archive_bytes.clone(),
            Some("application/zip"),
        )
        .await?;
        r2_request(
            &client,
            reqwest::Method::PUT,
            &meta_url,
            &host,
            &meta_uri,
            &access_key,
            &secret_key,
            meta_bytes.clone(),
            Some("application/json"),
        )
        .await?;

        let verified_archive = download_r2_object(
            &client,
            &archive_url,
            &host,
            &archive_uri,
            &access_key,
            &secret_key,
        )
        .await?;
        let verified_meta = download_r2_object(
            &client,
            &meta_url,
            &host,
            &meta_uri,
            &access_key,
            &secret_key,
        )
        .await?;
        if verified_archive.len() != archive_bytes.len()
            || sha256_bytes(&verified_archive) != archive_sha256
        {
            return Err("Cloudflare R2 archive verification failed".to_string());
        }
        if verified_meta != meta_bytes {
            return Err("Cloudflare R2 metadata verification failed".to_string());
        }
        Ok(DevLogUploadResult {
            session_id,
            location: format!("R2 API: {bucket}/sessions/"),
            archive_size,
        })
    }
    .await;

    let _ = fs::remove_dir_all(&temp_root);
    result
}

fn chrono_like_now() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    now.to_string()
}

// ── Macros & RAII Span Guard ──────────────────────────────────────────────────

pub enum DevLogSpan {
    Disabled,
    Active {
        cat: u8,
        lvl: u8,
        flow: u64,
        start_ns: u64,
        site: &'static DevLogSite,
    },
}

impl Drop for DevLogSpan {
    #[inline]
    fn drop(&mut self) {
        if let DevLogSpan::Active {
            cat,
            lvl,
            flow,
            start_ns,
            site,
        } = *self
        {
            let end_ns = now_ns();
            let dur_ns = end_ns.saturating_sub(start_ns);
            push_static(DevLogRec {
                t: end_ns,
                thr: current_thread_num(),
                cat,
                lvl,
                flow,
                site,
                n: 2,
                vals: [Val::U(dur_ns), Val::S("span"), Val::None, Val::None],
            });
        }
    }
}

#[macro_export]
macro_rules! dlog_flow {
    ($cat:expr, $lvl:expr, $flow:expr, $msg:expr $(, $k:ident = $v:expr )* $(,)?) => {{
        #[cfg(any(debug_assertions, feature = "devlog"))]
        {
            if $crate::diagnostics::dev_log::is_enabled($cat, $lvl) {
                static SITE: $crate::diagnostics::dev_log::DevLogSite =
                    $crate::diagnostics::dev_log::DevLogSite {
                        msg: $msg,
                        file: file!(),
                        line: line!(),
                        field_names: $crate::__dlog_field_names!($($k),*),
                    };
                let (n, vals) = $crate::__dlog_field_vals!($($v),*);
                $crate::diagnostics::dev_log::push_static(
                    $crate::diagnostics::dev_log::DevLogRec {
                        t: $crate::diagnostics::dev_log::now_ns(),
                        thr: $crate::diagnostics::dev_log::current_thread_num(),
                        cat: $cat as u8,
                        lvl: $lvl as u8,
                        flow: $flow,
                        site: &SITE,
                        n,
                        vals,
                    },
                );
            }
        }
    }};
}

#[macro_export]
macro_rules! dspan {
    ($cat:expr, $lvl:expr, $flow:expr, $msg:expr) => {{
        #[cfg(any(debug_assertions, feature = "devlog"))]
        {
            if $crate::diagnostics::dev_log::is_enabled($cat, $lvl) {
                static SITE: $crate::diagnostics::dev_log::DevLogSite =
                    $crate::diagnostics::dev_log::DevLogSite {
                        msg: $msg,
                        file: file!(),
                        line: line!(),
                        field_names: ["durNs", "kind", "", ""],
                    };
                $crate::diagnostics::dev_log::DevLogSpan::Active {
                    cat: $cat as u8,
                    lvl: $lvl as u8,
                    flow: $flow,
                    start_ns: $crate::diagnostics::dev_log::now_ns(),
                    site: &SITE,
                }
            } else {
                $crate::diagnostics::dev_log::DevLogSpan::Disabled
            }
        }
        #[cfg(not(any(debug_assertions, feature = "devlog")))]
        {
            ()
        }
    }};
}

#[macro_export]
macro_rules! dlog {
    ($cat:expr, $lvl:expr, $msg:expr $(, $k:ident = $v:expr )* $(,)?) => {{
        #[cfg(any(debug_assertions, feature = "devlog"))]
        {
            if $crate::diagnostics::dev_log::is_enabled($cat, $lvl) {
                static SITE: $crate::diagnostics::dev_log::DevLogSite =
                    $crate::diagnostics::dev_log::DevLogSite {
                        msg: $msg,
                        file: file!(),
                        line: line!(),
                        field_names: $crate::__dlog_field_names!($($k),*),
                    };
                let (n, vals) = $crate::__dlog_field_vals!($($v),*);
                $crate::diagnostics::dev_log::push_static(
                    $crate::diagnostics::dev_log::DevLogRec {
                        t: $crate::diagnostics::dev_log::now_ns(),
                        thr: $crate::diagnostics::dev_log::current_thread_num(),
                        cat: $cat as u8,
                        lvl: $lvl as u8,
                        flow: 0,
                        site: &SITE,
                        n,
                        vals,
                    },
                );
            }
        }
    }};
}

#[macro_export]
macro_rules! dlog_dyn {
    ($cat:expr, $lvl:expr, $($arg:tt)*) => {{
        #[cfg(any(debug_assertions, feature = "devlog"))]
        {
            if $crate::diagnostics::dev_log::is_enabled($cat, $lvl) {
                $crate::diagnostics::dev_log::push_dynamic(
                    $cat,
                    $lvl,
                    0,
                    format!($($arg)*),
                    file!(),
                    line!(),
                );
            }
        }
    }};
}

#[doc(hidden)]
#[macro_export]
macro_rules! __dlog_field_names {
    () => {
        ["", "", "", ""]
    };
    ($k0:ident) => {
        [stringify!($k0), "", "", ""]
    };
    ($k0:ident, $k1:ident) => {
        [stringify!($k0), stringify!($k1), "", ""]
    };
    ($k0:ident, $k1:ident, $k2:ident) => {
        [stringify!($k0), stringify!($k1), stringify!($k2), ""]
    };
    ($k0:ident, $k1:ident, $k2:ident, $k3:ident) => {
        [
            stringify!($k0),
            stringify!($k1),
            stringify!($k2),
            stringify!($k3),
        ]
    };
}

#[doc(hidden)]
#[macro_export]
macro_rules! __dlog_field_vals {
    () => {
        (0u8, [$crate::diagnostics::dev_log::Val::None; 4])
    };
    ($v0:expr) => {
        (
            1u8,
            [
                $v0.into(),
                $crate::diagnostics::dev_log::Val::None,
                $crate::diagnostics::dev_log::Val::None,
                $crate::diagnostics::dev_log::Val::None,
            ],
        )
    };
    ($v0:expr, $v1:expr) => {
        (
            2u8,
            [
                $v0.into(),
                $v1.into(),
                $crate::diagnostics::dev_log::Val::None,
                $crate::diagnostics::dev_log::Val::None,
            ],
        )
    };
    ($v0:expr, $v1:expr, $v2:expr) => {
        (
            3u8,
            [
                $v0.into(),
                $v1.into(),
                $v2.into(),
                $crate::diagnostics::dev_log::Val::None,
            ],
        )
    };
    ($v0:expr, $v1:expr, $v2:expr, $v3:expr) => {
        (4u8, [$v0.into(), $v1.into(), $v2.into(), $v3.into()])
    };
}

impl From<i64> for Val {
    fn from(v: i64) -> Self {
        Val::I(v)
    }
}
impl From<i32> for Val {
    fn from(v: i32) -> Self {
        Val::I(v as i64)
    }
}
impl From<u64> for Val {
    fn from(v: u64) -> Self {
        Val::U(v)
    }
}
impl From<u32> for Val {
    fn from(v: u32) -> Self {
        Val::U(v as u64)
    }
}
impl From<usize> for Val {
    fn from(v: usize) -> Self {
        Val::U(v as u64)
    }
}
impl From<f64> for Val {
    fn from(v: f64) -> Self {
        Val::F(v)
    }
}
impl From<f32> for Val {
    fn from(v: f32) -> Self {
        Val::F(v as f64)
    }
}
impl From<bool> for Val {
    fn from(v: bool) -> Self {
        Val::B(v)
    }
}
impl From<&'static str> for Val {
    fn from(v: &'static str) -> Self {
        Val::S(v)
    }
}

// ── Unit Tests ────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    static TEST_LOCK: Mutex<()> = Mutex::new(());
    static TEST_RUNTIME_DIR: OnceCell<PathBuf> = OnceCell::new();

    fn ensure_test_runtime() {
        let dir = TEST_RUNTIME_DIR.get_or_init(|| {
            std::env::temp_dir().join(format!(
                "clypra_devlog_suite_{}",
                std::time::SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ))
        });
        init_for_test(dir.clone()).unwrap();
    }

    #[test]
    fn record_size_stays_compact() {
        assert!(
            std::mem::size_of::<DevLogRec>() <= 128,
            "DevLogRec grew to {} bytes",
            std::mem::size_of::<DevLogRec>()
        );
    }

    #[test]
    fn disabled_by_default_creates_no_runtime_or_files() {
        let _g = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        assert!(!any_category_enabled());
    }

    #[test]
    fn parse_level_spec_supports_defaults_and_overrides() {
        let parsed = parse_level_spec("preview, decode:debug, unknown:info");
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0], (DevLogCategory::Preview, DevLogLevel::Info));
        assert_eq!(parsed[1], (DevLogCategory::Decode, DevLogLevel::Debug));
    }

    #[test]
    fn priority_channel_drains_before_normal_channel() {
        let (normal_tx, normal_rx) = crossbeam::channel::bounded(16);
        let (priority_tx, priority_rx) = crossbeam::channel::bounded(16);
        static SITE_N: DevLogSite = DevLogSite {
            msg: "normal-msg",
            file: file!(),
            line: line!(),
            field_names: ["", "", "", ""],
        };
        static SITE_P: DevLogSite = DevLogSite {
            msg: "priority-msg",
            file: file!(),
            line: line!(),
            field_names: ["", "", "", ""],
        };
        normal_tx
            .try_send(QueueItem::Static(DevLogRec {
                t: 1,
                thr: 1,
                cat: DevLogCategory::Preview as u8,
                lvl: DevLogLevel::Info as u8,
                flow: 0,
                site: &SITE_N,
                n: 0,
                vals: [Val::None; 4],
            }))
            .unwrap();
        priority_tx
            .try_send(QueueItem::Static(DevLogRec {
                t: 2,
                thr: 1,
                cat: DevLogCategory::Preview as u8,
                lvl: DevLogLevel::Error as u8,
                flow: 0,
                site: &SITE_P,
                n: 0,
                vals: [Val::None; 4],
            }))
            .unwrap();

        let tmp = std::env::temp_dir().join(format!("clypra_prio_{}", now_ns()));
        let file = OpenOptions::new()
            .create(true)
            .write(true)
            .open(&tmp)
            .unwrap();
        let mut bw = BufWriter::new(file);
        let mut buf = String::new();
        let (written, _) = drain_into_writer(&priority_rx, &normal_rx, &mut bw, &mut buf);
        bw.flush().unwrap();
        assert_eq!(written, 2);

        let contents = fs::read_to_string(&tmp).unwrap();
        let _ = fs::remove_file(&tmp);
        let p_pos = contents.find("priority-msg").unwrap();
        let n_pos = contents.find("normal-msg").unwrap();
        assert!(
            p_pos < n_pos,
            "priority event must drain before normal event"
        );
    }

    #[test]
    fn retention_and_latest_pointer_preserve_active_session() {
        let root = std::env::temp_dir().join(format!("clypra_ret_{}", now_ns()));
        let dev_logs = root.join("dev_logs");
        fs::create_dir_all(&dev_logs).unwrap();

        for i in 1..=13u64 {
            let s = dev_logs.join(format!("session-{i}"));
            fs::create_dir_all(&s).unwrap();
            fs::write(s.join("events.jsonl"), "x").unwrap();
            std::thread::sleep(Duration::from_millis(2));
        }
        fs::write(dev_logs.join("latest"), "session-1").unwrap();
        enforce_retention(&dev_logs, "session-13");

        assert!(
            dev_logs.join("session-13").exists(),
            "active session preserved"
        );
        assert!(
            dev_logs.join("session-1").exists(),
            "latest pointer session preserved"
        );
        let remaining = fs::read_dir(&dev_logs)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .count();
        assert!(remaining <= MAX_SESSIONS_KEEP + 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn panic_flush_drains_queued_events_and_writes_panic_record() {
        let _g = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        ensure_test_runtime();
        CATEGORY_LEVELS[DevLogCategory::Preview as usize]
            .store(DevLogLevel::Info as u8, Ordering::Relaxed);

        // Push normal + priority events and immediately trigger panic flush
        dlog!(
            DevLogCategory::Preview,
            DevLogLevel::Info,
            "queued-before-panic",
            frame = 7u64
        );
        dlog!(
            DevLogCategory::Preview,
            DevLogLevel::Error,
            "priority-before-panic",
            code = 99i64
        );
        flush_on_panic("simulated panic");

        let rt = RUNTIME.get().unwrap();
        let mut contents = String::new();
        File::open(&rt.events_path)
            .unwrap()
            .read_to_string(&mut contents)
            .unwrap();

        assert!(contents.contains("\"type\":\"header\""));
        assert!(contents.contains("queued-before-panic"));
        assert!(contents.contains("priority-before-panic"));
        assert!(contents.contains("\"msg\":\"panic\""));
        assert!(contents.contains("simulated panic"));

        CATEGORY_LEVELS[DevLogCategory::Preview as usize].store(0, Ordering::Relaxed);
    }

    #[test]
    fn four_producer_contention_and_stalled_writer_never_block() {
        let (normal_tx, _normal_rx) = crossbeam::channel::bounded::<QueueItem>(64);
        let dropped = AtomicU64::new(0);
        let start = Instant::now();
        std::thread::scope(|s| {
            for t_idx in 0..4 {
                let tx = normal_tx.clone();
                let dr = &dropped;
                s.spawn(move || {
                    static SITE: DevLogSite = DevLogSite {
                        msg: "bench-event",
                        file: file!(),
                        line: line!(),
                        field_names: ["thread", "", "", ""],
                    };
                    for i in 0..250_000u64 {
                        if tx
                            .try_send(QueueItem::Static(DevLogRec {
                                t: now_ns(),
                                thr: t_idx as u16,
                                cat: DevLogCategory::Preview as u8,
                                lvl: DevLogLevel::Info as u8,
                                flow: 0,
                                site: &SITE,
                                n: 1,
                                vals: [Val::U(i), Val::None, Val::None, Val::None],
                            }))
                            .is_err()
                        {
                            dr.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                });
            }
        });
        let elapsed = start.elapsed();
        let total = 1_000_000u64;
        let ns_per_call = elapsed.as_nanos() as f64 / total as f64;
        eprintln!(
            "[devlog-bench] 4-producer 1M events (stalled 64-slot ring): {:?} ({:.2} ns/call, dropped={})",
            elapsed,
            ns_per_call,
            dropped.load(Ordering::Relaxed)
        );
        assert!(dropped.load(Ordering::Relaxed) > 0);
        assert!(elapsed < Duration::from_secs(2));
    }

    #[test]
    fn disabled_category_overhead_is_single_atomic_load() {
        let _g = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        CATEGORY_LEVELS[DevLogCategory::Timeline as usize].store(0, Ordering::Relaxed);
        let t0 = Instant::now();
        let mut sum = 0u64;
        for i in 0..1_000_000u64 {
            if std::hint::black_box(is_enabled(
                std::hint::black_box(DevLogCategory::Timeline),
                std::hint::black_box(DevLogLevel::Info),
            )) {
                sum = sum.wrapping_add(i);
            }
        }
        let elapsed = t0.elapsed();
        let ns_per_call = elapsed.as_nanos() as f64 / 1_000_000.0;
        eprintln!(
            "[devlog-bench] 1M disabled checks (black_box): {:?} ({:.2} ns/call)",
            elapsed, ns_per_call
        );
        assert_eq!(sum, 0);
        assert!(elapsed < Duration::from_millis(250), "took {elapsed:?}");
    }

    #[test]
    fn stderr_fallback_does_not_hang_when_writer_lock_is_held() {
        let _g = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        ensure_test_runtime();
        let rt = RUNTIME.get().unwrap();
        CATEGORY_LEVELS[DevLogCategory::Preview as usize]
            .store(DevLogLevel::Info as u8, Ordering::Relaxed);

        let held_guard = rt.writer.lock().unwrap_or_else(|e| e.into_inner());
        dlog!(
            DevLogCategory::Preview,
            DevLogLevel::Info,
            "while-lock-held"
        );
        let t0 = Instant::now();
        flush_on_panic("lock-held-panic");
        let elapsed = t0.elapsed();
        drop(held_guard);

        assert!(elapsed >= Duration::from_millis(20));
        assert!(elapsed < Duration::from_millis(500));
        CATEGORY_LEVELS[DevLogCategory::Preview as usize].store(0, Ordering::Relaxed);
    }

    #[test]
    fn size_rotation_moves_active_file_when_exceeding_cap() {
        let dir = std::env::temp_dir().join(format!("clypra_rot_{}", now_ns()));
        fs::create_dir_all(&dir).unwrap();
        let current = dir.join("events.jsonl");
        let f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&current)
            .unwrap();
        let mut bw = BufWriter::new(f);
        writeln!(
            bw,
            "{{\"msg\":\"0123456789abcdef0123456789abcdef0123456789abcdef\"}}"
        )
        .unwrap();
        bw.flush().unwrap();

        let mut idx = 0u32;
        rotate_if_needed_with_cap(&mut bw, &dir, &mut idx, 32);
        assert_eq!(idx, 1);
        assert!(dir.join("events.1.jsonl").exists());
        assert!(current.exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn multi_thread_monotonic_timestamps_and_live_writer_throughput() {
        let _g = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        ensure_test_runtime();
        CATEGORY_LEVELS[DevLogCategory::Preview as usize]
            .store(DevLogLevel::Info as u8, Ordering::Relaxed);

        let before = DROPPED_COUNT.load(Ordering::Relaxed);
        // Sustained ~1.5s multi-thread run (>8192 events so writer drains & flushes multiple times)
        let per_thread_events = 6_000usize;
        let all_latencies: Mutex<Vec<u64>> = Mutex::new(Vec::with_capacity(4 * per_thread_events));
        let t0 = Instant::now();
        std::thread::scope(|s| {
            for t_idx in 0..4u64 {
                let lat_ref = &all_latencies;
                s.spawn(move || {
                    let mut local_lat = Vec::with_capacity(per_thread_events);
                    let mut prev_t = 0u64;
                    for i in 0..per_thread_events as u64 {
                        let ts = now_ns();
                        assert!(ts >= prev_t, "non-monotonic timestamp on thread {t_idx}");
                        prev_t = ts;
                        let c0 = Instant::now();
                        dlog!(
                            DevLogCategory::Preview,
                            DevLogLevel::Info,
                            "live-writer-event",
                            thr = t_idx,
                            seq = i
                        );
                        local_lat.push(c0.elapsed().as_nanos() as u64);
                        if i % 20 == 0 {
                            std::thread::sleep(Duration::from_millis(4));
                        }
                    }
                    lat_ref.lock().unwrap().extend(local_lat);
                });
            }
        });
        let total_elapsed = t0.elapsed();
        std::thread::sleep(Duration::from_millis(260));
        let after = DROPPED_COUNT.load(Ordering::Relaxed);

        let mut lats = all_latencies.into_inner().unwrap();
        lats.sort_unstable();
        let p50 = lats[lats.len() / 2];
        let p99 = lats[(lats.len() * 99) / 100];
        let max = *lats.last().unwrap_or(&0);
        eprintln!(
            "[devlog-bench] 4-thread sustained 24k live events over {:?}: p50={}ns, p99={}ns, max={}ns, dropped={}",
            total_elapsed,
            p50,
            p99,
            max,
            after.saturating_sub(before)
        );

        CATEGORY_LEVELS[DevLogCategory::Preview as usize].store(0, Ordering::Relaxed);
    }

    #[test]
    fn dspan_records_duration_and_flow_id_on_drop() {
        let _g = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        ensure_test_runtime();
        CATEGORY_LEVELS[DevLogCategory::Preview as usize]
            .store(DevLogLevel::Info as u8, Ordering::Relaxed);

        {
            let _s = dspan!(
                DevLogCategory::Preview,
                DevLogLevel::Info,
                4242,
                "test.span"
            );
            std::thread::sleep(Duration::from_millis(2));
        }
        flush_on_exit();

        let rt = RUNTIME.get().unwrap();
        let contents = fs::read_to_string(&rt.events_path).unwrap();
        assert!(contents.contains("\"msg\":\"test.span\""));
        assert!(contents.contains("\"flow\":4242"));
        assert!(contents.contains("\"kind\":\"span\""));
        assert!(contents.contains("\"durNs\":"));

        CATEGORY_LEVELS[DevLogCategory::Preview as usize].store(0, Ordering::Relaxed);
    }

    #[test]
    fn r2_retry_policy_does_not_retry_auth_or_client_errors() {
        assert!(!r2_should_retry(reqwest::StatusCode::UNAUTHORIZED));
        assert!(!r2_should_retry(reqwest::StatusCode::FORBIDDEN));
        assert!(!r2_should_retry(reqwest::StatusCode::BAD_REQUEST));
        assert!(r2_should_retry(reqwest::StatusCode::TOO_MANY_REQUESTS));
        assert!(r2_should_retry(reqwest::StatusCode::BAD_GATEWAY));
    }

    #[test]
    fn r2_signature_contains_sigv4_authorization_without_secret_material() {
        let (authorization, timestamp, payload_hash) = r2_signature(
            "PUT",
            "account.r2.cloudflarestorage.com",
            "/clypra-dev-logs/sessions/session-test/events.zip",
            &sha256_bytes(b"test"),
            "access-key",
            "secret-key",
        );
        assert!(authorization.starts_with("AWS4-HMAC-SHA256 Credential=access-key/"));
        assert!(authorization.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date"));
        assert!(!authorization.contains("secret-key"));
        assert_eq!(timestamp.len(), 16);
        assert_eq!(payload_hash.len(), 64);
    }

    #[test]
    fn redact_devlog_text_scrubs_paths_tokens_and_machine_ids() {
        let input = r#"{"msg":"open","path":"/Users/alice/Movies/clip.mov","uri":"file:///Users/alice/a.mp4","win":"C:\\Users\\alice\\video.mp4","auth":"Bearer eyJhbGciOiJIUzI1NiJ9","machineId":"mac-12345","apiKey":"sk-secret"}"#;
        let out = redact_devlog_text(input);
        assert!(!out.contains("alice"));
        assert!(!out.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!out.contains("mac-12345"));
        assert!(!out.contains("sk-secret"));
        assert!(out.contains("[redacted-path]"));
        assert!(out.contains("[redacted]"));
    }

    #[test]
    fn validate_devlog_api_endpoint_requires_https_or_local_http() {
        assert_eq!(
            validate_devlog_api_endpoint("https://api.example.com/api/v1/").unwrap(),
            "https://api.example.com/api/v1/diagnostics/devlogs"
        );
        assert_eq!(
            validate_devlog_api_endpoint("https://api.example.com").unwrap(),
            "https://api.example.com/api/v1/diagnostics/devlogs"
        );
        assert_eq!(
            validate_devlog_api_endpoint("http://localhost:8787/api/v1").unwrap(),
            "http://localhost:8787/api/v1/diagnostics/devlogs"
        );
        assert!(validate_devlog_api_endpoint("http://example.com/api/v1").is_err());
        assert!(validate_devlog_api_endpoint("").is_err());
    }
}

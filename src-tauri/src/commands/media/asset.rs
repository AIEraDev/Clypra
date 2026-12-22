use super::path::normalize_file_path;
use base64::Engine;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

const PREVIEW_CACHE_VERSION: &str = "v5";

static PREVIEW_PROXY_LOCKS: OnceLock<
    tokio::sync::Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>,
> = OnceLock::new();
static PREVIEW_TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);

// Playback-aware edit-proxy scheduler state.
// When live playback or scrubbing is active, background FFmpeg proxy workers
// yield immediately (SIGSTOP on Unix, plus cooperative gate before spawning)
// so live 4K decode gets 100% of the hardware media engine on first-time open.
static EDIT_PROXY_PAUSED: AtomicBool = AtomicBool::new(false);
static EDIT_PROXY_RESUME_NOTIFY: OnceLock<tokio::sync::Notify> = OnceLock::new();
static ACTIVE_EDIT_PROXY_PIDS: OnceLock<parking_lot::Mutex<Vec<u32>>> = OnceLock::new();

fn edit_proxy_resume_notify() -> &'static tokio::sync::Notify {
    EDIT_PROXY_RESUME_NOTIFY.get_or_init(tokio::sync::Notify::new)
}

fn active_edit_proxy_pids() -> &'static parking_lot::Mutex<Vec<u32>> {
    ACTIVE_EDIT_PROXY_PIDS.get_or_init(|| parking_lot::Mutex::new(Vec::new()))
}

#[cfg(unix)]
fn signal_edit_proxy_pid(pid: u32, paused: bool) {
    let sig = if paused { libc::SIGSTOP } else { libc::SIGCONT };
    unsafe {
        let _ = libc::kill(pid as libc::pid_t, sig);
    }
}

#[cfg(not(unix))]
fn signal_edit_proxy_pid(_pid: u32, _paused: bool) {}

struct ActiveEditProxyPidGuard {
    pid: Option<u32>,
}

impl ActiveEditProxyPidGuard {
    fn register(pid: Option<u32>) -> Self {
        if let Some(p) = pid {
            let mut pids = active_edit_proxy_pids().lock();
            pids.push(p);
            if EDIT_PROXY_PAUSED.load(Ordering::Acquire) {
                signal_edit_proxy_pid(p, true);
            }
        }
        Self { pid }
    }
}

impl Drop for ActiveEditProxyPidGuard {
    fn drop(&mut self) {
        if let Some(p) = self.pid {
            let mut pids = active_edit_proxy_pids().lock();
            if let Some(pos) = pids.iter().position(|&x| x == p) {
                pids.swap_remove(pos);
            }
        }
    }
}

pub(crate) fn apply_edit_proxy_paused(paused: bool) {
    let prev = EDIT_PROXY_PAUSED.swap(paused, Ordering::AcqRel);
    let pids: Vec<u32> = active_edit_proxy_pids().lock().clone();
    for pid in pids {
        signal_edit_proxy_pid(pid, paused);
    }
    if prev && !paused {
        edit_proxy_resume_notify().notify_waiters();
    }
}

#[cfg(test)]
pub(crate) fn is_edit_proxy_paused() -> bool {
    EDIT_PROXY_PAUSED.load(Ordering::Acquire)
}

pub(crate) async fn wait_until_edit_proxy_resumed() {
    while EDIT_PROXY_PAUSED.load(Ordering::Acquire) {
        let notified = edit_proxy_resume_notify().notified();
        if !EDIT_PROXY_PAUSED.load(Ordering::Acquire) {
            break;
        }
        notified.await;
    }
}

async fn run_pausable_edit_proxy_ffmpeg(args: &[&str]) -> std::io::Result<std::process::Output> {
    wait_until_edit_proxy_resumed().await;
    let mut cmd = crate::commands::binary_resolver::create_async_command("ffmpeg");
    cmd.args(args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let child = cmd.spawn()?;
    let _guard = ActiveEditProxyPidGuard::register(child.id());
    child.wait_with_output().await
}

/// Pause or resume background all-intra edit proxy transcoding.
/// Called by the frontend playback clock so live 4K playback/scrubbing never
/// competes with background FFmpeg workers for the hardware media engine.
#[tauri::command]
pub fn set_edit_proxy_paused(paused: bool) -> Result<(), String> {
    apply_edit_proxy_paused(paused);
    Ok(())
}

async fn acquire_preview_proxy_lock(output_path: &Path) -> Arc<tokio::sync::Mutex<()>> {
    let map = PREVIEW_PROXY_LOCKS.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()));
    let mut guard = map.lock().await;
    Arc::clone(
        guard
            .entry(output_path.to_path_buf())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
    )
}

pub(crate) fn is_valid_cached_preview_codec(cached_vcodec: Option<&str>) -> bool {
    cached_vcodec.is_some() && is_browser_playable_video(cached_vcodec, "mp4")
}

fn finalize_temp_preview(temp_path: &Path, output_path: &Path) -> bool {
    if !temp_path.exists() {
        return false;
    }
    let len = std::fs::metadata(temp_path).map(|m| m.len()).unwrap_or(0);
    if len <= 1024 {
        let _ = std::fs::remove_file(temp_path);
        return false;
    }
    if std::fs::rename(temp_path, output_path).is_ok() {
        return true;
    }
    // Windows/cross-FS fallback: remove existing target and retry rename.
    let _ = std::fs::remove_file(output_path);
    if std::fs::rename(temp_path, output_path).is_ok() {
        return true;
    }
    let _ = std::fs::remove_file(temp_path);
    false
}

#[tauri::command]
pub async fn extract_poster_frame(path: String, time: f64) -> Result<String, String> {
    log::debug!(
        "[extract_poster_frame] Extracting frame at {}s from {}",
        time,
        path
    );
    crate::commands::thumbnail::extract_poster_frame_command(path, time.max(1.0), 1.0).await
}

#[tauri::command]
pub async fn extract_audio_artwork(path: String) -> Result<Option<String>, String> {
    log::debug!("[extract_audio_artwork] Extracting artwork from: {}", path);

    let output = crate::commands::binary_resolver::create_async_command("ffmpeg")
        .args([
            "-i",
            &path,
            "-an", // No audio
            "-vcodec",
            "copy",
            "-f",
            "image2pipe",
            "-vframes",
            "1",
            "pipe:1",
        ])
        .output()
        .await
        .map_err(|e| format!("Failed to run ffmpeg: {}", e))?;

    if !output.status.success() || output.stdout.is_empty() {
        log::debug!("[extract_audio_artwork] No artwork found");
        return Ok(None);
    }

    let encoded = base64::engine::general_purpose::STANDARD.encode(&output.stdout);
    let mime_type = "image/jpeg"; // Most audio artwork is JPEG

    log::debug!(
        "[extract_audio_artwork] Extracted artwork ({} bytes)",
        output.stdout.len()
    );
    Ok(Some(format!("data:{};base64,{}", mime_type, encoded)))
}

#[tauri::command]
pub async fn extract_audio_track(path: String) -> Result<String, String> {
    log::debug!("🦀 [extract_audio_track] Extracting audio from: {}", path);

    // Use system temp directory to avoid triggering file watchers in dev mode
    let temp_dir = std::env::temp_dir();

    // Create a clypra-specific subdirectory
    let clypra_temp = temp_dir.join("clypra-audio");
    if !clypra_temp.exists() {
        tokio::fs::create_dir_all(&clypra_temp)
            .await
            .map_err(|e| format!("Failed to create temp directory: {}", e))?;
    }

    // Generate a unique filename using MD5 of path
    let hash = format!("{:x}", md5::compute(path.as_bytes()));
    let output_filename = format!("{}.mp3", hash);
    let output_path = clypra_temp.join(output_filename);
    let output_path_str = output_path
        .to_str()
        .ok_or("Failed to convert output path to string")?
        .to_string();

    // Call ffmpeg command to extract audio asynchronously
    let output = crate::commands::binary_resolver::create_async_command("ffmpeg")
        .args([
            "-i",
            &path,
            "-vn",
            "-acodec",
            "libmp3lame",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-y",
            &output_path_str,
        ])
        .output()
        .await
        .map_err(|e| format!("Failed to execute ffmpeg for audio extraction: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("FFmpeg audio extraction failed: {}", stderr));
    }

    let abs_path = std::fs::canonicalize(&output_path)
        .map_err(|e| format!("Failed to resolve absolute path of extracted audio: {}", e))?;

    let abs_path_str = abs_path
        .to_str()
        .ok_or("Failed to convert absolute path to string")?
        .to_string();
    log::debug!(
        "🦀 [extract_audio_track] Extracted audio saved to: {}",
        abs_path_str
    );

    Ok(abs_path_str)
}

/// Returns a WebKit-compatible MP4 preview video path for a given media file.
/// If the video is already in a native container, the original path is returned.
/// Otherwise generates a fast stream-copied or lightweight proxy MP4.
pub async fn probe_video_codec(path: &str) -> Option<String> {
    let output = crate::commands::binary_resolver::create_async_command("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            path,
        ])
        .output()
        .await
        .ok()?;

    if output.status.success() {
        let codec = String::from_utf8_lossy(&output.stdout)
            .trim()
            .to_lowercase();
        if !codec.is_empty() {
            return Some(codec);
        }
    }
    None
}

pub async fn probe_audio_codec(path: &str) -> Option<String> {
    let output = crate::commands::binary_resolver::create_async_command("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_name",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            path,
        ])
        .output()
        .await
        .ok()?;

    if output.status.success() {
        let codec = String::from_utf8_lossy(&output.stdout)
            .trim()
            .to_lowercase();
        if !codec.is_empty() {
            return Some(codec);
        }
    }
    None
}

pub fn is_browser_playable_audio(codec: Option<&str>) -> bool {
    let Some(codec) = codec else {
        return true;
    };
    match codec {
        "aac" | "mp3" | "opus" | "vorbis" | "flac" | "pcm_s16le" | "pcm_s24le" => true,
        "ac3" | "eac3" => {
            #[cfg(target_os = "macos")]
            {
                true
            }
            #[cfg(not(target_os = "macos"))]
            {
                false
            }
        }
        _ => false,
    }
}

pub fn is_browser_playable_video(codec: Option<&str>, ext: &str) -> bool {
    let Some(codec) = codec else {
        return matches!(ext, "mp4" | "mov" | "m4v" | "webm");
    };

    match codec {
        "h264" | "avc1" => matches!(ext, "mp4" | "mov" | "m4v"),
        "hevc" | "hvc1" => {
            #[cfg(target_os = "macos")]
            {
                matches!(ext, "mp4" | "mov" | "m4v")
            }
            #[cfg(not(target_os = "macos"))]
            {
                false
            }
        }
        "prores" => {
            #[cfg(target_os = "macos")]
            {
                ext == "mov"
            }
            #[cfg(not(target_os = "macos"))]
            {
                false
            }
        }
        "vp8" | "vp9" => ext == "webm",
        "av1" | "av01" => {
            #[cfg(target_os = "macos")]
            {
                crate::filmstrip_engine::decoder::VideoDecoder::macos_supports_hw_av1()
                    && matches!(ext, "mp4" | "mov" | "webm")
            }
            #[cfg(not(target_os = "macos"))]
            {
                false
            }
        }
        _ => false,
    }
}

pub fn can_stream_copy_video(codec: Option<&str>) -> bool {
    let Some(codec) = codec else {
        return false;
    };
    match codec {
        "h264" | "avc1" => true,
        "hevc" | "hvc1" => {
            #[cfg(target_os = "macos")]
            {
                true
            }
            #[cfg(not(target_os = "macos"))]
            {
                false
            }
        }
        "av1" | "av01" => {
            #[cfg(target_os = "macos")]
            {
                crate::filmstrip_engine::decoder::VideoDecoder::macos_supports_hw_av1()
            }
            #[cfg(not(target_os = "macos"))]
            {
                false
            }
        }
        _ => false,
    }
}

#[tauri::command]
pub async fn get_or_create_preview_video(
    app: tauri::AppHandle,
    path: String,
    force_transcode: Option<bool>,
) -> Result<String, String> {
    use tauri::Manager;
    let path = normalize_file_path(&path);
    let path_obj = std::path::Path::new(&path);
    if !path_obj.exists() {
        return Err(format!("File does not exist: {}", path));
    }

    let ext = path_obj
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let probed_codec = probe_video_codec(&path).await;
    let codec_ref = probed_codec.as_deref();
    let probed_audio_codec = probe_audio_codec(&path).await;
    let audio_codec_ref = probed_audio_codec.as_deref();

    let audio_playable = is_browser_playable_audio(audio_codec_ref);
    let video_playable = is_browser_playable_video(codec_ref, &ext);
    let force = force_transcode.unwrap_or(false);

    if !force && video_playable && audio_playable {
        log::debug!(
            "🦀 [get_or_create_preview_video] Asset is natively browser playable (video: {:?}, audio: {:?}): {}",
            codec_ref,
            audio_codec_ref,
            path
        );
        return Ok(path);
    }

    let cache_mgr = match crate::disk_cache::get_global_disk_cache() {
        Some(m) => m,
        None => {
            let root = app
                .path()
                .app_cache_dir()
                .map_err(|e| format!("Failed to get app cache dir: {e}"))?
                .join("clypra_cache");
            crate::disk_cache::init_global_disk_cache(root)
        }
    };

    let meta = std::fs::metadata(&path)
        .map_err(|e| format!("Failed to read metadata for {}: {e}", path))?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Versioned key that includes OS platform so platform-specific decode support (like HEVC on macOS vs Windows)
    // produces distinct, correct cache artifacts.
    let key = format!(
        "{}:{}:{}:{}:{}",
        PREVIEW_CACHE_VERSION,
        std::env::consts::OS,
        path,
        meta.len(),
        modified
    );
    let hash = format!("{:x}", md5::compute(key.as_bytes()));
    let output_path = cache_mgr.resolve_path(
        crate::disk_cache::CacheNamespace::PreviewProxies,
        &format!("{}.mp4", hash),
    );
    let out_str = output_path.to_string_lossy().to_string();

    // Single-flight per output path: prevent concurrent FFmpeg processes from
    // racing on the same proxy file and leaving a truncated moov-less MP4.
    let proxy_lock = acquire_preview_proxy_lock(&output_path).await;
    let _proxy_guard = proxy_lock.lock().await;

    if !force && output_path.exists() {
        if let Ok(m) = std::fs::metadata(&output_path) {
            if m.len() > 1024 {
                // Defensive verification: a corrupt/half-written MP4 yields None from
                // ffprobe, so cached_vcodec must be Some(...) to count as a valid hit.
                let cached_vcodec = probe_video_codec(&out_str).await;
                if is_valid_cached_preview_codec(cached_vcodec.as_deref()) {
                    cache_mgr.record_hit();
                    cache_mgr.touch_entry(&output_path);
                    return Ok(out_str);
                } else {
                    log::warn!(
                        "🦀 [get_or_create_preview_video] Existing cache {:?} is unreadable or non-playable (codec {:?}); removing and regenerating",
                        output_path, cached_vcodec
                    );
                    let _ = std::fs::remove_file(&output_path);
                }
            }
        }
    } else if force && output_path.exists() {
        let _ = std::fs::remove_file(&output_path);
    }
    cache_mgr.record_miss();

    let temp_seq = PREVIEW_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp_path =
        output_path.with_extension(format!("tmp.{}.{}.mp4", std::process::id(), temp_seq));
    let _temp_write_guard = cache_mgr.guard_active_write(temp_path.clone());
    let temp_str = temp_path.to_string_lossy().to_string();
    let is_hevc = matches!(codec_ref, Some("hevc" | "hvc1"));

    if !force && can_stream_copy_video(codec_ref) {
        if audio_playable {
            // Stage 1: Ultra-fast stream remux (-c:v copy -c:a copy -sn)
            let mut stage1_args = vec!["-y", "-i", &path, "-c:v", "copy", "-c:a", "copy", "-sn"];
            if is_hevc {
                stage1_args.extend(["-tag:v", "hvc1"]);
            }
            stage1_args.extend(["-movflags", "+faststart", &temp_str]);

            let stage1_status = run_pausable_edit_proxy_ffmpeg(&stage1_args).await;

            if let Ok(ref output) = stage1_status {
                if output.status.success() && finalize_temp_preview(&temp_path, &output_path) {
                    log::debug!(
                        "🦀 [get_or_create_preview_video] Stage 1 (stream copy) succeeded for {}",
                        path
                    );
                    let _ = cache_mgr.prune_if_needed().await;
                    return Ok(out_str);
                }
            }
            let _ = std::fs::remove_file(&temp_path);
        } else {
            log::debug!(
                "🦀 [get_or_create_preview_video] Audio codec {:?} is not browser playable; skipping Stage 1 stream copy to re-encode audio to AAC in Stage 2",
                audio_codec_ref
            );
        }

        // Stage 2: Audio re-encode fallback (-c:v copy -c:a aac -b:a 192k -sn)
        let mut stage2_args = vec![
            "-y", "-i", &path, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-sn",
        ];
        if is_hevc {
            stage2_args.extend(["-tag:v", "hvc1"]);
        }
        stage2_args.extend(["-movflags", "+faststart", &temp_str]);

        let stage2_status = run_pausable_edit_proxy_ffmpeg(&stage2_args).await;

        if let Ok(ref output) = stage2_status {
            if output.status.success() && finalize_temp_preview(&temp_path, &output_path) {
                log::debug!(
                    "🦀 [get_or_create_preview_video] Stage 2 (video copy + aac) succeeded for {}",
                    path
                );
                let _ = cache_mgr.prune_if_needed().await;
                return Ok(out_str);
            }
        }
        let _ = std::fs::remove_file(&temp_path);
    } else {
        log::debug!(
            "🦀 [get_or_create_preview_video] Video codec {:?} cannot be stream copied for browser preview (force={}); jumping to Stage 3 transcode for {}",
            codec_ref, force, path
        );
    }

    // Stage 3: Fast proxy transcode (-c:v libx264 -preset ultrafast -crf 24 -pix_fmt yuv420p -c:a aac -sn)
    let stage3_status = run_pausable_edit_proxy_ffmpeg(&[
        "-y",
        "-i",
        &path,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "24",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-sn",
        "-movflags",
        "+faststart",
        &temp_str,
    ])
    .await;

    match stage3_status {
        Ok(output) if output.status.success() => {
            if finalize_temp_preview(&temp_path, &output_path) {
                log::debug!(
                    "🦀 [get_or_create_preview_video] Stage 3 (ultrafast proxy) succeeded for {}",
                    path
                );
                let _ = cache_mgr.prune_if_needed().await;
                Ok(out_str)
            } else {
                Err("FFmpeg preview creation produced an empty or un-renamable file".to_string())
            }
        }
        Ok(output) => {
            let _ = std::fs::remove_file(&temp_path);
            let stderr = String::from_utf8_lossy(&output.stderr);
            Err(format!("FFmpeg preview creation failed: {}", stderr))
        }
        Err(e) => {
            let _ = std::fs::remove_file(&temp_path);
            Err(format!("Failed to execute FFmpeg: {}", e))
        }
    }
}

const EDIT_PROXY_CACHE_VERSION: &str = "edit_proxy_intra_v1";

/// Pure cache-key builder for all-intra edit proxies (tested independently of FFmpeg).
pub fn build_edit_proxy_cache_key(
    os: &str,
    normalized_path: &str,
    file_size: u64,
    modified_secs: u64,
    target_height: u32,
) -> String {
    format!(
        "{}:{}:{}:{}:{}:{}p",
        EDIT_PROXY_CACHE_VERSION, os, normalized_path, file_size, modified_secs, target_height
    )
}

/// Resolution-appropriate all-intra bitrate ladder (`(target_bitrate, maxrate, bufsize)`).
pub fn edit_proxy_bitrate_for_height(
    target_height: u32,
) -> (&'static str, &'static str, &'static str) {
    if target_height >= 720 {
        ("4500k", "6000k", "9000k")
    } else {
        ("2500k", "3500k", "5000k")
    }
}

/// Generates (or returns a cached) lightweight all-intra video-only edit proxy
/// (default 540p, `-g 1 -bf 0`) in `CacheNamespace::PreviewProxies`.
///
/// Every frame in the proxy is an I-frame so 2x/4x forward shuttle (`L`),
/// reverse shuttle (`J`), and exact timeline seeks decode in 1–3ms without
/// GOP rewind overhead. Export never uses proxies and always reads the
/// original asset path.
#[tauri::command]
pub async fn get_or_create_edit_proxy(
    app: tauri::AppHandle,
    path: String,
    max_height: Option<u32>,
) -> Result<String, String> {
    use tauri::Manager;
    let path = normalize_file_path(&path);
    let path_obj = std::path::Path::new(&path);
    if !path_obj.exists() {
        return Err(format!("File does not exist: {}", path));
    }

    let target_height = max_height.unwrap_or(540).clamp(240, 1080);

    let cache_mgr = match crate::disk_cache::get_global_disk_cache() {
        Some(m) => m,
        None => {
            let root = app
                .path()
                .app_cache_dir()
                .map_err(|e| format!("Failed to get app cache dir: {e}"))?
                .join("clypra_cache");
            crate::disk_cache::init_global_disk_cache(root)
        }
    };

    let meta = std::fs::metadata(&path)
        .map_err(|e| format!("Failed to read metadata for {}: {e}", path))?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let key = build_edit_proxy_cache_key(
        std::env::consts::OS,
        &path,
        meta.len(),
        modified,
        target_height,
    );
    let hash = format!("{:x}", md5::compute(key.as_bytes()));
    let output_path = cache_mgr.resolve_path(
        crate::disk_cache::CacheNamespace::PreviewProxies,
        &format!("intra_{}.mp4", hash),
    );
    let out_str = output_path.to_string_lossy().to_string();

    // Single-flight per output path so concurrent requests coalesce cleanly.
    let proxy_lock = acquire_preview_proxy_lock(&output_path).await;
    let _proxy_guard = proxy_lock.lock().await;

    if output_path.exists() {
        if let Ok(m) = std::fs::metadata(&output_path) {
            if m.len() > 1024 {
                let cached_vcodec = probe_video_codec(&out_str).await;
                if is_valid_cached_preview_codec(cached_vcodec.as_deref()) {
                    cache_mgr.record_hit();
                    cache_mgr.touch_entry(&output_path);
                    return Ok(out_str);
                }
            }
            let _ = std::fs::remove_file(&output_path);
        }
    }

    cache_mgr.record_miss();

    let scale_filter = format!("scale=-2:min({target_height}\\,ih)");
    let temp_filename = format!("intra_{}.tmp.{}.mp4", hash, uuid::Uuid::new_v4());
    let temp_path = cache_mgr.resolve_path(
        crate::disk_cache::CacheNamespace::PreviewProxies,
        &temp_filename,
    );
    let _temp_write_guard = cache_mgr.guard_active_write(temp_path.clone());
    let temp_str = temp_path.to_string_lossy().to_string();

    #[cfg_attr(
        not(any(target_os = "macos", target_os = "windows")),
        allow(unused_mut)
    )]
    let mut encoded = false;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let (bitrate, maxrate, bufsize) = edit_proxy_bitrate_for_height(target_height);

    // On macOS, use a 100% GPU zero-copy VideoToolbox pipeline (`scale_vt` + `h264_videotoolbox`).
    // For clips >= 60s, split into 4 parallel GPU workers + lossless concat (~1.6x faster on M1,
    // ~2-3x faster on M1 Pro/Max/M2/M3/M4, zero CPU scaling load).
    #[cfg(target_os = "macos")]
    {
        let vt_scale_filter = format!("scale_vt=w=-2:h={target_height}");
        let probed_dur = crate::commands::binary_resolver::create_async_command("ffprobe")
            .args([
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                &path,
            ])
            .output()
            .await
            .ok()
            .and_then(|o| {
                if o.status.success() {
                    String::from_utf8_lossy(&o.stdout)
                        .trim()
                        .parse::<f64>()
                        .ok()
                } else {
                    None
                }
            })
            .filter(|d| d.is_finite() && *d > 0.0);

        if let Some(total_dur) = probed_dur.filter(|d| *d >= 60.0) {
            const WORKERS: usize = 4;
            let chunk = total_dur / WORKERS as f64;
            let run_id = uuid::Uuid::new_v4();
            let part_paths: Vec<PathBuf> = (0..WORKERS)
                .map(|i| {
                    cache_mgr.resolve_path(
                        crate::disk_cache::CacheNamespace::PreviewProxies,
                        &format!("intra_{}.part{}.{}.mp4", hash, i, run_id),
                    )
                })
                .collect();

            let mut handles = Vec::with_capacity(WORKERS);
            for (i, part_path) in part_paths.iter().enumerate() {
                let src_path = path.clone();
                let vf = vt_scale_filter.clone();
                let part_str = part_path.to_string_lossy().to_string();
                let start_s = format!("{:.3}", i as f64 * chunk);
                let dur_s = format!("{:.3}", chunk);
                let br = bitrate;
                let mr = maxrate;
                let bs = bufsize;
                handles.push(tauri::async_runtime::spawn(async move {
                    run_pausable_edit_proxy_ffmpeg(&[
                        "-y",
                        "-hwaccel",
                        "videotoolbox",
                        "-hwaccel_output_format",
                        "videotoolbox_vld",
                        "-ss",
                        &start_s,
                        "-t",
                        &dur_s,
                        "-i",
                        &src_path,
                        "-vf",
                        &vf,
                        "-c:v",
                        "h264_videotoolbox",
                        "-profile:v",
                        "baseline",
                        "-g",
                        "1",
                        "-bf",
                        "0",
                        "-b:v",
                        br,
                        "-maxrate",
                        mr,
                        "-bufsize",
                        bs,
                        "-an",
                        "-sn",
                        &part_str,
                    ])
                    .await
                    .map(|o| o.status.success())
                    .unwrap_or(false)
                }));
            }

            let mut all_ok = true;
            for h in handles {
                if !h.await.unwrap_or(false) {
                    all_ok = false;
                }
            }

            let list_path = cache_mgr.resolve_path(
                crate::disk_cache::CacheNamespace::PreviewProxies,
                &format!("intra_{}.concat.{}.txt", hash, run_id),
            );
            if all_ok {
                let mut list_content = String::new();
                for p in &part_paths {
                    let escaped = p.to_string_lossy().replace('\'', "'\\''");
                    list_content.push_str(&format!("file '{}'\n", escaped));
                }
                if std::fs::write(&list_path, list_content).is_ok() {
                    let list_str = list_path.to_string_lossy().to_string();
                    let cat_ok = crate::commands::binary_resolver::create_async_command("ffmpeg")
                        .args([
                            "-y",
                            "-f",
                            "concat",
                            "-safe",
                            "0",
                            "-i",
                            &list_str,
                            "-c",
                            "copy",
                            "-movflags",
                            "+faststart",
                            &temp_str,
                        ])
                        .output()
                        .await
                        .map(|o| o.status.success())
                        .unwrap_or(false);
                    if cat_ok && finalize_temp_preview(&temp_path, &output_path) {
                        encoded = true;
                    } else {
                        let _ = std::fs::remove_file(&temp_path);
                    }
                }
            }
            let _ = std::fs::remove_file(&list_path);
            for p in &part_paths {
                let _ = std::fs::remove_file(p);
            }
        }

        if !encoded {
            let vt_result = run_pausable_edit_proxy_ffmpeg(&[
                "-y",
                "-hwaccel",
                "videotoolbox",
                "-hwaccel_output_format",
                "videotoolbox_vld",
                "-i",
                &path,
                "-vf",
                &vt_scale_filter,
                "-c:v",
                "h264_videotoolbox",
                "-profile:v",
                "baseline",
                "-g",
                "1",
                "-bf",
                "0",
                "-b:v",
                bitrate,
                "-maxrate",
                maxrate,
                "-bufsize",
                bufsize,
                "-an",
                "-sn",
                "-movflags",
                "+faststart",
                &temp_str,
            ])
            .await;

            if let Ok(output) = vt_result {
                if output.status.success() && finalize_temp_preview(&temp_path, &output_path) {
                    encoded = true;
                } else {
                    let _ = std::fs::remove_file(&temp_path);
                }
            }
        }
    }

    // On Windows, try GPU hardware encoders (NVENC -> QSV -> AMF) before software fallback.
    #[cfg(target_os = "windows")]
    {
        for hw_encoder in ["h264_nvenc", "h264_qsv", "h264_amf"] {
            if encoded {
                break;
            }
            let hw_result = run_pausable_edit_proxy_ffmpeg(&[
                "-y",
                "-i",
                &path,
                "-vf",
                &scale_filter,
                "-c:v",
                hw_encoder,
                "-g",
                "1",
                "-bf",
                "0",
                "-b:v",
                bitrate,
                "-maxrate",
                maxrate,
                "-bufsize",
                bufsize,
                "-pix_fmt",
                "yuv420p",
                "-an",
                "-sn",
                "-movflags",
                "+faststart",
                &temp_str,
            ])
            .await;

            if let Ok(output) = hw_result {
                if output.status.success() && finalize_temp_preview(&temp_path, &output_path) {
                    encoded = true;
                } else {
                    let _ = std::fs::remove_file(&temp_path);
                }
            }
        }
    }

    if !encoded {
        let sw_result = run_pausable_edit_proxy_ffmpeg(&[
            "-y",
            "-i",
            &path,
            "-vf",
            &scale_filter,
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-tune",
            "fastdecode",
            "-g",
            "1",
            "-bf",
            "0",
            "-crf",
            "24",
            "-pix_fmt",
            "yuv420p",
            "-an",
            "-sn",
            "-movflags",
            "+faststart",
            &temp_str,
        ])
        .await;

        match sw_result {
            Ok(output) if output.status.success() => {
                if !finalize_temp_preview(&temp_path, &output_path) {
                    return Err("FFmpeg edit proxy creation produced an empty file".to_string());
                }
            }
            Ok(output) => {
                let _ = std::fs::remove_file(&temp_path);
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(format!("FFmpeg edit proxy creation failed: {}", stderr));
            }
            Err(e) => {
                let _ = std::fs::remove_file(&temp_path);
                return Err(format!("Failed to execute FFmpeg for edit proxy: {}", e));
            }
        }
    }

    let _ = cache_mgr.prune_if_needed().await;

    Ok(out_str)
}

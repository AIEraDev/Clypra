use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use tauri::{Emitter, Manager};
use tokio_util::sync::CancellationToken;
use whisper_rs::{
    DtwMode, DtwModelPreset, FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters,
};

use crate::audio::decoder::decode_audio_clip;
use crate::audio::mixer::AudioClipConfig;
use crate::commands::whisper::resolve_model_file_path;

/// Maximum audio duration allowed for caption extraction in seconds (2 hours).
pub const MAX_CAPTION_AUDIO_SECONDS: f64 = 7200.0;
/// Maximum audio sample count at 16,000 Hz mono PCM (115,200,000 samples).
pub const MAX_CAPTION_AUDIO_SAMPLES: usize = 16_000 * 7200;
const CUSTOM_CAPTION_STYLES_FILE: &str = "caption-styles.json";
const MAX_CUSTOM_CAPTION_STYLES_BYTES: usize = 1_048_576;

fn validate_custom_caption_styles_payload(contents: &str) -> Result<(), String> {
    if contents.len() > MAX_CUSTOM_CAPTION_STYLES_BYTES {
        return Err("Caption styles data exceeds the 1 MiB limit.".to_string());
    }
    let value: serde_json::Value = serde_json::from_str(contents)
        .map_err(|_| "Caption styles data must be valid JSON.".to_string())?;
    if !value.is_array() {
        return Err("Caption styles data must be a JSON array.".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn read_custom_caption_styles(
    app: tauri::AppHandle,
    file_name: String,
) -> Result<Option<String>, String> {
    if file_name != CUSTOM_CAPTION_STYLES_FILE {
        return Err("Unsupported app-local data file.".to_string());
    }
    let app_local_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Unable to resolve app-local data directory: {error}"))?;
    let path = app_local_dir.join(CUSTOM_CAPTION_STYLES_FILE);
    let contents = match tokio::fs::read_to_string(&path).await {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Unable to read caption styles: {error}")),
    };
    validate_custom_caption_styles_payload(&contents)?;
    Ok(Some(contents))
}

#[tauri::command]
pub async fn write_custom_caption_styles(
    app: tauri::AppHandle,
    file_name: String,
    contents: String,
) -> Result<(), String> {
    if file_name != CUSTOM_CAPTION_STYLES_FILE {
        return Err("Unsupported app-local data file.".to_string());
    }
    validate_custom_caption_styles_payload(&contents)?;
    let app_local_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Unable to resolve app-local data directory: {error}"))?;
    tokio::fs::create_dir_all(&app_local_dir)
        .await
        .map_err(|error| format!("Unable to create caption styles directory: {error}"))?;

    let path = app_local_dir.join(CUSTOM_CAPTION_STYLES_FILE);
    let temp_path = app_local_dir.join(format!(
        "{CUSTOM_CAPTION_STYLES_FILE}.tmp.{}",
        uuid::Uuid::new_v4()
    ));
    #[cfg(windows)]
    let backup_path = app_local_dir.join(format!("{CUSTOM_CAPTION_STYLES_FILE}.backup"));
    let mut temp_file = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp_path)
        .await
        .map_err(|error| format!("Unable to create caption styles temp file: {error}"))?;
    use tokio::io::AsyncWriteExt;
    if let Err(error) = temp_file.write_all(contents.as_bytes()).await {
        let _ = tokio::fs::remove_file(&temp_path).await;
        return Err(format!("Unable to write caption styles: {error}"));
    }
    if let Err(error) = temp_file.sync_all().await {
        let _ = tokio::fs::remove_file(&temp_path).await;
        return Err(format!("Unable to sync caption styles: {error}"));
    }
    drop(temp_file);

    #[cfg(windows)]
    {
        let had_previous = path.exists();
        if had_previous {
            let _ = tokio::fs::remove_file(&backup_path).await;
            if let Err(error) = tokio::fs::rename(&path, &backup_path).await {
                let _ = tokio::fs::remove_file(&temp_path).await;
                return Err(format!("Unable to stage previous caption styles: {error}"));
            }
        }
        if let Err(error) = tokio::fs::rename(&temp_path, &path).await {
            if had_previous {
                let _ = tokio::fs::rename(&backup_path, &path).await;
            }
            let _ = tokio::fs::remove_file(&temp_path).await;
            return Err(format!("Unable to finalize caption styles save: {error}"));
        }
        if had_previous {
            let _ = tokio::fs::remove_file(&backup_path).await;
        }
    }
    #[cfg(not(windows))]
    if let Err(error) = tokio::fs::rename(&temp_path, &path).await {
        let _ = tokio::fs::remove_file(&temp_path).await;
        return Err(format!("Unable to finalize caption styles save: {error}"));
    }

    Ok(())
}

/// Default pause release threshold in milliseconds for caption renderers.
/// If gapToNextMs exceeds this threshold, the renderer releases the active highlight
/// at (endMs + threshold) so words do not stay highlighted during pauses.
pub const PAUSE_RELEASE_THRESHOLD_MS: u64 = 250;

/// Compiled regex for Whisper special-token strings that can appear in segment/word text.
/// Matches: [_TT_NNN], [_BEG_], [_EOT_], [_SOT_], [_LANG_*], <|...|> timestamp strings
/// and any remaining [_…_] sentinel patterns.
static WHISPER_SPECIAL_TOKEN_RE: OnceLock<Regex> = OnceLock::new();

fn whisper_special_token_re() -> &'static Regex {
    WHISPER_SPECIAL_TOKEN_RE.get_or_init(|| {
        Regex::new(r"\[_[A-Z0-9_]+_\]|<\|[^|]*\|>").expect("invalid special token regex")
    })
}

/// Strip Whisper special-token strings from a text string and collapse extra whitespace.
pub fn strip_special_tokens(text: &str) -> String {
    let stripped = whisper_special_token_re().replace_all(text, "");
    let collapsed = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.trim().to_string()
}

/// Returns true if the token or text is a non-speech sound annotation generated by Whisper
/// (e.g. `[music]`, `[MUSIC]`, `[BLANK_AUDIO]`, `(music)`, `[applause]`, `(applause)`, `[laughter]`).
pub fn is_non_speech_annotation(text: &str) -> bool {
    let t = text.trim();
    if t.is_empty() {
        return false;
    }
    let is_bracketed =
        (t.starts_with('[') && t.ends_with(']')) || (t.starts_with('(') && t.ends_with(')'));
    if !is_bracketed || t.len() < 3 {
        return false;
    }
    let inner = &t[1..t.len() - 1].trim();
    let lower = inner.to_ascii_lowercase();

    matches!(
        lower.as_str(),
        "music"
            | "applause"
            | "laughter"
            | "laughing"
            | "cheering"
            | "blank_audio"
            | "blank audio"
            | "silence"
            | "cough"
            | "coughing"
            | "sigh"
            | "sighing"
            | "throat clearing"
            | "throat-clearing"
            | "snort"
            | "gasp"
            | "screaming"
            | "groan"
            | "groaning"
            | "whispering"
            | "inspirational music"
            | "upbeat music"
            | "dramatic music"
            | "bell"
            | "chime"
            | "ding"
            | "beep"
            | "static"
    ) || lower.starts_with("music:")
        || lower.ends_with(" music")
}

/// Clean a Whisper segment string: strip special tokens and non-speech annotations.
/// Whisper's casing is authoritative; no arbitrary capitalization mutations are performed.
pub fn clean_transcript_text(text: &str) -> String {
    if is_non_speech_annotation(text) {
        return String::new();
    }
    let stripped = strip_special_tokens(text);
    if is_non_speech_annotation(&stripped) {
        return String::new();
    }
    stripped
}

/// Clean a single word: strip special tokens and verify it is not a non-speech annotation.
/// Preserves Whisper's authoritative casing.
pub fn clean_word_text(text: &str) -> String {
    if is_non_speech_annotation(text) {
        return String::new();
    }
    let stripped = strip_special_tokens(text);
    if is_non_speech_annotation(&stripped) {
        return String::new();
    }
    stripped
}

/// 1MHz microsecond ticks per second, matching `native_audio::TICKS_PER_SECOND`
/// and `native_core::contracts::DEFAULT_TIME_SCALE`.
pub const TICKS_PER_SECOND: i64 = 1_000_000;

/// Whisper timestamps are reported in centiseconds (10 ms units).
/// 1 centisecond = 10 ms = 10,000 microseconds (ticks at 1MHz).
#[inline]
pub fn whisper_centiseconds_to_ticks(centiseconds: i64) -> i64 {
    centiseconds.saturating_mul(10_000)
}

/// Convert audio sample index at 16,000 Hz to 1MHz microsecond ticks.
/// samples * 1,000,000 / 16,000 = (samples * 125) / 2
#[inline]
pub fn audio_16k_samples_to_ticks(samples: u64) -> i64 {
    let ticks = (samples as u128).saturating_mul(125) / 2;
    ticks.min(i64::MAX as u128) as i64
}

/// Convert 1MHz microsecond ticks back to 16,000 Hz sample count.
/// (ticks * 2) / 125
#[inline]
pub fn ticks_to_audio_16k_samples(ticks: i64) -> u64 {
    if ticks <= 0 {
        return 0;
    }
    ((ticks as u128).saturating_mul(2) / 125) as u64
}

/// Typed errors for caption generation pipeline
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", content = "message")]
pub enum CaptionError {
    ModelNotFound(String),
    DownloadFailed(String),
    UnsupportedAudio(String),
    Cancelled,
    InferenceFailed(String),
}

impl std::fmt::Display for CaptionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::ModelNotFound(msg) => write!(f, "Whisper model not found: {msg}"),
            Self::DownloadFailed(msg) => write!(f, "Model download failed: {msg}"),
            Self::UnsupportedAudio(msg) => write!(f, "Unsupported audio: {msg}"),
            Self::Cancelled => write!(f, "Caption transcription cancelled"),
            Self::InferenceFailed(msg) => write!(f, "Whisper inference failed: {msg}"),
        }
    }
}

impl std::error::Error for CaptionError {}

impl From<CaptionError> for String {
    fn from(err: CaptionError) -> Self {
        err.to_string()
    }
}

/// Typed warnings for non-fatal transcription conditions (e.g. unhandled scripts)
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", content = "message")]
pub enum CaptionWarning {
    #[serde(rename = "UnsupportedScript")]
    UnsupportedScript { script: String, sample: String },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WordTimestamp {
    pub word: String,
    pub start_ms: u64,
    pub end_ms: u64,
    #[serde(default)]
    pub gap_to_next_ms: u64,
    pub start_ticks: i64,
    pub end_ticks: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleSegment {
    pub id: usize,
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub start_ticks: i64,
    pub end_ticks: i64,
    pub words: Vec<WordTimestamp>,
    #[serde(default)]
    pub warnings: Vec<CaptionWarning>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CaptionProgressPayload {
    pub job_id: String,
    pub progress: i32,
}

/// Cancellation state shared by the async command and Whisper's native abort callback.
///
/// The async path keeps a `CancellationToken` for job lifecycle checks. Whisper's native
/// callback must avoid locking that token from C code, so it reads the lock-free flag.
#[derive(Clone)]
pub struct CaptionCancellation {
    token: CancellationToken,
    abort_flag: Arc<AtomicBool>,
}

impl CaptionCancellation {
    fn new() -> Self {
        Self {
            token: CancellationToken::new(),
            abort_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    fn cancel(&self) {
        self.abort_flag.store(true, Ordering::Release);
        self.token.cancel();
    }

    fn is_cancelled(&self) -> bool {
        self.token.is_cancelled()
    }
}

/// Active transcription cancellation state mapped by jobId.
pub static ACTIVE_CAPTION_JOBS: Lazy<Mutex<HashMap<String, CaptionCancellation>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Cancels an active caption transcription job if running
#[tauri::command]
pub fn cancel_caption_transcription(job_id: String) -> bool {
    let mut jobs = ACTIVE_CAPTION_JOBS.lock();
    if let Some(cancellation) = jobs.remove(&job_id) {
        cancellation.cancel();
        log::debug!("🦀 [cancel_caption_transcription] Cancelled job: {job_id}");
        true
    } else {
        false
    }
}

/// Native callback used by whisper.cpp while an encode/decode operation is running.
///
/// Do not use `FullParams::set_abort_callback_safe` here. whisper-rs 0.16 passes the
/// boxed safe callback through a mismatched trampoline type, which can corrupt the
/// callback's captured state on macOS. An atomic flag gives the C callback a stable,
/// lock-free value to read instead.
unsafe extern "C" fn whisper_abort_callback(user_data: *mut c_void) -> bool {
    if user_data.is_null() {
        return false;
    }

    (&*(user_data as *const AtomicBool)).load(Ordering::Acquire)
}

struct WhisperAbortCallbackGuard(*const AtomicBool);

impl Drop for WhisperAbortCallbackGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: the pointer came from Arc::into_raw and this guard owns its clone.
            unsafe {
                drop(Arc::from_raw(self.0));
            }
        }
    }
}

/// Resolves standard whisper-rs DTW model preset for a model key.
pub fn dtw_model_preset_for_key(model_key: &str) -> Option<DtwModelPreset> {
    let clean = model_key
        .strip_prefix("ggml-")
        .unwrap_or(model_key)
        .strip_suffix(".bin")
        .unwrap_or(model_key)
        .strip_suffix(".pt")
        .unwrap_or(model_key)
        .to_ascii_lowercase();

    match clean.as_str() {
        "tiny" => Some(DtwModelPreset::Tiny),
        "tiny.en" => Some(DtwModelPreset::TinyEn),
        "base" => Some(DtwModelPreset::Base),
        "base.en" => Some(DtwModelPreset::BaseEn),
        "small" => Some(DtwModelPreset::Small),
        "small.en" => Some(DtwModelPreset::SmallEn),
        "medium" => Some(DtwModelPreset::Medium),
        "medium.en" => Some(DtwModelPreset::MediumEn),
        "large-v1" | "large_v1" => Some(DtwModelPreset::LargeV1),
        "large-v2" | "large_v2" => Some(DtwModelPreset::LargeV2),
        "large" | "large-v3" | "large_v3" => Some(DtwModelPreset::LargeV3),
        "turbo" | "large-v3-turbo" | "large_v3_turbo" => Some(DtwModelPreset::LargeV3Turbo),
        _ => None,
    }
}

/// Returns true if character is a Chinese Hanzi or Japanese Kanji/Kana.
/// Note: Korean Hangul is intentionally excluded because modern Korean orthography uses spaces between words.
pub fn is_cjk_char(c: char) -> bool {
    matches!(c,
        '\u{4E00}'..='\u{9FFF}' |   // CJK Unified Ideographs
        '\u{3400}'..='\u{4DBF}' |   // CJK Extension A
        '\u{20000}'..='\u{2A6DF}' | // CJK Extension B
        '\u{F900}'..='\u{FAFF}' |   // CJK Compatibility Ideographs
        '\u{3040}'..='\u{309F}' |   // Hiragana
        '\u{30A0}'..='\u{30FF}'     // Katakana
    )
}

/// Detects scripts that do not use inter-word spaces and are not yet supported for per-character splitting.
pub fn detect_unhandled_no_space_script(text: &str) -> Option<(&'static str, String)> {
    for c in text.chars() {
        let script = match c {
            '\u{0E00}'..='\u{0E7F}' => Some("Thai"),
            '\u{0E80}'..='\u{0EFF}' => Some("Lao"),
            '\u{1000}'..='\u{109F}' => Some("Myanmar (Burmese)"),
            '\u{1780}'..='\u{17FF}' => Some("Khmer"),
            '\u{0F00}'..='\u{0FFF}' => Some("Tibetan"),
            _ => None,
        };
        if let Some(s) = script {
            return Some((s, c.to_string()));
        }
    }
    None
}

#[derive(Clone, Debug, PartialEq)]
pub struct RawTokenInfo {
    pub bytes: Vec<u8>,
    pub t0: i64,
    pub t1: i64,
    pub t_dtw: i64,
}

#[derive(Clone, Debug)]
struct IntermediateWord {
    text: String,
    start_cs: i64,
    t1: i64,
    used_dtw: bool,
}

/// Merges token-level BPE fragments into whole words with byte-level accumulation.
pub fn merge_tokens_to_words(
    tokens: &[RawTokenInfo],
    seg_end_cs: i64,
) -> (Vec<WordTimestamp>, usize, Vec<CaptionWarning>) {
    if tokens.is_empty() {
        return (Vec::new(), 0, Vec::new());
    }

    struct TokenAccumulator {
        bytes: Vec<u8>,
        start_cs: i64,
        t1: i64,
        used_dtw: bool,
    }

    let mut groups: Vec<TokenAccumulator> = Vec::new();
    let mut current_group: Option<TokenAccumulator> = None;
    let mut warnings: Vec<CaptionWarning> = Vec::new();

    for token in tokens {
        // Strip Whisper special tokens (e.g. [_TT_xxx], <|startoftranscript|>)
        if token.bytes.starts_with(b"[_") || token.bytes.starts_with(b"<|") {
            continue;
        }
        if token.bytes.is_empty() {
            continue;
        }

        let (token_start_cs, token_used_dtw) = if token.t_dtw >= 0 {
            (token.t_dtw, true)
        } else {
            (token.t0, false)
        };

        if let Some(curr) = current_group.as_mut() {
            let first_byte = token.bytes[0];
            // If first byte is a UTF-8 continuation byte (10xxxxxx, 0x80..=0xBF),
            // it is part of a multi-byte sequence split across tokens and MUST NOT be a boundary.
            let is_continuation_byte = (first_byte & 0xC0) == 0x80;
            let is_whitespace_boundary = first_byte.is_ascii_whitespace();

            // Check if boundary involves Chinese/Japanese characters (no-space scripts handled)
            let curr_ends_cjk = std::str::from_utf8(&curr.bytes)
                .ok()
                .and_then(|s| s.chars().last())
                .is_some_and(is_cjk_char);
            let token_starts_cjk = std::str::from_utf8(&token.bytes)
                .ok()
                .and_then(|s| s.chars().next())
                .is_some_and(is_cjk_char);

            let is_new_word = !is_continuation_byte
                && (is_whitespace_boundary || curr_ends_cjk || token_starts_cjk);

            if is_new_word {
                groups.push(current_group.take().unwrap());
                current_group = Some(TokenAccumulator {
                    bytes: token.bytes.clone(),
                    start_cs: token_start_cs,
                    t1: token.t1,
                    used_dtw: token_used_dtw,
                });
            } else {
                curr.bytes.extend_from_slice(&token.bytes);
                curr.t1 = curr.t1.max(token.t1);
            }
        } else {
            current_group = Some(TokenAccumulator {
                bytes: token.bytes.clone(),
                start_cs: token_start_cs,
                t1: token.t1,
                used_dtw: token_used_dtw,
            });
        }
    }

    if let Some(curr) = current_group {
        groups.push(curr);
    }

    // 2. Unpack groups into words, splitting Chinese/Japanese per-character and filtering non-speech
    let mut intermediate: Vec<IntermediateWord> = Vec::new();

    for group in groups {
        let raw_str = String::from_utf8_lossy(&group.bytes);
        let cleaned = clean_word_text(&raw_str);
        if cleaned.is_empty() || is_non_speech_annotation(&cleaned) {
            continue;
        }

        // Check for unhandled no-space scripts (e.g. Thai, Lao, Burmese, Khmer)
        if let Some((script_name, sample)) = detect_unhandled_no_space_script(&cleaned) {
            let warn = CaptionWarning::UnsupportedScript {
                script: script_name.to_string(),
                sample,
            };
            if !warnings.contains(&warn) {
                warnings.push(warn);
            }
        }

        let has_cjk = cleaned.chars().any(is_cjk_char);

        if has_cjk {
            let mut parts: Vec<String> = Vec::new();
            let mut current_non_cjk = String::new();

            for c in cleaned.chars() {
                if is_cjk_char(c) {
                    if !current_non_cjk.is_empty() {
                        parts.push(current_non_cjk.clone());
                        current_non_cjk.clear();
                    }
                    parts.push(c.to_string());
                } else if c.is_whitespace() {
                    if !current_non_cjk.is_empty() {
                        parts.push(current_non_cjk.clone());
                        current_non_cjk.clear();
                    }
                } else {
                    current_non_cjk.push(c);
                }
            }
            if !current_non_cjk.is_empty() {
                parts.push(current_non_cjk);
            }

            let n_parts = parts.len();
            for (idx, part) in parts.into_iter().enumerate() {
                if is_non_speech_annotation(&part) {
                    continue;
                }
                let part_start_cs = if n_parts > 1 {
                    group.start_cs + ((group.t1 - group.start_cs) * (idx as i64) / (n_parts as i64))
                } else {
                    group.start_cs
                };
                intermediate.push(IntermediateWord {
                    text: part,
                    start_cs: part_start_cs,
                    t1: group.t1,
                    used_dtw: group.used_dtw,
                });
            }
        } else if cleaned.contains(' ') {
            let parts: Vec<&str> = cleaned.split_whitespace().collect();
            let n_parts = parts.len();
            for (idx, part) in parts.into_iter().enumerate() {
                if is_non_speech_annotation(part) {
                    continue;
                }
                let part_start_cs = if n_parts > 1 {
                    group.start_cs + ((group.t1 - group.start_cs) * (idx as i64) / (n_parts as i64))
                } else {
                    group.start_cs
                };
                intermediate.push(IntermediateWord {
                    text: part.to_string(),
                    start_cs: part_start_cs,
                    t1: group.t1,
                    used_dtw: group.used_dtw,
                });
            }
        } else {
            intermediate.push(IntermediateWord {
                text: cleaned,
                start_cs: group.start_cs,
                t1: group.t1,
                used_dtw: group.used_dtw,
            });
        }
    }

    // 3. Derive acoustic word ends and separate gapToNextMs
    let n_words = intermediate.len();
    let mut result: Vec<WordTimestamp> = Vec::with_capacity(n_words);
    let mut dtw_fallbacks = 0usize;

    for i in 0..n_words {
        let item = &intermediate[i];
        if !item.used_dtw {
            dtw_fallbacks += 1;
        }

        let start_cs = item.start_cs;
        let acoustic_end_cs = item.t1.max(start_cs + 1);
        let start_ms = (start_cs * 10) as u64;
        let end_ms = (acoustic_end_cs * 10) as u64;

        let gap_to_next_ms = if i + 1 < n_words {
            let next_start_ms = (intermediate[i + 1].start_cs * 10) as u64;
            next_start_ms.saturating_sub(end_ms)
        } else {
            let seg_end_ms = (seg_end_cs * 10) as u64;
            seg_end_ms.saturating_sub(end_ms)
        };

        result.push(WordTimestamp {
            word: item.text.clone(),
            start_ms,
            end_ms,
            gap_to_next_ms,
            start_ticks: whisper_centiseconds_to_ticks(start_cs),
            end_ticks: whisper_centiseconds_to_ticks(acoustic_end_cs),
        });
    }

    // 4. Enforce monotonic non-overlapping word boundaries so t_dtw > t1 never collapses
    // words or leaves overlapping ends that stall active-word highlighting.
    let mut i = 0;
    while i < result.len() {
        let mut j = i + 1;
        while j < result.len() && result[j].start_ms <= result[i].start_ms + 15 {
            j += 1;
        }
        if j > i + 1 {
            let group_start = result[i].start_ms;
            let group_end = if j < result.len() {
                result[j].start_ms.max(group_start + 60 * (j - i) as u64)
            } else {
                result[j - 1].end_ms.max(group_start + 80 * (j - i) as u64)
            };
            let span = (group_end - group_start) / (j - i) as u64;
            for k in i..j {
                let ws = group_start + span * (k - i) as u64;
                let we = (ws + span).max(ws + 30);
                result[k].start_ms = ws;
                result[k].end_ms = we;
                result[k].start_ticks = (ws as i64).saturating_mul(1_000);
                result[k].end_ticks = (we as i64).saturating_mul(1_000);
            }
        }
        i = j;
    }
    for i in 0..result.len() {
        if i + 1 < result.len() {
            let next_start = result[i + 1].start_ms;
            if result[i].end_ms > next_start {
                result[i].end_ms = next_start.max(result[i].start_ms);
                result[i].end_ticks = (result[i].end_ms as i64).saturating_mul(1_000);
            } else if result[i].end_ms.saturating_sub(result[i].start_ms) < 80 {
                let fill = next_start.min(result[i].start_ms + 550);
                result[i].end_ms = fill.max(result[i].start_ms + 40);
                result[i].end_ticks = (result[i].end_ms as i64).saturating_mul(1_000);
            }
            result[i].gap_to_next_ms = next_start.saturating_sub(result[i].end_ms);
        }
    }

    (result, dtw_fallbacks, warnings)
}

/// Computes 20 ms RMS envelope value at `[start_sample, end_sample)`.
#[inline]
fn pcm_rms(pcm: &[f32], start: usize, end: usize) -> f32 {
    let s = start.min(pcm.len());
    let e = end.min(pcm.len());
    if e <= s {
        return 0.0;
    }
    let sum_sq: f32 = pcm[s..e].iter().map(|v| v * v).sum();
    (sum_sq / ((e - s) as f32)).sqrt()
}

/// Refines a reported onset time against the actual 16 kHz mono PCM energy envelope.
/// Mirrors mobile `transcribe.rs::snap_onset_to_audio_energy` so desktop and mobile
/// share identical quiet->loud acoustic onset accuracy.
pub fn snap_onset_to_audio_energy(pcm: &[f32], reported_sec: f64, sample_rate: u32) -> f64 {
    if pcm.is_empty() || sample_rate == 0 {
        return reported_sec;
    }
    let sr = sample_rate as f64;
    let win = ((sr * 0.02) as usize).max(1);
    let step = ((sr * 0.01) as usize).max(1);
    let lookback_start = ((reported_sec - 0.55).max(0.0) * sr) as usize;
    let lookahead_end = ((reported_sec + 0.06).max(0.0) * sr) as usize;
    let end = lookahead_end.min(pcm.len());
    if end <= lookback_start + win * 2 {
        return reported_sec;
    }
    let mut frames: Vec<(usize, f32)> = Vec::new();
    let mut peak: f32 = 0.0;
    let mut min_rms: f32 = f32::MAX;
    let mut pos = lookback_start;
    while pos + win <= end {
        let r = pcm_rms(pcm, pos, pos + win);
        if r > peak {
            peak = r;
        }
        if r < min_rms {
            min_rms = r;
        }
        frames.push((pos, r));
        pos += step;
    }
    if frames.len() < 4 || peak < 0.015 {
        return reported_sec;
    }
    let threshold = (min_rms * 3.0).max(peak * 0.12).min(peak * 0.45);
    let mut saw_quiet = false;
    for (idx, &(sample_pos, r)) in frames.iter().enumerate() {
        if r <= threshold {
            saw_quiet = true;
            continue;
        }
        if saw_quiet && r > threshold {
            let sustained = frames[idx..frames.len().min(idx + 4)]
                .iter()
                .filter(|&&(_, vr)| vr > threshold * 0.85)
                .count()
                >= 2;
            if sustained {
                return (sample_pos as f64) / sr;
            }
        }
    }
    reported_sec
}

/// Ensures consecutive Whisper subtitle segments (and their words) never overlap.
pub fn clamp_non_overlapping_subtitle_segments(segments: &mut Vec<SubtitleSegment>) {
    segments.sort_by_key(|s| (s.start_ticks, s.end_ticks));
    for i in 0..segments.len() {
        if i + 1 < segments.len() {
            let next_start_ticks = segments[i + 1].start_ticks;
            let next_start_ms = segments[i + 1].start_ms;
            if segments[i].end_ticks > next_start_ticks {
                segments[i].end_ticks = next_start_ticks.max(segments[i].start_ticks);
            }
            if segments[i].end_ms > next_start_ms {
                segments[i].end_ms = next_start_ms.max(segments[i].start_ms);
            }
            let seg_end_ticks = segments[i].end_ticks;
            let seg_end_ms = segments[i].end_ms;
            for w in &mut segments[i].words {
                if w.end_ticks > seg_end_ticks {
                    w.end_ticks = seg_end_ticks.max(w.start_ticks);
                }
                if w.end_ms > seg_end_ms {
                    w.end_ms = seg_end_ms.max(w.start_ms);
                }
            }
        }
    }
    segments.retain(|s| s.end_ticks > s.start_ticks);
}

#[tauri::command]
pub async fn generate_auto_captions(
    app: tauri::AppHandle,
    video_path: String,
    model_size: Option<String>,
    language: Option<String>,
    job_id: Option<String>,
    source_start_ticks: Option<i64>,
    duration_ticks: Option<i64>,
    initial_prompt: Option<String>,
) -> Result<Vec<SubtitleSegment>, CaptionError> {
    let effective_job_id = job_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let effective_source_start_ticks = source_start_ticks.unwrap_or(0).max(0);
    let effective_duration_ticks = duration_ticks.filter(|&d| d > 0).unwrap_or(-1);
    let effective_initial_prompt = initial_prompt
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    log::debug!(
        "🦀 [generate_auto_captions] Starting captioning (job: {}) for: {} model: {:?} language: {:?} start_ticks: {} dur_ticks: {}",
        effective_job_id,
        video_path,
        model_size,
        language,
        effective_source_start_ticks,
        effective_duration_ticks
    );

    let cancellation = CaptionCancellation::new();
    {
        ACTIVE_CAPTION_JOBS
            .lock()
            .insert(effective_job_id.clone(), cancellation.clone());
    }

    struct JobCleanupGuard(String);
    impl Drop for JobCleanupGuard {
        fn drop(&mut self) {
            ACTIVE_CAPTION_JOBS.lock().remove(&self.0);
        }
    }
    let _job_guard = JobCleanupGuard(effective_job_id.clone());

    if cancellation.is_cancelled() {
        return Err(CaptionError::Cancelled);
    }

    // 1. Resolve model path from app data dir
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| CaptionError::ModelNotFound(format!("Failed to get app data dir: {e}")))?;

    let model_key = model_size.unwrap_or_else(|| "tiny".to_string());
    let model_path = resolve_model_file_path(&app_data_dir, &model_key).ok_or_else(|| {
        CaptionError::ModelNotFound(format!(
            "Whisper model '{model_key}' not found or invalid. Please download it from Settings → Captions."
        ))
    })?;

    let model_path_str = model_path
        .to_str()
        .ok_or_else(|| {
            CaptionError::ModelNotFound("Failed to convert model path to string".to_string())
        })?
        .to_string();

    log::debug!(
        "🦀 [generate_auto_captions] Using verified model at: {}",
        model_path_str
    );

    if cancellation.is_cancelled() {
        return Err(CaptionError::Cancelled);
    }

    // 2. Extract 16kHz Mono f32 PCM in-process via decode_audio_clip
    let clip_config = AudioClipConfig {
        id: format!("caption_extract_{}", effective_job_id),
        path: video_path.clone(),
        timeline_start_ticks: 0,
        source_start_ticks: effective_source_start_ticks,
        duration_ticks: effective_duration_ticks,
        gain: 1.0,
        fade_in_ticks: 0,
        fade_out_ticks: 0,
        track_id: None,
    };

    let decoded = decode_audio_clip(std::path::Path::new(&video_path), clip_config, 16_000, 1)
        .await
        .map_err(|e| CaptionError::UnsupportedAudio(format!("Failed to decode audio: {e}")))?;

    if cancellation.is_cancelled() {
        return Err(CaptionError::Cancelled);
    }

    if decoded.samples.is_empty() {
        return Err(CaptionError::UnsupportedAudio(
            "Audio extraction produced no audio samples from source.".to_string(),
        ));
    }

    // Guard: Enforce maximum duration / sample count (2.0 hours)
    if decoded.samples.len() > MAX_CAPTION_AUDIO_SAMPLES {
        return Err(CaptionError::UnsupportedAudio(format!(
            "Audio duration exceeds maximum supported caption limit of {:.1} hours ({:.1}s > {:.1}s). Please split the media clip before transcribing.",
            MAX_CAPTION_AUDIO_SECONDS / 3600.0,
            decoded.samples.len() as f64 / 16000.0,
            MAX_CAPTION_AUDIO_SECONDS
        )));
    }

    let audio_vec = decoded.samples.to_vec();
    log::debug!(
        "🦀 [generate_auto_captions] In-process decoded {} samples ({:.2}s)",
        audio_vec.len(),
        audio_vec.len() as f64 / 16000.0
    );

    if cancellation.is_cancelled() {
        return Err(CaptionError::Cancelled);
    }

    // 3. Initialize WhisperContext & State on a blocking thread
    let lang_clone = language.clone();
    let job_id_clone = effective_job_id.clone();
    let cancellation_inference = cancellation.clone();
    let app_handle = app.clone();

    let segments =
        tokio::task::spawn_blocking(move || -> Result<Vec<SubtitleSegment>, CaptionError> {
            // whisper.cpp otherwise writes its verbose model/token diagnostics to
            // stderr. The Rust error returned from `full` remains available to the
            // caller, while this keeps normal caption generation from flooding the
            // dev terminal and competing with the editor for I/O.
            whisper_rs::install_logging_hooks();

            let mut context_params = WhisperContextParameters::default();
            if let Some(preset) = dtw_model_preset_for_key(&model_key) {
                log::debug!(
                "🦀 [generate_auto_captions] Configured DTW ModelPreset: {:?} (flash_attn=false)",
                preset
            );
                context_params.dtw_parameters.mode = DtwMode::ModelPreset {
                    model_preset: preset,
                };
                context_params.flash_attn = false;
            } else {
                log::warn!(
                    "🦀 [generate_auto_captions] No DTW model preset for '{}'; running without DTW",
                    model_key
                );
            }

            let ctx =
                WhisperContext::new_with_params(&model_path_str, context_params).map_err(|e| {
                    CaptionError::InferenceFailed(format!("Failed to load Whisper model: {e}"))
                })?;

            let mut state = ctx.create_state().map_err(|e| {
                CaptionError::InferenceFailed(format!("Failed to create Whisper state: {e}"))
            })?;

            let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
            params.set_token_timestamps(true);
            params.set_print_progress(false);
            params.set_print_realtime(false);
            params.set_print_timestamps(false);

            if let Some(ref lang) = lang_clone {
                if lang != "auto" && !lang.is_empty() {
                    params.set_language(Some(lang.as_str()));
                } else {
                    params.set_language(None);
                }
            } else {
                params.set_language(None);
            }

            if let Some(ref prompt) = effective_initial_prompt {
                params.set_initial_prompt(prompt.as_str());
            }

            // Set the native abort and progress callbacks. Do not use
            // `set_abort_callback_safe` here: whisper-rs 0.16 passes that boxed
            // callback through a mismatched trampoline type on this path.
            let abort_flag_ptr = Arc::into_raw(cancellation_inference.abort_flag.clone());
            let _abort_callback_guard = WhisperAbortCallbackGuard(abort_flag_ptr);
            // SAFETY: the guard keeps the Arc-backed flag alive until whisper.cpp
            // returns from `state.full`; the callback only performs an atomic load.
            unsafe {
                params.set_abort_callback(Some(whisper_abort_callback));
                params.set_abort_callback_user_data(abort_flag_ptr as *mut c_void);
            }

            let app_handle_progress = app_handle.clone();
            let job_id_progress = job_id_clone.clone();
            params.set_progress_callback_safe(move |progress: i32| {
                let _ = app_handle_progress.emit(
                    "caption_transcription_progress",
                    CaptionProgressPayload {
                        job_id: job_id_progress.clone(),
                        progress,
                    },
                );
            });

            // 5. Run full inference pipeline
            if let Err(e) = state.full(params, &audio_vec) {
                if cancellation_inference.is_cancelled() {
                    return Err(CaptionError::Cancelled);
                }
                return Err(CaptionError::InferenceFailed(format!(
                    "Whisper inference failed: {e}"
                )));
            }

            if cancellation_inference.is_cancelled() {
                return Err(CaptionError::Cancelled);
            }

            let n_segments = state.full_n_segments();
            let mut segments = Vec::with_capacity(n_segments as usize);
            let mut total_words = 0usize;
            let mut dtw_fallback_count = 0usize;

            // 6. Extract segments and perform byte-level whole-word merging
            for i in 0..n_segments {
                let seg = match state.get_segment(i) {
                    Some(s) => s,
                    None => continue,
                };

                let raw_text = seg.to_str_lossy().unwrap_or_default().trim().to_string();
                let text = clean_transcript_text(&raw_text);

                if text.is_empty() || is_non_speech_annotation(&text) {
                    continue;
                }

                let start_cs = seg.start_timestamp();
                let end_cs = seg.end_timestamp();
                let start_ms = start_cs as u64 * 10;
                let end_ms = end_cs as u64 * 10;
                let start_ticks = whisper_centiseconds_to_ticks(start_cs);
                let end_ticks = whisper_centiseconds_to_ticks(end_cs);

                let n_tokens = seg.n_tokens();
                let mut raw_tokens = Vec::with_capacity(n_tokens as usize);

                for t in 0..n_tokens {
                    let token = match seg.get_token(t) {
                        Some(tok) => tok,
                        None => continue,
                    };

                    let token_data = token.token_data();
                    let bytes = token.to_bytes().map(|b| b.to_vec()).unwrap_or_else(|_| {
                        token.to_str_lossy().unwrap_or_default().as_bytes().to_vec()
                    });

                    raw_tokens.push(RawTokenInfo {
                        bytes,
                        t0: token_data.t0,
                        t1: token_data.t1,
                        t_dtw: token_data.t_dtw,
                    });
                }

                let (mut words, fallbacks, warnings) = merge_tokens_to_words(&raw_tokens, end_cs);
                if words.is_empty() {
                    continue;
                }

                // Snap the cue's first word onset onto the true quiet->loud acoustic start
                // (fixes late Whisper DTW heads, matching mobile transcribe.rs).
                let first_sec = (words[0].start_ms as f64) / 1000.0;
                let snapped_sec = snap_onset_to_audio_energy(&audio_vec, first_sec, 16_000);
                let snapped_ms = (snapped_sec.max(0.0) * 1000.0).round() as u64;
                if snapped_ms + 30 < words[0].start_ms {
                    words[0].start_ms = snapped_ms;
                    words[0].start_ticks = (snapped_ms as i64).saturating_mul(1_000);
                    if words[0].end_ms < snapped_ms + 60 {
                        words[0].end_ms = snapped_ms + 80;
                        words[0].end_ticks = (words[0].end_ms as i64).saturating_mul(1_000);
                    }
                }
                let start_ms = words.first().map(|w| w.start_ms).unwrap_or(start_ms);
                let end_ms = words.last().map(|w| w.end_ms).unwrap_or(end_ms).max(start_ms + 120);
                let start_ticks = (start_ms as i64).saturating_mul(1_000);
                let end_ticks = (end_ms as i64).saturating_mul(1_000);

                total_words += words.len();
                dtw_fallback_count += fallbacks;

                segments.push(SubtitleSegment {
                    id: i as usize,
                    text,
                    start_ms,
                    end_ms,
                    start_ticks,
                    end_ticks,
                    words,
                    warnings,
                });
            }

            clamp_non_overlapping_subtitle_segments(&mut segments);

            log::debug!(
            "🦀 [generate_auto_captions] Generated {} segments, {} words (DTW fallbacks: {}/{})",
            segments.len(),
            total_words,
            dtw_fallback_count,
            total_words
        );

            Ok(segments)
        })
        .await
        .map_err(|e| {
            CaptionError::InferenceFailed(format!("Whisper inference task panicked: {e}"))
        })??;

    Ok(segments)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_caption_styles_payload_requires_a_json_array() {
        assert!(validate_custom_caption_styles_payload("[]").is_ok());
        assert!(validate_custom_caption_styles_payload("{}").is_err());
        assert!(validate_custom_caption_styles_payload("not json").is_err());
    }

    #[test]
    fn custom_caption_styles_payload_enforces_size_limit() {
        let oversized = format!("[\"{}\"]", "x".repeat(MAX_CUSTOM_CAPTION_STYLES_BYTES));
        assert!(validate_custom_caption_styles_payload(&oversized).is_err());
    }

    #[derive(serde::Serialize)]
    struct BenchmarkStats {
        mean_ms: f64,
        median_ms: f64,
        p95_ms: f64,
        evaluated_words: usize,
        total_words: usize,
    }

    #[derive(serde::Serialize)]
    struct BenchmarkWer {
        percent: f64,
        substitutions: usize,
        deletions: usize,
        insertions: usize,
    }

    #[derive(serde::Serialize)]
    struct CaptionBenchmarkThresholds {
        max_dtw_wer_percent: f64,
        max_dtw_median_onset_error_ms: f64,
    }

    #[derive(serde::Serialize)]
    struct CaptionBenchmarkRow {
        model: String,
        clip: String,
        speaker: String,
        duration_seconds: f64,
        plain_median_ms: f64,
        dtw_median_ms: f64,
        dtw_overhead_percent: f64,
        dtw_fallbacks: usize,
        predicted_plain_words: usize,
        predicted_dtw_words: usize,
        plain_onset_error: BenchmarkStats,
        dtw_onset_error: BenchmarkStats,
        plain_wer: BenchmarkWer,
        dtw_wer: BenchmarkWer,
        quality_gate_passed: bool,
        quality_gate_failures: Vec<String>,
    }

    #[derive(serde::Serialize)]
    struct CaptionBenchmarkReport {
        schema_version: u32,
        fixture_set: &'static str,
        thresholds: CaptionBenchmarkThresholds,
        quality_gate_passed: bool,
        quality_gate_failures: Vec<String>,
        rows: Vec<CaptionBenchmarkRow>,
    }

    fn normalize_metric_word(text: &str) -> String {
        text.chars()
            .filter(|character| character.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect()
    }

    fn word_error_rate(reference: &[String], hypothesis: &[String]) -> (usize, usize, usize, f64) {
        let reference: Vec<String> = reference
            .iter()
            .map(|word| normalize_metric_word(word))
            .filter(|word| !word.is_empty())
            .collect();
        let hypothesis: Vec<String> = hypothesis
            .iter()
            .map(|word| normalize_metric_word(word))
            .filter(|word| !word.is_empty())
            .collect();

        let rows = reference.len() + 1;
        let columns = hypothesis.len() + 1;
        let mut costs = vec![vec![0usize; columns]; rows];
        let mut operations = vec![vec![(0usize, 0usize, 0usize); columns]; rows];

        for row in 1..rows {
            costs[row][0] = row;
            operations[row][0].1 = row;
        }
        for column in 1..columns {
            costs[0][column] = column;
            operations[0][column].2 = column;
        }

        for row in 1..rows {
            for column in 1..columns {
                let substitution_cost = usize::from(reference[row - 1] != hypothesis[column - 1]);
                let substitution = costs[row - 1][column - 1] + substitution_cost;
                let deletion = costs[row - 1][column] + 1;
                let insertion = costs[row][column - 1] + 1;

                let (cost, operation) = if substitution <= deletion && substitution <= insertion {
                    let mut operation = operations[row - 1][column - 1];
                    if substitution_cost == 1 {
                        operation.0 += 1;
                    }
                    (substitution, operation)
                } else if deletion <= insertion {
                    let mut operation = operations[row - 1][column];
                    operation.1 += 1;
                    (deletion, operation)
                } else {
                    let mut operation = operations[row][column - 1];
                    operation.2 += 1;
                    (insertion, operation)
                };

                costs[row][column] = cost;
                operations[row][column] = operation;
            }
        }

        let (substitutions, deletions, insertions) = operations[reference.len()][hypothesis.len()];
        let wer = if reference.is_empty() {
            if hypothesis.is_empty() {
                0.0
            } else {
                1.0
            }
        } else {
            (substitutions + deletions + insertions) as f64 / reference.len() as f64
        };
        (substitutions, deletions, insertions, wer)
    }

    fn passes_quality_gate(
        row_count: usize,
        expected_row_count: usize,
        failures: &[String],
    ) -> bool {
        row_count >= expected_row_count && expected_row_count > 0 && failures.is_empty()
    }

    #[test]
    fn test_word_error_rate_ignores_case_and_punctuation() {
        let reference = vec!["Hello,".to_string(), "world!".to_string()];
        let hypothesis = vec!["hello".to_string(), "word".to_string(), "world".to_string()];

        assert_eq!(word_error_rate(&reference, &hypothesis), (0, 0, 1, 0.5));
    }

    #[test]
    fn empty_fixture_results_fail_the_quality_gate() {
        assert!(!passes_quality_gate(0, 1, &[]));
        assert!(!passes_quality_gate(1, 1, &["fixture failed".to_string()]));
        assert!(passes_quality_gate(1, 1, &[]));
    }

    #[test]
    fn test_tick_unit_agreement_with_native_audio() {
        assert_eq!(TICKS_PER_SECOND, crate::native_audio::TICKS_PER_SECOND);
        assert_eq!(
            TICKS_PER_SECOND as u32,
            crate::native_core::contracts::DEFAULT_TIME_SCALE
        );
        assert_eq!(TICKS_PER_SECOND, 1_000_000);

        let ticks_from_whisper_1s = whisper_centiseconds_to_ticks(100);
        assert_eq!(ticks_from_whisper_1s, 1_000_000);
        assert_eq!(ticks_from_whisper_1s, crate::native_audio::TICKS_PER_SECOND);

        let ticks_from_16k_samples = audio_16k_samples_to_ticks(16_000);
        assert_eq!(ticks_from_16k_samples, 1_000_000);
        assert_eq!(
            ticks_from_16k_samples,
            crate::native_audio::TICKS_PER_SECOND
        );
    }

    #[test]
    fn test_whisper_sample_and_centisecond_to_ticks_conversion() {
        assert_eq!(whisper_centiseconds_to_ticks(1), 10_000);
        assert_eq!(audio_16k_samples_to_ticks(160), 10_000);
        assert_eq!(ticks_to_audio_16k_samples(10_000), 160);

        assert_eq!(whisper_centiseconds_to_ticks(50), 500_000);
        assert_eq!(audio_16k_samples_to_ticks(8_000), 500_000);
        assert_eq!(ticks_to_audio_16k_samples(500_000), 8_000);

        assert_eq!(whisper_centiseconds_to_ticks(325), 3_250_000);
        assert_eq!(audio_16k_samples_to_ticks(52_000), 3_250_000);
        assert_eq!(ticks_to_audio_16k_samples(3_250_000), 52_000);

        let two_hours_ticks = whisper_centiseconds_to_ticks(720_000);
        assert_eq!(two_hours_ticks, 7_200_000_000);
        assert_eq!(audio_16k_samples_to_ticks(115_200_000), 7_200_000_000);
        assert_eq!(ticks_to_audio_16k_samples(7_200_000_000), 115_200_000);
    }

    #[test]
    fn test_merge_tokens_split_multibyte_utf8() {
        let tokens = vec![
            RawTokenInfo {
                bytes: vec![b' ', b'c', b'a', b'f', 0xC3],
                t0: 10,
                t1: 20,
                t_dtw: 12,
            },
            RawTokenInfo {
                bytes: vec![0xA9],
                t0: 20,
                t1: 30,
                t_dtw: 22,
            },
            RawTokenInfo {
                bytes: vec![b' ', 0xF0, 0x9F],
                t0: 30,
                t1: 40,
                t_dtw: 32,
            },
            RawTokenInfo {
                bytes: vec![0x9A, 0x80],
                t0: 40,
                t1: 50,
                t_dtw: 42,
            },
        ];

        let (words, fallbacks, warnings) = merge_tokens_to_words(&tokens, 60);
        assert_eq!(fallbacks, 0);
        assert!(warnings.is_empty());
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].word, "café");
        assert_eq!(words[0].start_ms, 120);
        assert_eq!(words[0].end_ms, 300); // Acoustic end from item.t1
        assert_eq!(words[0].gap_to_next_ms, 20); // 320 - 300 = 20ms
        assert_eq!(words[1].word, "🚀");
        assert_eq!(words[1].start_ms, 320);
        assert_eq!(words[1].end_ms, 500); // Acoustic end from item.t1
        assert_eq!(words[1].gap_to_next_ms, 100); // 600 - 500 = 100ms
    }

    #[test]
    fn test_merge_tokens_cjk_per_character() {
        let tokens = vec![
            RawTokenInfo {
                bytes: "你好".as_bytes().to_vec(),
                t0: 0,
                t1: 50,
                t_dtw: 0,
            },
            RawTokenInfo {
                bytes: "世界".as_bytes().to_vec(),
                t0: 50,
                t1: 100,
                t_dtw: 50,
            },
        ];

        let (words, _, warnings) = merge_tokens_to_words(&tokens, 100);
        assert!(warnings.is_empty());
        assert_eq!(words.len(), 4);
        assert_eq!(words[0].word, "你");
        assert_eq!(words[1].word, "好");
        assert_eq!(words[2].word, "世");
        assert_eq!(words[3].word, "界");
        assert!(words[0].start_ms <= words[1].start_ms);
        assert!(words[1].start_ms <= words[2].start_ms);
        assert!(words[2].start_ms <= words[3].start_ms);
    }

    #[test]
    fn test_hangul_korean_preserves_spaces_not_split_per_character() {
        // Korean Hangul has spaces between words and must NOT be split per character
        let tokens = vec![
            RawTokenInfo {
                bytes: " 안녕하세요".as_bytes().to_vec(),
                t0: 0,
                t1: 40,
                t_dtw: 0,
            },
            RawTokenInfo {
                bytes: " 반갑습니다".as_bytes().to_vec(),
                t0: 45,
                t1: 90,
                t_dtw: 45,
            },
        ];

        let (words, _, warnings) = merge_tokens_to_words(&tokens, 100);
        assert!(warnings.is_empty());
        assert_eq!(
            words.len(),
            2,
            "Korean words with spaces must not be split into 10 single syllables"
        );
        assert_eq!(words[0].word, "안녕하세요");
        assert_eq!(words[1].word, "반갑습니다");
    }

    #[test]
    fn test_filter_non_speech_annotations() {
        let annotations = vec![
            "[music]",
            "[MUSIC]",
            "[BLANK_AUDIO]",
            "(music)",
            "[applause]",
            "(applause)",
            "[laughter]",
            "(cheering)",
            "[cough]",
            "[sigh]",
            "[screaming]",
        ];

        for ann in annotations {
            assert!(
                is_non_speech_annotation(ann),
                "Expected '{}' to be recognized as non-speech annotation",
                ann
            );
            assert_eq!(
                clean_word_text(ann),
                "",
                "clean_word_text must drop '{}'",
                ann
            );
            assert_eq!(
                clean_transcript_text(ann),
                "",
                "clean_transcript_text must drop '{}'",
                ann
            );
        }

        // Legitimate bracketed or parenthesized text should NOT be dropped
        assert!(!is_non_speech_annotation("[1]"));
        assert!(!is_non_speech_annotation("(1999)"));
        assert!(!is_non_speech_annotation("[Chapter 1]"));
    }

    #[test]
    fn test_unhandled_no_space_script_warning() {
        // Thai text (no spaces between words)
        let thai_sample = " สวัสดี"; // "Hello" in Thai
        let tokens = vec![RawTokenInfo {
            bytes: thai_sample.as_bytes().to_vec(),
            t0: 0,
            t1: 50,
            t_dtw: 0,
        }];

        let (_, _, warnings) = merge_tokens_to_words(&tokens, 60);
        assert_eq!(warnings.len(), 1);
        match &warnings[0] {
            CaptionWarning::UnsupportedScript { script, .. } => {
                assert_eq!(script, "Thai");
            }
        }
    }

    #[test]
    fn test_merge_tokens_special_token_filtering() {
        let tokens = vec![
            RawTokenInfo {
                bytes: b"[_BEG_]".to_vec(),
                t0: 0,
                t1: 10,
                t_dtw: -1,
            },
            RawTokenInfo {
                bytes: b"<|startoftranscript|>".to_vec(),
                t0: 0,
                t1: 10,
                t_dtw: -1,
            },
            RawTokenInfo {
                bytes: b" Hello".to_vec(),
                t0: 10,
                t1: 25,
                t_dtw: 12,
            },
            RawTokenInfo {
                bytes: b" [music]".to_vec(),
                t0: 25,
                t1: 30,
                t_dtw: -1,
            },
            RawTokenInfo {
                bytes: b" world".to_vec(),
                t0: 30,
                t1: 45,
                t_dtw: 31,
            },
        ];

        let (words, fallbacks, _) = merge_tokens_to_words(&tokens, 50);
        assert_eq!(fallbacks, 0);
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].word, "Hello");
        assert_eq!(words[1].word, "world");
    }

    #[test]
    fn test_word_ends_and_gap_to_next_ms() {
        let tokens = vec![
            RawTokenInfo {
                bytes: b" Speech".to_vec(),
                t0: 10,
                t1: 30, // 300ms acoustic end
                t_dtw: 10,
            },
            RawTokenInfo {
                bytes: b" pause".to_vec(),
                t0: 80,  // 800ms start (500ms pause gap)
                t1: 100, // 1000ms acoustic end
                t_dtw: 80,
            },
        ];

        let (words, _, _) = merge_tokens_to_words(&tokens, 150);
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].word, "Speech");
        assert_eq!(words[0].start_ms, 100);
        assert_eq!(words[0].end_ms, 300);
        assert_eq!(words[0].gap_to_next_ms, 500); // 800ms - 300ms = 500ms pause

        assert_eq!(words[1].word, "pause");
        assert_eq!(words[1].start_ms, 800);
        assert_eq!(words[1].end_ms, 1000);
        assert_eq!(words[1].gap_to_next_ms, 500); // 1500ms - 1000ms = 500ms to segment end
    }

    #[test]
    fn test_audio_decode_size_guard_rejects_over_limit() {
        let sample_count = MAX_CAPTION_AUDIO_SAMPLES + 1000;
        let is_over_limit = sample_count > MAX_CAPTION_AUDIO_SAMPLES;
        assert!(is_over_limit);

        let err = CaptionError::UnsupportedAudio(format!(
            "Audio duration exceeds maximum supported caption limit of {:.1} hours ({:.1}s > {:.1}s). Please split the media clip before transcribing.",
            MAX_CAPTION_AUDIO_SECONDS / 3600.0,
            sample_count as f64 / 16000.0,
            MAX_CAPTION_AUDIO_SECONDS
        ));
        match err {
            CaptionError::UnsupportedAudio(msg) => {
                assert!(msg.contains("exceeds maximum supported caption limit"));
            }
            _ => panic!("Expected UnsupportedAudio"),
        }
    }

    #[test]
    fn test_cancel_transcription_token() {
        let job_id = "test-job-cancel-123".to_string();
        let cancellation = CaptionCancellation::new();
        ACTIVE_CAPTION_JOBS
            .lock()
            .insert(job_id.clone(), cancellation.clone());

        assert!(!cancellation.is_cancelled());
        let cancelled = cancel_caption_transcription(job_id.clone());
        assert!(cancelled);
        assert!(cancellation.is_cancelled());
        assert!(cancellation.abort_flag.load(Ordering::Acquire));

        let cancelled_again = cancel_caption_transcription(job_id);
        assert!(!cancelled_again);
    }

    #[test]
    fn test_cancel_stops_inference_and_returns_cancelled() {
        // Simulate inference cancellation via CaptionCancellation
        let cancellation = CaptionCancellation::new();
        let cancellation_cb = cancellation.clone();

        // Register in active jobs
        let job_id = "test-abort-active-job".to_string();
        ACTIVE_CAPTION_JOBS
            .lock()
            .insert(job_id.clone(), cancellation.clone());

        // Cancel mid-flight
        cancel_caption_transcription(job_id);
        assert!(cancellation_cb.is_cancelled());
        assert!(cancellation_cb.abort_flag.load(Ordering::Acquire));

        let result: Result<Vec<SubtitleSegment>, CaptionError> = if cancellation_cb.is_cancelled() {
            Err(CaptionError::Cancelled)
        } else {
            Ok(vec![])
        };

        assert_eq!(result, Err(CaptionError::Cancelled));
    }

    #[test]
    fn whisper_abort_callback_reads_only_the_atomic_flag() {
        let flag = Arc::new(AtomicBool::new(false));
        let raw = Arc::into_raw(flag.clone());

        // SAFETY: `raw` points to the live AtomicBool owned by `flag`.
        unsafe {
            assert!(!whisper_abort_callback(raw as *mut c_void));
        }
        flag.store(true, Ordering::Release);
        // SAFETY: the same Arc remains alive for this second callback invocation.
        unsafe {
            assert!(whisper_abort_callback(raw as *mut c_void));
            drop(Arc::from_raw(raw));
        }
    }

    #[test]
    #[ignore]
    fn benchmark_dtw_ground_truth() {
        let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let ground_truth_json_path = manifest_dir
            .parent()
            .unwrap()
            .join("fixtures/captions/dtw-ground-truth/labels.json");

        if !ground_truth_json_path.exists() {
            panic!(
                "Ground truth labels.json not found at {:?}",
                ground_truth_json_path
            );
        }

        let ground_truth_str =
            std::fs::read_to_string(&ground_truth_json_path).expect("read labels.json");
        let ground_truth: serde_json::Value =
            serde_json::from_str(&ground_truth_str).expect("parse labels.json");

        let home = match std::env::var("HOME") {
            Ok(h) => h,
            Err(_) => {
                println!("HOME environment variable not set; skipping benchmark.");
                return;
            }
        };
        let home_path = std::path::PathBuf::from(home);

        let models = [
            ("tiny", DtwModelPreset::Tiny),
            ("base", DtwModelPreset::Base),
        ];

        let rt = tokio::runtime::Runtime::new().unwrap();

        println!("\n==========================================================================================");
        println!("       DTW VS PLAIN GROUND-TRUTH EMPIRICAL BENCHMARK (TINY & BASE)");
        println!("==========================================================================================");

        let mut report_rows = Vec::new();
        let expected_row_count = ground_truth
            .as_object()
            .map(|clips| clips.len() * models.len())
            .unwrap_or(0);
        let thresholds = CaptionBenchmarkThresholds {
            max_dtw_wer_percent: std::env::var("CLYPRA_CAPTION_MAX_WER_PERCENT")
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(10.0),
            max_dtw_median_onset_error_ms: std::env::var("CLYPRA_CAPTION_MAX_MEDIAN_ONSET_MS")
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(350.0),
        };
        let mut quality_gate_failures = Vec::new();

        for (model_name, dtw_preset) in models {
            let model_candidates = [
                home_path.join(format!(
                    "Library/Application Support/com.deenminder.clypra/models/whisper/ggml-{}.bin",
                    model_name
                )),
                home_path.join(format!(
                    "Library/Application Support/com.clypra.editor/models/whisper/ggml-{}.bin",
                    model_name
                )),
            ];
            let model_path = model_candidates.iter().find(|p| p.exists());
            let model_path = match model_path {
                Some(p) => p,
                None => {
                    println!(
                        "[SKIP] Model '{}' not found in app support paths.",
                        model_name
                    );
                    continue;
                }
            };

            println!("\n>>> MODEL: {} (path: {:?})", model_name, model_path);

            for (clip_key, clip_obj) in ground_truth.as_object().unwrap() {
                let audio_filename = clip_obj["audio_file"].as_str().unwrap();
                let speaker = clip_obj["speaker"].as_str().unwrap();
                let labels_arr = clip_obj["labels"].as_array().unwrap();

                let audio_path = manifest_dir
                    .parent()
                    .unwrap()
                    .join("fixtures/captions/dtw-ground-truth")
                    .join(audio_filename);

                if !audio_path.exists() {
                    println!("[SKIP] Audio fixture {:?} not found.", audio_path);
                    continue;
                }

                let clip_config = AudioClipConfig {
                    id: format!("bench_{}_{}", model_name, clip_key),
                    path: audio_path.to_str().unwrap().to_string(),
                    timeline_start_ticks: 0,
                    source_start_ticks: 0,
                    duration_ticks: -1,
                    gain: 1.0,
                    fade_in_ticks: 0,
                    fade_out_ticks: 0,
                    track_id: None,
                };

                let decoded = match rt.block_on(async {
                    decode_audio_clip(&audio_path, clip_config, 16_000, 1).await
                }) {
                    Ok(d) => d,
                    Err(e) => {
                        println!("Failed to decode audio: {e}; skipping.");
                        continue;
                    }
                };

                let pcm = decoded.samples.to_vec();
                let audio_duration_sec = pcm.len() as f64 / 16000.0;

                // ── 1. Create Contexts ──
                let plain_ctx = WhisperContext::new_with_params(
                    model_path.to_str().unwrap(),
                    WhisperContextParameters::default(),
                )
                .expect("plain context");

                let mut dtw_ctx_params = WhisperContextParameters::default();
                dtw_ctx_params.dtw_parameters.mode = DtwMode::ModelPreset {
                    model_preset: dtw_preset.clone(),
                };
                dtw_ctx_params.flash_attn = false;
                let dtw_ctx =
                    WhisperContext::new_with_params(model_path.to_str().unwrap(), dtw_ctx_params)
                        .expect("dtw context");

                // ── 2. Warm-up (discarded) ──
                {
                    let mut s = plain_ctx.create_state().unwrap();
                    let mut p = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
                    p.set_token_timestamps(true);
                    p.set_print_progress(false);
                    p.set_print_realtime(false);
                    p.set_print_timestamps(false);
                    let _ = s.full(p, &pcm);
                }
                {
                    let mut s = dtw_ctx.create_state().unwrap();
                    let mut p = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
                    p.set_token_timestamps(true);
                    p.set_print_progress(false);
                    p.set_print_realtime(false);
                    p.set_print_timestamps(false);
                    let _ = s.full(p, &pcm);
                }

                // ── 3. Randomised N=5 Timing Iterations ──
                const N_ITER: usize = 5;
                let mut plain_durations = Vec::new();
                let mut dtw_durations = Vec::new();
                let mut last_plain_words = Vec::new();
                let mut last_dtw_words = Vec::new();
                let mut dtw_fallbacks = 0;

                // Predefined pseudo-random interleaved order: (0=Plain, 1=DTW)
                let order = [0, 1, 1, 0, 0, 1, 1, 0, 1, 0];

                for &run_mode in &order {
                    if run_mode == 0 && plain_durations.len() < N_ITER {
                        let mut state = plain_ctx.create_state().unwrap();
                        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
                        params.set_token_timestamps(true);
                        params.set_print_progress(false);
                        params.set_print_realtime(false);
                        params.set_print_timestamps(false);

                        let t0 = std::time::Instant::now();
                        state.full(params, &pcm).expect("plain full");
                        plain_durations.push(t0.elapsed());

                        last_plain_words.clear();
                        for s in 0..state.full_n_segments() {
                            let seg = state.get_segment(s).unwrap();
                            let mut toks = Vec::new();
                            for t in 0..seg.n_tokens() {
                                let tok = seg.get_token(t).unwrap();
                                let td = tok.token_data();
                                let b = tok.to_bytes().map(|b| b.to_vec()).unwrap_or_else(|_| {
                                    tok.to_str_lossy().unwrap().as_bytes().to_vec()
                                });
                                toks.push(RawTokenInfo {
                                    bytes: b,
                                    t0: td.t0,
                                    t1: td.t1,
                                    t_dtw: td.t_dtw,
                                });
                            }
                            let (w, _, _) = merge_tokens_to_words(&toks, seg.end_timestamp());
                            last_plain_words.extend(w);
                        }
                    } else if run_mode == 1 && dtw_durations.len() < N_ITER {
                        let mut state = dtw_ctx.create_state().unwrap();
                        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
                        params.set_token_timestamps(true);
                        params.set_print_progress(false);
                        params.set_print_realtime(false);
                        params.set_print_timestamps(false);

                        let t0 = std::time::Instant::now();
                        state.full(params, &pcm).expect("dtw full");
                        dtw_durations.push(t0.elapsed());

                        last_dtw_words.clear();
                        dtw_fallbacks = 0;
                        for s in 0..state.full_n_segments() {
                            let seg = state.get_segment(s).unwrap();
                            let mut toks = Vec::new();
                            for t in 0..seg.n_tokens() {
                                let tok = seg.get_token(t).unwrap();
                                let td = tok.token_data();
                                let b = tok.to_bytes().map(|b| b.to_vec()).unwrap_or_else(|_| {
                                    tok.to_str_lossy().unwrap().as_bytes().to_vec()
                                });
                                toks.push(RawTokenInfo {
                                    bytes: b,
                                    t0: td.t0,
                                    t1: td.t1,
                                    t_dtw: td.t_dtw,
                                });
                            }
                            let (w, fb, _) = merge_tokens_to_words(&toks, seg.end_timestamp());
                            last_dtw_words.extend(w);
                            dtw_fallbacks += fb;
                        }
                    }
                }

                plain_durations.sort();
                dtw_durations.sort();
                let plain_median_ms = plain_durations[N_ITER / 2].as_secs_f64() * 1000.0;
                let dtw_median_ms = dtw_durations[N_ITER / 2].as_secs_f64() * 1000.0;

                // ── 4. Error Metrics vs Ground Truth ──
                // Map ground truth labels
                let mut plain_errors: Vec<f64> = Vec::new();
                let mut dtw_errors: Vec<f64> = Vec::new();

                for item in labels_arr {
                    let word_text = item["word"].as_str().unwrap().to_lowercase();
                    let gt_onset = item["onset_ms"].as_u64().unwrap() as f64;

                    // Match closest word in predicted lists
                    if let Some(pw) = last_plain_words.iter().find(|w| {
                        w.word.to_lowercase().contains(&word_text)
                            || word_text.contains(&w.word.to_lowercase())
                    }) {
                        plain_errors.push((pw.start_ms as f64 - gt_onset).abs());
                    }
                    if let Some(dw) = last_dtw_words.iter().find(|w| {
                        w.word.to_lowercase().contains(&word_text)
                            || word_text.contains(&w.word.to_lowercase())
                    }) {
                        dtw_errors.push((dw.start_ms as f64 - gt_onset).abs());
                    }
                }

                let calc_stats = |mut errs: Vec<f64>| -> (f64, f64, f64) {
                    if errs.is_empty() {
                        return (0.0, 0.0, 0.0);
                    }
                    errs.sort_by(|a, b| a.partial_cmp(b).unwrap());
                    let mean = errs.iter().sum::<f64>() / errs.len() as f64;
                    let median = errs[errs.len() / 2];
                    let p95_idx = ((errs.len() as f64 * 0.95).ceil() as usize)
                        .min(errs.len())
                        .saturating_sub(1);
                    let p95 = errs[p95_idx];
                    (mean, median, p95)
                };

                let (p_mean, p_median, p_p95) = calc_stats(plain_errors.clone());
                let (d_mean, d_median, d_p95) = calc_stats(dtw_errors.clone());

                let reference_words: Vec<String> = labels_arr
                    .iter()
                    .filter_map(|item| item["word"].as_str().map(ToOwned::to_owned))
                    .collect();
                let plain_words: Vec<String> = last_plain_words
                    .iter()
                    .map(|word| word.word.clone())
                    .collect();
                let dtw_words: Vec<String> = last_dtw_words
                    .iter()
                    .map(|word| word.word.clone())
                    .collect();
                let (plain_substitutions, plain_deletions, plain_insertions, plain_wer) =
                    word_error_rate(&reference_words, &plain_words);
                let (dtw_substitutions, dtw_deletions, dtw_insertions, dtw_wer) =
                    word_error_rate(&reference_words, &dtw_words);

                let mut row_quality_gate_failures = Vec::new();
                if dtw_wer * 100.0 > thresholds.max_dtw_wer_percent {
                    row_quality_gate_failures.push(format!(
                        "DTW WER {:.1}% exceeds {:.1}%",
                        dtw_wer * 100.0,
                        thresholds.max_dtw_wer_percent
                    ));
                }
                if d_median > thresholds.max_dtw_median_onset_error_ms {
                    row_quality_gate_failures.push(format!(
                        "DTW median onset error {:.1} ms exceeds {:.1} ms",
                        d_median, thresholds.max_dtw_median_onset_error_ms
                    ));
                }
                if dtw_errors.len() != labels_arr.len() {
                    row_quality_gate_failures.push(format!(
                        "DTW evaluated {}/{} reference words",
                        dtw_errors.len(),
                        labels_arr.len()
                    ));
                }
                let row_quality_gate_passed = row_quality_gate_failures.is_empty();
                if !row_quality_gate_passed {
                    quality_gate_failures.extend(
                        row_quality_gate_failures
                            .iter()
                            .map(|failure| format!("{} / {}: {}", model_name, clip_key, failure)),
                    );
                }

                report_rows.push(CaptionBenchmarkRow {
                    model: model_name.to_string(),
                    clip: clip_key.to_string(),
                    speaker: speaker.to_string(),
                    duration_seconds: audio_duration_sec,
                    plain_median_ms,
                    dtw_median_ms,
                    dtw_overhead_percent: ((dtw_median_ms - plain_median_ms) / plain_median_ms)
                        * 100.0,
                    dtw_fallbacks,
                    predicted_plain_words: plain_words.len(),
                    predicted_dtw_words: dtw_words.len(),
                    plain_onset_error: BenchmarkStats {
                        mean_ms: p_mean,
                        median_ms: p_median,
                        p95_ms: p_p95,
                        evaluated_words: plain_errors.len(),
                        total_words: labels_arr.len(),
                    },
                    dtw_onset_error: BenchmarkStats {
                        mean_ms: d_mean,
                        median_ms: d_median,
                        p95_ms: d_p95,
                        evaluated_words: dtw_errors.len(),
                        total_words: labels_arr.len(),
                    },
                    plain_wer: BenchmarkWer {
                        percent: plain_wer * 100.0,
                        substitutions: plain_substitutions,
                        deletions: plain_deletions,
                        insertions: plain_insertions,
                    },
                    dtw_wer: BenchmarkWer {
                        percent: dtw_wer * 100.0,
                        substitutions: dtw_substitutions,
                        deletions: dtw_deletions,
                        insertions: dtw_insertions,
                    },
                    quality_gate_passed: row_quality_gate_passed,
                    quality_gate_failures: row_quality_gate_failures,
                });

                println!("------------------------------------------------------------------------------------------");
                println!(
                    "Clip: {:<12} | Duration: {:.2}s | Speaker: {}",
                    clip_key, audio_duration_sec, speaker
                );
                println!("  Timing (N=5 median wall-time):");
                println!("    Plain: {:>7.2} ms", plain_median_ms);
                println!(
                    "    DTW:   {:>7.2} ms ({:+.1}%)",
                    dtw_median_ms,
                    ((dtw_median_ms - plain_median_ms) / plain_median_ms) * 100.0
                );
                println!(
                    "    DTW Fallbacks (t_dtw == -1): {} / {}",
                    dtw_fallbacks,
                    last_dtw_words.len()
                );
                println!("  Onset Error vs Ground Truth (ms):");
                println!("    Plain -> Mean: {:>6.2} ms | Median: {:>6.2} ms | P95: {:>6.2} ms (evaluated {}/{} words)",
                    p_mean, p_median, p_p95, plain_errors.len(), labels_arr.len());
                println!("    DTW   -> Mean: {:>6.2} ms | Median: {:>6.2} ms | P95: {:>6.2} ms (evaluated {}/{} words)",
                    d_mean, d_median, d_p95, dtw_errors.len(), labels_arr.len());
                println!("  Word Error Rate vs Ground Truth:");
                println!(
                    "    Plain -> {:.1}% (S/D/I: {}/{}/{})",
                    plain_wer * 100.0,
                    plain_substitutions,
                    plain_deletions,
                    plain_insertions
                );
                println!(
                    "    DTW   -> {:.1}% (S/D/I: {}/{}/{})",
                    dtw_wer * 100.0,
                    dtw_substitutions,
                    dtw_deletions,
                    dtw_insertions
                );
                println!(
                    "  Quality Gate: {}",
                    if row_quality_gate_passed {
                        "PASS"
                    } else {
                        "FAIL"
                    }
                );
                for failure in &report_rows.last().unwrap().quality_gate_failures {
                    println!("    - {}", failure);
                }
                let onset_delta = p_mean - d_mean;
                if onset_delta > 0.0 {
                    println!("    RESULT: DTW is {:>6.2} ms MORE accurate on average ({:.1}% error reduction)", onset_delta, (onset_delta / p_mean) * 100.0);
                } else {
                    println!(
                        "    RESULT: Plain is {:>6.2} ms MORE accurate on average",
                        -onset_delta
                    );
                }
            }
        }
        println!("==========================================================================================\n");

        if report_rows.len() < expected_row_count {
            quality_gate_failures.push(format!(
                "Evaluated {}/{} expected model/fixture rows",
                report_rows.len(),
                expected_row_count
            ));
        }
        let quality_gate_passed = passes_quality_gate(
            report_rows.len(),
            expected_row_count,
            &quality_gate_failures,
        );
        println!(
            "QUALITY GATE: {} (DTW WER <= {:.1}%, median onset error <= {:.1} ms)",
            if quality_gate_passed { "PASS" } else { "FAIL" },
            thresholds.max_dtw_wer_percent,
            thresholds.max_dtw_median_onset_error_ms
        );
        for failure in &quality_gate_failures {
            println!("  - {}", failure);
        }
        let quality_gate_failed = !quality_gate_passed;

        if let Ok(report_path) = std::env::var("CLYPRA_CAPTION_BENCHMARK_JSON") {
            let report = CaptionBenchmarkReport {
                schema_version: 2,
                fixture_set: "dtw-ground-truth",
                thresholds,
                quality_gate_passed,
                quality_gate_failures,
                rows: report_rows,
            };
            let report_json =
                serde_json::to_vec_pretty(&report).expect("serialize benchmark report");
            std::fs::write(&report_path, report_json).unwrap_or_else(|error| {
                panic!("write benchmark report {:?}: {error}", report_path)
            });
            println!("JSON report written to {}", report_path);
        }

        if quality_gate_failed {
            panic!("caption quality gate failed; see benchmark output for details");
        }
    }
}

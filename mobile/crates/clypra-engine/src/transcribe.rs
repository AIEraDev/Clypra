//! Portable on-device Whisper transcription shared by iOS and Android.
//!
//! Mirrors desktop `src-tauri/src/commands/whisper/model.rs` and `captions.rs`
//! (GGML validation, SHA-256 checksums, special-token stripping, non-speech filtering)
//! with zero Tauri dependencies and zero extra regex crates.

use clypra_engine_api::{EngineError, EngineErrorCode};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

static WHISPER_ABORT_FLAG: AtomicBool = AtomicBool::new(false);

/// Requests cancellation of an in-flight mobile Whisper transcription.
pub fn cancel_transcription() {
    WHISPER_ABORT_FLAG.store(true, Ordering::SeqCst);
}

/// Clears any pending cancellation flag before starting a new transcription.
pub fn clear_transcription_cancel() {
    WHISPER_ABORT_FLAG.store(false, Ordering::SeqCst);
}

#[cfg(all(feature = "whisper", feature = "ffmpeg"))]
unsafe extern "C" fn mobile_whisper_abort_callback(_user_data: *mut std::ffi::c_void) -> bool {
    WHISPER_ABORT_FLAG.load(Ordering::Relaxed)
}

pub const MIN_WHISPER_MODEL_BYTES: u64 = 10 * 1024 * 1024;
pub const WHISPER_SAMPLE_RATE: u32 = 16_000;

/// Verified official Hugging Face Git LFS SHA-256 checksums (matching desktop).
pub const WHISPER_SHA256_TINY: &str =
    "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21";
pub const WHISPER_SHA256_BASE: &str =
    "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe";
pub const WHISPER_SHA256_SMALL: &str =
    "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperWord {
    pub word: String,
    pub start_sec: f64,
    pub end_sec: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperSegment {
    pub start_sec: f64,
    pub end_sec: f64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub words: Vec<WhisperWord>,
}

/// Hard mobile cue size limits so every caption fits <= 2 lines at the FULL constant
/// font size without shrinking long statements smaller than neighboring clips.
pub const MAX_MOBILE_WORDS_PER_CUE: usize = 6;
pub const MAX_MOBILE_CHARS_PER_CUE: usize = 36;
/// Break a cue whenever consecutive aligned words have a silence gap >= 0.70 s so a caption
/// never freezes across a long pause (e.g. "in [1.9s silence] Delta States").
pub const MAX_INTRA_CUE_GAP_SEC: f64 = 0.70;

/// Returns expected SHA-256 checksum for a known GGML model size or filename.
pub fn expected_sha256_for_model(size_or_name: &str) -> Option<&'static str> {
    let clean = size_or_name
        .trim()
        .strip_prefix("ggml-")
        .unwrap_or(size_or_name.trim())
        .strip_suffix(".bin")
        .unwrap_or(size_or_name.trim());
    match clean {
        "tiny" => Some(WHISPER_SHA256_TINY),
        "base" => Some(WHISPER_SHA256_BASE),
        "small" => Some(WHISPER_SHA256_SMALL),
        _ => None,
    }
}

/// Checks whether the first 4 bytes match a known GGML Whisper magic header.
pub fn is_valid_ggml_magic(header: &[u8]) -> bool {
    if header.len() < 4 {
        return false;
    }
    matches!(
        &header[..4],
        b"ggml" | b"ggmf" | b"ggmv" | b"lmgg" | b"fmgg" | b"vmgg"
    )
}

/// Validates that `path` points to a complete, non-`.pt` GGML Whisper model file.
pub fn is_valid_whisper_model_file(path: &Path) -> bool {
    if !path.exists() || !path.is_file() {
        return false;
    }
    if path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pt"))
    {
        return false;
    }
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if meta.len() < MIN_WHISPER_MODEL_BYTES {
        return false;
    }
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut header = [0u8; 4];
    if file.read_exact(&mut header).is_err() {
        return false;
    }
    is_valid_ggml_magic(&header)
}

/// Strips Whisper special tokens (`[_TT_NNN]`, `[_BEG_]`, `[_EOT_]`, `<|...|>`) without regex deps.
pub fn strip_special_tokens(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        // Match `[_...]` (e.g. `[_BEG_]`, `[_EOT_]`, `[_TT_120]`)
        if i + 2 < bytes.len() && bytes[i] == b'[' && bytes[i + 1] == b'_' {
            if let Some(rel_end) = text[i + 2..].find(']') {
                let inner = &text[i + 2..i + 2 + rel_end];
                if !inner.is_empty()
                    && inner
                        .bytes()
                        .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
                {
                    i = i + 2 + rel_end + 1;
                    continue;
                }
            }
        }
        // Match `<|...|>`
        if i + 2 < bytes.len() && bytes[i] == b'<' && bytes[i + 1] == b'|' {
            if let Some(rel_end) = text[i + 2..].find("|>") {
                i = i + 2 + rel_end + 2;
                continue;
            }
        }
        if let Some(ch) = text[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Returns true if a segment is purely a non-speech annotation like `[BLANK_AUDIO]` or `(music)`.
pub fn is_non_speech_annotation(text: &str) -> bool {
    let t = text.trim();
    if t.is_empty() {
        return true;
    }
    let inner = if t.starts_with('[') && t.ends_with(']') && t.len() >= 2 {
        &t[1..t.len() - 1]
    } else if t.starts_with('(') && t.ends_with(')') && t.len() >= 2 {
        &t[1..t.len() - 1]
    } else {
        return false;
    };
    let lower = inner.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "blank_audio"
            | "music"
            | "applause"
            | "laughter"
            | "laughing"
            | "silence"
            | "cheering"
            | "sigh"
            | "cough"
            | "snort"
            | "inaudible"
            | "speaking foreign language"
    ) || lower.starts_with("music")
        || lower.ends_with("music")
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
/// Only snaps backward into speech preceded by a quiet gap, so genuine mid-utterance
/// word boundaries stay untouched while late Whisper DTW onsets (often +150..+450 ms)
/// lock onto the true acoustic start.
pub fn snap_onset_to_audio_energy(pcm: &[f32], reported_sec: f64, sample_rate: u32) -> f64 {
    if pcm.is_empty() || sample_rate == 0 {
        return reported_sec;
    }
    let sr = sample_rate as f64;
    let win = ((sr * 0.02) as usize).max(1); // 20 ms window
    let step = ((sr * 0.01) as usize).max(1); // 10 ms hop
    let lookback_start = ((reported_sec - 0.55).max(0.0) * sr) as usize;
    let lookahead_end = ((reported_sec + 0.06).max(0.0) * sr) as usize;
    let end = lookahead_end.min(pcm.len());
    if end <= lookback_start + win * 2 {
        return reported_sec;
    }

    // Measure local peak RMS in the window and derive an adaptive speech threshold.
    let mut frames: Vec<(usize, f32)> = Vec::new();
    let mut peak: f32 = 0.0;
    let mut min_rms: f32 = f32::MAX;
    let mut pos = lookback_start;
    while pos + win <= end {
        let r = pcm_rms(pcm, pos, pos + win);
        if r > peak { peak = r; }
        if r < min_rms { min_rms = r; }
        frames.push((pos, r));
        pos += step;
    }
    if frames.len() < 4 || peak < 0.015 {
        return reported_sec;
    }
    let threshold = (min_rms * 3.0).max(peak * 0.12).min(peak * 0.45);

    // Find the earliest quiet->loud transition inside the lookback window whose speech
    // stays active near the reported onset (avoiding isolated mouth clicks).
    let mut saw_quiet = false;
    for (idx, &(sample_pos, r)) in frames.iter().enumerate() {
        if r <= threshold {
            saw_quiet = true;
            continue;
        }
        if saw_quiet && r > threshold {
            // Confirm sustained energy in the next 3 hops (30 ms).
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

/// Normalizes Whisper word timestamps so they are strictly monotonic, non-overlapping,
/// and free of collapsed 10-40 ms durations caused by `t_dtw > t1`.
pub fn normalize_word_timings(words: &mut [WhisperWord], seg_start: f64, seg_end: f64) {
    if words.is_empty() {
        return;
    }
    let n = words.len();
    // 1. Clamp into [seg_start - 0.5, seg_end + 0.2] and enforce non-decreasing starts.
    let min_allowed = (seg_start - 0.5).max(0.0);
    let max_allowed = seg_end.max(min_allowed + 0.1) + 0.2;
    for w in words.iter_mut() {
        w.start_sec = w.start_sec.clamp(min_allowed, max_allowed);
        w.end_sec = w.end_sec.clamp(w.start_sec + 0.02, max_allowed + 0.2);
    }

    // 2. Break tied / colliding starts evenly up to the next distinct timestamp.
    let mut i = 0;
    while i < n {
        let mut j = i + 1;
        while j < n && (words[j].start_sec - words[i].start_sec).abs() < 0.015 {
            j += 1;
        }
        if j > i + 1 {
            let group_start = words[i].start_sec;
            let group_end = if j < n {
                words[j].start_sec.max(group_start + 0.06 * (j - i) as f64)
            } else {
                words[j - 1].end_sec.max(group_start + 0.08 * (j - i) as f64)
            };
            let span = (group_end - group_start) / (j - i) as f64;
            for k in i..j {
                let ws = group_start + span * (k - i) as f64;
                words[k].start_sec = ws;
                words[k].end_sec = (ws + span).max(ws + 0.03);
            }
        }
        i = j;
    }

    // 3. Enforce strictly monotonic non-overlapping end boundaries & expand collapsed words.
    for i in 0..n {
        if i + 1 < n {
            let next_start = words[i + 1].start_sec;
            if words[i].start_sec >= next_start {
                words[i].start_sec = (next_start - 0.03).max(0.0);
            }
            if words[i].end_sec > next_start {
                words[i].end_sec = next_start;
            } else if (words[i].end_sec - words[i].start_sec) < 0.08 {
                let max_fill = words[i].start_sec + 0.55;
                words[i].end_sec = next_start.min(max_fill).max(words[i].start_sec + 0.04);
            }
        } else if (words[i].end_sec - words[i].start_sec) < 0.08 {
            words[i].end_sec = seg_end.max(words[i].start_sec + 0.12).min(words[i].start_sec + 0.65);
        }
    }
}

/// Splits oversized Whisper segments into readable <= 2-line cues while preserving
/// exact per-word timestamps whenever available.
pub fn split_long_segments_max_two_lines(segments: Vec<WhisperSegment>) -> Vec<WhisperSegment> {
    let mut out = Vec::with_capacity(segments.len());
    for seg in segments {
        let cleaned = seg.text.replace(['\r', '\n'], " ");
        let tokens: Vec<&str> = cleaned.split_whitespace().collect();
        if tokens.is_empty() {
            continue;
        }
        let char_len: usize = tokens.iter().map(|t| t.len()).sum::<usize>() + tokens.len().saturating_sub(1);
        let has_aligned_words = !seg.words.is_empty() && seg.words.len() == tokens.len();
        let has_large_gap = has_aligned_words
            && seg.words.windows(2).any(|pair| pair[1].start_sec - pair[0].end_sec >= MAX_INTRA_CUE_GAP_SEC);
        if !has_large_gap && tokens.len() <= MAX_MOBILE_WORDS_PER_CUE && char_len <= MAX_MOBILE_CHARS_PER_CUE {
            out.push(WhisperSegment {
                start_sec: seg.start_sec,
                end_sec: seg.end_sec,
                text: tokens.join(" "),
                words: seg.words,
            });
            continue;
        }

        let dur = (seg.end_sec - seg.start_sec).max(0.2);
        let mut chunk_start = 0usize;
        while chunk_start < tokens.len() {
            let mut chunk_end = chunk_start;
            let mut chunk_chars = 0usize;
            while chunk_end < tokens.len() && (chunk_end - chunk_start) < MAX_MOBILE_WORDS_PER_CUE {
                if has_aligned_words && chunk_end > chunk_start {
                    let gap = seg.words[chunk_end].start_sec - seg.words[chunk_end - 1].end_sec;
                    if gap >= MAX_INTRA_CUE_GAP_SEC {
                        break;
                    }
                }
                let add = tokens[chunk_end].len() + usize::from(chunk_end > chunk_start);
                if chunk_end > chunk_start && chunk_chars + add > MAX_MOBILE_CHARS_PER_CUE {
                    break;
                }
                chunk_chars += add;
                chunk_end += 1;
                if tokens[chunk_end - 1].ends_with(['.', '!', '?']) && (chunk_end - chunk_start) >= 2 {
                    break;
                }
            }
            let chunk_tokens = &tokens[chunk_start..chunk_end];
            let (s, e, words) = if has_aligned_words {
                let ws: Vec<WhisperWord> = seg.words[chunk_start..chunk_end].to_vec();
                let cs = ws.first().map(|w| w.start_sec).unwrap_or(seg.start_sec);
                let ce = ws.last().map(|w| w.end_sec).unwrap_or(cs + 0.25).max(cs + 0.08);
                (cs, ce, ws)
            } else {
                let cs = seg.start_sec + dur * (chunk_start as f64 / tokens.len() as f64);
                let ce = seg.start_sec + dur * (chunk_end as f64 / tokens.len() as f64);
                (cs, ce.max(cs + 0.08), Vec::new())
            };
            out.push(WhisperSegment {
                start_sec: s,
                end_sec: e,
                text: chunk_tokens.join(" "),
                words,
            });
            chunk_start = chunk_end;
        }
    }
    out
}

/// Ensures consecutive Whisper segments never overlap on the timeline.
pub fn clamp_non_overlapping_segments(segments: &mut Vec<WhisperSegment>) {
    segments.sort_by(|a, b| {
        a.start_sec
            .total_cmp(&b.start_sec)
            .then_with(|| a.end_sec.total_cmp(&b.end_sec))
    });
    for i in 0..segments.len() {
        if i + 1 < segments.len() {
            let next_start = segments[i + 1].start_sec;
            if segments[i].end_sec > next_start {
                segments[i].end_sec = next_start.max(segments[i].start_sec);
            }
        }
    }
    segments.retain(|seg| seg.end_sec - seg.start_sec >= 0.02);
}

/// Transcribes a media file window into timed `WhisperSegment`s using a local GGML model.
#[cfg(all(feature = "whisper", feature = "ffmpeg"))]
pub fn transcribe_media_file(
    model_path: &str,
    media_path: &str,
    source_start_secs: f64,
    duration_secs: f64,
    language: Option<&str>,
) -> Result<Vec<WhisperSegment>, EngineError> {
    transcribe_media_file_with_prompt(
        model_path,
        media_path,
        source_start_secs,
        duration_secs,
        language,
        None,
    )
}

/// Transcribes a media file window with optional Whisper `initial_prompt` glossary hints,
/// token-level timestamps, DTW word onset alignment, and strict <= 2-line cue splitting.
#[cfg(all(feature = "whisper", feature = "ffmpeg"))]
pub fn transcribe_media_file_with_prompt(
    model_path: &str,
    media_path: &str,
    source_start_secs: f64,
    duration_secs: f64,
    language: Option<&str>,
    initial_prompt: Option<&str>,
) -> Result<Vec<WhisperSegment>, EngineError> {
    use whisper_rs::{
        DtwMode, DtwModelPreset, FullParams, SamplingStrategy, WhisperContext,
        WhisperContextParameters,
    };

    let model = Path::new(model_path);
    if !is_valid_whisper_model_file(model) {
        return Err(EngineError::new(
            EngineErrorCode::InvalidContract,
            "Invalid or missing Whisper GGML model file",
        ));
    }

    let pcm = crate::audio::decode_audio_pcm_f32(
        media_path,
        source_start_secs,
        duration_secs,
        WHISPER_SAMPLE_RATE,
        1,
    )?;
    if pcm.len() < (WHISPER_SAMPLE_RATE as usize / 10) {
        return Err(EngineError::new(
            EngineErrorCode::InvalidContract,
            "No audio track or clip too short to transcribe",
        ));
    }

    let started = web_time::Instant::now();
    crate::devlog::log_json(
        "captions",
        "info",
        "whisper_transcribe_start",
        &format!(
            "{{\"samples\":{},\"dur_s\":{:.2}}}",
            pcm.len(),
            pcm.len() as f64 / WHISPER_SAMPLE_RATE as f64
        ),
    );

    let mut ctx_params = WhisperContextParameters::default();
    let lower_name = model
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let dtw_preset = if lower_name.contains("tiny") {
        Some(DtwModelPreset::Tiny)
    } else if lower_name.contains("base") {
        Some(DtwModelPreset::Base)
    } else if lower_name.contains("small") {
        Some(DtwModelPreset::Small)
    } else {
        None
    };
    if let Some(preset) = dtw_preset {
        ctx_params.dtw_parameters.mode = DtwMode::ModelPreset {
            model_preset: preset,
        };
        ctx_params.flash_attn = false;
    }

    // Reuse the loaded WhisperContext when the same GGML model is transcribed again
    // sequentially (saves reloading 75-142 MB from disk per clip).
    static CACHED_CTX: std::sync::OnceLock<std::sync::Mutex<Option<(String, WhisperContext)>>> =
        std::sync::OnceLock::new();
    let cache = CACHED_CTX.get_or_init(|| std::sync::Mutex::new(None));
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    let cache_hit = guard
        .as_ref()
        .is_some_and(|(cached_path, _)| cached_path == model_path);
    if !cache_hit {
        let loaded = WhisperContext::new_with_params(model_path, ctx_params).map_err(|e| {
            EngineError::new(
                EngineErrorCode::InternalPanic,
                format!("Failed to load Whisper model: {e}"),
            )
        })?;
        *guard = Some((model_path.to_string(), loaded));
    }
    let ctx = &guard.as_ref().unwrap().1;
    let mut state = ctx.create_state().map_err(|e| {
        EngineError::new(
            EngineErrorCode::InternalPanic,
            format!("Failed to create Whisper state: {e}"),
        )
    })?;
    drop(guard);

    clear_transcription_cancel();
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    // SAFETY: callback only performs a lock-free atomic load on a 'static AtomicBool.
    unsafe {
        params.set_abort_callback(Some(mobile_whisper_abort_callback));
        params.set_abort_callback_user_data(std::ptr::null_mut());
    }
    let lang = language
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"));
    params.set_language(lang);
    if let Some(prompt) = initial_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        params.set_initial_prompt(prompt);
    }
    params.set_token_timestamps(true);
    params.set_translate(false);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_suppress_blank(true);
    params.set_n_threads(4);

    state.full(params, &pcm).map_err(|e| {
        if WHISPER_ABORT_FLAG.swap(false, Ordering::SeqCst) {
            return EngineError::new(
                EngineErrorCode::InvalidContract,
                "Caption transcription cancelled",
            );
        }
        EngineError::new(
            EngineErrorCode::InternalPanic,
            format!("Whisper inference failed: {e}"),
        )
    })?;
    if WHISPER_ABORT_FLAG.swap(false, Ordering::SeqCst) {
        return Err(EngineError::new(
            EngineErrorCode::InvalidContract,
            "Caption transcription cancelled",
        ));
    }

    let mut segments = Vec::new();
    for seg in state.as_iter() {
        let start_cs = seg.start_timestamp();
        let end_cs = seg.end_timestamp();
        let Ok(raw) = seg.to_str() else { continue };
        let cleaned = strip_special_tokens(raw);
        if cleaned.is_empty() || is_non_speech_annotation(&cleaned) {
            continue;
        }
        let s = (start_cs.max(0) as f64) / 100.0;
        let e = (end_cs.max(start_cs + 10) as f64) / 100.0;

        // Merge Whisper subword tokens into aligned whole words using DTW onset when present.
        let mut words: Vec<WhisperWord> = Vec::new();
        let mut cur_bytes: Vec<u8> = Vec::new();
        let mut cur_start_cs: i64 = start_cs;
        let mut cur_end_cs: i64 = start_cs;
        for t in 0..seg.n_tokens() {
            let Some(tok) = seg.get_token(t) else { continue };
            let data = tok.token_data();
            let bytes = tok
                .to_bytes()
                .map(|b| b.to_vec())
                .unwrap_or_else(|_| tok.to_str_lossy().unwrap_or_default().as_bytes().to_vec());
            if bytes.is_empty() || bytes.starts_with(b"[_") || bytes.starts_with(b"<|") {
                continue;
            }
            let tok_start = if data.t_dtw >= 0 { data.t_dtw } else { data.t0 };
            let tok_end = data.t1.max(tok_start + 1);
            let first = bytes[0];
            let is_cont = (first & 0xC0) == 0x80;
            let is_new = !cur_bytes.is_empty() && !is_cont && first.is_ascii_whitespace();
            if is_new {
                let w_txt = strip_special_tokens(&String::from_utf8_lossy(&cur_bytes));
                if !w_txt.is_empty() && !is_non_speech_annotation(&w_txt) {
                    words.push(WhisperWord {
                        word: w_txt,
                        start_sec: (cur_start_cs.max(0) as f64) / 100.0,
                        end_sec: (cur_end_cs.max(cur_start_cs + 1) as f64) / 100.0,
                    });
                }
                cur_bytes = bytes;
                cur_start_cs = tok_start;
                cur_end_cs = tok_end;
            } else {
                if cur_bytes.is_empty() {
                    cur_start_cs = tok_start;
                }
                cur_bytes.extend_from_slice(&bytes);
                cur_end_cs = cur_end_cs.max(tok_end);
            }
        }
        if !cur_bytes.is_empty() {
            let w_txt = strip_special_tokens(&String::from_utf8_lossy(&cur_bytes));
            if !w_txt.is_empty() && !is_non_speech_annotation(&w_txt) {
                words.push(WhisperWord {
                    word: w_txt,
                    start_sec: (cur_start_cs.max(0) as f64) / 100.0,
                    end_sec: (cur_end_cs.max(cur_start_cs + 1) as f64) / 100.0,
                });
            }
        }

        if !words.is_empty() {
            normalize_word_timings(&mut words, s, e);
            // Snap the cue's first word onset back to actual acoustic speech start when
            // Whisper DTW lags behind a quiet->loud transition.
            let snapped_first = snap_onset_to_audio_energy(&pcm, words[0].start_sec, WHISPER_SAMPLE_RATE);
            if snapped_first + 0.03 < words[0].start_sec {
                words[0].start_sec = snapped_first;
                if words[0].end_sec < snapped_first + 0.06 {
                    words[0].end_sec = snapped_first + 0.08;
                }
            }
            // Snap cue start/end to the words so there is no dead lead-in before speech.
            let cue_s = words.first().map(|w| w.start_sec).unwrap_or(s);
            let cue_e = words.last().map(|w| w.end_sec).unwrap_or(e).max(cue_s + 0.12);
            segments.push(WhisperSegment {
                start_sec: cue_s,
                end_sec: cue_e,
                text: cleaned,
                words,
            });
        } else {
            let snapped_s = snap_onset_to_audio_energy(&pcm, s, WHISPER_SAMPLE_RATE);
            segments.push(WhisperSegment {
                start_sec: snapped_s,
                end_sec: e.max(snapped_s + 0.12),
                text: cleaned,
                words,
            });
        }
    }

    let mut segments = split_long_segments_max_two_lines(segments);
    clamp_non_overlapping_segments(&mut segments);

    crate::devlog::log_json(
        "captions",
        "info",
        "whisper_transcribe_done",
        &format!(
            "{{\"segments\":{},\"ms\":{:.1}}}",
            segments.len(),
            started.elapsed().as_secs_f64() * 1000.0
        ),
    );
    Ok(segments)
}

#[cfg(not(all(feature = "whisper", feature = "ffmpeg")))]
pub fn transcribe_media_file(
    _model_path: &str,
    _media_path: &str,
    _source_start_secs: f64,
    _duration_secs: f64,
    _language: Option<&str>,
) -> Result<Vec<WhisperSegment>, EngineError> {
    transcribe_media_file_with_prompt(
        _model_path,
        _media_path,
        _source_start_secs,
        _duration_secs,
        _language,
        None,
    )
}

#[cfg(not(all(feature = "whisper", feature = "ffmpeg")))]
pub fn transcribe_media_file_with_prompt(
    _model_path: &str,
    _media_path: &str,
    _source_start_secs: f64,
    _duration_secs: f64,
    _language: Option<&str>,
    _initial_prompt: Option<&str>,
) -> Result<Vec<WhisperSegment>, EngineError> {
    Err(EngineError::new(
        EngineErrorCode::InvalidContract,
        "On-device Whisper feature is not compiled into this engine build",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_special_tokens_removes_sentinels_and_timestamps() {
        assert_eq!(
            strip_special_tokens("[_BEG_] Hello  <|0.40|>world [_TT_120]"),
            "Hello world"
        );
        assert_eq!(strip_special_tokens("  clean text  "), "clean text");
        assert_eq!(strip_special_tokens("[hello] keeps bracketed word"), "[hello] keeps bracketed word");
    }

    #[test]
    fn non_speech_annotations_are_filtered() {
        assert!(is_non_speech_annotation(""));
        assert!(is_non_speech_annotation("[BLANK_AUDIO]"));
        assert!(is_non_speech_annotation("(music)"));
        assert!(is_non_speech_annotation("[APPLAUSE]"));
        assert!(!is_non_speech_annotation("Welcome back everyone"));
    }

    #[test]
    fn ggml_magic_accepts_known_headers_only() {
        assert!(is_valid_ggml_magic(b"ggml"));
        assert!(is_valid_ggml_magic(b"lmgg\x01\x02"));
        assert!(is_valid_ggml_magic(b"ggmf"));
        assert!(!is_valid_ggml_magic(b"PK\x03\x04"));
        assert!(!is_valid_ggml_magic(b"gg"));
    }

    #[test]
    fn sha256_lookup_matches_desktop_models() {
        assert_eq!(expected_sha256_for_model("tiny"), Some(WHISPER_SHA256_TINY));
        assert_eq!(
            expected_sha256_for_model("ggml-base.bin"),
            Some(WHISPER_SHA256_BASE)
        );
        assert_eq!(expected_sha256_for_model("unknown"), None);
    }

    #[test]
    fn segment_json_uses_camel_case() {
        let segs = vec![WhisperSegment {
            start_sec: 0.5,
            end_sec: 2.25,
            text: "Hi there".to_string(),
            words: vec![
                WhisperWord { word: "Hi".to_string(), start_sec: 0.5, end_sec: 1.0 },
                WhisperWord { word: "there".to_string(), start_sec: 1.1, end_sec: 2.25 },
            ],
        }];
        let json = serde_json::to_string(&segs).unwrap();
        assert!(json.contains("\"startSec\":0.5"));
        assert!(json.contains("\"endSec\":2.25"));
        assert!(json.contains("\"words\":["));
        let decoded: Vec<WhisperSegment> = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, segs);
    }

    #[test]
    fn split_long_segments_caps_mobile_cues_below_three_lines() {
        let segs = vec![WhisperSegment {
            start_sec: 0.0,
            end_sec: 9.0,
            text: "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen".to_string(),
            words: Vec::new(),
        }];
        let split = split_long_segments_max_two_lines(segs);
        assert!(split.len() >= 2);
        for seg in &split {
            assert!(seg.text.split_whitespace().count() <= MAX_MOBILE_WORDS_PER_CUE);
            assert!(seg.text.len() <= MAX_MOBILE_CHARS_PER_CUE);
        }
    }

    #[test]
    fn split_long_segments_breaks_on_long_intra_cue_silence() {
        let segs = vec![WhisperSegment {
            start_sec: 5.65,
            end_sec: 10.03,
            text: "in Delta States in Potakos".to_string(),
            words: vec![
                WhisperWord { word: "in".to_string(), start_sec: 5.65, end_sec: 6.01 },
                WhisperWord { word: "Delta".to_string(), start_sec: 7.94, end_sec: 8.49 },
                WhisperWord { word: "States".to_string(), start_sec: 8.58, end_sec: 8.91 },
                WhisperWord { word: "in".to_string(), start_sec: 8.98, end_sec: 9.10 },
                WhisperWord { word: "Potakos".to_string(), start_sec: 9.20, end_sec: 10.03 },
            ],
        }];
        let split = split_long_segments_max_two_lines(segs);
        assert_eq!(split.len(), 2);
        assert_eq!(split[0].text, "in");
        assert_eq!(split[1].text, "Delta States in Potakos");
    }

    #[test]
    fn normalize_word_timings_separates_ties_and_removes_overlaps() {
        let mut words = vec![
            WhisperWord { word: "President".to_string(), start_sec: 0.00, end_sec: 0.54 },
            WhisperWord { word: "Bola".to_string(), start_sec: 0.14, end_sec: 0.78 },
            WhisperWord { word: "a".to_string(), start_sec: 0.80, end_sec: 0.81 },
            WhisperWord { word: "few".to_string(), start_sec: 0.80, end_sec: 0.81 },
            WhisperWord { word: "hours".to_string(), start_sec: 1.26, end_sec: 1.50 },
        ];
        normalize_word_timings(&mut words, 0.0, 1.60);
        for i in 0..words.len() - 1 {
            assert!(words[i].start_sec < words[i + 1].start_sec, "starts must strictly increase: {:?}", words);
            assert!(words[i].end_sec <= words[i + 1].start_sec + 1e-6, "ends must not overlap: {:?}", words);
            assert!(words[i].end_sec - words[i].start_sec >= 0.04, "no collapsed <40ms words: {:?}", words);
        }
    }

    #[test]
    fn snap_onset_to_audio_energy_catches_late_whisper_dtw() {
        // 16 kHz mono: 0.00..0.40s silence, 0.40..1.10s loud speech-level wave.
        let sr = 16_000usize;
        let mut pcm = vec![0.0f32; sr * 12 / 10];
        for i in (sr * 4 / 10)..(sr * 11 / 10) {
            pcm[i] = 0.25 * ((i as f32 * 0.12).sin());
        }
        let snapped = snap_onset_to_audio_energy(&pcm, 0.90, sr as u32);
        assert!((snapped - 0.40).abs() < 0.03, "expected ~0.40s, got {snapped:.3}s");
    }

    #[test]
    fn clamp_non_overlapping_segments_trims_overlaps_and_drops_empty() {
        let mut segs = vec![
            WhisperSegment { start_sec: 1.0, end_sec: 2.5, text: "first".to_string(), words: Vec::new() },
            WhisperSegment { start_sec: 2.0, end_sec: 3.0, text: "second".to_string(), words: Vec::new() },
            WhisperSegment { start_sec: 2.0, end_sec: 2.01, text: "tiny".to_string(), words: Vec::new() },
        ];
        clamp_non_overlapping_segments(&mut segs);
        assert_eq!(segs.len(), 2);
        assert_eq!(segs[0].text, "first");
        assert!((segs[0].end_sec - 2.0).abs() < 1e-6);
        assert_eq!(segs[1].text, "second");
        assert!(segs[0].end_sec <= segs[1].start_sec);
    }
}

//! Portable on-device Whisper transcription shared by iOS and Android.
//!
//! Mirrors desktop `src-tauri/src/commands/whisper/model.rs` and `captions.rs`
//! (GGML validation, SHA-256 checksums, special-token stripping, non-speech filtering)
//! with zero Tauri dependencies and zero extra regex crates.

use clypra_engine_api::{EngineError, EngineErrorCode};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;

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
pub struct WhisperSegment {
    pub start_sec: f64,
    pub end_sec: f64,
    pub text: String,
}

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
    use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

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

    let ctx = WhisperContext::new_with_params(model_path, WhisperContextParameters::default())
        .map_err(|e| {
            EngineError::new(
                EngineErrorCode::InternalPanic,
                format!("Failed to load Whisper model: {e}"),
            )
        })?;
    let mut state = ctx.create_state().map_err(|e| {
        EngineError::new(
            EngineErrorCode::InternalPanic,
            format!("Failed to create Whisper state: {e}"),
        )
    })?;

    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    let lang = language
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"));
    params.set_language(lang);
    params.set_translate(false);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_suppress_blank(true);
    params.set_n_threads(4);

    state.full(params, &pcm).map_err(|e| {
        EngineError::new(
            EngineErrorCode::InternalPanic,
            format!("Whisper inference failed: {e}"),
        )
    })?;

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
        segments.push(WhisperSegment {
            start_sec: s,
            end_sec: e,
            text: cleaned,
        });
    }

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
        }];
        let json = serde_json::to_string(&segs).unwrap();
        assert!(json.contains("\"startSec\":0.5"));
        assert!(json.contains("\"endSec\":2.25"));
        let decoded: Vec<WhisperSegment> = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, segs);
    }

    #[test]
    fn clamp_non_overlapping_segments_trims_overlaps_and_drops_empty() {
        let mut segs = vec![
            WhisperSegment { start_sec: 1.0, end_sec: 2.5, text: "first".to_string() },
            WhisperSegment { start_sec: 2.0, end_sec: 3.0, text: "second".to_string() },
            WhisperSegment { start_sec: 2.0, end_sec: 2.01, text: "tiny".to_string() },
        ];
        clamp_non_overlapping_segments(&mut segs);
        assert_eq!(segs.len(), 2);
        assert_eq!(segs[0].text, "first");
        assert!((segs[0].end_sec - 2.0).abs() < 1e-6);
        assert_eq!(segs[1].text, "second");
        assert!(segs[0].end_sec <= segs[1].start_sec);
    }
}

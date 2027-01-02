//! Portable caption text-cleaning and acoustic onset-snapping helpers
//! shared between desktop (`src-tauri`) and mobile (`clypra-engine`).
//!
//! Intentionally zero external dependencies so it compiles fast on macOS,
//! Windows, Linux, iOS, and Android alike.

/// Break a cue whenever consecutive aligned words have a silence gap >= 0.70 s.
pub const MAX_INTRA_CUE_GAP_SEC: f64 = 0.70;

/// Strips Whisper special tokens (`[_TT_NNN]`, `[_BEG_]`, `[_EOT_]`, `<|...|>`) without regex deps.
pub fn strip_special_tokens(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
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
            | "blank audio"
            | "music"
            | "applause"
            | "laughter"
            | "laughing"
            | "silence"
            | "cheering"
            | "sigh"
            | "sighing"
            | "cough"
            | "coughing"
            | "throat clearing"
            | "throat-clearing"
            | "snort"
            | "gasp"
            | "screaming"
            | "groan"
            | "groaning"
            | "whispering"
            | "inaudible"
            | "speaking foreign language"
            | "inspirational music"
            | "upbeat music"
            | "dramatic music"
            | "bell"
            | "chime"
            | "ding"
            | "beep"
            | "static"
    ) || lower.starts_with("music")
        || lower.ends_with("music")
}

/// Computes RMS envelope value over `[start, end)` clamped to `pcm.len()`.
#[inline]
pub fn pcm_rms(pcm: &[f32], start: usize, end: usize) -> f32 {
    let s = start.min(pcm.len());
    let e = end.min(pcm.len());
    if e <= s {
        return 0.0;
    }
    let sum_sq: f32 = pcm[s..e].iter().map(|v| v * v).sum();
    (sum_sq / ((e - s) as f32)).sqrt()
}

/// Refines a reported onset time against the actual 16 kHz mono PCM energy envelope.
/// Only snaps backward into sustained speech preceded by a quiet gap, correcting
/// late Whisper DTW onsets (often +150..+450 ms) without moving mid-utterance words.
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
        assert_eq!(
            strip_special_tokens("[hello] keeps bracketed word"),
            "[hello] keeps bracketed word"
        );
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
    fn snap_onset_catches_late_whisper_dtw() {
        let sr = 16_000usize;
        let mut pcm = vec![0.0f32; sr * 12 / 10];
        for i in (sr * 4 / 10)..(sr * 11 / 10) {
            pcm[i] = 0.25 * ((i as f32 * 0.12).sin());
        }
        let snapped = snap_onset_to_audio_energy(&pcm, 0.90, sr as u32);
        assert!((snapped - 0.40).abs() < 0.03, "expected ~0.40s, got {snapped:.3}s");
    }
}

use super::streamer::WindowedAudioStream;
use super::types::NativeAudioClipStatus;
use crate::audio::decoder::decode_audio_clip;
use crate::audio::mixer::{AudioClipConfig, DecodedAudioClip};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Arc;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioKeyframe {
    /// Relative clip time in native timeline ticks.
    pub time: i64,
    pub gain: f32,
    pub easing: Option<String>,
}

#[derive(Debug, Clone)]
pub struct NativePcmClip {
    pub id: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub samples: Arc<[f32]>,
    pub timeline_start_ticks: i64,
    pub duration_ticks: i64,
    pub gain: f32,
    pub pan: f32,
    pub fade_in_ticks: i64,
    pub fade_out_ticks: i64,
    pub fade_in_curve: String,
    pub fade_out_curve: String,
    pub volume_keyframes: Vec<NativeAudioKeyframe>,
    pub channel_mode: String,
    pub downmix: String,
    pub channel_map: Option<Vec<usize>>,
    pub preserve_pitch: bool,
    /// Per-clip playback speed multiplier (1.0 = real-time).
    /// Applied in `sample_at` to remap relative timeline ticks to source-media
    /// sample position: source_position = relative_ticks * clip_speed.
    pub clip_speed: f32,
    /// Optional windowed chunk streamer for long clips (> 16s). When present,
    /// `samples` is empty and the mixer reads lock-free from `stream`'s
    /// bounded sliding window of 8-second PCM chunks.
    pub stream: Option<Arc<WindowedAudioStream>>,
}

impl NativePcmClip {
    #[inline]
    pub fn has_audio_data(&self) -> bool {
        !self.samples.is_empty() || self.stream.is_some()
    }

    pub fn status(&self) -> NativeAudioClipStatus {
        NativeAudioClipStatus {
            id: self.id.clone(),
            sample_rate: self.sample_rate,
            channels: self.channels,
            sample_count: self.samples.len(),
            duration_ticks: self.duration_ticks,
            timeline_start_ticks: self.timeline_start_ticks,
            gain: self.gain,
            pan: self.pan,
            fade_in_ticks: self.fade_in_ticks,
            fade_out_ticks: self.fade_out_ticks,
            channel_mode: self.channel_mode.clone(),
            downmix: self.downmix.clone(),
            channel_map: self.channel_map.clone(),
            preserve_pitch: self.preserve_pitch,
        }
    }
}

impl From<DecodedAudioClip> for NativePcmClip {
    fn from(clip: DecodedAudioClip) -> Self {
        Self {
            id: clip.config.id,
            sample_rate: clip.sample_rate,
            channels: clip.channels,
            samples: clip.samples,
            timeline_start_ticks: clip.config.timeline_start_ticks,
            duration_ticks: clip.config.duration_ticks,
            gain: clip.config.gain,
            pan: 0.0,
            fade_in_ticks: clip.config.fade_in_ticks,
            fade_out_ticks: clip.config.fade_out_ticks,
            fade_in_curve: "linear".to_string(),
            fade_out_curve: "linear".to_string(),
            volume_keyframes: Vec::new(),
            channel_mode: "auto".to_string(),
            downmix: "auto".to_string(),
            channel_map: None,
            preserve_pitch: false,
            clip_speed: 1.0,
            stream: None,
        }
    }
}

impl From<NativePcmClip> for DecodedAudioClip {
    fn from(clip: NativePcmClip) -> Self {
        Self {
            config: AudioClipConfig {
                id: clip.id,
                path: String::new(),
                timeline_start_ticks: clip.timeline_start_ticks,
                source_start_ticks: 0,
                duration_ticks: clip.duration_ticks,
                gain: clip.gain,
                fade_in_ticks: clip.fade_in_ticks,
                fade_out_ticks: clip.fade_out_ticks,
                track_id: None,
            },
            sample_rate: clip.sample_rate,
            channels: clip.channels,
            samples: clip.samples,
        }
    }
}

/// Returns `true` when either voice-cleanup DSP filter is active above its
/// export-parity threshold (`noise_suppression > 0.05` or `de_esser > 0.01`).
#[inline]
pub fn has_voice_cleanup_dsp(noise_suppression: Option<f32>, de_esser: Option<f32>) -> bool {
    let ns_active = noise_suppression.is_some_and(|v| v > 0.05);
    let de_ess_active = de_esser.is_some_and(|v| v > 0.01);
    ns_active || de_ess_active
}

/// Applies offline/decode-time RBJ biquad voice-cleanup filters to interleaved
/// PCM samples (`f32`) with export parity to `commands/export/audio_filter.rs`:
/// - `noise_suppression > 0.05`: 2nd-order Butterworth high-pass at 80 Hz (Q=0.7071)
/// - `de_esser > 0.01`: peaking EQ at 6500 Hz (Q=2.5), cut = `-(clamped * 8.0)` dB
///
/// Running here (at decode/chunk-install time) keeps the real-time CPAL audio
/// callback completely stateless, lock-free, and zero-allocation.
pub fn apply_voice_cleanup_dsp(
    samples: &mut [f32],
    sample_rate: u32,
    channels: u16,
    noise_suppression: Option<f32>,
    de_esser: Option<f32>,
) {
    let ch_count = usize::from(channels);
    if ch_count == 0 || sample_rate == 0 || samples.is_empty() {
        return;
    }
    let sr = sample_rate as f64;
    let nyquist = sr * 0.5;

    // 1) Noise suppression: 80 Hz Butterworth high-pass (cuts low-end rumble)
    if noise_suppression.is_some_and(|v| v > 0.05) && 80.0 < nyquist {
        let coeffs = BiquadCoeffs::highpass(sr, 80.0, std::f64::consts::FRAC_1_SQRT_2);
        apply_biquad_interleaved(samples, ch_count, &coeffs);
    }

    // 2) De-esser: 6500 Hz peaking cut (Q=2.5, up to -8.0 dB)
    if let Some(de_ess) = de_esser {
        let clamped = de_ess.clamp(0.0, 1.0);
        if clamped > 0.01 && 6500.0 < nyquist {
            let cut_db = -((clamped * 8.0 * 10.0).round() / 10.0) as f64;
            let coeffs = BiquadCoeffs::peaking_eq(sr, 6500.0, 2.5, cut_db);
            apply_biquad_interleaved(samples, ch_count, &coeffs);
        }
    }
}

#[derive(Clone, Copy)]
struct BiquadCoeffs {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
}

impl BiquadCoeffs {
    fn highpass(sample_rate: f64, freq_hz: f64, q: f64) -> Self {
        let omega = 2.0 * std::f64::consts::PI * freq_hz / sample_rate;
        let cos_w = omega.cos();
        let alpha = omega.sin() / (2.0 * q);
        let a0 = 1.0 + alpha;
        Self {
            b0: ((1.0 + cos_w) * 0.5) / a0,
            b1: -(1.0 + cos_w) / a0,
            b2: ((1.0 + cos_w) * 0.5) / a0,
            a1: (-2.0 * cos_w) / a0,
            a2: (1.0 - alpha) / a0,
        }
    }

    fn peaking_eq(sample_rate: f64, freq_hz: f64, q: f64, gain_db: f64) -> Self {
        let a = 10.0_f64.powf(gain_db / 40.0);
        let omega = 2.0 * std::f64::consts::PI * freq_hz / sample_rate;
        let cos_w = omega.cos();
        let alpha = omega.sin() / (2.0 * q);
        let a0 = 1.0 + alpha / a;
        Self {
            b0: (1.0 + alpha * a) / a0,
            b1: (-2.0 * cos_w) / a0,
            b2: (1.0 - alpha * a) / a0,
            a1: (-2.0 * cos_w) / a0,
            a2: (1.0 - alpha / a) / a0,
        }
    }
}

fn apply_biquad_interleaved(samples: &mut [f32], ch_count: usize, c: &BiquadCoeffs) {
    let mut z1 = vec![0.0_f64; ch_count];
    let mut z2 = vec![0.0_f64; ch_count];
    for frame in samples.chunks_exact_mut(ch_count) {
        for ch in 0..ch_count {
            let x = frame[ch] as f64;
            let y = c.b0 * x + z1[ch];
            z1[ch] = c.b1 * x - c.a1 * y + z2[ch];
            z2[ch] = c.b2 * x - c.a2 * y;
            frame[ch] = y.clamp(-1.0, 1.0) as f32;
        }
    }
}

/// Decodes an audio clip file into a `NativePcmClip` using the high-performance
/// format-agnostic audio decoder.
pub async fn decode_native_audio_clip(
    path: &Path,
    clip_id: String,
    timeline_start_ticks: i64,
    source_start_ticks: i64,
    duration_ticks: i64,
    gain: f32,
    pan: f32,
    fade_in_ticks: i64,
    fade_out_ticks: i64,
    fade_in_curve: String,
    fade_out_curve: String,
    volume_keyframes: Vec<NativeAudioKeyframe>,
    channel_mode: String,
    downmix: String,
    channel_map: Option<Vec<usize>>,
    preserve_pitch: bool,
    clip_speed: f32,
    sample_rate: u32,
    channels: u16,
) -> Result<NativePcmClip, String> {
    let effective_speed = clip_speed.max(0.001);
    let source_duration_ticks = if duration_ticks > 0 {
        ((duration_ticks as f64) * (effective_speed as f64))
            .round()
            .max(1.0) as i64
    } else {
        duration_ticks
    };
    let config = AudioClipConfig {
        id: clip_id.clone(),
        path: path.to_string_lossy().to_string(),
        timeline_start_ticks,
        source_start_ticks,
        duration_ticks: source_duration_ticks,
        gain: gain.clamp(0.0, 4.0),
        fade_in_ticks: fade_in_ticks.max(0),
        fade_out_ticks: fade_out_ticks.max(0),
        track_id: None,
    };

    // Decode into the requested working layout, not blindly into the device
    // layout. This makes explicit mono/stereo downmix deterministic before the
    // real-time channel matrix is applied.
    let decode_channels = if channel_mode == "mono" || downmix == "mono" {
        1
    } else if channel_mode == "stereo" || downmix == "stereo" {
        2
    } else {
        channels
    };
    let decoded = decode_audio_clip(path, config, sample_rate, decode_channels)
        .await
        .map_err(|error| {
            log::warn!(
                "[NativeAudio] Audio decoding failed for clip {}: {} (path: {:?})",
                clip_id,
                error,
                path
            );
            error.to_string()
        })?;
    let mut native: NativePcmClip = decoded.into();
    native.duration_ticks = duration_ticks;
    native.pan = pan.clamp(-1.0, 1.0);
    native.fade_in_curve = fade_in_curve;
    native.fade_out_curve = fade_out_curve;
    native.volume_keyframes = volume_keyframes;
    native.volume_keyframes.sort_by_key(|point| point.time);
    native.channel_mode = match channel_mode.as_str() {
        "mono" | "stereo" | "multichannel" => channel_mode,
        _ => "auto".to_string(),
    };
    native.downmix = match downmix.as_str() {
        "mono" | "stereo" => downmix,
        _ => "auto".to_string(),
    };
    native.channel_map = channel_map.filter(|map| !map.is_empty());
    native.preserve_pitch = preserve_pitch;
    native.clip_speed = clip_speed.max(0.001);
    Ok(native)
}

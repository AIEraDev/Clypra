use crate::native_audio::{
    apply_voice_cleanup_dsp, decode_native_audio_clip, has_voice_cleanup_dsp,
    NativeAudioClipStatus, NativeAudioKeyframe, NativePcmClip, WindowedAudioStream,
    AUDIO_STREAM_THRESHOLD_TICKS,
};
use futures_util::future::join_all;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

static STREAM_PREFETCH_PUMP_EPOCH: AtomicU64 = AtomicU64::new(0);

/// 3 ms anti-click micro-fade applied automatically at hard clip boundaries
/// when no explicit fade is configured and the clip is at least 20 ms long.
/// Prevents audible DC-step pops at clip cuts, trims, and splits without
/// altering user-facing fade parameters or breaking pure mixer unit-test math.
pub(crate) const ANTI_CLICK_MICRO_FADE_TICKS: i64 = 3_000;
const ANTI_CLICK_MIN_CLIP_DURATION_TICKS: i64 = 20_000;

#[inline]
pub(crate) fn effective_anti_click_fade_ticks(requested_ticks: i64, duration_ticks: i64) -> i64 {
    let clamped = requested_ticks.max(0);
    if clamped > 0 {
        clamped
    } else if duration_ticks >= ANTI_CLICK_MIN_CLIP_DURATION_TICKS {
        ANTI_CLICK_MICRO_FADE_TICKS
    } else {
        0
    }
}

/// Ensures all windowed-stream audio clips active at `position_ticks` have
/// their current 8-second PCM chunk decoded and resident (with a bounded
/// 250ms timeout so playback/seeking never deadlocks on a corrupt file), and
/// kicks off background prefetch for upcoming chunks.
pub(crate) async fn ensure_streams_ready_at(
    app: &AppHandle,
    position_ticks: i64,
    prefetch_ahead: usize,
) {
    let targets = {
        let Ok(clock) = audio_clock(app) else {
            return;
        };
        let Ok(guard) = clock.lock() else {
            return;
        };
        guard.active_stream_targets_at(position_ticks, 2_000_000)
    };
    if targets.is_empty() {
        return;
    }
    // Spawn each chunk decode as a detached task so hitting the wait timeout
    // NEVER cancels an in-flight FFmpeg decode (critical on slower Windows
    // disks where a cold 8s MKV chunk may take 300-450ms).
    let handles: Vec<_> = targets
        .into_iter()
        .map(|(stream, rel_ticks, speed)| {
            tauri::async_runtime::spawn(async move {
                let _ = stream
                    .ensure_window_at(rel_ticks, speed, prefetch_ahead)
                    .await;
            })
        })
        .collect();
    let _ = tokio::time::timeout(Duration::from_millis(350), join_all(handles)).await;
}

fn start_stream_prefetch_pump(app: AppHandle) {
    let epoch = STREAM_PREFETCH_PUMP_EPOCH.fetch_add(1, Ordering::AcqRel) + 1;
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(200));
        loop {
            interval.tick().await;
            if STREAM_PREFETCH_PUMP_EPOCH.load(Ordering::Acquire) != epoch {
                break;
            }
            let (is_playing, targets) = {
                let Ok(clock) = audio_clock(&app) else {
                    break;
                };
                let Ok(guard) = clock.lock() else {
                    continue;
                };
                let playing = guard.is_playing();
                let pos = guard.position_ticks();
                let targets = if playing {
                    guard.active_stream_targets_at(pos, 20_000_000)
                } else {
                    Vec::new()
                };
                (playing, targets)
            };
            if !is_playing || targets.is_empty() {
                continue;
            }
            for (stream, rel_ticks, speed) in targets {
                let _ = stream.ensure_window_at(rel_ticks, speed, 2).await;
            }
        }
    });
}

use super::audio_clock;
use super::types::{NativeAudioClipFailure, NativeAudioClipRequest};

type AudioCacheKey = (String, i64, i64, String, String, u32, u16, u32);

/// Process-wide bounded cache of decoded PCM samples keyed by source parameters
/// (path, source_start_ticks, duration_ticks, channel_mode, downmix, sample_rate,
/// decode_channels, clip_speed_bits).
/// Persists across `replace_native_audio_clips` IPC calls so timeline mutations
/// (moving, splitting, trimming, parameter changes) do not re-decode clips from disk (CLY-BUG-020).
fn persistent_pcm_cache() -> &'static Mutex<HashMap<AudioCacheKey, Arc<[f32]>>> {
    static CACHE: OnceLock<Mutex<HashMap<AudioCacheKey, Arc<[f32]>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::with_capacity(64)))
}

fn resolve_decode_channels(channel_mode: &str, downmix: &str, output_channels: u16) -> u16 {
    if channel_mode == "mono" || downmix == "mono" {
        1
    } else if channel_mode == "stereo" || downmix == "stereo" {
        2
    } else {
        output_channels
    }
}

fn cache_get_or_slice(key: &AudioCacheKey, clip_speed: f32) -> Option<Arc<[f32]>> {
    let cache = persistent_pcm_cache().lock().ok()?;
    if let Some(exact) = cache.get(key) {
        return Some(Arc::clone(exact));
    }

    // Only slice 1.0x unstretched PCM buffers; speed-stretched buffers have
    // non-linear sample-to-tick mapping.
    if (clip_speed - 1.0).abs() >= 0.001 {
        return None;
    }

    let (
        ref path,
        req_start,
        req_dur,
        ref channel_mode,
        ref downmix,
        sample_rate,
        decode_channels,
        speed_bits,
    ) = *key;
    if req_dur <= 0 || sample_rate == 0 || decode_channels == 0 {
        return None;
    }
    let req_end = req_start.saturating_add(req_dur);

    for ((c_path, c_start, c_dur, c_mode, c_downmix, c_sr, c_ch, c_speed_bits), samples) in
        cache.iter()
    {
        if c_path == path
            && c_mode == channel_mode
            && c_downmix == downmix
            && *c_sr == sample_rate
            && *c_ch == decode_channels
            && *c_speed_bits == speed_bits
            && *c_start <= req_start
            && c_start.saturating_add(*c_dur) >= req_end
        {
            let offset_ticks = (req_start - *c_start).max(0);
            let offset_frames = ((offset_ticks as i128 * sample_rate as i128) / 1_000_000) as usize;
            let needed_frames = ((req_dur as i128 * sample_rate as i128) / 1_000_000) as usize;
            let ch = decode_channels as usize;
            let start_sample = offset_frames.saturating_mul(ch);
            let end_sample = start_sample.saturating_add(needed_frames.saturating_mul(ch));
            if end_sample <= samples.len() {
                return Some(Arc::from(&samples[start_sample..end_sample]));
            }
        }
    }

    None
}

fn cache_insert(key: AudioCacheKey, samples: Arc<[f32]>) {
    if let Ok(mut cache) = persistent_pcm_cache().lock() {
        if cache.len() >= 128 {
            if let Some(first_key) = cache.keys().next().cloned() {
                cache.remove(&first_key);
            }
        }
        cache.insert(key, samples);
    }
}

#[tauri::command]
pub async fn load_native_audio_clip(
    app: AppHandle,
    path: String,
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
    #[allow(unused_variables)] clip_speed: Option<f32>,
) -> Result<NativeAudioClipStatus, String> {
    let clock = audio_clock(&app)?;
    let (sample_rate, channels) = {
        let mut clock_guard = clock
            .lock()
            .map_err(|_| "Native audio clock lock is poisoned".to_string())?;
        let status = clock_guard.start()?;
        (
            status
                .sample_rate
                .ok_or_else(|| "Native audio output did not report a sample rate".to_string())?,
            status
                .channels
                .ok_or_else(|| "Native audio output did not report channel count".to_string())?,
        )
    };

    let clip = decode_native_audio_clip(
        &PathBuf::from(path),
        clip_id,
        timeline_start_ticks,
        source_start_ticks,
        duration_ticks,
        gain,
        pan,
        effective_anti_click_fade_ticks(fade_in_ticks, duration_ticks),
        effective_anti_click_fade_ticks(fade_out_ticks, duration_ticks),
        fade_in_curve,
        fade_out_curve,
        volume_keyframes,
        channel_mode,
        downmix,
        channel_map,
        preserve_pitch,
        clip_speed.unwrap_or(1.0),
        sample_rate,
        channels,
    )
    .await?;
    let status = clip.status();
    clock
        .lock()
        .map_err(|_| "Native audio clock lock is poisoned".to_string())?
        .install_clip(clip)?;
    Ok(status)
}

/// Decode a complete candidate graph before replacing the live native graph.
/// A decode failure leaves the previous graph untouched.
#[tauri::command]
pub async fn replace_native_audio_clips(
    app: AppHandle,
    clips: Vec<NativeAudioClipRequest>,
) -> Result<Vec<NativeAudioClipStatus>, String> {
    // INVESTIGATION ONLY — remove before Phase 6
    log::debug!(
        "[TR5] replace_native_audio_clips: {} clips requested",
        clips.len()
    );

    let clock = audio_clock(&app)?;
    let (sample_rate, channels, current_position_ticks) = {
        let mut clock_guard = clock
            .lock()
            .map_err(|_| "Native audio clock lock is poisoned".to_string())?;
        let status = clock_guard.start()?;
        (
            status
                .sample_rate
                .ok_or_else(|| "Native audio output did not report a sample rate".to_string())?,
            status
                .channels
                .ok_or_else(|| "Native audio output did not report channel count".to_string())?,
            clock_guard.position_ticks(),
        )
    };

    let audio_decode_started = Instant::now();
    let clip_count = clips.len();
    let decode_futures = clips.into_iter().map(|request| {
        let app = app.clone();
        async move {
            let is_muted = request.gain <= 0.0001
                && (request.volume_keyframes.is_empty()
                    || request.volume_keyframes.iter().all(|k| k.gain <= 0.0001));

            if is_muted {
                log::debug!(
                    "[NativeAudio] Skipping decode for muted clip {} (gain: {})",
                    request.clip_id,
                    request.gain
                );
                return NativePcmClip {
                    id: request.clip_id,
                    sample_rate,
                    channels,
                    samples: Arc::from(Vec::<f32>::new()),
                    timeline_start_ticks: request.timeline_start_ticks,
                    duration_ticks: request.duration_ticks,
                    gain: 0.0,
                    pan: request.pan.clamp(-1.0, 1.0),
                    fade_in_ticks: effective_anti_click_fade_ticks(request.fade_in_ticks, request.duration_ticks),
                    fade_out_ticks: effective_anti_click_fade_ticks(request.fade_out_ticks, request.duration_ticks),
                    fade_in_curve: request.fade_in_curve,
                    fade_out_curve: request.fade_out_curve,
                    volume_keyframes: request.volume_keyframes,
                    channel_mode: request.channel_mode,
                    downmix: request.downmix,
                    channel_map: request.channel_map,
                    preserve_pitch: request.preserve_pitch,
                    clip_speed: request.clip_speed,
                    stream: None,
                };
            }

            let channel_mode = match request.channel_mode.as_str() {
                "mono" | "stereo" | "multichannel" => request.channel_mode.clone(),
                _ => "auto".to_string(),
            };
            let downmix = match request.downmix.as_str() {
                "mono" | "stereo" => request.downmix.clone(),
                _ => "auto".to_string(),
            };
            let decode_channels = resolve_decode_channels(&channel_mode, &downmix, channels);

            // Long clips (> 16s) use windowed 8-second chunk streaming instead
            // of decoding their entire PCM into RAM (eliminates 256 MiB cap
            // truncation on 30-min/2-hr MKVs and keeps cold play latency ~20ms).
            let effective_speed = request.clip_speed.max(0.001);
            let source_duration_ticks = if request.duration_ticks > 0 {
                ((request.duration_ticks as f64) * (effective_speed as f64))
                    .round()
                    .max(1.0) as i64
            } else {
                request.duration_ticks
            };
            if source_duration_ticks > AUDIO_STREAM_THRESHOLD_TICKS {
                let stream = Arc::new(
                    WindowedAudioStream::new(
                        PathBuf::from(&request.path),
                        request.clip_id.clone(),
                        request.source_start_ticks,
                        source_duration_ticks,
                        sample_rate,
                        decode_channels,
                    )
                    .with_voice_cleanup(request.noise_suppression, request.de_esser),
                );
                let clip_start = request.timeline_start_ticks;
                let clip_end = clip_start.saturating_add(request.duration_ticks.max(0));
                if clip_end > current_position_ticks.saturating_sub(2_000_000)
                    && clip_start <= current_position_ticks.saturating_add(16_000_000)
                {
                    let rel = current_position_ticks.saturating_sub(clip_start).max(0);
                    if let Err(error) = stream.ensure_window_at(rel, request.clip_speed, 1).await {
                        log::warn!(
                            "[NativeAudio] Initial chunk decode failed for streamed clip {}: {}",
                            request.clip_id,
                            error
                        );
                    }
                }
                let mut volume_keyframes = request.volume_keyframes;
                volume_keyframes.sort_by_key(|point| point.time);
                return NativePcmClip {
                    id: request.clip_id,
                    sample_rate,
                    channels: decode_channels,
                    samples: Arc::from(Vec::<f32>::new()),
                    timeline_start_ticks: request.timeline_start_ticks,
                    duration_ticks: request.duration_ticks,
                    gain: request.gain.clamp(0.0, 4.0),
                    pan: request.pan.clamp(-1.0, 1.0),
                    fade_in_ticks: effective_anti_click_fade_ticks(request.fade_in_ticks, request.duration_ticks),
                    fade_out_ticks: effective_anti_click_fade_ticks(request.fade_out_ticks, request.duration_ticks),
                    fade_in_curve: request.fade_in_curve,
                    fade_out_curve: request.fade_out_curve,
                    volume_keyframes,
                    channel_mode,
                    downmix,
                    channel_map: request.channel_map.filter(|map| !map.is_empty()),
                    preserve_pitch: request.preserve_pitch,
                    clip_speed: request.clip_speed,
                    stream: Some(stream),
                };
            }

            let cache_key = (
                request.path.clone(),
                request.source_start_ticks,
                request.duration_ticks,
                channel_mode.clone(),
                downmix.clone(),
                sample_rate,
                decode_channels,
                request.clip_speed.to_bits(),
            );

            if let Some(cached_samples) = cache_get_or_slice(&cache_key, request.clip_speed) {
                log::debug!(
                    "[NativeAudio] Reusing/slicing decoded PCM for cached source clip {} (path: {})",
                    request.clip_id,
                    request.path
                );
                let samples = if has_voice_cleanup_dsp(request.noise_suppression, request.de_esser)
                {
                    let mut filtered = cached_samples.to_vec();
                    apply_voice_cleanup_dsp(
                        &mut filtered,
                        sample_rate,
                        decode_channels,
                        request.noise_suppression,
                        request.de_esser,
                    );
                    Arc::from(filtered)
                } else {
                    cached_samples
                };
                let mut volume_keyframes = request.volume_keyframes;
                volume_keyframes.sort_by_key(|point| point.time);
                return NativePcmClip {
                    id: request.clip_id,
                    sample_rate,
                    channels: decode_channels,
                    samples,
                    timeline_start_ticks: request.timeline_start_ticks,
                    duration_ticks: request.duration_ticks,
                    gain: request.gain.clamp(0.0, 4.0),
                    pan: request.pan.clamp(-1.0, 1.0),
                    fade_in_ticks: effective_anti_click_fade_ticks(request.fade_in_ticks, request.duration_ticks),
                    fade_out_ticks: effective_anti_click_fade_ticks(request.fade_out_ticks, request.duration_ticks),
                    fade_in_curve: request.fade_in_curve,
                    fade_out_curve: request.fade_out_curve,
                    volume_keyframes,
                    channel_mode,
                    downmix,
                    channel_map: request.channel_map.filter(|map| !map.is_empty()),
                    preserve_pitch: request.preserve_pitch,
                    clip_speed: request.clip_speed,
                    stream: None,
                };
            }

            match decode_native_audio_clip(
                &PathBuf::from(&request.path),
                request.clip_id.clone(),
                request.timeline_start_ticks,
                request.source_start_ticks,
                request.duration_ticks,
                request.gain,
                request.pan,
                effective_anti_click_fade_ticks(request.fade_in_ticks, request.duration_ticks),
                effective_anti_click_fade_ticks(request.fade_out_ticks, request.duration_ticks),
                request.fade_in_curve,
                request.fade_out_curve,
                request.volume_keyframes,
                request.channel_mode,
                request.downmix,
                request.channel_map,
                request.preserve_pitch,
                request.clip_speed,
                sample_rate,
                channels,
            )
            .await
            {
                Ok(mut clip) => {
                    // Cache the raw decoded PCM so adjusting voice-cleanup sliders
                    // never forces a slow FFmpeg re-decode from disk.
                    cache_insert(cache_key, Arc::clone(&clip.samples));
                    if has_voice_cleanup_dsp(request.noise_suppression, request.de_esser) {
                        let mut filtered = clip.samples.to_vec();
                        apply_voice_cleanup_dsp(
                            &mut filtered,
                            clip.sample_rate,
                            clip.channels,
                            request.noise_suppression,
                            request.de_esser,
                        );
                        clip.samples = Arc::from(filtered);
                    }
                    clip
                }
                Err(error) => {
                    log::warn!(
                        "[NativeAudio] Skipping failed audio clip {}: {} (path: {})",
                        request.clip_id,
                        error,
                        request.path
                    );
                    let is_cap_exceeded = error.contains("exceeds maximum") || error.contains("MiB limit");
                    let _ = app.emit(
                        "clypra://native-audio-clip-failed",
                        NativeAudioClipFailure {
                            clip_id: request.clip_id.clone(),
                            path: request.path.clone(),
                            error: error.clone(),
                            is_cap_exceeded,
                        },
                    );
                    NativePcmClip {
                        id: request.clip_id.clone(),
                        sample_rate,
                        channels,
                        samples: Arc::from(Vec::<f32>::new()),
                        timeline_start_ticks: request.timeline_start_ticks,
                        duration_ticks: request.duration_ticks,
                        gain: 0.0,
                        pan: request.pan.clamp(-1.0, 1.0),
                        fade_in_ticks: 0,
                        fade_out_ticks: 0,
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
        }
    });

    let decoded = join_all(decode_futures).await;

    let audio_work_us = audio_decode_started
        .elapsed()
        .as_micros()
        .min(u64::MAX as u128) as u64;
    let audio_start_us = audio_decode_started
        .duration_since(*crate::cold_start::PROCESS_START)
        .as_micros()
        .min(u64::MAX as u128) as u64;
    let audio_end_us = audio_start_us.saturating_add(audio_work_us);
    let first_frame_us = crate::cold_start::get_first_frame_painted_at_us();
    let overlapped_with_critical_path_us = if first_frame_us > 0 {
        if first_frame_us > audio_start_us {
            Some(
                first_frame_us
                    .min(audio_end_us)
                    .saturating_sub(audio_start_us),
            )
        } else {
            Some(0)
        }
    } else {
        None
    };

    // Audio decoding occurs in the background and does NOT block the UI thread (waited = 0).
    // The background overlap with the critical path is recorded in overlapped_with_critical_path_us.
    crate::cold_start::record_span_with_overlap(
        "c1_audio_decode_all",
        audio_decode_started,
        0,
        overlapped_with_critical_path_us,
        false,
        None,
    );
    log::debug!(
        "[ColdStart] c1_audio_decode_all: {} clips (waited: 0 us, overlap: {:?} us)",
        clip_count,
        overlapped_with_critical_path_us
    );

    let statuses: Vec<NativeAudioClipStatus> = decoded.iter().map(NativePcmClip::status).collect();

    log::debug!(
        "[NativeAudio] Installed {} audio clips: {:?}",
        decoded.len(),
        statuses
            .iter()
            .map(|s| (&s.id, s.duration_ticks))
            .collect::<Vec<_>>()
    );
    let has_streamed = decoded.iter().any(|clip| clip.stream.is_some());
    clock
        .lock()
        .map_err(|_| "Native audio clock lock is poisoned".to_string())?
        .replace_clips(decoded)?;
    if has_streamed {
        start_stream_prefetch_pump(app);
    } else {
        STREAM_PREFETCH_PUMP_EPOCH.fetch_add(1, Ordering::AcqRel);
    }
    Ok(statuses)
}

#[tauri::command]
pub fn update_native_audio_clip_parameters(
    app: AppHandle,
    clip_id: String,
    gain: f32,
    pan: f32,
    fade_in_ticks: i64,
    fade_out_ticks: i64,
    fade_in_curve: String,
    fade_out_curve: String,
    volume_keyframes: Vec<NativeAudioKeyframe>,
) -> Result<NativeAudioClipStatus, String> {
    let clock = audio_clock(&app)?;
    let result = clock
        .lock()
        .map_err(|_| "Native audio clock lock is poisoned".to_string())?
        .update_clip_parameters(
            &clip_id,
            gain,
            pan,
            if fade_in_ticks > 0 {
                fade_in_ticks
            } else {
                ANTI_CLICK_MICRO_FADE_TICKS
            },
            if fade_out_ticks > 0 {
                fade_out_ticks
            } else {
                ANTI_CLICK_MICRO_FADE_TICKS
            },
            fade_in_curve,
            fade_out_curve,
            volume_keyframes,
        );
    result
}

/// Applies parameter-only updates for multiple clips in a single Tauri IPC
/// invocation and a single mixer lock acquisition, replacing the N parallel
/// `updateNativeAudioClipParameters` calls that violated Architecture Invariant 5
/// (CLY-BUG-023).
#[tauri::command]
pub fn update_native_audio_clip_parameters_batch(
    app: AppHandle,
    updates: Vec<super::types::NativeAudioClipParameterUpdate>,
) -> Result<Vec<NativeAudioClipStatus>, String> {
    let clock = audio_clock(&app)?;
    let mut clock_guard = clock
        .lock()
        .map_err(|_| "Native audio clock lock is poisoned".to_string())?;
    let mut statuses = Vec::with_capacity(updates.len());
    for update in updates {
        match clock_guard.update_clip_parameters(
            &update.clip_id,
            update.gain,
            update.pan,
            if update.fade_in_ticks > 0 {
                update.fade_in_ticks
            } else {
                ANTI_CLICK_MICRO_FADE_TICKS
            },
            if update.fade_out_ticks > 0 {
                update.fade_out_ticks
            } else {
                ANTI_CLICK_MICRO_FADE_TICKS
            },
            update.fade_in_curve,
            update.fade_out_curve,
            update.volume_keyframes,
        ) {
            Ok(status) => statuses.push(status),
            Err(e) => {
                log::warn!(
                    "[NativeAudio] Batch parameter update failed for clip {}: {}",
                    update.clip_id,
                    e
                );
            }
        }
    }
    Ok(statuses)
}

#[tauri::command]
pub fn clear_native_audio_clip(app: AppHandle) -> Result<(), String> {
    let clock = audio_clock(&app)?;
    clock
        .lock()
        .map_err(|_| "Native audio clock lock is poisoned".to_string())?
        .clear_clip();
    Ok(())
}

#[tauri::command]
pub fn get_native_audio_clip(app: AppHandle) -> Result<Option<NativeAudioClipStatus>, String> {
    let clock = audio_clock(&app)?;
    clock
        .lock()
        .map_err(|_| "Native audio clock lock is poisoned".to_string())
        .map(|clock| clock.clip_status())
}

#[tauri::command]
pub fn get_native_audio_clips(app: AppHandle) -> Result<Vec<NativeAudioClipStatus>, String> {
    let clock = audio_clock(&app)?;
    clock
        .lock()
        .map_err(|_| "Native audio clock lock is poisoned".to_string())
        .map(|clock| clock.clip_statuses())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_get_or_slice_reuses_split_halves_without_redecode() {
        let path = "/tmp/test_split_pcm_cache_slice.mp4".to_string();
        let sample_rate = 1000u32; // 1000 frames/sec => 1 frame = 1000 ticks
        let channels = 2u16;
        // 2 seconds = 2000 frames * 2 channels = 4000 samples
        let mut full = Vec::with_capacity(4000);
        for frame in 0..2000 {
            full.push(frame as f32);
            full.push(-(frame as f32));
        }
        let full_key: AudioCacheKey = (
            path.clone(),
            0,
            2_000_000,
            "auto".to_string(),
            "auto".to_string(),
            sample_rate,
            channels,
            1.0f32.to_bits(),
        );
        cache_insert(full_key, Arc::from(full));

        // Left half: [0, 0.8s]
        let left_key: AudioCacheKey = (
            path.clone(),
            0,
            800_000,
            "auto".to_string(),
            "auto".to_string(),
            sample_rate,
            channels,
            1.0f32.to_bits(),
        );
        let left = cache_get_or_slice(&left_key, 1.0).expect("left half should slice from cache");
        assert_eq!(left.len(), 800 * 2);
        assert_eq!(left[0], 0.0);
        assert_eq!(left[1598], 799.0);

        // Right half: [0.8s, 2.0s]
        let right_key: AudioCacheKey = (
            path.clone(),
            800_000,
            1_200_000,
            "auto".to_string(),
            "auto".to_string(),
            sample_rate,
            channels,
            1.0f32.to_bits(),
        );
        let right =
            cache_get_or_slice(&right_key, 1.0).expect("right half should slice from cache");
        assert_eq!(right.len(), 1200 * 2);
        assert_eq!(right[0], 800.0);
        assert_eq!(right[1], -800.0);

        // Non-1.0x speed must NOT slice 1.0x cached buffer
        let speed_key: AudioCacheKey = (
            path,
            800_000,
            1_200_000,
            "auto".to_string(),
            "auto".to_string(),
            sample_rate,
            channels,
            2.0f32.to_bits(),
        );
        assert!(cache_get_or_slice(&speed_key, 2.0).is_none());
    }

    #[test]
    fn anti_click_fade_ticks_adds_3ms_floor_only_for_unconfigured_real_clips() {
        // Explicit user fade is preserved verbatim.
        assert_eq!(effective_anti_click_fade_ticks(250_000, 1_000_000), 250_000);
        // Unconfigured fade on a normal clip (>= 20 ms) gets 3 ms micro-fade.
        assert_eq!(
            effective_anti_click_fade_ticks(0, 1_000_000),
            ANTI_CLICK_MICRO_FADE_TICKS
        );
        assert_eq!(
            effective_anti_click_fade_ticks(-10, 20_000),
            ANTI_CLICK_MICRO_FADE_TICKS
        );
        // Very short impulse clip (< 20 ms) stays 0 so it is not attenuated away.
        assert_eq!(effective_anti_click_fade_ticks(0, 10_000), 0);
    }
}

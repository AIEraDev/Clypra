use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex as SyncMutex, RwLock};
use tokio::sync::Notify;

use crate::audio::decoder::decode_audio_clip;
use crate::audio::mixer::AudioClipConfig;

use super::clip::{apply_voice_cleanup_dsp, has_voice_cleanup_dsp};
use super::types::TICKS_PER_SECOND;

/// Fixed chunk duration for windowed streaming audio (8 seconds).
/// At 44.1 kHz stereo f32 this is ~2.82 MiB per chunk — small enough to decode
/// in ~15–25 ms on cold seek and never approach the 256 MiB whole-clip cap.
pub const AUDIO_STREAM_CHUNK_TICKS: i64 = 8 * TICKS_PER_SECOND;

/// Clips longer than 16 seconds use windowed chunk streaming instead of
/// decoding their entire PCM buffer into RAM at once.
pub const AUDIO_STREAM_THRESHOLD_TICKS: i64 = 16 * TICKS_PER_SECOND;

/// Maximum resident chunks per streamed clip (`[k-1, k, k+1, k+2, k+3]` ≈ 14 MiB).
pub const MAX_RESIDENT_CHUNKS_PER_STREAM: usize = 5;

#[derive(Debug)]
pub struct WindowedAudioStream {
    path: PathBuf,
    clip_id: String,
    source_start_ticks: i64,
    source_duration_ticks: i64,
    sample_rate: u32,
    channels: u16,
    chunk_frames: usize,
    total_chunks: usize,
    noise_suppression: Option<f32>,
    de_esser: Option<f32>,
    /// Real-time audio callback reads via `try_read()` so it never blocks.
    chunks: RwLock<BTreeMap<usize, Arc<[f32]>>>,
    /// Deduplicates concurrent async decodes of the same chunk index.
    /// Uses a sync Mutex (held only for map insert/remove, never across await)
    /// so an RAII Drop guard can ALWAYS clean up and wake waiters even if an
    /// awaiting future is cancelled by a timeout.
    in_flight: Arc<SyncMutex<HashMap<usize, Arc<Notify>>>>,
}

struct InFlightChunkGuard {
    in_flight: Arc<SyncMutex<HashMap<usize, Arc<Notify>>>>,
    chunk_index: usize,
    notify: Arc<Notify>,
}

impl Drop for InFlightChunkGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.in_flight.lock() {
            map.remove(&self.chunk_index);
        }
        self.notify.notify_waiters();
    }
}

impl WindowedAudioStream {
    pub fn new(
        path: PathBuf,
        clip_id: String,
        source_start_ticks: i64,
        source_duration_ticks: i64,
        sample_rate: u32,
        channels: u16,
    ) -> Self {
        let safe_sr = sample_rate.max(1);
        let safe_dur = source_duration_ticks.max(1);
        let chunk_frames = ((AUDIO_STREAM_CHUNK_TICKS as i128 * safe_sr as i128)
            / TICKS_PER_SECOND as i128)
            .max(1) as usize;
        let total_chunks =
            ((safe_dur + AUDIO_STREAM_CHUNK_TICKS - 1) / AUDIO_STREAM_CHUNK_TICKS).max(1) as usize;
        Self {
            path,
            clip_id,
            source_start_ticks: source_start_ticks.max(0),
            source_duration_ticks: safe_dur,
            sample_rate: safe_sr,
            channels: channels.max(1),
            chunk_frames,
            total_chunks,
            noise_suppression: None,
            de_esser: None,
            chunks: RwLock::new(BTreeMap::new()),
            in_flight: Arc::new(SyncMutex::new(HashMap::new())),
        }
    }

    /// Configures decode-time voice-cleanup DSP for each streamed 8s chunk.
    pub fn with_voice_cleanup(
        mut self,
        noise_suppression: Option<f32>,
        de_esser: Option<f32>,
    ) -> Self {
        self.noise_suppression = noise_suppression;
        self.de_esser = de_esser;
        self
    }

    pub fn clip_id(&self) -> &str {
        &self.clip_id
    }

    pub fn total_chunks(&self) -> usize {
        self.total_chunks
    }

    pub fn chunk_frames(&self) -> usize {
        self.chunk_frames
    }

    pub fn resident_chunk_count(&self) -> usize {
        self.chunks.read().map(|g| g.len()).unwrap_or(0)
    }

    pub fn is_chunk_loaded(&self, chunk_index: usize) -> bool {
        self.chunks
            .read()
            .map(|g| g.contains_key(&chunk_index))
            .unwrap_or(false)
    }

    pub fn chunk_index_for_relative_ticks(&self, relative_ticks: i64, clip_speed: f32) -> usize {
        let clamped_rel = relative_ticks.max(0);
        let source_offset_ticks =
            ((clamped_rel as f64) * (clip_speed.max(0.001) as f64)).floor() as i64;
        let raw_idx = (source_offset_ticks / AUDIO_STREAM_CHUNK_TICKS).max(0) as usize;
        raw_idx.min(self.total_chunks.saturating_sub(1))
    }

    /// Real-time safe sample lookup called from the CPAL audio callback.
    /// Uses `try_read()` so it never blocks the audio thread, and seamlessly
    /// interpolates across chunk boundaries when the next chunk is resident.
    #[inline]
    pub fn sample_at(&self, source_position: f64, source_channel: usize) -> Option<f32> {
        if self.chunk_frames == 0 || self.channels == 0 || source_position < 0.0 {
            return None;
        }
        let source_index = source_position.floor() as usize;
        let source_fraction = (source_position - source_index as f64) as f32;
        let chunk_index = source_index / self.chunk_frames;
        let local_index = source_index % self.chunk_frames;
        let ch_count = usize::from(self.channels);
        let channel = source_channel.min(ch_count - 1);

        let guard = self.chunks.try_read().ok()?;
        let chunk = guard.get(&chunk_index)?;
        let base = local_index.saturating_mul(ch_count);
        let first = chunk.get(base + channel).copied()?;

        let second = if local_index + 1 < self.chunk_frames {
            chunk
                .get(base.saturating_add(ch_count) + channel)
                .copied()
                .unwrap_or(first)
        } else {
            guard
                .get(&(chunk_index + 1))
                .and_then(|next_chunk| next_chunk.get(channel).copied())
                .unwrap_or(first)
        };
        Some(first + (second - first) * source_fraction)
    }

    /// Decode a single 8-second chunk if not already resident, deduplicating
    /// concurrent requests for the same chunk index.
    pub async fn ensure_chunk(&self, chunk_index: usize) -> Result<(), String> {
        if chunk_index >= self.total_chunks {
            return Ok(());
        }
        if self.is_chunk_loaded(chunk_index) {
            return Ok(());
        }

        // Deduplicate concurrent decodes for the same chunk index.
        // The RAII guard guarantees cleanup + waiter wakeup even if this
        // future is cancelled mid-decode (e.g. by a caller timeout).
        let _guard = loop {
            let existing = {
                let mut map = self
                    .in_flight
                    .lock()
                    .map_err(|_| "WindowedAudioStream in_flight lock poisoned".to_string())?;
                if self.is_chunk_loaded(chunk_index) {
                    return Ok(());
                }
                if let Some(existing) = map.get(&chunk_index).cloned() {
                    Some(existing)
                } else {
                    let created = Arc::new(Notify::new());
                    map.insert(chunk_index, Arc::clone(&created));
                    break InFlightChunkGuard {
                        in_flight: Arc::clone(&self.in_flight),
                        chunk_index,
                        notify: created,
                    };
                }
            };
            if let Some(notify) = existing {
                notify.notified().await;
                if self.is_chunk_loaded(chunk_index) {
                    return Ok(());
                }
            }
        };

        let chunk_offset_ticks = (chunk_index as i64).saturating_mul(AUDIO_STREAM_CHUNK_TICKS);
        let remaining_ticks = self
            .source_duration_ticks
            .saturating_sub(chunk_offset_ticks)
            .max(1);
        let chunk_duration_ticks = remaining_ticks.min(AUDIO_STREAM_CHUNK_TICKS);
        let chunk_source_start = self.source_start_ticks.saturating_add(chunk_offset_ticks);

        let config = AudioClipConfig {
            id: format!("{}#chunk-{}", self.clip_id, chunk_index),
            path: self.path.to_string_lossy().to_string(),
            timeline_start_ticks: 0,
            source_start_ticks: chunk_source_start,
            duration_ticks: chunk_duration_ticks,
            gain: 1.0,
            fade_in_ticks: 0,
            fade_out_ticks: 0,
            track_id: None,
        };

        let decode_result =
            decode_audio_clip(&self.path, config, self.sample_rate, self.channels).await;

        match decode_result {
            Ok(decoded) => {
                let samples = if has_voice_cleanup_dsp(self.noise_suppression, self.de_esser) {
                    let mut filtered = decoded.samples.to_vec();
                    apply_voice_cleanup_dsp(
                        &mut filtered,
                        self.sample_rate,
                        self.channels,
                        self.noise_suppression,
                        self.de_esser,
                    );
                    Arc::from(filtered)
                } else {
                    decoded.samples
                };
                self.insert_chunk_and_evict(chunk_index, samples);
                Ok(())
            }
            Err(error) => {
                // Cache an empty sentinel for permanent non-retryable outcomes
                // (no audio stream, EOF, or decode failure) so repeated seeks
                // or prefetch ticks never hammer FFmpeg in a loop on the same
                // unplayable chunk.
                self.insert_chunk_and_evict(chunk_index, Arc::from(Vec::<f32>::new()));
                Err(error)
            }
        }
    }

    /// Ensure the chunk covering `relative_ticks` is resident (awaited), and
    /// optionally kick off background prefetch of the next chunk(s).
    pub async fn ensure_window_at(
        self: &Arc<Self>,
        relative_ticks: i64,
        clip_speed: f32,
        prefetch_ahead: usize,
    ) -> Result<(), String> {
        let current_chunk = self.chunk_index_for_relative_ticks(relative_ticks, clip_speed);
        self.ensure_chunk(current_chunk).await?;

        if prefetch_ahead > 0 {
            let upcoming: Vec<usize> = (1..=prefetch_ahead)
                .map(|offset| current_chunk + offset)
                .filter(|&next_idx| next_idx < self.total_chunks && !self.is_chunk_loaded(next_idx))
                .collect();
            if !upcoming.is_empty() {
                let stream = Arc::clone(self);
                // Decode upcoming 8s chunks sequentially in one background task
                // so parallel FFmpeg seeks never contend on the same media file
                // or starve interactive preview frame rendering.
                tauri::async_runtime::spawn(async move {
                    for next_idx in upcoming {
                        if !stream.is_chunk_loaded(next_idx) {
                            let _ = stream.ensure_chunk(next_idx).await;
                        }
                    }
                });
            }
        }
        Ok(())
    }

    pub(crate) fn insert_chunk_and_evict(&self, chunk_index: usize, samples: Arc<[f32]>) {
        if let Ok(mut guard) = self.chunks.write() {
            guard.insert(chunk_index, samples);
            while guard.len() > MAX_RESIDENT_CHUNKS_PER_STREAM {
                let farthest_key = guard
                    .keys()
                    .copied()
                    .max_by_key(|&k| k.abs_diff(chunk_index));
                if let Some(evict_key) = farthest_key {
                    if evict_key == chunk_index {
                        break;
                    }
                    guard.remove(&evict_key);
                } else {
                    break;
                }
            }
        }
    }
}

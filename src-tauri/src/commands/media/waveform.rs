use serde::{Deserialize, Serialize};
use std::io::Read;
use std::process::Stdio;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Waveform bucket containing both peak and RMS amplitude data.
/// Professional NLE approach: peak shows transients, RMS shows perceived loudness.
#[derive(Serialize, Deserialize, Debug, Clone, Copy)]
pub struct WaveformBucket {
    /// Peak amplitude (absolute max sample in bucket) - range [0.0, 1.0]
    pub peak: f32,
    /// RMS amplitude (root mean square energy) - range [0.0, 1.0]
    pub rms: f32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WaveformStreamChunk {
    pub stream_id: String,
    pub total_buckets: usize,
    pub start_bucket: usize,
    pub buckets: Vec<WaveformBucket>,
    pub is_final: bool,
}

const WAVEFORM_SAMPLE_RATE: usize = 16_000;
const WAVEFORM_STREAM_EVENT: &str = "clypra://waveform-chunk";

/// Extract professional waveform data from audio file.
/// Computes both peak and RMS values for each pixel bucket.
/// When `duration` and `stream_id` are provided, streams FFmpeg's stdout pipe
/// in O(1) memory and emits progressive `clypra://waveform-chunk` events so the
/// timeline renders available bars live as they decode instead of waiting for
/// the entire file to finish.
#[tauri::command]
pub async fn extract_waveform_data(
    app: AppHandle,
    path: String,
    num_buckets: usize,
    start_time: Option<f64>,
    duration: Option<f64>,
    stream_id: Option<String>,
) -> Result<Vec<WaveformBucket>, String> {
    let emitter = stream_id.map(|sid| (app, sid));
    extract_waveform_data_core(path, num_buckets, start_time, duration, emitter).await
}

pub async fn extract_waveform_data_core(
    path: String,
    num_buckets: usize,
    start_time: Option<f64>,
    duration: Option<f64>,
    emitter: Option<(AppHandle, String)>,
) -> Result<Vec<WaveformBucket>, String> {
    if num_buckets == 0 {
        return Ok(Vec::new());
    }

    tokio::task::spawn_blocking(move || {
        let mut cmd = crate::commands::binary_resolver::create_std_command("ffmpeg");
        if let Some(start) = start_time.filter(|v| v.is_finite() && *v > 0.0) {
            cmd.arg("-ss").arg(format!("{:.3}", start));
        }
        cmd.arg("-i").arg(&path);
        let known_duration = duration.filter(|v| v.is_finite() && *v > 0.0);
        if let Some(len) = known_duration {
            cmd.arg("-t").arg(format!("{:.3}", len));
        }
        cmd.args([
            "-vn",
            "-sn",
            "-dn",
            "-f",
            "f32le", // 32-bit float PCM
            "-ac",
            "1", // Mono (mix to single channel)
            "-ar",
            "16000", // 16kHz sample rate (sufficient for visualization)
            "-",     // Output to stdout
        ]);

        // Progressive O(1)-memory streaming path when duration is known.
        if let Some(duration_secs) = known_duration {
            let expected_total_samples = ((duration_secs * WAVEFORM_SAMPLE_RATE as f64).round()
                as usize)
                .max(num_buckets);
            let mut child = cmd
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Failed to spawn ffmpeg: {}", e))?;
            let mut stdout = child
                .stdout
                .take()
                .ok_or_else(|| "Failed to capture ffmpeg stdout".to_string())?;

            let mut buckets = vec![
                WaveformBucket {
                    peak: 0.0,
                    rms: 0.0,
                };
                num_buckets
            ];
            let mut cur_bucket = 0usize;
            let mut cur_peak = 0.0f32;
            let mut cur_sum_sq = 0.0f32;
            let mut cur_count = 0usize;
            let mut sample_idx = 0usize;
            let mut next_bucket_end = (expected_total_samples / num_buckets).max(1);

            let mut emitted_up_to = 0usize;
            let mut last_emit = Instant::now();
            let emit_batch_size = (num_buckets / 32).clamp(16, 64);

            let mut read_buf = vec![0u8; 65_536];
            let mut carry = [0u8; 4];
            let mut carry_len = 0usize;

            loop {
                let n = stdout
                    .read(&mut read_buf)
                    .map_err(|e| format!("Failed reading ffmpeg waveform stream: {}", e))?;
                if n == 0 {
                    break;
                }

                let mut offset = 0usize;
                if carry_len > 0 {
                    let need = 4 - carry_len;
                    let take = need.min(n);
                    carry[carry_len..carry_len + take].copy_from_slice(&read_buf[..take]);
                    carry_len += take;
                    offset += take;
                    if carry_len == 4 {
                        let s = f32::from_le_bytes(carry);
                        if s.is_finite() {
                            let abs_s = s.abs();
                            if abs_s > cur_peak {
                                cur_peak = abs_s;
                            }
                            cur_sum_sq += s * s;
                        }
                        cur_count += 1;
                        sample_idx += 1;
                        carry_len = 0;
                        while cur_bucket < num_buckets && sample_idx >= next_bucket_end {
                            let rms = if cur_count > 0 {
                                (cur_sum_sq / cur_count as f32).sqrt()
                            } else {
                                0.0
                            };
                            buckets[cur_bucket] = WaveformBucket {
                                peak: cur_peak.min(1.0),
                                rms: rms.min(1.0),
                            };
                            cur_bucket += 1;
                            cur_peak = 0.0;
                            cur_sum_sq = 0.0;
                            cur_count = 0;
                            next_bucket_end = (((cur_bucket + 1) as u128
                                * expected_total_samples as u128)
                                / num_buckets as u128)
                                as usize;
                        }
                    }
                }

                let aligned_end = offset + ((n - offset) / 4) * 4;
                let (sample_chunks, _) = read_buf[offset..aligned_end].as_chunks::<4>();
                for chunk in sample_chunks {
                    let s = f32::from_le_bytes(*chunk);
                    if s.is_finite() {
                        let abs_s = s.abs();
                        if abs_s > cur_peak {
                            cur_peak = abs_s;
                        }
                        cur_sum_sq += s * s;
                    }
                    cur_count += 1;
                    sample_idx += 1;
                    while cur_bucket < num_buckets && sample_idx >= next_bucket_end {
                        let rms = if cur_count > 0 {
                            (cur_sum_sq / cur_count as f32).sqrt()
                        } else {
                            0.0
                        };
                        buckets[cur_bucket] = WaveformBucket {
                            peak: cur_peak.min(1.0),
                            rms: rms.min(1.0),
                        };
                        cur_bucket += 1;
                        cur_peak = 0.0;
                        cur_sum_sq = 0.0;
                        cur_count = 0;
                        next_bucket_end = (((cur_bucket + 1) as u128
                            * expected_total_samples as u128)
                            / num_buckets as u128)
                            as usize;
                    }
                }

                let rem = n - aligned_end;
                if rem > 0 {
                    carry[..rem].copy_from_slice(&read_buf[aligned_end..n]);
                    carry_len = rem;
                }

                if let Some((ref app, ref sid)) = emitter {
                    let completed = cur_bucket.min(num_buckets);
                    let newly_ready = completed.saturating_sub(emitted_up_to);
                    if newly_ready >= emit_batch_size
                        || (newly_ready > 0 && last_emit.elapsed() >= Duration::from_millis(90))
                    {
                        let _ = app.emit(
                            WAVEFORM_STREAM_EVENT,
                            WaveformStreamChunk {
                                stream_id: sid.clone(),
                                total_buckets: num_buckets,
                                start_bucket: emitted_up_to,
                                buckets: buckets[emitted_up_to..completed].to_vec(),
                                is_final: false,
                            },
                        );
                        emitted_up_to = completed;
                        last_emit = Instant::now();
                    }
                }
            }

            // Flush any final partial bucket
            if cur_bucket < num_buckets && cur_count > 0 {
                let rms = (cur_sum_sq / cur_count as f32).sqrt();
                buckets[cur_bucket] = WaveformBucket {
                    peak: cur_peak.min(1.0),
                    rms: rms.min(1.0),
                };
                cur_bucket += 1;
            }

            let status = child
                .wait()
                .map_err(|e| format!("Failed waiting for ffmpeg: {}", e))?;
            if !status.success() && sample_idx == 0 {
                return Err("FFmpeg audio decoding failed".to_string());
            }
            if sample_idx == 0 {
                return Err("No audio samples extracted".to_string());
            }

            if let Some((ref app, ref sid)) = emitter {
                let completed = cur_bucket.min(num_buckets);
                let slice = if completed > emitted_up_to {
                    buckets[emitted_up_to..completed].to_vec()
                } else {
                    Vec::new()
                };
                let _ = app.emit(
                    WAVEFORM_STREAM_EVENT,
                    WaveformStreamChunk {
                        stream_id: sid.clone(),
                        total_buckets: num_buckets,
                        start_bucket: emitted_up_to,
                        buckets: slice,
                        is_final: true,
                    },
                );
            }

            return Ok(buckets);
        }

        // Fallback when duration is unknown ahead of time.
        let output = cmd
            .output()
            .map_err(|e| format!("Failed to run ffmpeg: {}", e))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("FFmpeg audio decoding failed: {}", stderr));
        }

        let samples: &[f32] = bytemuck::cast_slice(&output.stdout);
        if samples.is_empty() {
            return Err("No audio samples extracted".to_string());
        }

        Ok(compute_waveform_buckets(samples, num_buckets))
    })
    .await
    .map_err(|e| format!("Waveform extraction task failed: {}", e))?
}

/// Compute peak and RMS amplitudes for each pixel bucket using parallel chunk processing.
/// Professional audio analysis: peak captures transients, RMS captures energy.
fn compute_waveform_buckets(samples: &[f32], num_buckets: usize) -> Vec<WaveformBucket> {
    use rayon::prelude::*;

    if samples.is_empty() || num_buckets == 0 {
        return vec![
            WaveformBucket {
                peak: 0.0,
                rms: 0.0
            };
            num_buckets
        ];
    }

    let total_samples = samples.len();

    (0..num_buckets)
        .into_par_iter()
        .map(|i| {
            let start = (i * total_samples) / num_buckets;
            let end = (((i + 1) * total_samples) / num_buckets).min(total_samples);
            let bucket = if start < end {
                &samples[start..end]
            } else {
                &[]
            };

            let mut peak = 0.0f32;
            let mut sum_squares = 0.0f32;
            for &s in bucket {
                let abs_s = s.abs();
                if abs_s > peak {
                    peak = abs_s;
                }
                sum_squares += s * s;
            }
            let rms = if !bucket.is_empty() {
                (sum_squares / bucket.len() as f32).sqrt()
            } else {
                0.0
            };

            WaveformBucket { peak, rms }
        })
        .collect()
}

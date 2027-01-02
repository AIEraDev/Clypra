//! Mobile audio PCM decoder ported from desktop
//! `src-tauri/src/audio/decoder/ffmpeg_backend.rs`.
//!
//! Outputs packed interleaved `f32` PCM (`[-1.0, 1.0]`, NaN/Inf sanitized) with
//! exact `AV_TIME_BASE` seeking, preroll sample trimming, and `swr` flush drain.

#[cfg(feature = "ffmpeg")]
use clypra_engine_api::{EngineError, EngineErrorCode};

pub const TICKS_PER_SECOND: i64 = 1_000_000;
/// Mobile safety budget per decoded clip/window (64 MiB ≈ ~5.5 min stereo 48 kHz f32).
pub const MAX_MOBILE_AUDIO_BYTES: usize = 64 * 1024 * 1024;

/// Exact port of desktop `samples_to_skip_before_source_start`
/// (`src-tauri/src/audio/decoder/ffmpeg_backend.rs:285–301`).
pub fn samples_to_skip_before_source_start(
    frame_start_ticks: i64,
    source_start_ticks: i64,
    frame_samples_per_channel: usize,
    target_sample_rate: u32,
) -> usize {
    if frame_start_ticks >= source_start_ticks
        || frame_samples_per_channel == 0
        || target_sample_rate == 0
    {
        return 0;
    }
    let delta_ticks = (source_start_ticks - frame_start_ticks) as i128;
    let numerator = delta_ticks.saturating_mul(i128::from(target_sample_rate));
    let samples = (numerator + i128::from(TICKS_PER_SECOND) - 1) / i128::from(TICKS_PER_SECOND);
    samples.min(frame_samples_per_channel as i128) as usize
}

/// Sanitize one `f32` sample (NaN/Inf -> 0.0, clamped to `[-1.0, 1.0]`).
#[inline]
pub fn sanitize_pcm_sample(raw: f32) -> f32 {
    if raw.is_finite() {
        raw.clamp(-1.0, 1.0)
    } else {
        0.0
    }
}

/// Decode an audio window from `path` into packed interleaved `f32` PCM.
/// Returns `Ok(Vec::new())` if the file contains no audio stream (silent video).
#[cfg(feature = "ffmpeg")]
pub fn decode_audio_pcm_f32(
    path: &str,
    source_start_secs: f64,
    duration_secs: f64,
    target_sample_rate: u32,
    target_channels: u16,
) -> Result<Vec<f32>, EngineError> {
    use ffmpeg_next as ffmpeg;
    use ffmpeg_next::util::mathematics::{rescale, Rescale};

    let started = web_time::Instant::now();
    let sample_rate = target_sample_rate.clamp(8_000, 96_000);
    let channels = target_channels.clamp(1, 2);

    let mut ictx = ffmpeg::format::input(path).map_err(|e| {
        EngineError::new(
            EngineErrorCode::MediaOpenFailed,
            format!("Failed to open audio input: {e}"),
        )
    })?;

    let Some(stream) = ictx.streams().best(ffmpeg::media::Type::Audio) else {
        crate::devlog::log_json("audio", "info", "audio_stream_absent", "{}");
        return Ok(Vec::new());
    };

    let stream_index = stream.index();
    let time_base = stream.time_base();

    let ctx_decoder =
        ffmpeg::codec::context::Context::from_parameters(stream.parameters()).map_err(|e| {
            EngineError::new(
                EngineErrorCode::DecodeFailed,
                format!("Failed to create audio codec context: {e}"),
            )
        })?;
    let mut decoder = ctx_decoder.decoder().audio().map_err(|e| {
        EngineError::new(
            EngineErrorCode::DecodeFailed,
            format!("Failed to open audio decoder: {e}"),
        )
    })?;

    let input_layout = if decoder.channel_layout().is_empty() {
        ffmpeg::channel_layout::ChannelLayout::default(decoder.channels() as i32)
    } else {
        decoder.channel_layout()
    };
    let target_layout = match channels {
        1 => ffmpeg::channel_layout::ChannelLayout::MONO,
        _ => ffmpeg::channel_layout::ChannelLayout::STEREO,
    };

    let mut resampler = ffmpeg::software::resampling::Context::get(
        decoder.format(),
        input_layout,
        decoder.rate(),
        ffmpeg::format::Sample::F32(ffmpeg::format::sample::Type::Packed),
        target_layout,
        sample_rate,
    )
    .map_err(|e| {
        EngineError::new(
            EngineErrorCode::DecodeFailed,
            format!("Failed to create audio resampler: {e}"),
        )
    })?;

    let source_start_ticks = (source_start_secs.max(0.0) * TICKS_PER_SECOND as f64).round() as i64;
    if source_start_ticks > 0 {
        let seek_ts = source_start_ticks.rescale((1, 1_000_000), rescale::TIME_BASE);
        let _ = ictx.seek(seek_ts, ..seek_ts);
        decoder.flush();
    }

    let duration_ticks = if duration_secs > 0.0 {
        (duration_secs * TICKS_PER_SECOND as f64).round() as i64
    } else {
        0
    };
    let target_len = if duration_ticks > 0 {
        Some(
            ((duration_ticks as f64 * sample_rate as f64 / TICKS_PER_SECOND as f64).ceil() as usize)
                .saturating_mul(usize::from(channels))
                .min(MAX_MOBILE_AUDIO_BYTES / std::mem::size_of::<f32>()),
        )
    } else {
        None
    };

    let mut all_samples: Vec<f32> = Vec::with_capacity(target_len.unwrap_or(sample_rate as usize * usize::from(channels)).min(2 * 1024 * 1024));
    let mut decoded_frame = ffmpeg::frame::Audio::empty();
    let mut resampled_frame = ffmpeg::frame::Audio::empty();
    let mut next_frame_start_ticks: Option<i64> = None;
    let mut first_pts_us: Option<i64> = None;
    let mut first_kept_pts_us: Option<i64> = None;
    let mut preroll_skipped_samples: usize = 0;
    let input_rate = i64::from(decoder.rate().max(1));

    let append_frame = |frame: &ffmpeg::frame::Audio,
                        skip_per_ch: usize,
                        out: &mut Vec<f32>|
     -> Result<(), EngineError> {
        let frames = frame.samples();
        if frames == 0 {
            return Ok(());
        }
        let skip = skip_per_ch.min(frames);
        let keep = frames.saturating_sub(skip);
        if keep == 0 {
            return Ok(());
        }
        let ch_usize = usize::from(channels);
        let skip_bytes = skip * ch_usize * 4;
        let keep_bytes = keep * ch_usize * 4;
        let raw = frame.data(0);
        let after = raw.get(skip_bytes..).unwrap_or_default();
        let bounded = &after[..after.len().min(keep_bytes)];
        for chunk in bounded.chunks_exact(4) {
            if out.len() * 4 >= MAX_MOBILE_AUDIO_BYTES {
                return Err(EngineError::new(
                    EngineErrorCode::DecodeFailed,
                    "Decoded mobile audio exceeded 64 MiB cap",
                ));
            }
            let val = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            out.push(sanitize_pcm_sample(val));
        }
        Ok(())
    };

    for (stream, packet) in ictx.packets() {
        if stream.index() != stream_index {
            continue;
        }
        if decoder.send_packet(&packet).is_ok() {
            while decoder.receive_frame(&mut decoded_frame).is_ok() {
                let frame_start = decoded_frame
                    .timestamp()
                    .map(|ts| ts.rescale(time_base, (1, 1_000_000)))
                    .or(next_frame_start_ticks);
                if first_pts_us.is_none() {
                    first_pts_us = frame_start;
                }
                // When seeking into a trimmed clip, never blindly append packets with
                // unknown timestamp before we have synced onto a real PTS.
                if source_start_ticks > 0 && frame_start.is_none() {
                    continue;
                }
                let in_samples = decoded_frame.samples() as i64;
                let frame_dur_ticks = in_samples.saturating_mul(TICKS_PER_SECOND) / input_rate;
                if let Some(fs) = frame_start {
                    next_frame_start_ticks = Some(fs.saturating_add(frame_dur_ticks));
                    // CRITICAL: Drop whole preroll frames BEFORE calling resampler.run()!
                    // Feeding 44.1 kHz preroll frames into a 48 kHz swr context leaves
                    // ~91 samples/frame trapped in swr's internal FIFO buffer, which then
                    // spills stale preroll audio into the start of the trimmed clip.
                    if source_start_ticks > 0 && fs.saturating_add(frame_dur_ticks) <= source_start_ticks {
                        preroll_skipped_samples = preroll_skipped_samples.saturating_add(
                            samples_to_skip_before_source_start(
                                fs,
                                source_start_ticks,
                                ((in_samples * i64::from(sample_rate) + input_rate - 1) / input_rate) as usize,
                                sample_rate,
                            ),
                        );
                        continue;
                    }
                }
                if first_kept_pts_us.is_none() {
                    first_kept_pts_us = frame_start;
                }
                if resampler.run(&decoded_frame, &mut resampled_frame).is_ok() {
                    let skip = frame_start
                        .map(|fs| {
                            samples_to_skip_before_source_start(
                                fs,
                                source_start_ticks,
                                resampled_frame.samples(),
                                sample_rate,
                            )
                        })
                        .unwrap_or(0);
                    preroll_skipped_samples = preroll_skipped_samples.saturating_add(skip);
                    append_frame(&resampled_frame, skip, &mut all_samples)?;
                }
            }
        }
        if let Some(limit) = target_len {
            if all_samples.len() >= limit {
                all_samples.truncate(limit);
                break;
            }
        }
    }

    // Drain decoder & swr delay matching desktop
    if target_len.map_or(true, |limit| all_samples.len() < limit) {
        if decoder.send_eof().is_ok() {
            while decoder.receive_frame(&mut decoded_frame).is_ok() {
                if resampler.run(&decoded_frame, &mut resampled_frame).is_ok() {
                    let frame_start = decoded_frame
                        .timestamp()
                        .map(|ts| ts.rescale(time_base, (1, 1_000_000)))
                        .or(next_frame_start_ticks);
                    let skip = frame_start
                        .map(|fs| {
                            samples_to_skip_before_source_start(
                                fs,
                                source_start_ticks,
                                resampled_frame.samples(),
                                sample_rate,
                            )
                        })
                        .unwrap_or(0);
                    append_frame(&resampled_frame, skip, &mut all_samples)?;
                }
            }
        }
        let mut flushed = ffmpeg::frame::Audio::empty();
        let mut flush_iters = 0usize;
        loop {
            flush_iters += 1;
            if flush_iters > 64 {
                break;
            }
            let pending = resampler.delay().map(|d| d.output as usize).unwrap_or(0);
            if pending == 0 {
                break;
            }
            unsafe {
                flushed.alloc(
                    resampler.output().format,
                    pending.max(1024),
                    resampler.output().channel_layout,
                );
            }
            match resampler.flush(&mut flushed) {
                Ok(more) => {
                    if flushed.samples() == 0 {
                        break;
                    }
                    append_frame(&flushed, 0, &mut all_samples)?;
                    if more.is_none() {
                        break;
                    }
                    flushed = ffmpeg::frame::Audio::empty();
                }
                Err(_) => break,
            }
        }
        if let Some(limit) = target_len {
            if all_samples.len() > limit {
                all_samples.truncate(limit);
            }
        }
    }

    let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
    crate::devlog::log_json(
        "audio",
        "info",
        "audio_decoded",
        &format!(
            "{{\"sr\":{sample_rate},\"in_sr\":{input_rate},\"ch\":{channels},\"samples\":{},\"start_s\":{source_start_secs:.2},\"target_us\":{source_start_ticks},\"first_pts_us\":{},\"first_kept_pts_us\":{},\"preroll_skip\":{preroll_skipped_samples},\"dur_s\":{duration_secs:.2},\"ms\":{elapsed_ms:.1}}}",
            all_samples.len(),
            first_pts_us.unwrap_or(-1),
            first_kept_pts_us.unwrap_or(-1)
        ),
    );
    Ok(all_samples)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preroll_skip_matches_desktop_rounding() {
        // Frame starts 10ms before requested start at 48 kHz -> skip exactly 480 samples
        assert_eq!(samples_to_skip_before_source_start(0, 10_000, 1024, 48_000), 480);
        // Frame starts at or after requested start -> skip 0
        assert_eq!(samples_to_skip_before_source_start(10_000, 10_000, 1024, 48_000), 0);
        assert_eq!(samples_to_skip_before_source_start(12_000, 10_000, 1024, 48_000), 0);
        // Huge preroll clamps cleanly to frame length
        assert_eq!(samples_to_skip_before_source_start(0, 500_000, 1024, 48_000), 1024);
    }

    #[test]
    fn sanitize_pcm_clamps_and_rejects_non_finite() {
        assert_eq!(sanitize_pcm_sample(f32::NAN), 0.0);
        assert_eq!(sanitize_pcm_sample(f32::INFINITY), 0.0);
        assert_eq!(sanitize_pcm_sample(f32::NEG_INFINITY), 0.0);
        assert_eq!(sanitize_pcm_sample(2.5), 1.0);
        assert_eq!(sanitize_pcm_sample(-1.8), -1.0);
        assert_eq!(sanitize_pcm_sample(0.42), 0.42);
    }
}

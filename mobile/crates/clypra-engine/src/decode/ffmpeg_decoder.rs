use super::demuxer::configure_stream_discard;
use super::geometry::{
    av_display_rotation_get, rotate_rgba, snap_display_rotation, DisplayGeometry,
};
use super::seek_planner::{decide_decoder_action, DecoderSeekAction};
use clypra_engine_api::{EngineConfig, EngineError, EngineErrorCode, Pts};
use ffmpeg_next as ffmpeg;
use std::sync::OnceLock;

static FFMPEG_INIT: OnceLock<Result<(), String>> = OnceLock::new();

fn ensure_ffmpeg_initialized(log_level: Option<&str>) -> Result<(), EngineError> {
    let init_res = FFMPEG_INIT.get_or_init(|| ffmpeg::init().map_err(|e| e.to_string()));
    if let Err(err) = init_res {
        return Err(EngineError::new(
            EngineErrorCode::DecodeFailed,
            format!("FFmpeg initialization failed: {err}"),
        ));
    }
    let level = match log_level.map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("debug") => ffmpeg::util::log::Level::Debug,
        Some("info") => ffmpeg::util::log::Level::Info,
        Some("warning") | Some("warn") => ffmpeg::util::log::Level::Warning,
        _ => ffmpeg::util::log::Level::Error,
    };
    ffmpeg::util::log::set_level(level);
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn is_hwaccel_format(format: ffmpeg::ffi::AVPixelFormat) -> bool {
    unsafe {
        let desc = ffmpeg::ffi::av_pix_fmt_desc_get(format);
        if desc.is_null() {
            return false;
        }
        ((*desc).flags & ffmpeg::ffi::AV_PIX_FMT_FLAG_HWACCEL as u64) != 0
    }
}

/// Ported verbatim from desktop `src-tauri/src/filmstrip_engine/decoder/mod.rs:1243–1273`.
/// FFmpeg's `get_format` callback must always return one of the offered formats.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn select_decoder_pixel_format(
    offered: &[ffmpeg::ffi::AVPixelFormat],
    preferred_hardware_format: Option<ffmpeg::ffi::AVPixelFormat>,
) -> ffmpeg::ffi::AVPixelFormat {
    if let Some(preferred) = preferred_hardware_format {
        if offered.contains(&preferred) {
            return preferred;
        }
    }
    offered
        .iter()
        .copied()
        .find(|f| *f != ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE && !is_hwaccel_format(*f))
        .or_else(|| {
            offered
                .iter()
                .copied()
                .find(|f| *f != ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE)
        })
        .unwrap_or(ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE)
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
unsafe extern "C" fn get_hw_format(
    _ctx: *mut ffmpeg::ffi::AVCodecContext,
    pix_fmts: *const ffmpeg::ffi::AVPixelFormat,
) -> ffmpeg::ffi::AVPixelFormat {
    if pix_fmts.is_null() {
        return ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE;
    }
    let mut offered = Vec::new();
    let mut current = pix_fmts;
    while *current != ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE {
        offered.push(*current);
        current = current.add(1);
    }
    let chosen = select_decoder_pixel_format(
        &offered,
        Some(ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_VIDEOTOOLBOX),
    );
    crate::devlog::log_json(
        "decode",
        "info",
        "hw_get_format",
        &format!("{{\"offered\":{},\"chosen\":\"{chosen:?}\"}}", offered.len()),
    );
    chosen
}

pub enum DecodedVideoFrame {
    CpuRgba {
        width: u32,
        height: u32,
        rgba: Vec<u8>,
        pts: Pts,
    },
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    MetalShared {
        frame: crate::compositor::metal_import::MetalSharedFrame,
        pts: Pts,
    },
}

/// Instance-owned FFmpeg video decoder with clean VideoToolbox zero-copy on Apple
/// and deterministic CPU RGBA fallback across desktop and mobile.
pub struct PortableVideoDecoder {
    input_ctx: ffmpeg::format::context::Input,
    decoder: ffmpeg::decoder::Video,
    stream_index: usize,
    time_base: ffmpeg::Rational,
    geometry: DisplayGeometry,
    scaler: Option<ffmpeg::software::scaling::Context>,
    last_pts_micros: i64,
    using_videotoolbox: bool,
}

impl PortableVideoDecoder {
    pub fn open(path: &str, config: &EngineConfig, prefer_hardware: bool) -> Result<Self, EngineError> {
        ensure_ffmpeg_initialized(config.ffmpeg_log_level.as_deref())?;

        let mut input_ctx = ffmpeg::format::input(path).map_err(|e| {
            EngineError::new(
                EngineErrorCode::MediaOpenFailed,
                format!("Failed to open {path}: {e}"),
            )
        })?;

        let stream = input_ctx
            .streams()
            .best(ffmpeg::media::Type::Video)
            .ok_or_else(|| {
                EngineError::new(EngineErrorCode::MediaOpenFailed, "No video stream found")
            })?;
        let stream_index = stream.index();
        let time_base = stream.time_base();
        let parameters = stream.parameters();

        // Ported from desktop src-tauri/src/filmstrip_engine/decoder/mod.rs:
        // read legacy stream `rotate` tag first, then fall back to
        // AV_PKT_DATA_DISPLAYMATRIX coded side data (used by Samsung/Pixel/iPhone MP4s).
        let rotation = {
            let mut rot = 0i32;

            for (key, value) in stream.metadata().iter() {
                if key.eq_ignore_ascii_case("rotate") {
                    rot = value.parse::<i32>().unwrap_or(0);
                    break;
                }
            }

            if rot == 0 {
                unsafe {
                    let stream_ptr = stream.as_ptr();
                    let codecpar = (*stream_ptr).codecpar;
                    if !codecpar.is_null() {
                        let nb_sd = (*codecpar).nb_coded_side_data as usize;
                        let sd_arr = (*codecpar).coded_side_data;
                        if !sd_arr.is_null() {
                            for i in 0..nb_sd {
                                let sd = &*sd_arr.add(i);
                                if sd.type_
                                    == ffmpeg::ffi::AVPacketSideDataType::AV_PKT_DATA_DISPLAYMATRIX
                                    && !sd.data.is_null()
                                    && sd.size >= 9 * std::mem::size_of::<i32>()
                                {
                                    let matrix = std::slice::from_raw_parts(sd.data as *const i32, 9);
                                    rot = -(av_display_rotation_get(matrix) as i32);
                                    break;
                                }
                            }
                        }
                    }
                }
            }

            snap_display_rotation(rot)
        };

        let (sar_num, sar_den) = unsafe {
            let par = *parameters.as_ptr();
            if par.sample_aspect_ratio.den > 0 && par.sample_aspect_ratio.num > 0 {
                (par.sample_aspect_ratio.num, par.sample_aspect_ratio.den)
            } else {
                (1, 1)
            }
        };

        #[allow(unused_mut)]
        let mut ctx = ffmpeg::codec::context::Context::from_parameters(parameters).map_err(|e| {
            EngineError::new(
                EngineErrorCode::DecodeFailed,
                format!("Failed to build codec context: {e}"),
            )
        })?;

        #[allow(unused_mut)]
        let mut using_videotoolbox = false;
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if prefer_hardware && !config.disable_metal_zero_copy {
            unsafe {
                let mut hw_ctx = std::ptr::null_mut();
                let ret = ffmpeg::ffi::av_hwdevice_ctx_create(
                    &mut hw_ctx,
                    ffmpeg::ffi::AVHWDeviceType::AV_HWDEVICE_TYPE_VIDEOTOOLBOX,
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    0,
                );
                if ret >= 0 && !hw_ctx.is_null() {
                    (*ctx.as_mut_ptr()).hw_device_ctx = ffmpeg::ffi::av_buffer_ref(hw_ctx);
                    ffmpeg::ffi::av_buffer_unref(&mut hw_ctx);
                    (*ctx.as_mut_ptr()).get_format = Some(get_hw_format);
                    using_videotoolbox = true;
                }
                crate::devlog::log_json(
                    "decode",
                    "info",
                    "videotoolbox_init",
                    &format!("{{\"ok\":{using_videotoolbox},\"ret\":{ret}}}"),
                );
            }
        }
        let _ = prefer_hardware;

        configure_stream_discard(&mut input_ctx, stream_index);

        // Enable multi-threaded frame+slice decoding on CPU paths (default is often 1 thread,
        // starving 4K MP4 playback on 8-core mobile SoCs like Snapdragon 888 / Apple Silicon).
        let thread_count: i32 = if using_videotoolbox {
            0
        } else {
            let cores = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(4);
            cores.clamp(2, 6) as i32
        };
        if !using_videotoolbox {
            unsafe {
                let raw = ctx.as_mut_ptr();
                (*raw).thread_count = thread_count;
                (*raw).thread_type = ffmpeg::ffi::FF_THREAD_FRAME | ffmpeg::ffi::FF_THREAD_SLICE;
            }
        }

        let decoder = ctx.decoder().video().map_err(|e| {
            EngineError::new(
                EngineErrorCode::DecodeFailed,
                format!("Failed to open video decoder: {e}"),
            )
        })?;

        let geometry = DisplayGeometry::from_encoded(
            decoder.width(),
            decoder.height(),
            (sar_num, sar_den),
            rotation,
        );

        crate::devlog::log_json(
            "decode",
            "info",
            "decoder_opened",
            &format!(
                "{{\"w\":{},\"h\":{},\"rot\":{},\"threads\":{},\"vt\":{}}}",
                decoder.width(),
                decoder.height(),
                rotation,
                thread_count,
                using_videotoolbox
            ),
        );

        Ok(Self {
            input_ctx,
            decoder,
            stream_index,
            time_base,
            geometry,
            scaler: None,
            last_pts_micros: -1,
            using_videotoolbox,
        })
    }

    pub fn geometry(&self) -> DisplayGeometry {
        self.geometry
    }

    pub fn using_videotoolbox(&self) -> bool {
        self.using_videotoolbox
    }

    pub fn last_pts_micros(&self) -> i64 {
        self.last_pts_micros
    }

    pub fn should_reuse_current(&self, target_micros: i64, frame_duration_micros: i64) -> bool {
        if self.last_pts_micros < 0 || target_micros < 0 {
            return false;
        }
        let action = decide_decoder_action(
            true,
            self.last_pts_micros,
            target_micros,
            frame_duration_micros / 2,
            500_000,
            frame_duration_micros,
            false,
        );
        matches!(action, DecoderSeekAction::ReuseCurrent)
    }

    pub fn decode_at_micros(&mut self, target_micros: i64) -> Result<DecodedVideoFrame, EngineError> {
        let action = decide_decoder_action(
            true,
            self.last_pts_micros,
            target_micros,
            16_667,
            250_000,
            50_000,
            false,
        );
        let did_seek = (matches!(action, DecoderSeekAction::Seek) && target_micros >= 0)
            || (target_micros <= 0 && self.last_pts_micros > 33_333);
        if did_seek {
            let seek_us = target_micros.max(0);
            let ts = (seek_us as i128 * ffmpeg::ffi::AV_TIME_BASE as i128 / 1_000_000) as i64;
            let _ = self.input_ctx.seek(ts, ..ts);
            self.decoder.flush();
            crate::devlog::log_json(
                "decode",
                "info",
                "decoder_seek",
                &format!(
                    "{{\"target_us\":{target_micros},\"last_us\":{},\"action\":\"{action:?}\"}}",
                    self.last_pts_micros
                ),
            );
        }

        let mut decoded = ffmpeg::util::frame::Video::empty();
        for (stream, packet) in self.input_ctx.packets() {
            if stream.index() != self.stream_index {
                continue;
            }
            if self.decoder.send_packet(&packet).is_err() {
                continue;
            }
            while self.decoder.receive_frame(&mut decoded).is_ok() {
                let pts_micros = decoded
                    .pts()
                    .map(|p| {
                        let num = self.time_base.numerator() as i128;
                        let den = self.time_base.denominator().max(1) as i128;
                        ((p as i128 * num * 1_000_000) / den) as i64
                    })
                    .unwrap_or(target_micros);
                if pts_micros >= target_micros.saturating_sub(16_667) || target_micros <= 0 {
                    self.last_pts_micros = pts_micros;
                    return self.extract_frame(&decoded, Pts::from_micros(pts_micros));
                }
            }
        }

        // Flush tail frame if target lies near EOF
        let _ = self.decoder.send_eof();
        if self.decoder.receive_frame(&mut decoded).is_ok() {
            let pts_micros = self.last_pts_micros.max(0);
            return self.extract_frame(&decoded, Pts::from_micros(pts_micros));
        }

        Err(EngineError::new(
            EngineErrorCode::DecodeFailed,
            "Reached EOF without decoding requested frame",
        ))
    }

    fn extract_frame(
        &mut self,
        hw_or_sw_frame: &ffmpeg::util::frame::Video,
        pts: Pts,
    ) -> Result<DecodedVideoFrame, EngineError> {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if self.using_videotoolbox {
            let shared_opt = unsafe {
                crate::compositor::metal_import::extract_shared_frame(hw_or_sw_frame.as_ptr())
            };
            if let Some(shared) = shared_opt {
                return Ok(DecodedVideoFrame::MetalShared { frame: shared, pts });
            }
            if self.last_pts_micros <= 33_333 {
                crate::devlog::log_json(
                    "decode",
                    "warn",
                    "videotoolbox_fallback_cpu",
                    &format!("{{\"fmt\":\"{:?}\"}}", hw_or_sw_frame.format()),
                );
            }
        }

        let mut transfer_frame = ffmpeg::util::frame::Video::empty();
        let cpu_frame = if hw_or_sw_frame.format() == ffmpeg::format::Pixel::VIDEOTOOLBOX {
            let ret = unsafe {
                ffmpeg::ffi::av_hwframe_transfer_data(
                    transfer_frame.as_mut_ptr(),
                    hw_or_sw_frame.as_ptr(),
                    0,
                )
            };
            if ret < 0 {
                return Err(EngineError::new(
                    EngineErrorCode::DecodeFailed,
                    "Failed to transfer hardware frame to CPU",
                ));
            }
            &transfer_frame
        } else {
            hw_or_sw_frame
        };

        let enc_w = cpu_frame.width().max(1);
        let enc_h = cpu_frame.height().max(1);
        // Scale down oversized CPU-decoded preview frames BEFORE rotate_rgba
        // (max 960px long edge: sharper than mobile preview boxes, ~4x faster).
        let max_preview_edge = 960u32;
        let long_edge = enc_w.max(enc_h);
        let (w, h) = if long_edge > max_preview_edge {
            let s = max_preview_edge as f64 / long_edge as f64;
            (
                ((enc_w as f64 * s).round() as u32).max(2) & !1,
                ((enc_h as f64 * s).round() as u32).max(2) & !1,
            )
        } else {
            (enc_w, enc_h)
        };
        let scaler = self.scaler.get_or_insert_with(|| {
            ffmpeg::software::scaling::Context::get(
                cpu_frame.format(),
                enc_w,
                enc_h,
                ffmpeg::format::Pixel::RGBA,
                w,
                h,
                ffmpeg::software::scaling::Flags::FAST_BILINEAR,
            )
            .expect("create swscale RGBA context")
        });
        let mut rgba_frame = ffmpeg::util::frame::Video::empty();
        scaler.run(cpu_frame, &mut rgba_frame).map_err(|e| {
            EngineError::new(
                EngineErrorCode::DecodeFailed,
                format!("RGBA color conversion failed: {e}"),
            )
        })?;

        let stride = rgba_frame.stride(0);
        let data = rgba_frame.data(0);
        let mut rgba = Vec::with_capacity((w * h * 4) as usize);
        for row in 0..h as usize {
            let start = row * stride;
            rgba.extend_from_slice(&data[start..start + (w as usize * 4)]);
        }

        let (rgba, out_w, out_h) = if self.geometry.rotation != 0 {
            rotate_rgba(&rgba, w, h, self.geometry.rotation)
        } else {
            (rgba, w, h)
        };

        Ok(DecodedVideoFrame::CpuRgba {
            width: out_w,
            height: out_h,
            rgba,
            pts,
        })
    }
}

struct SendThumbDecoder(PortableVideoDecoder);
unsafe impl Send for SendThumbDecoder {}

/// Cached thumbnail decoder pool (max 4 open videos) matching desktop's
/// `filmstrip_engine::decoder::get_decoder` contract so multi-tile filmstrips
/// never re-open the MP4 container per tile.
fn thumbnail_decoder_cache() -> &'static parking_lot::Mutex<Vec<(String, SendThumbDecoder)>> {
    static CACHE: OnceLock<parking_lot::Mutex<Vec<(String, SendThumbDecoder)>>> = OnceLock::new();
    CACHE.get_or_init(|| parking_lot::Mutex::new(Vec::new()))
}

/// Extract a single upright, scaled RGBA thumbnail matching desktop's
/// `filmstrip_engine::decoder::decode_frame` contract (scale before rotating
/// so high-res videos stay fast and memory-light).
pub fn decode_thumbnail_rgba(
    path: &str,
    time_secs: f64,
    max_height: u32,
) -> Result<(Vec<u8>, u32, u32), EngineError> {
    let started = web_time::Instant::now();
    let config = EngineConfig::mobile_default();
    let mut cache = thumbnail_decoder_cache().lock();
    let cache_hit = if let Some(pos) = cache.iter().position(|(p, _)| p == path) {
        let last = cache.len() - 1;
        if pos != last {
            let item = cache.remove(pos);
            cache.push(item);
        }
        true
    } else {
        if cache.len() >= 4 {
            cache.remove(0);
        }
        let opened = PortableVideoDecoder::open(path, &config, false)?;
        cache.push((path.to_string(), SendThumbDecoder(opened)));
        false
    };
    let decoder = &mut cache.last_mut().unwrap().1.0;

    // Clamp target timestamp to media duration (matching desktop's `clamp_timestamp`)
    // so short clips or rounded tile buckets never seek past EOF.
    let raw_dur_us = decoder.input_ctx.duration();
    let duration_secs = if raw_dur_us > 0 && raw_dur_us != ffmpeg::ffi::AV_NOPTS_VALUE {
        Some(raw_dur_us as f64 / ffmpeg::ffi::AV_TIME_BASE as f64)
    } else {
        None
    };
    let clamped_secs = match duration_secs {
        Some(d) if d > 0.05 => time_secs.clamp(0.0, d - 0.05),
        Some(_) => 0.0,
        None => time_secs.max(0.0),
    };
    let start_offset_us = unsafe {
        let st = (*decoder.input_ctx.as_ptr()).start_time;
        if st > 0 && st != ffmpeg::ffi::AV_NOPTS_VALUE {
            (st as i128 * 1_000_000 / ffmpeg::ffi::AV_TIME_BASE as i128) as i64
        } else {
            0
        }
    };
    let target_micros = (clamped_secs * 1_000_000.0).round() as i64;

    let try_decode = |dec: &mut PortableVideoDecoder, seek_us: i64, force_seek: bool| -> Option<ffmpeg::util::frame::Video> {
        if force_seek || seek_us > 0 || dec.last_pts_micros >= 0 {
            let abs_us = seek_us.max(0).saturating_add(start_offset_us);
            let ts = (abs_us as i128 * ffmpeg::ffi::AV_TIME_BASE as i128 / 1_000_000) as i64;
            let _ = dec.input_ctx.seek(ts, ..ts);
            dec.decoder.flush();
        }
        let mut frame = ffmpeg::util::frame::Video::empty();
        for (stream, packet) in dec.input_ctx.packets() {
            if stream.index() != dec.stream_index {
                continue;
            }
            if dec.decoder.send_packet(&packet).is_err() {
                continue;
            }
            while dec.decoder.receive_frame(&mut frame).is_ok() {
                let pts_micros = frame
                    .pts()
                    .map(|p| {
                        let num = dec.time_base.numerator() as i128;
                        let den = dec.time_base.denominator().max(1) as i128;
                        ((p as i128 * num * 1_000_000) / den) as i64
                    })
                    .unwrap_or(seek_us);
                dec.last_pts_micros = pts_micros;
                return Some(frame);
            }
        }
        let _ = dec.decoder.send_eof();
        if dec.decoder.receive_frame(&mut frame).is_ok() {
            return Some(frame);
        }
        None
    };

    // Fast path: seek to clamped timestamp; if that yields no frame (e.g. odd GOP,
    // non-zero start PTS, or near-EOF container), retry from start (t = 0).
    let decoded = match try_decode(decoder, target_micros, false) {
        Some(f) => f,
        None if target_micros > 0 => match try_decode(decoder, 0, true) {
            Some(f) => f,
            None => {
                crate::devlog::log_json(
                    "filmstrip",
                    "warn",
                    "thumbnail_failed",
                    &format!("{{\"time_s\":{time_secs:.2},\"clamped_s\":{clamped_secs:.2},\"retried\":true}}"),
                );
                return Err(EngineError::new(
                    EngineErrorCode::DecodeFailed,
                    "No video frame decoded for thumbnail (after t=0 retry)",
                ));
            }
        },
        None => {
            crate::devlog::log_json(
                "filmstrip",
                "warn",
                "thumbnail_failed",
                &format!("{{\"time_s\":{time_secs:.2},\"clamped_s\":{clamped_secs:.2},\"retried\":false}}"),
            );
            return Err(EngineError::new(
                EngineErrorCode::DecodeFailed,
                "No video frame decoded for thumbnail",
            ));
        }
    };

    let enc_w = decoded.width().max(1);
    let enc_h = decoded.height().max(1);
    let rot = decoder.geometry.rotation;
    let disp_w = if rot == 90 || rot == 270 { enc_h } else { enc_w };
    let disp_h = if rot == 90 || rot == 270 { enc_w } else { enc_h };
    let target_disp_h = max_height.clamp(24, 240);
    let scale = (target_disp_h as f64 / disp_h as f64).min(1.0);
    let out_disp_w = ((disp_w as f64 * scale).round() as u32).max(1);
    let out_disp_h = ((disp_h as f64 * scale).round() as u32).max(1);
    let (scale_w, scale_h) = if rot == 90 || rot == 270 {
        (out_disp_h, out_disp_w)
    } else {
        (out_disp_w, out_disp_h)
    };

    let mut scaler = ffmpeg::software::scaling::Context::get(
        decoded.format(),
        enc_w,
        enc_h,
        ffmpeg::format::Pixel::RGBA,
        scale_w,
        scale_h,
        ffmpeg::software::scaling::Flags::BILINEAR,
    )
    .map_err(|e| {
        EngineError::new(
            EngineErrorCode::DecodeFailed,
            format!("Thumbnail scaler init failed: {e}"),
        )
    })?;
    let mut rgba_frame = ffmpeg::util::frame::Video::empty();
    scaler.run(&decoded, &mut rgba_frame).map_err(|e| {
        EngineError::new(
            EngineErrorCode::DecodeFailed,
            format!("Thumbnail scale failed: {e}"),
        )
    })?;

    let stride = rgba_frame.stride(0);
    let data = rgba_frame.data(0);
    let mut rgba = Vec::with_capacity((scale_w * scale_h * 4) as usize);
    for row in 0..scale_h as usize {
        let start = row * stride;
        rgba.extend_from_slice(&data[start..start + (scale_w as usize * 4)]);
    }

    let (final_rgba, out_w, out_h) = if rot != 0 {
        rotate_rgba(&rgba, scale_w, scale_h, rot)
    } else {
        (rgba, scale_w, scale_h)
    };
    let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
    crate::devlog::log_json(
        "filmstrip",
        "info",
        "thumbnail_decoded",
        &format!(
            "{{\"time_s\":{time_secs:.2},\"ms\":{elapsed_ms:.1},\"w\":{out_w},\"h\":{out_h},\"rot\":{rot},\"cache_hit\":{cache_hit}}}"
        ),
    );
    Ok((final_rgba, out_w, out_h))
}

use super::*;
use ffmpeg_next as ffmpeg;

#[cfg(test)]
mod decoder_state_tests {
    use super::{DecoderPosition, DecoderState};

    #[test]
    fn cancellation_dirty_state_forces_a_keyframe_recovery() {
        let mut state = DecoderState::new();
        assert_eq!(state.position, DecoderPosition::Dirty);
        assert!(state.is_dirty());

        state.current_pts = 120;
        state.gop_start_pts = 90;
        state.sequential_hits = 4;
        state.mark_positioned();
        assert!(!state.is_dirty());

        state.mark_dirty();
        assert!(state.is_dirty());
        assert_eq!(state.current_pts, -1);
        assert_eq!(state.gop_start_pts, -1);
        assert_eq!(state.sequential_hits, 0);
    }

    #[test]
    fn positioned_state_preserves_forward_decode_optimization() {
        let mut state = DecoderState::new();
        state.mark_positioned();
        state.current_pts = 100;
        state.sequential_hits = 3;

        assert!(!state.is_dirty());
        assert!(state.can_decode_forward(104, 2));
    }

    #[test]
    fn high_speed_playback_snaps_to_keyframe_instead_of_chasing_the_playhead() {
        use super::playback_catchup_exceeded as exceeded;
        // Decoder 100 pts behind a 6-pts window at >=2x: must snap.
        assert!(exceeded(true, true, false, 1000, 1100, 6));
        // Within the window: keep decoding forward sequentially.
        assert!(!exceeded(true, true, false, 1000, 1006, 6));
        // 1x playback (no keyframe approximation) never snaps.
        assert!(!exceeded(true, false, false, 1000, 1100, 6));
        // Paused seeks and scrubs use their own policy.
        assert!(!exceeded(false, true, false, 1000, 1100, 6));
        // Backward targets and unpositioned decoders are handled elsewhere.
        assert!(!exceeded(true, true, true, 1000, 900, 6));
        assert!(!exceeded(true, true, false, -1, 1100, 6));
    }
}

#[cfg(test)]
mod ffmpeg_log_classification_tests {
    use super::{classify_ffmpeg_decode_log, DecodeIncidentKind};
    use ffmpeg_next as ffmpeg;

    #[test]
    fn classifies_reference_errors_without_exposing_codec_context_details() {
        assert_eq!(
            classify_ffmpeg_decode_log(
                "[hevc @ 0x1234] Could not find ref with POC 42",
                ffmpeg::ffi::AV_LOG_ERROR as i32,
            ),
            Some(DecodeIncidentKind::Poc)
        );
        assert_eq!(
            classify_ffmpeg_decode_log(
                "Error constructing the frame RPS.",
                ffmpeg::ffi::AV_LOG_ERROR as i32,
            ),
            Some(DecodeIncidentKind::Rps)
        );
        assert_eq!(
            classify_ffmpeg_decode_log(
                "decoder failed to output a frame",
                ffmpeg::ffi::AV_LOG_ERROR as i32,
            ),
            Some(DecodeIncidentKind::Other)
        );
    }

    #[test]
    fn ignores_logs_below_error_threshold() {
        assert_eq!(
            classify_ffmpeg_decode_log(
                "ordinary decoder warning",
                (ffmpeg::ffi::AV_LOG_ERROR + 1) as i32,
            ),
            None
        );
    }

    #[test]
    fn captures_reference_diagnostics_emitted_at_warning_level() {
        assert_eq!(
            classify_ffmpeg_decode_log(
                "Could not find ref with POC 42",
                ffmpeg::ffi::AV_LOG_WARNING as i32,
            ),
            Some(DecodeIncidentKind::Poc)
        );
    }
}

#[test]
#[ignore = "requires tests/fixtures/perf/hevc-main10-video-range.mov and an FFmpeg-enabled build"]
fn real_decoder_positive_control_verifies_ffmpeg_callback() {
    assert!(
        std::env::var_os("CLYPRA_FFMPEG_CALLBACK_FIXTURE").is_some(),
        "set CLYPRA_FFMPEG_CALLBACK_FIXTURE to a generated long-GOP fixture"
    );
    assert!(
        run_ffmpeg_callback_positive_control(),
        "the real decoder did not emit a classified POC/RPS warning"
    );
    assert!(ffmpeg_callback_verified());
}

#[cfg(test)]
mod decode_frame_options_tests {
    use super::{DecodeFrameOptions, QualityTier};

    /// The two fields added for benchmark arms must default to the safe values
    /// that preserve pre-phase-1b behaviour on every production call site.
    ///
    /// `skip_hw_download: false`  → hardware frames are always downloaded (no change)
    /// `target_dimensions: None`  → output resolution is unchanged from source/quality
    ///
    /// If this test fails, a call site was accidentally changed to benchmark
    /// mode in production code.
    #[test]
    fn production_defaults_are_safe() {
        let opts = DecodeFrameOptions::default();
        assert!(
            !opts.skip_hw_download,
            "skip_hw_download must default to false; \
             true bypasses av_hwframe_transfer_data and is only for arm-1 benchmarking"
        );
        assert_eq!(
            opts.target_dimensions, None,
            "target_dimensions must default to None; \
             Some(...) forces a fixed output size and is only for arm-0 benchmarking"
        );
        // Sanity-check the other fields haven't drifted from their zero values.
        assert!(!opts.allow_keyframe_approx);
        assert!(!opts.is_playback);
        assert_eq!(opts.quality, QualityTier::Full);
    }

    /// Benchmark arm-1 construction: skip_hw_download=true should compile and
    /// round-trip cleanly without affecting target_dimensions.
    #[test]
    fn arm1_options_skip_download_only() {
        let opts = DecodeFrameOptions {
            skip_hw_download: true,
            target_dimensions: None,
            ..DecodeFrameOptions::default()
        };
        assert!(opts.skip_hw_download);
        assert_eq!(opts.target_dimensions, None);
    }

    /// Benchmark arm-0 construction: target_dimensions=Some(320,180) should
    /// not accidentally enable skip_hw_download.
    #[test]
    fn arm0_options_target_dimensions_only() {
        let opts = DecodeFrameOptions {
            target_dimensions: Some((320, 180)),
            ..DecodeFrameOptions::default()
        };
        assert!(!opts.skip_hw_download);
        assert_eq!(opts.target_dimensions, Some((320, 180)));
    }
}

#[cfg(test)]
mod sequential_reader_contract_tests {
    use super::VideoDecoder;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    fn make_synthetic_clip() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "clypra-sequential-reader-{}.mp4",
            std::process::id()
        ));
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=160x90:rate=30",
                "-t",
                "5",
                "-c:v",
                "libx264",
                "-g",
                "30",
                "-frames:v",
                "150",
                "-pix_fmt",
                "yuv420p",
            ])
            .arg(&path)
            .status()
            .expect("ffmpeg must be installed for the sequential reader contract");
        assert!(
            status.success(),
            "ffmpeg failed to create the synthetic clip"
        );
        path
    }

    fn assert_sequential_contract(path: &Path, frame_count: usize, fps: f64) {
        let mut decoder = VideoDecoder::open(path.to_str().expect("UTF-8 fixture path"))
            .expect("decoder should open the contract fixture");
        decoder
            .begin_sequential_reader(0.0)
            .expect("zero-time sequential start must not seek");

        let mut previous_pts = None;
        let mut total_decoded = 0_u32;
        let mut total_seeks = 0_u32;
        for index in 0..frame_count {
            let frame = decoder
                .next_frame_at_or_after(index as f64 / fps, 160, 90)
                .unwrap_or_else(|error| panic!("frame {index} failed: {error}"))
                .unwrap_or_else(|| panic!("frame {index} unexpectedly reached EOF"));
            assert_eq!(frame.1, 160);
            assert_eq!(frame.2, 90);
            let pts = decoder.sequential_position();
            if let Some(previous) = previous_pts {
                assert!(pts >= previous, "PTS regressed: {pts} < {previous}");
            }
            previous_pts = Some(pts);
            let (seeks, _, decoded, _, _, _, _, _) = decoder.last_decode_activity();
            total_seeks += seeks;
            total_decoded += decoded;
        }

        assert_eq!(total_seeks, 0, "zero-time sequential reader must not seek");
        assert!(
            total_decoded as f64 <= frame_count as f64 * 1.05,
            "decoded {total_decoded} frames for {frame_count} requested frames"
        );
        assert!(
            decoder.next_frame(160, 90).unwrap().is_none(),
            "reader must reach clean EOF after the last frame"
        );

        decoder.reset_sequential_reader_for_legacy_fallback();
        decoder
            .begin_sequential_reader(0.0)
            .expect("reader must restart after cancel/failure recovery");
        assert!(
            decoder
                .next_frame_at_or_after(0.0, 160, 90)
                .unwrap()
                .is_some(),
            "second reader must decode after recovery"
        );
    }

    #[test]
    fn synthetic_forward_reader_preserves_all_frames_and_reopens() {
        let path = make_synthetic_clip();
        assert_sequential_contract(&path, 150, 30.0);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn supplied_pinned_clip_preserves_forward_reader_contract() {
        let Some(path) = std::env::var_os("CLYPRA_PINNED_CLIP") else {
            return;
        };
        let path = PathBuf::from(path);
        assert!(
            path.exists(),
            "CLYPRA_PINNED_CLIP must point to an existing clip"
        );
        let decoder = VideoDecoder::open(path.to_str().expect("UTF-8 pinned clip path"))
            .expect("decoder should open the pinned clip");
        let fps = if decoder.stream_metadata.nominal_frame_rate_den > 0 {
            decoder.stream_metadata.nominal_frame_rate_num as f64
                / decoder.stream_metadata.nominal_frame_rate_den as f64
        } else {
            30.0
        };
        // Use the complete supplied clip rather than truncating the contract
        // to a prefix; clean EOF is part of the regression this test protects.
        let frame_count = ((decoder.duration * fps).round() as usize).max(1);
        drop(decoder);
        assert_sequential_contract(&path, frame_count, fps);
    }

    #[test]
    fn sequential_reader_matches_saved_pinned_frames_when_fixtures_are_provided() {
        let (Some(clip), Some(frames_dir)) = (
            std::env::var_os("CLYPRA_PINNED_CLIP"),
            std::env::var_os("CLYPRA_PINNED_FRAMES_DIR"),
        ) else {
            return;
        };
        let prefix = std::env::var("CLYPRA_PINNED_FRAME_PREFIX")
            .unwrap_or_else(|_| "provisional-5-".to_string());
        let mut expected = std::fs::read_dir(frames_dir)
            .expect("pinned frame directory should be readable")
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with(&prefix) && name.ends_with(".png"))
            })
            .collect::<Vec<_>>();
        expected.sort();
        assert!(
            !expected.is_empty(),
            "pinned frame fixture set must not be empty"
        );

        let mut decoder = VideoDecoder::open(
            std::path::Path::new(&clip)
                .to_str()
                .expect("pinned clip path must be UTF-8"),
        )
        .expect("decoder should open the pinned clip");
        decoder
            .begin_sequential_reader(0.0)
            .expect("sequential reader should start without an initial seek");
        let fps = decoder.stream_metadata.nominal_frame_rate_num as f64
            / decoder.stream_metadata.nominal_frame_rate_den.max(1) as f64;

        // These fixtures are the decoded 512x288 frames used by the manifest.
        // A mean absolute RGBA error <= 8/255 accepts the decoder's documented
        // YUV-to-RGBA rounding and color-range conversion, while rejecting
        // frame-index or presentation-order mismatches. The observed pinned
        // slap-green frames are below this bound; this is not a pixel-identical
        // hash claim because the saved fixtures were produced by a different
        // FFmpeg color-conversion path.
        let mut decoded_index = 0usize;
        for expected_path in expected {
            let expected_image = image::open(&expected_path)
                .expect("saved pinned frame should decode")
                .to_rgba8();
            let (expected_width, expected_height) = expected_image.dimensions();
            let timestamp_us = expected_path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .and_then(|stem| stem.split('-').next_back())
                .and_then(|value| value.parse::<u64>().ok())
                .expect("saved pinned frame name must contain a timestamp");
            let target_index = ((timestamp_us as f64 / 1_000_000.0) * fps).round() as usize;
            while decoded_index <= target_index {
                let (actual, width, height) = decoder
                    .next_frame(expected_width, expected_height)
                    .expect("sequential reader should decode the pinned frame set")
                    .expect("sequential reader ended before the pinned frame");
                if decoded_index == target_index {
                    assert_eq!((width, height), (expected_width, expected_height));
                    let error = actual
                        .iter()
                        .zip(expected_image.as_raw())
                        .map(|(actual, expected)| actual.abs_diff(*expected) as f64)
                        .sum::<f64>()
                        / actual.len() as f64;
                    let mse = actual
                        .iter()
                        .zip(expected_image.as_raw())
                        .map(|(actual, expected)| {
                            let delta = f64::from(actual.abs_diff(*expected));
                            delta * delta
                        })
                        .sum::<f64>()
                        / actual.len() as f64;
                    let psnr = if mse == 0.0 {
                        f64::INFINITY
                    } else {
                        10.0 * ((255.0 * 255.0) / mse).log10()
                    };
                    println!(
                        "PINNED_FRAME_EQUIVALENCE frame={} mean_abs_rgba={:.3} psnr_db={:.3}",
                        target_index, error, psnr
                    );
                    assert!(
                        error <= 8.0,
                        "frame {target_index} differs from pinned decode: mean abs RGBA error {error:.3}"
                    );
                    assert!(
                        psnr >= 30.0,
                        "frame {target_index} has insufficient decode PSNR: {psnr:.3} dB"
                    );
                }
                decoded_index += 1;
            }
        }
        assert_eq!(
            decoder.last_decode_activity().0,
            0,
            "sequential pinned-frame verification must not seek after cold start"
        );
    }
}

#[cfg(test)]
mod display_dimensions_tests {
    use super::ffmpeg;

    /// Helper to test display dimension calculation without full decoder
    fn calc_display_dims(width: u32, height: u32, sar: (i32, i32), rotation: u32) -> (u32, u32) {
        let geom = super::DisplayGeometry::from_encoded(width, height, sar, rotation);
        (geom.display_width, geom.display_height)
    }

    #[test]
    fn test_square_pixels_landscape() {
        let (w, h) = calc_display_dims(1920, 1080, (1, 1), 0);
        assert_eq!((w, h), (1920, 1080));
    }

    #[test]
    fn test_square_pixels_portrait() {
        let (w, h) = calc_display_dims(720, 1280, (1, 1), 0);
        assert_eq!((w, h), (720, 1280));
    }

    #[test]
    fn test_rotation_90_landscape_to_portrait() {
        let (w, h) = calc_display_dims(1920, 1080, (1, 1), 90);
        assert_eq!((w, h), (1080, 1920));
    }

    #[test]
    fn test_rotation_270_landscape_to_portrait() {
        let (w, h) = calc_display_dims(1920, 1080, (1, 1), 270);
        assert_eq!((w, h), (1080, 1920));
    }

    #[test]
    fn test_rotation_180_no_swap() {
        let (w, h) = calc_display_dims(1920, 1080, (1, 1), 180);
        assert_eq!((w, h), (1920, 1080));
    }

    #[test]
    fn test_anamorphic_handbrake_portrait() {
        // HandBrake anamorphic: 1920×1080 pixels, SAR 81:256 → 608×1080 display
        let (w, h) = calc_display_dims(1920, 1080, (81, 256), 0);
        assert_eq!((w, h), (608, 1080));
    }

    #[test]
    fn test_anamorphic_wide_screen() {
        let (w, h) = calc_display_dims(1440, 1080, (4, 3), 0);
        assert_eq!((w, h), (1920, 1080));
    }

    #[test]
    fn test_invalid_sar_zero_numerator() {
        let (w, h) = calc_display_dims(4320, 7680, (0, 1), 0);
        assert_eq!((w, h), (4320, 7680));
    }

    #[test]
    fn test_invalid_sar_zero_denominator() {
        let (w, h) = calc_display_dims(1920, 1080, (1, 0), 0);
        assert_eq!((w, h), (1920, 1080));
    }

    #[test]
    fn test_invalid_sar_both_zero() {
        let (w, h) = calc_display_dims(1920, 1080, (0, 0), 0);
        assert_eq!((w, h), (1920, 1080));
    }

    #[test]
    fn test_negative_sar() {
        let (w, h) = calc_display_dims(1920, 1080, (-1, 1), 0);
        assert_eq!((w, h), (1920, 1080));
    }

    #[test]
    fn test_8k_portrait_capcut() {
        let (w, h) = calc_display_dims(4320, 7680, (0, 1), 0);
        assert_eq!((w, h), (4320, 7680));
    }

    #[test]
    fn test_iphone_portrait_rotation() {
        let (w, h) = calc_display_dims(1920, 1080, (1, 1), 90);
        assert_eq!((w, h), (1080, 1920));
    }

    #[test]
    fn test_combined_sar_and_rotation() {
        let (w, h) = calc_display_dims(1920, 1080, (81, 256), 90);
        assert_eq!((w, h), (1080, 608));
    }

    #[test]
    fn test_extreme_sar_wide() {
        let (w, h) = calc_display_dims(1920, 1080, (16, 9), 0);
        assert_eq!((w, h), (3413, 1080));
    }

    #[test]
    fn test_extreme_sar_narrow() {
        let (w, h) = calc_display_dims(1920, 1080, (9, 16), 0);
        assert_eq!((w, h), (1080, 1080));
    }

    #[test]
    fn test_tiktok_vertical() {
        let (w, h) = calc_display_dims(1080, 1920, (1, 1), 0);
        assert_eq!((w, h), (1080, 1920));
    }

    #[test]
    fn test_instagram_square() {
        let (w, h) = calc_display_dims(1080, 1080, (1, 1), 0);
        assert_eq!((w, h), (1080, 1080));
    }

    #[test]
    fn test_ultrawide_cinema() {
        let (w, h) = calc_display_dims(2560, 1080, (1, 1), 0);
        assert_eq!((w, h), (2560, 1080));
    }

    #[test]
    fn test_old_4_3_tv() {
        let (w, h) = calc_display_dims(640, 480, (1, 1), 0);
        assert_eq!((w, h), (640, 480));
    }

    #[test]
    fn test_dvd_anamorphic() {
        let (w, h) = calc_display_dims(720, 480, (32, 27), 0);
        assert_eq!((w, h), (853, 480));
    }

    #[test]
    fn test_pal_dvd_anamorphic() {
        let (w, h) = calc_display_dims(720, 576, (64, 45), 0);
        assert_eq!((w, h), (1024, 576));
    }

    #[test]
    fn test_zero_dimensions() {
        let (w, h) = calc_display_dims(0, 0, (1, 1), 0);
        assert_eq!((w, h), (0, 0));
    }

    #[test]
    fn test_single_pixel() {
        let (w, h) = calc_display_dims(1, 1, (1, 1), 0);
        assert_eq!((w, h), (1, 1));
    }

    #[test]
    fn test_very_large_sar() {
        // Clamped at 4:1 SAR ratio ceiling (1920 * 4.0 = 7680) to prevent OOM panics
        let (w, h) = calc_display_dims(1920, 1080, (1000, 1), 0);
        assert_eq!((w, h), (7680, 1080));
    }

    #[test]
    fn test_very_small_sar() {
        // Clamped at 1:4 SAR ratio floor (1920 * 0.25 = 480)
        let (w, h) = calc_display_dims(1920, 1080, (1, 1000), 0);
        assert_eq!((w, h), (480, 1080));
    }

    #[test]
    fn test_color_metadata_normalizes_common_sdr_values() {
        let metadata = super::color_metadata(
            ffmpeg::ffi::AVColorRange::AVCOL_RANGE_MPEG,
            ffmpeg::ffi::AVColorSpace::AVCOL_SPC_BT709,
            ffmpeg::ffi::AVColorPrimaries::AVCOL_PRI_BT709,
            ffmpeg::ffi::AVColorTransferCharacteristic::AVCOL_TRC_BT709,
            ffmpeg::ffi::AVChromaLocation::AVCHROMA_LOC_LEFT,
        );

        assert_eq!(metadata.range, "limited");
        assert_eq!(metadata.matrix, "bt709");
        assert_eq!(metadata.primaries, "bt709");
        assert_eq!(metadata.transfer, "bt709");
        assert_eq!(metadata.chroma_location, "left");
        assert_eq!(metadata.range_code, 1);
        assert_eq!(metadata.matrix_code, 1);
    }

    #[test]
    fn test_color_metadata_preserves_unknown_codes() {
        let metadata = super::color_metadata(
            ffmpeg::ffi::AVColorRange::AVCOL_RANGE_UNSPECIFIED,
            ffmpeg::ffi::AVColorSpace::AVCOL_SPC_UNSPECIFIED,
            ffmpeg::ffi::AVColorPrimaries::AVCOL_PRI_UNSPECIFIED,
            ffmpeg::ffi::AVColorTransferCharacteristic::AVCOL_TRC_UNSPECIFIED,
            ffmpeg::ffi::AVChromaLocation::AVCHROMA_LOC_UNSPECIFIED,
        );

        assert_eq!(metadata.range, "unspecified");
        assert_eq!(metadata.matrix, "unspecified");
        assert_eq!(metadata.primaries, "unspecified");
        assert_eq!(metadata.transfer, "unspecified");
        assert_eq!(metadata.chroma_location, "unspecified");

        let json = serde_json::to_value(&metadata).expect("metadata should serialize");
        assert_eq!(json["range"], "unspecified");
        assert_eq!(json["rangeCode"], 0);
    }
}

#[cfg(test)]
mod still_image_tests {
    use super::{
        decide_decoder_action, normalize_converted_nv12_color, should_seek_scaled_frame,
        DecoderSeekAction, VideoColorMetadata, VideoDecoder,
    };

    #[test]
    fn scaled_rgba_bake_does_not_seek_for_bounded_backward_frame_jitter() {
        assert!(!should_seek_scaled_frame(100, 95, 10, 100));
        assert!(should_seek_scaled_frame(100, 80, 10, 100));
        assert!(!should_seek_scaled_frame(100, 140, 10, 100));
        assert!(should_seek_scaled_frame(100, 250, 10, 100));
        assert!(should_seek_scaled_frame(-1, 0, 10, 100));
    }

    #[test]
    fn scaled_rgba_bake_reuses_a_source_frame_on_25_to_30_fps_resampling() {
        // A 25 fps source advances in 40 PTS units while a 30 fps output
        // request advances in ~33 PTS units. The current source frame can
        // therefore be 27 PTS ahead of the next output request without any
        // discontinuity or need to seek.
        assert!(!should_seek_scaled_frame(100, 73, 40, 100));
        assert!(should_seek_scaled_frame(100, 59, 40, 100));
    }

    #[test]
    fn hardware_format_negotiation_falls_back_to_an_offered_software_format() {
        use ffmpeg_next as ffmpeg;

        let selected = VideoDecoder::select_decoder_pixel_format(
            &[
                ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_YUV420P,
                ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE,
            ],
            Some(ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_D3D11),
        );

        assert_eq!(selected, ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_YUV420P);
    }

    #[test]
    fn hardware_format_negotiation_prefers_the_attached_device_format() {
        use ffmpeg_next as ffmpeg;

        let selected = VideoDecoder::select_decoder_pixel_format(
            &[
                ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_YUV420P,
                ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_D3D11,
                ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_NONE,
            ],
            Some(ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_D3D11),
        );

        assert_eq!(selected, ffmpeg::ffi::AVPixelFormat::AV_PIX_FMT_D3D11);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn macos_av1_hardware_detection_matches_platform_capability() {
        let is_hw_supported = VideoDecoder::macos_supports_hw_av1();
        // On M1/M2/Intel, VTIsHardwareDecodeSupported('av01') is false.
        // On M3/M4, it is true. Either is valid, but the query must run safely and return a bool.
        let _: bool = is_hw_supported;
    }

    #[test]
    fn rgb_still_image_metadata_becomes_native_sdr_nv12_metadata() {
        let rgb = VideoColorMetadata {
            matrix: "rgb".to_string(),
            ..VideoColorMetadata::default()
        };

        let normalized = normalize_converted_nv12_color(rgb);

        assert_eq!(normalized.matrix, "bt709");
        assert_eq!(normalized.transfer, "srgb");
        assert_eq!(normalized.primaries, "bt709");
        assert_eq!(normalized.range, "full");
    }

    #[test]
    fn already_supported_yuv_metadata_is_preserved() {
        let yuv = VideoColorMetadata {
            matrix: "bt601_625".to_string(),
            transfer: "bt709".to_string(),
            range: "limited".to_string(),
            ..VideoColorMetadata::default()
        };

        assert_eq!(normalize_converted_nv12_color(yuv.clone()), yuv);
    }

    #[test]
    fn durationless_png_decodes_at_zero_timestamp() {
        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../public/clypra.png");
        let mut decoder = VideoDecoder::open(
            fixture
                .to_str()
                .expect("repository fixture path should be valid UTF-8"),
        )
        .expect("repository PNG fixture should open through FFmpeg");
        let (y_plane, uv_plane, width, height, _) = decoder
            .decode_frame_raw_nv12(0.0)
            .expect("durationless PNG should expose a decodable video packet");

        assert!(width > 0);
        assert!(height > 0);
        assert_eq!(y_plane.len(), (width * height) as usize);
        assert_eq!(uv_plane.len(), (width * height / 2) as usize);
    }

    #[test]
    fn raw_nv12_lru_cache_serves_repeated_queries_without_redecode() {
        use std::sync::Arc;

        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../public/clypra.png");
        let mut decoder = VideoDecoder::open(
            fixture
                .to_str()
                .expect("repository fixture path should be valid UTF-8"),
        )
        .expect("repository PNG fixture should open through FFmpeg");

        let opts = super::DecodeFrameOptions {
            allow_keyframe_approx: false,
            quality: crate::native_core::QualityTier::Full,
            is_playback: false,
            skip_hw_download: false,
            target_dimensions: None,
        };

        // First decode primes the cache
        let (y1, uv1, w1, h1, _) = decoder
            .decode_frame_raw_nv12_with_options(0.0, opts, || false)
            .expect("first decode should succeed");
        assert_eq!(decoder.raw_nv12_cache.len(), 1);

        // Second decode with exact same timestamp hits the LRU cache
        let (y2, uv2, w2, h2, _) = decoder
            .decode_frame_raw_nv12_with_options(0.0, opts, || false)
            .expect("cache hit decode should succeed");

        assert_eq!(w1, w2);
        assert_eq!(h1, h2);
        assert!(
            Arc::ptr_eq(&y1, &y2),
            "Y plane Arc should be shared from LRU cache"
        );
        assert!(
            Arc::ptr_eq(&uv1, &uv2),
            "UV plane Arc should be shared from LRU cache"
        );
    }

    #[test]
    fn raw_nv12_lru_cache_evicts_oldest_when_exceeding_capacity() {
        use super::{CachedNv12Frame, QualityTier, VideoColorMetadata, MAX_RAW_NV12_CACHE_ENTRIES};
        use std::collections::VecDeque;
        use std::sync::Arc;

        let mut cache: VecDeque<CachedNv12Frame> = VecDeque::new();
        let total = (MAX_RAW_NV12_CACHE_ENTRIES as i64) + 9;
        for i in 0..total {
            if cache.len() >= MAX_RAW_NV12_CACHE_ENTRIES {
                cache.pop_front();
            }
            cache.push_back(CachedNv12Frame {
                pts: i,
                y_plane: Arc::from(vec![i as u8]),
                uv_plane: Arc::from(vec![(i * 2) as u8]),
                width: 1920,
                height: 1080,
                color: VideoColorMetadata::default(),
                quality: QualityTier::Full,
                is_approximate: false,
            });
        }
        assert_eq!(cache.len(), MAX_RAW_NV12_CACHE_ENTRIES);
        assert_eq!(cache.front().unwrap().pts, 9); // 0..8 evicted, 9 is now front
        assert_eq!(cache.back().unwrap().pts, total - 1);
    }

    #[test]
    fn preview_quality_scales_nv12_planes_before_gpu_upload() {
        use super::{nv12_dimensions_for_quality, QualityTier};

        assert_eq!(
            nv12_dimensions_for_quality(3840, 2160, QualityTier::Full),
            (3840, 2160),
        );
        assert_eq!(
            nv12_dimensions_for_quality(3840, 2160, QualityTier::Half),
            (1920, 1080),
        );
        // Proxy and quarter quality intentionally share the 25% decode scale.
        // That turns a 12.4MB 4K NV12 upload into roughly 0.78MB.
        assert_eq!(
            nv12_dimensions_for_quality(3840, 2160, QualityTier::Proxy),
            (960, 540),
        );
        // NV12 must preserve even chroma-plane dimensions.
        assert_eq!(
            nv12_dimensions_for_quality(1919, 1079, QualityTier::Half),
            (958, 538),
        );
    }

    #[test]
    fn raw_nv12_cache_ignores_approximate_frame_for_exact_request() {
        use super::{CachedNv12Frame, QualityTier, VideoColorMetadata};
        use std::collections::VecDeque;
        use std::sync::Arc;

        let mut cache: VecDeque<CachedNv12Frame> = VecDeque::new();
        cache.push_back(CachedNv12Frame {
            pts: 1000,
            y_plane: Arc::from(vec![1u8]),
            uv_plane: Arc::from(vec![2u8]),
            width: 1920,
            height: 1080,
            color: VideoColorMetadata::default(),
            quality: QualityTier::Full,
            is_approximate: true,
        });

        let target_pts = 1000;
        let pts_tolerance = 5;

        // Exact request (allow_keyframe_approx == false): must NOT match
        let exact_match = cache.iter().position(|cached| {
            !cached.is_approximate && (cached.pts - target_pts).abs() <= pts_tolerance
        });
        assert_eq!(exact_match, None);

        // Approximate request (allow_keyframe_approx == true): matches
        let approx_match = cache
            .iter()
            .position(|cached| (cached.pts - target_pts).abs() <= pts_tolerance);
        assert_eq!(approx_match, Some(0));
    }

    #[test]
    fn test_mkv_video_decoder_integration() {
        let path = std::path::Path::new("/tmp/test_mkv.mkv");
        if !path.exists() {
            return;
        }

        let mut decoder = super::VideoDecoder::open(path.to_str().unwrap())
            .expect("failed to open mkv with VideoDecoder");
        assert!(
            decoder.container_format().contains("matroska"),
            "Container format should contain matroska, got: {}",
            decoder.container_format()
        );

        let res = decoder.decode_frame_raw_nv12(0.0);
        assert!(
            res.is_ok(),
            "Should successfully decode first frame: {:?}",
            res.err()
        );
        let (y, uv, w, h, _color) = res.unwrap();
        assert_eq!(w, 320);
        assert_eq!(h, 240);
        assert_eq!(y.len(), (w * h) as usize);
        assert_eq!(uv.len(), (w * h / 2) as usize);
    }

    #[tokio::test]
    async fn test_av1_video_thumbnail_and_poster_extraction() {
        let path = "/Users/AIEraDev/Documents/clypra-testing-assets/54M views · 868K reactions ｜ Guest arrivals at the Guinness World Record Attempt and Birthday Party of @djprettyplay last night ｜ Oga Yenne TV [974631751768961].mp4";
        if !std::path::Path::new(path).exists() {
            println!("Asset file does not exist, skipping");
            return;
        }

        println!("=== TEST: extract_poster_frame_command with CLI fallback ===");
        let poster_res =
            crate::commands::filmstrip::extract_poster_frame_command(path.to_string(), 17.8, 2.0)
                .await;
        println!(
            "extract_poster_frame_command result: is_ok={}, len={}",
            poster_res.is_ok(),
            poster_res.as_ref().map(|s| s.len()).unwrap_or(0)
        );
        if let Err(ref e) = poster_res {
            println!("extract_poster_frame_command error: {}", e);
        }
        assert!(
            poster_res.is_ok(),
            "extract_poster_frame_command failed: {:?}",
            poster_res.err()
        );
        let poster_data = poster_res.unwrap();
        assert!(poster_data.starts_with("data:image/webp;base64,"));
        println!(
            "Poster extraction succeeded! Data URL length: {} chars",
            poster_data.len()
        );

        // Also test legacy command fallback
        println!("=== TEST: legacy extract_poster_frame ===");
        let legacy_res = crate::commands::media::extract_poster_frame(path.to_string(), 2.0).await;
        assert!(
            legacy_res.is_ok(),
            "legacy extract_poster_frame failed: {:?}",
            legacy_res.err()
        );
        println!(
            "Legacy poster extraction succeeded! Data URL length: {} chars",
            legacy_res.unwrap().len()
        );
    }

    #[test]
    fn playback_mode_hits_newest_eligible_cached_frame_without_seek() {
        use super::{CachedNv12Frame, DecodeFrameOptions, QualityTier, VideoColorMetadata};
        use std::path::PathBuf;
        use std::sync::Arc;

        let fixture =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/test_pattern.png");
        if !fixture.exists() {
            return;
        }

        let mut decoder = VideoDecoder::open(
            fixture
                .to_str()
                .expect("repository fixture path should be valid UTF-8"),
        )
        .expect("repository PNG fixture should open through FFmpeg");

        // Populate raw_nv12_cache with a frame at pts = 800
        decoder.raw_nv12_cache.push_back(CachedNv12Frame {
            pts: 800,
            y_plane: Arc::from(vec![42u8; 16]),
            uv_plane: Arc::from(vec![84u8; 8]),
            width: 4,
            height: 4,
            color: VideoColorMetadata::default(),
            quality: QualityTier::Full,
            is_approximate: false,
        });

        // Request a target timestamp whose pts is 820 (slightly ahead, within tolerance).
        // Playback mode must hit the newest eligible cached frame (at or before target)!
        let opts = DecodeFrameOptions {
            allow_keyframe_approx: false,
            quality: QualityTier::Full,
            is_playback: true,
            skip_hw_download: false,
            target_dimensions: None,
        };

        // Timestamp 820 in timebase
        let ts = 820.0 * decoder.time_base.0 as f64 / decoder.time_base.1 as f64;
        let (y, uv, w, h, _) = decoder
            .decode_frame_raw_nv12_with_options(ts, opts, || false)
            .expect("playback cache hit should succeed");

        assert_eq!(w, 4);
        assert_eq!(h, 4);
        assert_eq!(y[0], 42);
        assert_eq!(uv[0], 84);
        let activity = decoder.last_decode_activity();
        assert_eq!(activity.0, 0, "Seek count must be 0 for playback cache hit");
        assert_eq!(activity.1, 0, "Seek time must be 0 for playback cache hit");
        assert_eq!(
            activity.2, 0,
            "Decoded frames must be 0 for playback cache hit"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn metal_same_frame_cache_serves_repeated_queries_without_reseek() {
        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/vfr_5s_jitter.mp4");
        let mut decoder = VideoDecoder::open_hardware(
            fixture
                .to_str()
                .expect("repository fixture path should be valid UTF-8"),
        )
        .expect("vfr fixture should open with VideoToolbox");

        let opts = super::DecodeFrameOptions {
            allow_keyframe_approx: false,
            quality: crate::native_core::QualityTier::Full,
            is_playback: false,
            skip_hw_download: false,
            target_dimensions: None,
        };

        let mut c1 = super::VideoColorMetadata::default();
        let mut w1 = 0u32;
        let mut h1 = 0u32;
        let first = decoder
            .decode_frame_metal_macos(1.5, opts, || false, &mut c1, &mut w1, &mut h1)
            .expect("first metal decode should succeed");
        let shared1 = first.expect("vfr fixture should yield a MetalSharedFrame on macOS");

        let mut c2 = super::VideoColorMetadata::default();
        let mut w2 = 0u32;
        let mut h2 = 0u32;
        let second = decoder
            .decode_frame_metal_macos(1.5, opts, || false, &mut c2, &mut w2, &mut h2)
            .expect("second metal decode at same timestamp should succeed");
        let shared2 = second.expect("cached metal frame should return MetalSharedFrame");

        assert_eq!(w1, w2);
        assert_eq!(h1, h2);
        assert_eq!(
            shared1.pixel_buffer, shared2.pixel_buffer,
            "Repeated paused queries at same timestamp must retain/duplicate the cached CVPixelBuffer instead of re-decoding"
        );
        assert_eq!(
            decoder.last_demux_us(),
            0,
            "Cache hit must perform zero demux/seek"
        );
        let activity = decoder.last_decode_activity();
        assert_eq!(
            activity.0, 0,
            "Seek count must be 0 on same-frame Metal cache hit"
        );
        assert_eq!(
            activity.2, 0,
            "Decoded frame count must be 0 on same-frame Metal cache hit"
        );
        assert_eq!(activity.6, super::ServedFrom::ReadyCache);
    }

    #[test]
    fn test_decide_decoder_action_cold_start_seeks() {
        let pts_tolerance = 40;
        let forward_window = 2000;
        let backward_jitter_threshold = 80;

        assert_eq!(
            decide_decoder_action(
                true,
                -1,
                1000,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::Seek
        );
    }

    #[test]
    fn test_decide_decoder_action_generation_bump_seeks() {
        let pts_tolerance = 40;
        let forward_window = 2000;
        let backward_jitter_threshold = 80;

        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                1040,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                true
            ),
            DecoderSeekAction::Seek
        );
    }

    #[test]
    fn test_decide_decoder_action_small_backward_delta_playback_reuses_current() {
        let pts_tolerance = 40;
        let forward_window = 2000;
        let backward_jitter_threshold = 80;

        // Small backward jitter within threshold reuses current frame without seeking
        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                960,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::ReuseCurrent
        );
        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                920,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::ReuseCurrent
        );
    }

    #[test]
    fn test_decide_decoder_action_large_backward_jump_loop_wrap_seeks() {
        let pts_tolerance = 40;
        let forward_window = 2000;
        let backward_jitter_threshold = 80;

        // Timeline drag back or loop wrap (5000 -> 1000)
        assert_eq!(
            decide_decoder_action(
                true,
                5000,
                1000,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::Seek
        );
        // Jump exceeding backward jitter threshold
        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                800,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::Seek
        );
    }

    #[test]
    fn test_decide_decoder_action_sequential_forward_playback_decodes_forward() {
        let pts_tolerance = 40;
        let forward_window = 2000;
        let backward_jitter_threshold = 80;

        // Small forward delta within tolerance reuses current
        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                1020,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::ReuseCurrent
        );

        // Forward progress decodes forward sequentially
        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                1100,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::DecodeForward
        );
    }

    #[test]
    fn test_decide_decoder_action_large_forward_gap_seeks_to_keyframe() {
        let pts_tolerance = 40;
        let forward_window = 2000;
        let backward_jitter_threshold = 80;

        // Large forward gap beyond window seeks to avoid walking GOP
        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                10000,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::Seek
        );
    }

    #[test]
    fn test_decide_decoder_action_paused_seek_and_scrub_exact_frame_correctness() {
        let pts_tolerance = 40;
        let forward_window = 2000;
        let backward_jitter_threshold = 80;

        // Backward delta exceeding tolerance must seek (no backward jitter allowance)
        assert_eq!(
            decide_decoder_action(
                false,
                1000,
                900,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::Seek
        );

        // Small delta within tolerance reuses
        assert_eq!(
            decide_decoder_action(
                false,
                1000,
                1020,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::ReuseCurrent
        );

        // Forward delta within window decodes forward
        assert_eq!(
            decide_decoder_action(
                false,
                1000,
                1200,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::DecodeForward
        );

        // Forward delta beyond window seeks
        assert_eq!(
            decide_decoder_action(
                false,
                1000,
                5000,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::Seek
        );
    }

    #[test]
    fn test_eligible_playback_frame_never_from_the_future() {
        let backward_jitter_threshold: i64 = 80;
        let target_pts: i64 = 1000;

        let candidate_pts: [i64; 5] = [920, 960, 1000, 1005, 1020];

        let eligible: Vec<i64> = candidate_pts
            .into_iter()
            .filter(|pts| {
                *pts <= target_pts && target_pts.saturating_sub(*pts) <= backward_jitter_threshold
            })
            .collect();

        assert_eq!(eligible, vec![920, 960, 1000]);
        let latest_eligible = eligible.into_iter().max().unwrap();
        assert_eq!(latest_eligible, 1000);
        assert!(latest_eligible <= target_pts);
    }

    /// Regression guard: a decoder in steady-state forward playback at ~2.5 frames
    /// per request must choose `DecodeForward`, not `Seek`, even when that delta is
    /// larger than `pts_tolerance`. The `forward_window` absorbs normal clock drift.
    /// Separately, a delta of exactly `forward_window + 1` must still choose `Seek`.
    #[test]
    fn test_decide_decoder_action_persistent_lag_does_not_thrash_seeks() {
        // Simulate 25 FPS source in a 12800 tick/second timebase:
        //   pts_tolerance ≈ 0.95 * (12800/25) ≈ 486 ticks
        //   forward_window (warm, 3+ sequential hits) = 2 s * 12800 = 25600 ticks
        let pts_tolerance: i64 = 486;
        let forward_window: i64 = 25600;
        let backward_jitter_threshold: i64 = pts_tolerance;

        // Steady playback at ~2.5 source frames per rendered frame = ~512 ticks.
        // 512 > pts_tolerance (486) so the action must be DecodeForward, not
        // ReuseCurrent or Seek.
        let steady_delta: i64 = 512;
        assert_eq!(
            decide_decoder_action(
                true,
                0,
                steady_delta,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::DecodeForward,
            "steady 2.5-frame delta must decode forward, not seek"
        );

        // delta == forward_window: last valid forward-decode step before seeking.
        assert_eq!(
            decide_decoder_action(
                true,
                0,
                forward_window,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::DecodeForward,
            "delta == forward_window must still decode forward"
        );

        // delta == forward_window + 1: first step beyond window, must seek.
        assert_eq!(
            decide_decoder_action(
                true,
                0,
                forward_window + 1,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::Seek,
            "delta == forward_window + 1 must seek, not decode forward"
        );
    }

    /// Verify that the tightened backward_jitter_threshold (1× frame duration, not
    /// 2×) rejects a delta larger than one frame, which was previously accepted.
    #[test]
    fn test_backward_jitter_threshold_is_one_frame_not_two() {
        let pts_tolerance: i64 = 486;
        let forward_window: i64 = 25600;
        let backward_jitter_threshold: i64 = pts_tolerance; // 1× frame only

        // Backward delta within 1 frame (current=1000, target=520 → delta=-480).
        // -480 abs is within pts_tolerance 486, so should reuse.
        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                520,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::ReuseCurrent,
            "backward delta within 1 frame must reuse current"
        );

        // Backward delta of exactly 2× pts_tolerance + 1 (was accepted before
        // tightening, must seek with 1× threshold).
        let target = 1000 - pts_tolerance * 2 - 1;
        assert_eq!(
            decide_decoder_action(
                true,
                1000,
                target,
                pts_tolerance,
                forward_window,
                backward_jitter_threshold,
                false
            ),
            DecoderSeekAction::Seek,
            "backward delta of 2× frame duration must seek with 1× threshold"
        );
    }

    // =========================================================================
    // STEP 2 ACCEPTANCE CRITERIA: ALPHA-CAPABLE MEDIA DECODING TESTS
    // =========================================================================
    mod alpha_capable_decoder_tests {
        use super::super::{
            convert_straight_to_premultiplied, ffmpeg_pixel_format_has_alpha, AlphaMode,
            PixelFormat, VideoDecoder,
        };
        use ffmpeg_next as ffmpeg;
        use std::path::PathBuf;
        use std::time::Instant;

        fn fixture_path() -> PathBuf {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../tests/fixtures/test-effect-fixture.mov")
        }

        #[test]
        fn test_1_yuva444p12le_fixture_decodes_successfully() {
            let fixture = fixture_path();
            assert!(
                fixture.exists(),
                "test-effect-fixture.mov fixture must exist"
            );

            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap())
                .expect("Failed to open test-effect-fixture.mov");

            assert_eq!(decoder.width, 640);
            assert_eq!(decoder.height, 360);
            assert!(decoder.duration >= 1.9 && decoder.duration <= 2.1);

            let frame = decoder
                .decode_video_frame(0.0)
                .expect("Decode frame 0 failed");
            assert_eq!(frame.width, 640);
            assert_eq!(frame.height, 360);
            assert_eq!(frame.pixel_format, PixelFormat::Rgba8);
            assert_eq!(frame.data.len(), 640 * 360 * 4);
            assert!(frame.has_alpha(), "Frame must carry alpha");
        }

        #[test]
        fn test_2_dynamic_pixel_format_detection_and_alpha_presence() {
            let fixture = fixture_path();
            assert!(fixture.exists());

            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();
            assert!(decoder.has_alpha(), "Decoder must report alpha capability");

            let frame = decoder.decode_video_frame(0.0).unwrap();
            assert_eq!(frame.source_pixel_format, "yuva444p12le");
            assert_eq!(frame.alpha_mode, AlphaMode::Straight);

            // Unit test dynamic format inspection on diverse FFmpeg pixel formats
            assert!(ffmpeg_pixel_format_has_alpha(
                ffmpeg::format::Pixel::YUVA444P12LE
            ));
            assert!(ffmpeg_pixel_format_has_alpha(
                ffmpeg::format::Pixel::YUVA444P10LE
            ));
            assert!(ffmpeg_pixel_format_has_alpha(
                ffmpeg::format::Pixel::YUVA420P
            ));
            assert!(ffmpeg_pixel_format_has_alpha(ffmpeg::format::Pixel::RGBA));
            assert!(ffmpeg_pixel_format_has_alpha(ffmpeg::format::Pixel::BGRA));
            assert!(!ffmpeg_pixel_format_has_alpha(
                ffmpeg::format::Pixel::YUV420P
            ));
            assert!(!ffmpeg_pixel_format_has_alpha(ffmpeg::format::Pixel::NV12));
            assert!(!ffmpeg_pixel_format_has_alpha(ffmpeg::format::Pixel::RGB24));
        }

        #[test]
        fn test_3_alpha_survives_conversion_to_canonical_rgba() {
            let fixture = fixture_path();
            assert!(fixture.exists());

            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();
            let frame = decoder.decode_video_frame(0.0).unwrap();

            // Verify alpha channel survived libswscale conversion into canonical RGBA
            let mut has_transparent = false;
            let mut has_opaque = false;
            let mut has_semi = false;

            for y in (0..360).step_by(10) {
                for x in (0..640).step_by(10) {
                    let p = frame.get_pixel(x, y);
                    if p[3] == 0 {
                        has_transparent = true;
                    } else if p[3] == 255 {
                        has_opaque = true;
                    } else if p[3] >= 120 && p[3] <= 136 {
                        has_semi = true;
                    }
                }
            }

            assert!(has_transparent, "Transparent pixels must survive");
            assert!(has_opaque, "Opaque pixels must survive");
            assert!(has_semi, "Semitransparent pixels must survive");
        }

        #[test]
        fn test_4_straight_to_premultiplied_math_and_idempotence() {
            // Unit test mathematical rounding: (C * A + 127) / 255
            let mut buffer = vec![
                // 1. Transparent: [255, 100, 50, 0] -> [0, 0, 0, 0]
                255, 100, 50, 0,
                // 2. Fully opaque: [254, 12, 34, 255] -> [254, 12, 34, 255]
                254, 12, 34, 255, // 3. 50% semi: [0, 0, 254, 128] -> [0, 0, 127, 128]
                0, 0, 254, 128,
                // 4. Gradient sample: [0, 255, 0, 64] -> (255 * 64 + 127)/255 = 64 -> [0, 64, 0, 64]
                0, 255, 0, 64,
            ];

            convert_straight_to_premultiplied(&mut buffer);

            assert_eq!(&buffer[0..4], &[0, 0, 0, 0], "Transparent pixel zeroed");
            assert_eq!(&buffer[4..8], &[254, 12, 34, 255], "Opaque unchanged");
            assert_eq!(
                &buffer[8..12],
                &[0, 0, 127, 128],
                "Semi correctly premultiplied"
            );
            assert_eq!(
                &buffer[12..16],
                &[0, 64, 0, 64],
                "Gradient correctly premultiplied"
            );

            // Test frame methods and idempotence (no double-premultiplication)
            let fixture = fixture_path();
            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();
            let mut frame = decoder.decode_video_frame(0.0).unwrap();
            assert_eq!(frame.alpha_mode, AlphaMode::Straight);

            let initial_semi = frame.get_pixel(160, 270);
            frame.to_premultiplied();
            assert_eq!(frame.alpha_mode, AlphaMode::Premultiplied);
            let premult_semi = frame.get_pixel(160, 270);
            assert_eq!(premult_semi[3], initial_semi[3]);
            assert!(premult_semi[2] <= initial_semi[2]);

            // Second call MUST be a no-op!
            frame.to_premultiplied();
            let second_call_semi = frame.get_pixel(160, 270);
            assert_eq!(
                premult_semi, second_call_semi,
                "to_premultiplied must be idempotent"
            );
        }

        #[test]
        fn test_5_transparent_semi_opaque_reference_values() {
            let fixture = fixture_path();
            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();
            let frame = decoder.decode_video_frame(0.0).unwrap();

            // 1. Top-left: transparent (alpha = 0)
            let tl = frame.get_pixel(10, 10);
            let tl_center = frame.get_pixel(160, 90);
            assert_eq!(tl[3], 0, "Top-left corner must be transparent");
            assert_eq!(tl_center[3], 0, "Top-left center must be transparent");

            // 2. Top-right: opaque red (alpha = 255, R >= 250)
            let tr = frame.get_pixel(630, 10);
            let tr_center = frame.get_pixel(480, 90);
            assert_eq!(tr[3], 255, "Top-right corner must be opaque");
            assert!(tr[0] >= 250, "Top-right must be red");
            assert_eq!(tr_center[3], 255);
            assert!(tr_center[0] >= 250);

            // 3. Bottom-left: semi blue (alpha ~ 128, B >= 250 in straight alpha)
            let bl = frame.get_pixel(10, 350);
            let bl_center = frame.get_pixel(160, 270);
            assert!(
                (bl[3] as i32 - 128).abs() <= 2,
                "Bottom-left alpha must be ~128"
            );
            assert!(
                bl[2] >= 250,
                "Bottom-left blue in straight alpha must be >= 250"
            );
            assert!((bl_center[3] as i32 - 128).abs() <= 2);
            assert!(bl_center[2] >= 250);

            // 4. Bottom-right: gradient green (G >= 250, alpha ~ 128 at center)
            let br_center = frame.get_pixel(480, 270);
            assert!((br_center[3] as i32 - 128).abs() <= 4);
            assert!(br_center[1] >= 250);
        }

        #[test]
        fn test_6_random_seeking_frames_0_15_30_45_59() {
            let fixture = fixture_path();
            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();

            // Test non-sequential seeking order
            let seek_frames = [30, 0, 59, 15, 45];
            for &f in &seek_frames {
                let ts = (f as f64) / 30.0;
                let frame = decoder
                    .decode_video_frame(ts)
                    .unwrap_or_else(|e| panic!("Failed to seek and decode frame {}: {}", f, e));
                assert_eq!(frame.width, 640);
                assert_eq!(frame.height, 360);
                assert!(frame.has_alpha(), "Frame {} must have alpha", f);
            }
        }

        #[test]
        fn test_7_timestamps_timebase_and_frame_ordering() {
            let fixture = fixture_path();
            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();

            let (tb_num, tb_den) = (decoder.time_base.0, decoder.time_base.1);
            assert!(tb_num > 0 && tb_den > 0);

            let mut prev_pts: Option<i64> = None;
            for f in 0..10 {
                let ts = (f as f64) / 30.0;
                let frame = decoder.decode_video_frame(ts).unwrap();
                assert_eq!(frame.time_base, (tb_num, tb_den));
                if let Some(prev) = prev_pts {
                    assert!(
                        frame.pts >= prev,
                        "PTS must increase monotonically: {} vs {}",
                        frame.pts,
                        prev
                    );
                }
                prev_pts = Some(frame.pts);
            }
        }

        #[test]
        fn test_8_existing_non_alpha_video_decoding_regression() {
            let fixture = fixture_path();
            let mut legacy_decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();
            let mut canonical_decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();

            // Legacy decode_frame returns raw bytes matching DecodedVideoFrame.data.
            // Use fresh decoders so the second call at t=0.0 does not advance past frame 0
            // due to the intentional sequential pts_tolerance window.
            let legacy_bytes = legacy_decoder
                .decode_frame(0.0, 640, 360)
                .expect("Legacy decode_frame");
            let canonical_frame = canonical_decoder
                .decode_video_frame_scaled(0.0, 640, 360)
                .expect("Canonical decode_video_frame");

            assert_eq!(legacy_bytes.len(), canonical_frame.data.len());
            assert_eq!(
                legacy_bytes, canonical_frame.data,
                "Legacy decode_frame must match canonical data"
            );
        }

        #[test]
        fn test_decoder_same_instance_idempotency() {
            let fixture = fixture_path();
            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();

            // Same timestamp x3 on the same decoder instance
            let f0_a = decoder.decode_video_frame_scaled(0.0, 640, 360).expect("t=0.0 #1");
            let f0_b = decoder.decode_video_frame_scaled(0.0, 640, 360).expect("t=0.0 #2");
            let f0_c = decoder.decode_video_frame_scaled(0.0, 640, 360).expect("t=0.0 #3");
            assert_eq!(f0_a.data, f0_b.data, "decode(0.0) #2 differed from #1 on same instance");
            assert_eq!(f0_a.data, f0_c.data, "decode(0.0) #3 differed from #1 on same instance");

            // Non-zero timestamp x3 on the same decoder instance
            let f5_a = decoder.decode_video_frame_scaled(0.5, 640, 360).expect("t=0.5 #1");
            let f5_b = decoder.decode_video_frame_scaled(0.5, 640, 360).expect("t=0.5 #2");
            let f5_c = decoder.decode_video_frame_scaled(0.5, 640, 360).expect("t=0.5 #3");
            assert_eq!(f5_a.data, f5_b.data, "decode(0.5) #2 differed from #1 on same instance");
            assert_eq!(f5_a.data, f5_c.data, "decode(0.5) #3 differed from #1 on same instance");

            // t, t + delta, t again on the same decoder instance
            let t1_a = decoder.decode_video_frame_scaled(0.2, 640, 360).expect("t=0.2 #1");
            let _t2 = decoder.decode_video_frame_scaled(0.7, 640, 360).expect("t=0.7");
            let t1_b = decoder.decode_video_frame_scaled(0.2, 640, 360).expect("t=0.2 #2");
            assert_eq!(t1_a.data, t1_b.data, "decode(0.2) after 0.7 differed from first decode(0.2)");

            // Same sequence via legacy decode_frame wrapper
            let l0_a = decoder.decode_frame(0.0, 640, 360).expect("legacy t=0.0 #1");
            let l0_b = decoder.decode_frame(0.0, 640, 360).expect("legacy t=0.0 #2");
            let l0_c = decoder.decode_frame(0.0, 640, 360).expect("legacy t=0.0 #3");
            assert_eq!(l0_a, l0_b, "legacy decode_frame(0.0) #2 differed from #1");
            assert_eq!(l0_a, l0_c, "legacy decode_frame(0.0) #3 differed from #1");
            assert_eq!(l0_a, f0_a.data, "legacy decode_frame(0.0) differed from canonical");
        }

        #[test]
        fn test_9_memory_ownership_and_safe_lifetimes() {
            let fixture = fixture_path();
            let frame = {
                let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();
                decoder.decode_video_frame(0.0).unwrap()
            }; // decoder dropped here

            // Buffer survives decoder drop with correct capacity and data
            assert_eq!(frame.data.len(), 640 * 360 * 4);
            let pixel = frame.get_pixel(480, 90);
            assert_eq!(pixel[3], 255);
            assert!(pixel[0] >= 250);
        }

        #[test]
        fn test_10_benchmark_measurements_methodology() {
            let fixture = fixture_path();
            let mut decoder = VideoDecoder::open(fixture.to_str().unwrap()).unwrap();

            // Warmup
            let _ = decoder.decode_video_frame(0.0).unwrap();

            let n_frames = 30;
            let start = Instant::now();
            let mut total_premul_us = 0u128;

            for f in 0..n_frames {
                let ts = (f as f64) / 30.0;
                let mut frame = decoder.decode_video_frame(ts).unwrap();
                let p_start = Instant::now();
                frame.to_premultiplied();
                total_premul_us += p_start.elapsed().as_micros();
            }

            let total_elapsed = start.elapsed();
            let total_ms = total_elapsed.as_secs_f64() * 1000.0;
            let avg_ms_per_frame = total_ms / (n_frames as f64);
            let premul_ms_per_frame = (total_premul_us as f64) / (n_frames as f64 * 1000.0);

            let frame_budget_30fps = 33.333; // ms
            let realtime_multiplier = frame_budget_30fps / avg_ms_per_frame;

            println!("\n=== Step 2 Benchmark Measurements ===");
            println!("  Frames evaluated (640x360): {}", n_frames);
            println!("  Total elapsed (640x360): {:.2} ms", total_ms);
            println!(
                "  Average frame decode + scale latency (640x360): {:.2} ms/frame",
                avg_ms_per_frame
            );
            println!(
                "  Alpha premultiplication latency (640x360): {:.4} ms/frame",
                premul_ms_per_frame
            );
            println!(
                "  Real-time throughput (640x360): {:.1}x real-time (budget: {:.2} ms/frame)",
                realtime_multiplier, frame_budget_30fps
            );

            // Also benchmark 1920x1080 scaled decode
            let start_1080p = Instant::now();
            let n_1080p = 10;
            for f in 0..n_1080p {
                let ts = (f as f64) / 30.0;
                let mut frame_1080p = decoder.decode_video_frame_scaled(ts, 1920, 1080).unwrap();
                frame_1080p.to_premultiplied();
            }
            let total_1080p_ms = start_1080p.elapsed().as_secs_f64() * 1000.0;
            let avg_1080p_ms = total_1080p_ms / (n_1080p as f64);
            let realtime_1080p = frame_budget_30fps / avg_1080p_ms;
            println!(
                "  1080p scaled decode + premul: {:.2} ms/frame ({:.1}x real-time)",
                avg_1080p_ms, realtime_1080p
            );

            #[cfg(debug_assertions)]
            let max_latency_ms = 33.333; // In unoptimized debug build, must meet real-time frame budget
            #[cfg(not(debug_assertions))]
            let max_latency_ms = 10.0; // In release build, must be well under 10ms

            assert!(
                avg_ms_per_frame < max_latency_ms,
                "Average frame latency {:.2} ms must be < {:.2}ms",
                avg_ms_per_frame,
                max_latency_ms
            );
            assert!(
                realtime_multiplier >= 1.0,
                "Real-time multiplier {:.1}x must exceed 1.0x",
                realtime_multiplier
            );
        }
    }

    #[test]
    fn skip_frame_mode_enables_nonref_only_for_forward_high_speed_shuttle() {
        use crate::filmstrip_engine::decoder::select_decoder_skip_frame_mode;
        use ffmpeg_next as ffmpeg;

        // High-speed forward shuttle (>= 2x): skip non-reference (B) frames
        assert_eq!(
            select_decoder_skip_frame_mode(true, true, false),
            ffmpeg::ffi::AVDiscard::AVDISCARD_NONREF
        );
        // Normal 1x forward playback: full frame accuracy
        assert_eq!(
            select_decoder_skip_frame_mode(true, false, false),
            ffmpeg::ffi::AVDiscard::AVDISCARD_DEFAULT
        );
        // Reverse playback / reverse shuttle: never drop reference/non-ref frames blindly
        assert_eq!(
            select_decoder_skip_frame_mode(true, true, true),
            ffmpeg::ffi::AVDiscard::AVDISCARD_DEFAULT
        );
        // Paused seek / scrub: full default (keyframe fast path handles scrub separately)
        assert_eq!(
            select_decoder_skip_frame_mode(false, true, false),
            ffmpeg::ffi::AVDiscard::AVDISCARD_DEFAULT
        );
        assert_eq!(
            select_decoder_skip_frame_mode(false, false, false),
            ffmpeg::ffi::AVDiscard::AVDISCARD_DEFAULT
        );
    }
}

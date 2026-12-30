#[cfg(test)]
mod tests {
    use crate::commands::export::*;

    #[test]
    fn volume_automation_expression_contains_rebased_linear_and_exponential_segments() {
        let expression = build_automation_volume_expression(&[
            ExportAudioKeyframe {
                time: 0.0,
                gain: 0.5,
                easing: Some("linear".to_string()),
            },
            ExportAudioKeyframe {
                time: 1.0,
                gain: 1.0,
                easing: Some("linear".to_string()),
            },
            ExportAudioKeyframe {
                time: 2.0,
                gain: 0.25,
                easing: Some("exponential".to_string()),
            },
        ])
        .expect("automation expression");

        assert!(expression.contains("if(lt(t\\,2.000000)"));
        assert!(expression.contains("pow("));
        assert!(expression.contains("0.500000"));
    }

    #[test]
    fn test_cly_bug_003_export_audio_amix_normalize_zero() {
        let clips = vec![
            ExportAudioClip {
                path: "/path/to/voice.mp3".to_string(),
                start_time: 0.0,
                duration: 5.0,
                volume: 1.0,
                trim_in: 0.0,
                speed: None,
                preserve_pitch: None,
                reverse: None,
                fade_in: None,
                fade_out: None,
                fade_in_curve: None,
                fade_out_curve: None,
                eq_low: None,
                eq_mid: None,
                eq_high: None,
                pan: None,
                noise_suppression: None,
                de_esser: None,
                voice_changer: None,
                volume_keyframes: None,
                channel_map: None,
                channel_mode: None,
                downmix: None,
            },
            ExportAudioClip {
                path: "/path/to/music.mp3".to_string(),
                start_time: 1.0,
                duration: 4.0,
                volume: 0.8,
                trim_in: 0.0,
                speed: None,
                preserve_pitch: None,
                reverse: None,
                fade_in: None,
                fade_out: None,
                fade_in_curve: None,
                fade_out_curve: None,
                eq_low: None,
                eq_mid: None,
                eq_high: None,
                pan: None,
                noise_suppression: None,
                de_esser: None,
                voice_changer: None,
                volume_keyframes: None,
                channel_map: None,
                channel_mode: None,
                downmix: None,
            },
        ];

        let filter_complex = build_export_audio_filter_complex(&clips, 5.0, "h264");

        // CLY-BUG-003: amix must specify normalize=0 to avoid automatic attenuation
        assert!(
            filter_complex.contains("amix=inputs=3:duration=longest:normalize=0[a]"),
            "Expected amix filter to specify normalize=0, but got: {}",
            filter_complex
        );
        assert!(
            filter_complex.contains("[0:v]scale=out_color_matrix=bt709:out_range=tv[v];"),
            "Expected Rec.709 limited-range conversion in export filter_complex, got: {}",
            filter_complex
        );
        assert!(
            !filter_complex.contains(":normalize=1"),
            "amix must never normalize=1 in Clypra export"
        );
    }

    #[test]
    fn test_export_video_scale_filter_both_branches_and_gif_exclusion() {
        let expected = "scale=out_color_matrix=bt709:out_range=tv";
        for yuv_codec in ["h264", "h265", "hevc", "prores", "vp9", "webm"] {
            assert_eq!(
                export_video_scale_filter(yuv_codec),
                Some(expected),
                "video-only branch must convert RGBA->BT.709 TV range for {yuv_codec}"
            );
            let fc = build_export_audio_filter_complex(&[], 2.0, yuv_codec);
            assert!(
                fc.starts_with(&format!("[0:v]{expected}[v];")),
                "audio-mix branch must emit BT.709 TV conversion for {yuv_codec}, got: {fc}"
            );
        }

        for rgb_codec in ["gif", "png", "bmp", "tiff", "rgba", "rgb24"] {
            assert_eq!(
                export_video_scale_filter(rgb_codec),
                None,
                "RGB/palette codec {rgb_codec} must never receive out_range=tv"
            );
            let fc = build_export_audio_filter_complex(&[], 2.0, rgb_codec);
            assert!(
                !fc.contains("out_range=tv") && fc.starts_with("[0:v]null[v];"),
                "audio-mix branch must not emit out_range=tv for {rgb_codec}, got: {fc}"
            );
        }
    }

    #[test]
    fn test_gif_palette_filter_preserves_grey_128() {
        assert!(
            GIF_PALETTE_FILTER.contains("palettegen")
                && GIF_PALETTE_FILTER.contains("paletteuse")
                && !GIF_PALETTE_FILTER.contains("out_range=tv"),
            "GIF filter must use palettegen/paletteuse without out_range=tv"
        );
        let dir = std::env::temp_dir().join(format!("clypra-gif-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let raw_path = dir.join("g128.rgba");
        let gif_path = dir.join("g128.gif");
        let pixel = [128u8, 128u8, 128u8, 255u8];
        let mut raw = Vec::with_capacity(64 * 64 * 4);
        for _ in 0..(64 * 64) {
            raw.extend_from_slice(&pixel);
        }
        std::fs::write(&raw_path, raw).expect("write raw rgba");

        let enc = std::process::Command::new("ffmpeg")
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgba",
                "-s",
                "64x64",
                "-r",
                "10",
                "-i",
                raw_path.to_str().unwrap(),
                "-vf",
                GIF_PALETTE_FILTER,
                "-c:v",
                "gif",
                "-loop",
                "0",
                gif_path.to_str().unwrap(),
            ])
            .status();
        if let Ok(status) = enc {
            if status.success() {
                let dec = std::process::Command::new("ffmpeg")
                    .args([
                        "-v",
                        "error",
                        "-i",
                        gif_path.to_str().unwrap(),
                        "-frames:v",
                        "1",
                        "-f",
                        "rawvideo",
                        "-pix_fmt",
                        "rgb24",
                        "-",
                    ])
                    .output()
                    .expect("decode gif");
                assert!(dec.status.success());
                assert!(dec.stdout.len() >= 3);
                assert_eq!(&dec.stdout[0..3], &[128, 128, 128]);
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_select_gif_video_filter_oom_guard() {
        // 10s 720p@15fps = 150 frames -> 552,960,000 bytes (under 1 GB cap)
        assert_eq!(
            select_gif_video_filter(1280, 720, 150),
            Some(GIF_PALETTE_FILTER)
        );
        // Exact boundary fits
        assert_eq!(
            select_gif_video_filter(1000, 1000, 250),
            Some(GIF_PALETTE_FILTER)
        );
        // One frame over boundary falls back to streaming GIF encoder
        assert_eq!(select_gif_video_filter(1000, 1000, 251), None);
        // 30s 1080p@15fps = 450 frames -> 3,732,480,000 bytes (exceeds 1 GB cap)
        assert_eq!(select_gif_video_filter(1920, 1080, 450), None);
        // Overflow safety via saturating_mul
        assert_eq!(select_gif_video_filter(7680, 4320, u64::MAX), None);
    }

    #[test]
    fn test_export_audio_speed_filter_chain() {
        assert_eq!(build_atempo_filter_chain(2.0), "atempo=2.0000");
        assert_eq!(build_atempo_filter_chain(4.0), "atempo=2.0,atempo=2.0000");
        assert_eq!(build_atempo_filter_chain(0.25), "atempo=0.5,atempo=0.5000");

        let clip_2x = ExportAudioClip {
            path: "/path/to/voice.mp3".to_string(),
            start_time: 1.0,
            duration: 5.0,
            trim_in: 0.0,
            speed: Some(2.0),
            preserve_pitch: Some(true),
            reverse: None,
            volume: 1.0,
            fade_in: None,
            fade_out: None,
            fade_in_curve: None,
            fade_out_curve: None,
            eq_low: None,
            eq_mid: None,
            eq_high: None,
            pan: None,
            noise_suppression: None,
            de_esser: None,
            voice_changer: None,
            volume_keyframes: None,
            channel_map: None,
            channel_mode: None,
            downmix: None,
        };

        let filter = build_export_audio_filter_complex(&[clip_2x], 10.0, "h264");
        // atrim must cover 5.0 * 2.0 = 10.0 seconds of source audio
        assert!(filter.contains("atrim=start=0.000:end=10.000"));
        // atempo filter must be included
        assert!(filter.contains("atempo=2.0000"));
    }

    fn base_test_config() -> ExportConfig {
        ExportConfig {
            output_path: "/tmp/test_export.mp4".to_string(),
            width: 1920,
            height: 1080,
            frame_rate: 30.0,
            total_frames: 90,
            codec: "h264".to_string(),
            preset: "medium".to_string(),
            crf: 23,
            pixel_format: "yuv420p".to_string(),
            audio_clips: None,
        }
    }

    #[test]
    fn test_validate_compositor_export_config_valid() {
        let config = base_test_config();
        assert!(validate_compositor_export_config(&config).is_ok());
    }

    #[test]
    fn test_validate_compositor_export_config_invalid_dimensions() {
        let mut config = base_test_config();
        config.width = 0;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid export dimensions"));

        config.width = 1920;
        config.height = 0;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid export dimensions"));

        config.width = 8000;
        config.height = 1080;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Export dimensions too large"));
    }

    #[test]
    fn test_validate_compositor_export_config_invalid_frame_rate() {
        let mut config = base_test_config();
        config.frame_rate = 0.0;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid frame rate"));

        config.frame_rate = -24.0;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid frame rate"));

        config.frame_rate = f64::NAN;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid frame rate"));

        config.frame_rate = f64::INFINITY;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid frame rate"));

        config.frame_rate = 300.0;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid frame rate"));
    }

    #[test]
    fn test_validate_compositor_export_config_zero_frames() {
        let mut config = base_test_config();
        config.total_frames = 0;
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("total_frames must be greater than 0"));
    }

    #[test]
    fn test_validate_compositor_export_config_empty_output_path() {
        let mut config = base_test_config();
        config.output_path = "   ".to_string();
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("output_path cannot be empty"));
    }

    #[test]
    fn test_validate_compositor_export_config_audio_bounds() {
        let mut config = base_test_config();
        config.audio_clips = Some(vec![ExportAudioClip {
            path: "/tmp/audio.mp3".to_string(),
            start_time: 0.0,
            duration: -1.0,
            trim_in: 0.0,
            speed: None,
            preserve_pitch: None,
            reverse: None,
            volume: 1.0,
            fade_in: None,
            fade_out: None,
            fade_in_curve: None,
            fade_out_curve: None,
            pan: None,
            eq_low: None,
            eq_mid: None,
            eq_high: None,
            noise_suppression: None,
            de_esser: None,
            voice_changer: None,
            volume_keyframes: None,
            channel_mode: None,
            downmix: None,
            channel_map: None,
        }]);
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid audio clip duration"));

        let mut config = base_test_config();
        config.audio_clips = Some(vec![ExportAudioClip {
            path: "/tmp/audio.mp3".to_string(),
            start_time: -0.5,
            duration: 1.0,
            trim_in: 0.0,
            speed: None,
            preserve_pitch: None,
            reverse: None,
            volume: 1.0,
            fade_in: None,
            fade_out: None,
            fade_in_curve: None,
            fade_out_curve: None,
            pan: None,
            eq_low: None,
            eq_mid: None,
            eq_high: None,
            noise_suppression: None,
            de_esser: None,
            voice_changer: None,
            volume_keyframes: None,
            channel_mode: None,
            downmix: None,
            channel_map: None,
        }]);
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid audio clip start_time"));

        let mut config = base_test_config();
        config.audio_clips = Some(vec![ExportAudioClip {
            path: "/tmp/audio.mp3".to_string(),
            start_time: 0.0,
            duration: 1.0,
            trim_in: 0.0,
            speed: None,
            preserve_pitch: None,
            reverse: None,
            volume: 1.0,
            fade_in: None,
            fade_out: None,
            fade_in_curve: None,
            fade_out_curve: None,
            pan: Some(2.5),
            eq_low: None,
            eq_mid: None,
            eq_high: None,
            noise_suppression: None,
            de_esser: None,
            voice_changer: None,
            volume_keyframes: None,
            channel_mode: None,
            downmix: None,
            channel_map: None,
        }]);
        assert!(validate_compositor_export_config(&config)
            .unwrap_err()
            .contains("Invalid audio clip pan"));
    }

    #[tokio::test]
    async fn test_atomic_or_copy_commit_success() {
        let dir = std::env::temp_dir().join(format!("clypra-test-commit-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();

        let src = dir.join("test_src.tmp");
        let dst = dir.join("subdir").join("test_dst.mp4");

        tokio::fs::write(&src, b"video_data_123").await.unwrap();
        assert!(src.exists());

        let res = atomic_or_copy_commit(&src, &dst).await;
        assert!(res.is_ok(), "Commit failed: {:?}", res);
        assert!(!src.exists(), "Source should have been renamed or removed");
        assert!(dst.exists(), "Destination should exist");
        let data = tokio::fs::read(&dst).await.unwrap();
        assert_eq!(data, b"video_data_123");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[test]
    fn test_smoke_test_normalized_t_underflow_guard() {
        let total_frames = 1u32;
        let t = if total_frames > 1 {
            0.0 / (total_frames - 1) as f64
        } else {
            0.0
        };
        assert_eq!(t, 0.0);

        let total_frames = 0u32;
        let t = if total_frames > 1 {
            0.0 / (total_frames - 1) as f64
        } else {
            0.0
        };
        assert_eq!(t, 0.0);

        let total_frames = 5u32;
        let t0 = 0.0 / (total_frames - 1) as f64;
        let t_last = 4.0 / (total_frames - 1) as f64;
        assert_eq!(t0, 0.0);
        assert_eq!(t_last, 1.0);
    }

    /// GPU rendering tests — require a real hardware adapter.
    /// Run locally with: cargo test -- --ignored
    #[tokio::test]
    #[ignore = "requires GPU hardware — run with cargo test -- --ignored"]
    async fn test_run_wgpu_smoke_test() {
        let test_output = std::env::temp_dir().join("wgpu_smoke_test.mp4");
        let path_str = test_output.to_string_lossy().to_string();

        let result = run_wgpu_smoke_test(path_str.clone()).await;
        assert!(result.is_ok(), "wgpu smoke test failed: {:?}", result.err());

        let metadata = std::fs::metadata(&test_output);
        assert!(metadata.is_ok(), "Exported MP4 file does not exist");
        assert!(metadata.unwrap().len() > 0, "Exported MP4 file is 0 bytes");

        println!(
            "Successfully generated native single-rectangle MP4 at: {}",
            path_str
        );
    }

    #[tokio::test]
    #[ignore = "requires GPU hardware — run with cargo test -- --ignored"]
    async fn test_native_document_wgpu_export() {
        let fixture_json = include_str!("../../fixtures/basic_rectangle_doc.json");
        let test_output = std::env::temp_dir().join("native_doc_wgpu_export.mp4");
        let path_str = test_output.to_string_lossy().to_string();

        let result =
            run_native_document_wgpu_export(fixture_json.to_string(), path_str.clone()).await;
        assert!(
            result.is_ok(),
            "Native OverlayDocument wgpu export failed: {:?}",
            result.err()
        );

        let metadata = std::fs::metadata(&test_output);
        assert!(
            metadata.is_ok(),
            "Exported MP4 file from OverlayDocument does not exist"
        );
        assert!(
            metadata.unwrap().len() > 0,
            "Exported MP4 file from OverlayDocument is 0 bytes"
        );

        println!(
            "Successfully rendered & exported OverlayDocument fixture to MP4: {}",
            path_str
        );
    }

    #[tokio::test]
    #[ignore = "requires GPU hardware — run with cargo test -- --ignored"]
    async fn test_revenue_data_story_wgpu_export() {
        let fixture_json = include_str!("../../fixtures/revenue_data_story_doc.json");
        let test_output = std::env::temp_dir().join("revenue_story_wgpu_export.mp4");
        let path_str = test_output.to_string_lossy().to_string();

        let result =
            run_native_document_wgpu_export(fixture_json.to_string(), path_str.clone()).await;
        assert!(
            result.is_ok(),
            "Native Revenue Data Story wgpu export failed: {:?}",
            result.err()
        );

        let metadata = std::fs::metadata(&test_output);
        assert!(
            metadata.is_ok(),
            "Exported Revenue Data Story MP4 file does not exist"
        );
        assert!(
            metadata.unwrap().len() > 0,
            "Exported Revenue Data Story MP4 file is 0 bytes"
        );

        println!("Successfully rendered & exported Revenue Data Story OverlayDocument fixture to MP4: {}", path_str);
    }

    #[tokio::test]
    #[ignore = "requires GPU hardware — run with cargo test -- --ignored"]
    async fn test_published_artifact_wgpu_export() {
        let artifact_json = include_str!("../../fixtures/published_revenue_story.json");
        let test_output = std::env::temp_dir().join("published_artifact_wgpu_export.mp4");
        let path_str = test_output.to_string_lossy().to_string();

        let result =
            run_native_document_wgpu_export(artifact_json.to_string(), path_str.clone()).await;
        assert!(
            result.is_ok(),
            "Published OverlayArtifact wgpu export failed: {:?}",
            result.err()
        );

        let metadata = std::fs::metadata(&test_output);
        assert!(
            metadata.is_ok(),
            "Exported Published OverlayArtifact MP4 file does not exist"
        );
        assert!(
            metadata.unwrap().len() > 0,
            "Exported Published OverlayArtifact MP4 file is 0 bytes"
        );

        println!(
            "Successfully extracted & rendered PublishedOverlayArtifact (rev 17) to MP4: {}",
            path_str
        );
    }

    #[tokio::test]
    async fn test_export_session_dedicated_preview_session_isolation() {
        let renderer = match crate::wgpu_compositor::NativeWgpuRenderer::new().await {
            Ok(r) => r,
            Err(e) => {
                eprintln!("Skipping test (no GPU adapter): {e}");
                return;
            }
        };
        let nv12_supported = renderer
            .device
            .features()
            .contains(wgpu::Features::TEXTURE_FORMAT_NV12);
        let capabilities =
            crate::wgpu_compositor::PreviewCapabilities::probe(&renderer.adapter, &renderer.device);
        let gpu = Arc::new(crate::wgpu_compositor::GpuContext {
            instance: renderer.instance.clone(),
            adapter: renderer.adapter,
            info: renderer.gpu_info,
            capabilities,
            device: renderer.device,
            queue: renderer.queue,
            nv12_supported,
            dxgi_adapter_index: None,
            rgba_layers: Default::default(),
            mask_registration_history: Default::default(),
        });

        // 1. Create simulated interactive preview session
        let interactive_session = Arc::new(tokio::sync::Mutex::new(
            crate::wgpu_compositor::NativePreviewSession::new(gpu.clone()),
        ));

        // 2. Create simulated dedicated export session
        let export_preview_session = Arc::new(tokio::sync::Mutex::new(
            crate::wgpu_compositor::NativePreviewSession::new(gpu.clone()),
        ));

        let export_session = ExportSession {
            process: None,
            stdin: None,
            stdout_drain_task: None,
            stderr_drain_task: None,
            current_frame: 0,
            total_frames: 10,
            start_time: std::time::Instant::now(),
            last_progress_emit: std::time::Instant::now(),
            on_progress: tauri::ipc::Channel::new(|_| Ok(())),
            width: 1920,
            height: 1080,
            frame_rate: 30.0,
            final_output_path: std::path::PathBuf::from("/tmp/test.mp4"),
            temp_output_path: std::path::PathBuf::from("/tmp/test.tmp.mp4"),
            frame_write_times: std::collections::VecDeque::new(),
            last_perf_log_time: std::time::Instant::now(),
            last_composited_frame: None,
            source_eof_fallback_frames: 0,
            preview_session: export_preview_session.clone(),
        };

        // Assert 1: Export session receives a distinct NativePreviewSession (different Arc pointer)
        assert!(
            !Arc::ptr_eq(&export_session.preview_session, &interactive_session),
            "Export session must hold an isolated session, not the interactive preview session"
        );

        // Assert 2: Holding the export session lock does NOT block acquiring the interactive session lock
        let export_lock_guard = export_session.preview_session.lock().await;
        let interactive_lock_attempt = interactive_session.try_lock();
        assert!(
            interactive_lock_attempt.is_ok(),
            "Interactive session lock must be acquirable while export session lock is held"
        );
        drop(interactive_lock_attempt);
        drop(export_lock_guard);

        // Assert 3: Holding the interactive session lock does NOT block acquiring the export session lock
        let interactive_lock_guard = interactive_session.lock().await;
        let export_lock_attempt = export_session.preview_session.try_lock();
        assert!(
            export_lock_attempt.is_ok(),
            "Export session lock must be acquirable while interactive session lock is held"
        );
        drop(export_lock_attempt);
        drop(interactive_lock_guard);
    }

    #[tokio::test]
    async fn test_export_session_shares_registered_rgba_raster_assets() {
        let renderer = match crate::wgpu_compositor::NativeWgpuRenderer::new().await {
            Ok(r) => r,
            Err(e) => {
                eprintln!("Skipping test (no GPU adapter): {e}");
                return;
            }
        };
        let nv12_supported = renderer
            .device
            .features()
            .contains(wgpu::Features::TEXTURE_FORMAT_NV12);
        let capabilities =
            crate::wgpu_compositor::PreviewCapabilities::probe(&renderer.adapter, &renderer.device);
        let gpu = Arc::new(crate::wgpu_compositor::GpuContext {
            instance: renderer.instance.clone(),
            adapter: renderer.adapter,
            info: renderer.gpu_info,
            capabilities,
            device: renderer.device,
            queue: renderer.queue,
            nv12_supported,
            dxgi_adapter_index: None,
            rgba_layers: Default::default(),
            mask_registration_history: Default::default(),
        });

        let mut interactive_session =
            crate::wgpu_compositor::NativePreviewSession::new(gpu.clone());
        let mut export_session = crate::wgpu_compositor::NativePreviewSession::new(gpu.clone());

        // Simulate register_native_image_asset / register_native_raster_asset uploading into
        // the interactive preview session, then export referencing the asset with rgba: None.
        let opaque_white_2x2 = vec![255u8; 2 * 2 * 4];
        interactive_session
            .get_or_upload_rgba_layer_to_texture(
                "img:test-photo:2x2",
                2,
                2,
                Some(&opaque_white_2x2),
            )
            .expect("upload to interactive session should succeed");

        assert!(
            export_session.is_rgba_layer_resident("img:test-photo:2x2"),
            "Dedicated export session must see RGBA raster assets registered on the same GpuContext"
        );
        let resolved =
            export_session.get_or_upload_rgba_layer_to_texture("img:test-photo:2x2", 2, 2, None);
        assert!(
            resolved.is_ok(),
            "Dedicated export session must resolve resident RGBA raster assets without re-uploading bytes: {:?}",
            resolved.err()
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn test_spawn_pipe_drainers_prevents_stderr_deadlock() {
        use std::process::Stdio;
        use tokio::io::AsyncWriteExt;

        let mut cmd = tokio::process::Command::new("sh");
        cmd.arg("-c")
            .arg("i=0; while [ $i -lt 3000 ]; do echo \"frame=$i fps=20.0 size=1024kB time=00:01:00.00\" >&2; i=$((i+1)); done; cat >/dev/null")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd.spawn().expect("sh should spawn");
        let mut stdin = child.stdin.take().expect("stdin should be piped");
        let (stdout_task, stderr_task) = super::super::spawn_pipe_drainers(&mut child);

        let write_and_wait = tokio::time::timeout(std::time::Duration::from_secs(10), async {
            let payload = vec![0xABu8; 256 * 1024];
            stdin
                .write_all(&payload)
                .await
                .expect("stdin write should not deadlock");
            drop(stdin);
            let status = child.wait().await.expect("child should exit");
            assert!(status.success(), "child should exit cleanly");
            if let Some(h) = stdout_task {
                let _ = h.await;
            }
            let stderr = stderr_task
                .expect("stderr task")
                .await
                .expect("stderr join");
            assert!(
                stderr.contains("frame=2999"),
                "stderr tail should retain latest lines"
            );
            assert!(
                stderr.len() <= 64 * 1024,
                "stderr capture must stay bounded"
            );
        })
        .await;

        assert!(
            write_and_wait.is_ok(),
            "pipe drainers must prevent >64KB stderr deadlock"
        );
    }

    #[test]
    fn build_atempo_filter_chain_guards_non_finite_and_invalid_speeds() {
        for bad in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN, 0.0, -2.0] {
            assert_eq!(build_atempo_filter_chain(bad), "atempo=1.0000");
        }
        assert_eq!(build_atempo_filter_chain(4.0), "atempo=2.0,atempo=2.0000");
        assert_eq!(build_atempo_filter_chain(0.25), "atempo=0.5,atempo=0.5000");
    }

    #[test]
    fn validate_compositor_export_config_rejects_non_finite_speed_and_fades() {
        let base_clip = ExportAudioClip {
            path: "/tmp/a.wav".to_string(),
            start_time: 0.0,
            duration: 2.0,
            volume: 1.0,
            trim_in: 0.0,
            speed: Some(1.0),
            preserve_pitch: None,
            reverse: None,
            fade_in: None,
            fade_out: None,
            fade_in_curve: None,
            fade_out_curve: None,
            eq_low: None,
            eq_mid: None,
            eq_high: None,
            pan: None,
            noise_suppression: None,
            de_esser: None,
            voice_changer: None,
            volume_keyframes: None,
            channel_map: None,
            channel_mode: None,
            downmix: None,
        };
        let make_cfg = |clip: ExportAudioClip| ExportConfig {
            width: 320,
            height: 240,
            frame_rate: 30.0,
            total_frames: 60,
            output_path: "/tmp/out.mp4".to_string(),
            codec: "h264".to_string(),
            preset: "medium".to_string(),
            crf: 20,
            pixel_format: "yuv420p".to_string(),
            audio_clips: Some(vec![clip]),
        };

        assert!(validate_compositor_export_config(&make_cfg(base_clip.clone())).is_ok());

        for bad_speed in [f64::INFINITY, f64::NAN, 0.0, -1.0, 101.0] {
            let mut c = base_clip.clone();
            c.speed = Some(bad_speed);
            assert!(
                validate_compositor_export_config(&make_cfg(c)).is_err(),
                "expected invalid speed {bad_speed} to fail validation"
            );
        }

        let mut bad_fade_in = base_clip.clone();
        bad_fade_in.fade_in = Some(-0.1);
        assert!(validate_compositor_export_config(&make_cfg(bad_fade_in)).is_err());

        let mut bad_fade_out = base_clip;
        bad_fade_out.fade_out = Some(f64::INFINITY);
        assert!(validate_compositor_export_config(&make_cfg(bad_fade_out)).is_err());
    }

    #[test]
    fn apply_export_codec_args_omits_bt709_tv_tags_for_gif() {
        let cfg = ExportConfig {
            width: 320,
            height: 240,
            frame_rate: 15.0,
            total_frames: 30,
            output_path: "/tmp/out.gif".to_string(),
            codec: "gif".to_string(),
            preset: "medium".to_string(),
            crf: 20,
            pixel_format: "yuv420p".to_string(),
            audio_clips: None,
        };
        let encoder = crate::commands::native_export::SelectedEncoder {
            codec_name: "gif".to_string(),
            hw_type: crate::commands::native_export::HwAccelType::Software,
            hwaccel_flag: None,
        };
        let mut cmd = tokio::process::Command::new("ffmpeg");
        apply_export_codec_args(&mut cmd, &cfg, &encoder).expect("gif codec args");
        let args: Vec<String> = cmd
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(!args.contains(&"bt709".to_string()), "gif must not receive bt709 tags: {args:?}");
        assert!(!args.contains(&"tv".to_string()), "gif must not receive tv range tag: {args:?}");
        assert!(args.contains(&"gif".to_string()));
    }

    #[test]
    fn vaapi_export_uses_hwupload_filter_and_omits_sw_pix_fmt() {
        let cfg = ExportConfig {
            width: 1280,
            height: 720,
            frame_rate: 30.0,
            total_frames: 60,
            output_path: "/tmp/out.mp4".to_string(),
            codec: "h265".to_string(),
            preset: "medium".to_string(),
            crf: 23,
            pixel_format: "yuv420p".to_string(),
            audio_clips: None,
        };
        let encoder = crate::commands::native_export::SelectedEncoder {
            codec_name: "hevc_vaapi".to_string(),
            hw_type: crate::commands::native_export::HwAccelType::Vaapi,
            hwaccel_flag: Some("/dev/dri/renderD128".to_string()),
        };
        assert_eq!(
            export_video_filter_for_encoder("h265", &encoder).as_deref(),
            Some("scale=out_color_matrix=bt709:out_range=tv,format=nv12,hwupload")
        );
        let mut cmd = tokio::process::Command::new("ffmpeg");
        apply_export_codec_args(&mut cmd, &cfg, &encoder).expect("vaapi codec args");
        let args: Vec<String> = cmd
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(args.contains(&"hevc_vaapi".to_string()));
        assert!(args.contains(&"hvc1".to_string()));
        assert!(!args.contains(&"-pix_fmt".to_string()), "vaapi must not force software -pix_fmt: {args:?}");
    }
}

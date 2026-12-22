use serde::Deserialize;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Instant;
use tauri_app_lib::wgpu_compositor::{
    validate_pack_wgsl, verify_shader_sha256, EffectPackUniforms, MultiTrackCompositor,
};

#[derive(Deserialize)]
struct PackParam {
    #[allow(dead_code)]
    id: String,
    #[allow(dead_code)]
    min: Option<f32>,
    max: Option<f32>,
    default: serde_json::Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PackManifest {
    id: String,
    kind: String,
    engine_min: u32,
    shader_sha256: String,
    params: Vec<PackParam>,
}

fn packs_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("packs")
}

fn create_test_device() -> Option<(wgpu::Device, wgpu::Queue)> {
    let instance = wgpu::Instance::default();
    let adapter = tauri::async_runtime::block_on(
        instance.request_adapter(&wgpu::RequestAdapterOptions::default()),
    )?;
    tauri::async_runtime::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))
        .ok()
}

fn make_gradient_rgba(width: u32, height: u32) -> Vec<u8> {
    let mut buf = Vec::with_capacity((width * height * 4) as usize);
    for y in 0..height {
        for x in 0..width {
            let r = ((x * 255) / width.max(1)) as u8;
            let g = ((y * 255) / height.max(1)) as u8;
            let b = 180u8;
            buf.extend_from_slice(&[r, g, b, 255]);
        }
    }
    buf
}

fn render_pack_frame(
    compositor: &MultiTrackCompositor,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    width: u32,
    height: u32,
    input: &[u8],
    wgsl: &str,
    sha256: &str,
    uniforms: &EffectPackUniforms,
) -> (Vec<u8>, bool) {
    let size = wgpu::Extent3d {
        width,
        height,
        depth_or_array_layers: 1,
    };
    let src_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("golden_src"),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC
            | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let dst_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("golden_dst"),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
            | wgpu::TextureUsages::COPY_DST
            | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    queue.write_texture(
        src_tex.as_image_copy(),
        input,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(width * 4),
            rows_per_image: Some(height),
        },
        size,
    );

    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    let ok = compositor.apply_effect_pack(
        device,
        queue,
        &mut encoder,
        &src_tex,
        &dst_tex,
        wgsl,
        sha256,
        uniforms,
    );

    let bytes_per_row_aligned = ((width * 4 + 255) / 256) * 256;
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("golden_readback"),
        size: (bytes_per_row_aligned * height) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    encoder.copy_texture_to_buffer(
        dst_tex.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &readback,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(bytes_per_row_aligned),
                rows_per_image: Some(height),
            },
        },
        size,
    );
    queue.submit(Some(encoder.finish()));

    let slice = readback.slice(..);
    slice.map_async(wgpu::MapMode::Read, |_| {});
    device.poll(wgpu::Maintain::Wait);
    let mapped = slice.get_mapped_range();
    let mut out = Vec::with_capacity((width * height * 4) as usize);
    for row in 0..height {
        let start = (row * bytes_per_row_aligned) as usize;
        out.extend_from_slice(&mapped[start..start + (width * 4) as usize]);
    }
    (out, ok)
}

/// Returns `Ok(frames)` on success, `Err(diagnostic)` on failure so callers
/// can surface a useful message that includes the ffmpeg binary path, its
/// stderr output, and the exit status — instead of an opaque `None`.
fn encode_and_decode_mp4(
    frames: &[Vec<u8>],
    width: u32,
    height: u32,
    tag: &str,
) -> Result<Vec<Vec<u8>>, String> {
    // Locate ffmpeg so the error message is actionable on any platform.
    let ffmpeg_path = which_ffmpeg();
    let mp4_path = std::env::temp_dir().join(format!("clypra_pack_{}.mp4", tag));

    // Encode: pipe raw RGBA frames → libx264 crf18 yuv420p MP4.
    let enc_out = {
        let mut child = Command::new(&ffmpeg_path)
            .args([
                "-y",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgba",
                "-s",
                &format!("{}x{}", width, height),
                "-r",
                "10",
                "-i",
                "-",
                "-c:v",
                "libx264",
                "-crf",
                "18",
                "-pix_fmt",
                "yuv420p",
                mp4_path.to_str().unwrap(),
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("ffmpeg ({}) spawn failed: {}", ffmpeg_path, e))?;
        {
            let stdin = child.stdin.as_mut().unwrap();
            for f in frames {
                stdin
                    .write_all(f)
                    .map_err(|e| format!("ffmpeg stdin write failed: {}", e))?;
            }
        }
        child
            .wait_with_output()
            .map_err(|e| format!("ffmpeg wait failed: {}", e))?
    };

    if !enc_out.status.success() {
        let stderr = String::from_utf8_lossy(&enc_out.stderr);
        return Err(format!(
            "ffmpeg encode failed (binary={}, status={}).\n\
             Check that the installed ffmpeg has libx264 support \
             (`ffmpeg -encoders | grep x264`).\n\
             ffmpeg stderr:\n{}",
            ffmpeg_path, enc_out.status, stderr
        ));
    }

    let dec = Command::new(&ffmpeg_path)
        .args([
            "-i",
            mp4_path.to_str().unwrap(),
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-",
        ])
        .output()
        .map_err(|e| format!("ffmpeg decode spawn failed: {}", e))?;
    let _ = fs::remove_file(&mp4_path);
    if !dec.status.success() {
        let stderr = String::from_utf8_lossy(&dec.stderr);
        return Err(format!(
            "ffmpeg decode failed (binary={}, status={}).\nffmpeg stderr:\n{}",
            ffmpeg_path, dec.status, stderr
        ));
    }

    let frame_bytes = (width * height * 4) as usize;
    let decoded: Vec<Vec<u8>> = dec
        .stdout
        .chunks_exact(frame_bytes)
        .map(|c| c.to_vec())
        .collect();
    Ok(decoded)
}

/// Returns the path of the first `ffmpeg` binary found on PATH, or the bare
/// name "ffmpeg" so the error message is still informative when it is absent.
fn which_ffmpeg() -> String {
    if let Ok(output) = Command::new("which").arg("ffmpeg").output() {
        let s = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !s.is_empty() {
            return s;
        }
    }
    // Windows fallback
    if let Ok(output) = Command::new("where").arg("ffmpeg").output() {
        let s = String::from_utf8_lossy(&output.stdout)
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .to_string();
        if !s.is_empty() {
            return s;
        }
    }
    "ffmpeg".to_string()
}

fn mean_abs_diff_and_ssim(a: &[u8], b: &[u8]) -> (f64, f64) {
    let n = (a.len() / 4) as f64;
    let mut abs_sum = 0.0;
    let mut mean_a = 0.0;
    let mut mean_b = 0.0;
    for i in (0..a.len()).step_by(4) {
        let la = 0.299 * a[i] as f64 + 0.587 * a[i + 1] as f64 + 0.114 * a[i + 2] as f64;
        let lb = 0.299 * b[i] as f64 + 0.587 * b[i + 1] as f64 + 0.114 * b[i + 2] as f64;
        mean_a += la;
        mean_b += lb;
        abs_sum += (a[i] as f64 - b[i] as f64).abs()
            + (a[i + 1] as f64 - b[i + 1] as f64).abs()
            + (a[i + 2] as f64 - b[i + 2] as f64).abs();
    }
    mean_a /= n;
    mean_b /= n;
    let mut var_a = 0.0;
    let mut var_b = 0.0;
    let mut cov = 0.0;
    for i in (0..a.len()).step_by(4) {
        let la = 0.299 * a[i] as f64 + 0.587 * a[i + 1] as f64 + 0.114 * a[i + 2] as f64 - mean_a;
        let lb = 0.299 * b[i] as f64 + 0.587 * b[i + 1] as f64 + 0.114 * b[i + 2] as f64 - mean_b;
        var_a += la * la;
        var_b += lb * lb;
        cov += la * lb;
    }
    var_a /= n;
    var_b /= n;
    cov /= n;
    let c1 = (0.01 * 255.0_f64).powi(2);
    let c2 = (0.03 * 255.0_f64).powi(2);
    let ssim = ((2.0 * mean_a * mean_b + c1) * (2.0 * cov + c2))
        / ((mean_a * mean_a + mean_b * mean_b + c1) * (var_a + var_b + c2));
    (abs_sum / (n * 3.0), ssim)
}

fn mean_luminance(rgba: &[u8]) -> f64 {
    let mut sum = 0.0;
    for i in (0..rgba.len()).step_by(4) {
        sum += 0.299 * rgba[i] as f64 + 0.587 * rgba[i + 1] as f64 + 0.114 * rgba[i + 2] as f64;
    }
    sum / (rgba.len() / 4) as f64
}

#[test]
#[ignore = "requires GPU hardware + ffmpeg with libx264; run with: cargo test -- --ignored"]
fn effect_packs_golden_parity_photosensitivity_perf_and_passthrough() {
    let Some((device, queue)) = create_test_device() else {
        return;
    };

    let dir = packs_dir();
    let entries: Vec<_> = fs::read_dir(&dir)
        .expect("packs/ directory must exist")
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_dir())
        .collect();
    assert!(
        !entries.is_empty(),
        "packs/ must contain at least pixel-dissolve"
    );

    let w = 256u32;
    let h = 144u32;
    let input = make_gradient_rgba(w, h);

    for entry in entries {
        let pack_dir = entry.path();
        let manifest: PackManifest =
            serde_json::from_str(&fs::read_to_string(pack_dir.join("manifest.json")).unwrap())
                .unwrap();
        assert_eq!(manifest.kind, "pack");
        assert!(manifest.engine_min >= 1);
        let wgsl = fs::read_to_string(pack_dir.join("shader.wgsl")).unwrap();
        assert!(verify_shader_sha256(
            wgsl.as_bytes(),
            &manifest.shader_sha256
        ));
        validate_pack_wgsl(&wgsl).expect("pack WGSL must pass naga validation");

        let preview_comp = MultiTrackCompositor::new_with_target_format(
            &device,
            &queue,
            w,
            h,
            wgpu::TextureFormat::Rgba8Unorm,
        );
        let export_comp = MultiTrackCompositor::new_with_target_format(
            &device,
            &queue,
            w,
            h,
            wgpu::TextureFormat::Rgba8Unorm,
        );

        let def_p0 = manifest.params[0].default.as_f64().unwrap_or(1.0) as f32;
        let def_p1 = manifest.params[1].default.as_f64().unwrap_or(0.5) as f32;
        let def_p2 = manifest.params[2].default.as_f64().unwrap_or(24.0) as f32;

        // 1. Real MP4 export (libx264 crf 18 yuv420p) vs Preview at 3 progress points: 0.1, 0.5, 0.9
        let time_points = [0.2f32, 1.0, 1.8];
        let mut preview_frames = Vec::new();
        let mut export_raw_frames = Vec::new();
        for &t in &time_points {
            let uniforms = EffectPackUniforms {
                time_duration_progress_aspect: [t, 2.0, t * def_p1, w as f32 / h as f32],
                resolution_pad: [w as f32, h as f32, 0.0, 0.0],
                params: [[def_p0, def_p1, def_p2, 0.0], [0.0; 4], [0.0; 4], [0.0; 4]],
            };
            let (pf, ok_p) = render_pack_frame(
                &preview_comp,
                &device,
                &queue,
                w,
                h,
                &input,
                &wgsl,
                &manifest.shader_sha256,
                &uniforms,
            );
            let (ef, ok_e) = render_pack_frame(
                &export_comp,
                &device,
                &queue,
                w,
                h,
                &input,
                &wgsl,
                &manifest.shader_sha256,
                &uniforms,
            );
            assert!(ok_p && ok_e);
            preview_frames.push(pf);
            export_raw_frames.push(ef);
        }

        let decoded_mp4 = encode_and_decode_mp4(&export_raw_frames, w, h, &manifest.id)
            .expect("ffmpeg must encode and decode x264 crf18 yuv420p MP4");
        assert_eq!(decoded_mp4.len(), time_points.len());
        for (idx, &t) in time_points.iter().enumerate() {
            let (mean_diff, ssim) = mean_abs_diff_and_ssim(&preview_frames[idx], &decoded_mp4[idx]);
            println!(
                "GOLDEN {} t={:.1}s (progress={:.1}) preview_vs_mp4: mean_diff={:.4} ssim={:.6}",
                manifest.id,
                t,
                t * def_p1,
                mean_diff,
                ssim
            );
            assert!(mean_diff <= 4.0, "mean_diff {} > 4.0", mean_diff);
            assert!(ssim >= 0.95, "ssim {} < 0.95", ssim);
        }

        // 2. Distinctness vs input at progress=0.5 (and write real shader thumbnail.png if missing)
        let thumb_path = pack_dir.join("thumbnail.png");
        if !thumb_path.exists() {
            if let Ok(mut child) = Command::new("ffmpeg")
                .args([
                    "-y",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgba",
                    "-s",
                    &format!("{}x{}", w, h),
                    "-i",
                    "-",
                    thumb_path.to_str().unwrap(),
                ])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                let _ = child.stdin.as_mut().unwrap().write_all(&preview_frames[1]);
                let _ = child.wait();
            }
        }
        let (diff_vs_in, _) = mean_abs_diff_and_ssim(&input, &preview_frames[1]);
        println!(
            "GOLDEN {} distinctness_vs_input: mean_diff={:.4}",
            manifest.id, diff_vs_in
        );
        assert!(diff_vs_in > 5.0);

        // 3. Negative control: intensity=0 equals input
        let mut uniforms = EffectPackUniforms {
            time_duration_progress_aspect: [1.0, 2.0, 0.5, w as f32 / h as f32],
            resolution_pad: [w as f32, h as f32, 0.0, 0.0],
            params: [[0.0, def_p1, def_p2, 0.0], [0.0; 4], [0.0; 4], [0.0; 4]],
        };
        let (zero_frame, _) = render_pack_frame(
            &preview_comp,
            &device,
            &queue,
            w,
            h,
            &input,
            &wgsl,
            &manifest.shader_sha256,
            &uniforms,
        );
        let (zero_diff, zero_ssim) = mean_abs_diff_and_ssim(&input, &zero_frame);
        assert!(zero_diff <= 1.0 && zero_ssim >= 0.999);

        // 4. Extreme bounds: progress=0 not all-black
        uniforms.time_duration_progress_aspect[0] = 0.0;
        uniforms.params[0] = [
            1.0,
            manifest.params[1].max.unwrap_or(2.0),
            manifest.params[2].max.unwrap_or(64.0),
            0.0,
        ];
        let (t0_frame, _) = render_pack_frame(
            &preview_comp,
            &device,
            &queue,
            w,
            h,
            &input,
            &wgsl,
            &manifest.shader_sha256,
            &uniforms,
        );
        assert!(mean_luminance(&t0_frame) > 20.0);

        // 5. Photosensitivity gate: 3-second window at 30fps, reversal only when luminance changes >= 25 (~10% on 0..255), <= 3 reversals/sec
        let mut lums = Vec::new();
        for step in 0..90 {
            uniforms.time_duration_progress_aspect[0] = step as f32 / 30.0;
            let (f, _) = render_pack_frame(
                &preview_comp,
                &device,
                &queue,
                w,
                h,
                &input,
                &wgsl,
                &manifest.shader_sha256,
                &uniforms,
            );
            lums.push(mean_luminance(&f));
        }
        let mut reversals = 0usize;
        let mut prev_dir = 0i8;
        let mut anchor_lum = lums[0];
        for &lum in &lums[1..] {
            let delta = lum - anchor_lum;
            if delta.abs() < 25.0 {
                continue;
            }
            let dir = if delta > 0.0 { 1 } else { -1 };
            if prev_dir != 0 && dir != prev_dir {
                reversals += 1;
            }
            prev_dir = dir;
            anchor_lum = lum;
        }
        let reversals_per_sec = reversals as f64 / 3.0;
        println!("GOLDEN {} photosensitivity (3s, thresh=25): total_reversals={} reversals_per_sec={:.2}", manifest.id, reversals, reversals_per_sec);
        assert!(reversals_per_sec <= 3.0);

        // 6. Performance gate at 1080p
        let (w1080, h1080) = (1920u32, 1080u32);
        let input1080 = make_gradient_rgba(w1080, h1080);
        let comp1080 = MultiTrackCompositor::new_with_target_format(
            &device,
            &queue,
            w1080,
            h1080,
            wgpu::TextureFormat::Rgba8Unorm,
        );
        uniforms.resolution_pad = [w1080 as f32, h1080 as f32, 0.0, 0.0];
        uniforms.time_duration_progress_aspect[0] = 0.5;
        let t_cold = Instant::now();
        let _ = render_pack_frame(
            &comp1080,
            &device,
            &queue,
            w1080,
            h1080,
            &input1080,
            &wgsl,
            &manifest.shader_sha256,
            &uniforms,
        );
        let cold_ms = t_cold.elapsed().as_secs_f64() * 1000.0;
        let t_warm = Instant::now();
        let _ = render_pack_frame(
            &comp1080,
            &device,
            &queue,
            w1080,
            h1080,
            &input1080,
            &wgsl,
            &manifest.shader_sha256,
            &uniforms,
        );
        let warm_ms = t_warm.elapsed().as_secs_f64() * 1000.0;
        println!(
            "PERF {} 1080p: cold={:.2}ms warm={:.2}ms",
            manifest.id, cold_ms, warm_ms
        );
        assert!(cold_ms < 500.0 && warm_ms < 50.0);

        // 7. Export-path failure test (real MP4): compile failure AND sha256 mismatch match no-effect MP4
        let baseline_mp4 = encode_and_decode_mp4(&[input.clone()], w, h, "baseline")
            .expect("baseline MP4 encode/decode must succeed");
        let bad_wgsl = "fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> { return broken; }";
        let (fb_compile, ok_c) = render_pack_frame(
            &export_comp,
            &device,
            &queue,
            w,
            h,
            &input,
            bad_wgsl,
            "0000",
            &uniforms,
        );
        let (fb_sha, ok_s) = render_pack_frame(
            &export_comp,
            &device,
            &queue,
            w,
            h,
            &input,
            &wgsl,
            &"f".repeat(64),
            &uniforms,
        );
        assert!(!ok_c && !ok_s);
        let mp4_compile = encode_and_decode_mp4(&[fb_compile], w, h, "fb_compile")
            .expect("fb_compile MP4 encode/decode must succeed");
        let mp4_sha = encode_and_decode_mp4(&[fb_sha], w, h, "fb_sha")
            .expect("fb_sha MP4 encode/decode must succeed");
        let (d_c, s_c) = mean_abs_diff_and_ssim(&baseline_mp4[0], &mp4_compile[0]);
        let (d_s, s_s) = mean_abs_diff_and_ssim(&baseline_mp4[0], &mp4_sha[0]);
        println!("GOLDEN fallback_mp4 compile: mean_diff={:.4} ssim={:.6}; sha_mismatch: mean_diff={:.4} ssim={:.6}", d_c, s_c, d_s, s_s);
        assert!(d_c <= 1.0 && s_c >= 0.999);
        assert!(d_s <= 1.0 && s_s >= 0.999);
    }
}

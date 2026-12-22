use std::path::PathBuf;
use std::process::Command;
use tauri_app_lib::wgpu_compositor::{ColorGradeUniforms, CompositeLayer, MultiTrackCompositor};

const WIDTH: u32 = 1920;
const HEIGHT: u32 = 1080;

fn bundle_dir() -> PathBuf {
    PathBuf::from("/Users/AIEraDev/.gemini/antigravity/brain/0b48013d-cfee-4e12-8487-888eb86cd4f4/scratch/video-effects-bundle-v2")
}

fn make_test_rgba(w: u32, h: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let u = x as f32 / (w - 1) as f32;
            let v = y as f32 / (h - 1) as f32;
            // Rich spatial detail + high-contrast edges so CA/RGB-split/pixelate/glitch/glow are all measurable
            let checker = if ((x / 40) + (y / 40)) % 2 == 0 {
                28
            } else {
                0
            };
            let stripe = if (x % 80) < 6 { 55 } else { 0 };
            let r = ((u * 165.0 + 30.0) as u8)
                .saturating_add(checker)
                .saturating_add(stripe);
            let g = ((v * 160.0 + 35.0) as u8).saturating_add(checker);
            let b = (((1.0 - u) * 150.0 + 40.0) as u8).saturating_add(stripe);
            out.extend_from_slice(&[r, g, b, 255]);
        }
    }
    out
}

fn readback_texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
    width: u32,
    height: u32,
) -> Vec<u8> {
    let bytes_per_row = width * 4;
    let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let padded = ((bytes_per_row + align - 1) / align) * align;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("preset_golden_readback"),
        size: (padded * height) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
        label: Some("preset_golden_readback_enc"),
    });
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(height),
            },
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    queue.submit(Some(encoder.finish()));
    let slice = buffer.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let data = slice.get_mapped_range();
    let mut out = Vec::with_capacity((width * height * 4) as usize);
    for y in 0..height as usize {
        let start = y * padded as usize;
        out.extend_from_slice(&data[start..start + bytes_per_row as usize]);
    }
    drop(data);
    buffer.unmap();
    out
}

/// Real export MP4 encode (libx264 crf 18 yuv420p) + decode back to RGBA for pixel comparison.
fn real_export_mp4_and_decode(rgba: &[u8], tag: &str) -> Vec<u8> {
    let tmp_dir = std::env::temp_dir().join("clypra_preset_golden_v2");
    std::fs::create_dir_all(&tmp_dir).unwrap();
    let raw_in = tmp_dir.join(format!("{tag}_in.rgba"));
    let mp4_out = tmp_dir.join(format!("{tag}_export.mp4"));
    let raw_out = tmp_dir.join(format!("{tag}_decoded.rgba"));
    std::fs::write(&raw_in, rgba).unwrap();

    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-f",
            "rawvideo",
            "-pixel_format",
            "rgba",
            "-video_size",
            &format!("{WIDTH}x{HEIGHT}"),
            "-framerate",
            "30",
            "-i",
            raw_in.to_str().unwrap(),
            "-frames:v",
            "1",
            "-c:v",
            "libx264",
            "-crf",
            "18",
            "-preset",
            "medium",
            "-pix_fmt",
            "yuv420p",
            mp4_out.to_str().unwrap(),
        ])
        .output()
        .expect("ffmpeg encode failed");
    assert!(
        status.status.success(),
        "ffmpeg encode failed: {}",
        String::from_utf8_lossy(&status.stderr)
    );

    let dec = Command::new("ffmpeg")
        .args([
            "-y",
            "-i",
            mp4_out.to_str().unwrap(),
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            raw_out.to_str().unwrap(),
        ])
        .output()
        .expect("ffmpeg decode failed");
    assert!(
        dec.status.success(),
        "ffmpeg decode failed: {}",
        String::from_utf8_lossy(&dec.stderr)
    );

    std::fs::read(&raw_out).unwrap()
}

fn compute_metrics(a: &[u8], b: &[u8]) -> (f64, u8, f64) {
    assert_eq!(a.len(), b.len());
    let n = (a.len() / 4) as f64;
    let mut sum_diff = 0.0f64;
    let mut max_diff = 0u8;
    let mut sum_a = 0.0f64;
    let mut sum_b = 0.0f64;
    let mut sum_a2 = 0.0f64;
    let mut sum_b2 = 0.0f64;
    let mut sum_ab = 0.0f64;

    for (ca, cb) in a.chunks_exact(4).zip(b.chunks_exact(4)) {
        for ch in 0..3 {
            let d = (ca[ch] as i16 - cb[ch] as i16).unsigned_abs() as u8;
            sum_diff += d as f64;
            if d > max_diff {
                max_diff = d;
            }
        }
        let la = 0.2126 * ca[0] as f64 + 0.7152 * ca[1] as f64 + 0.0722 * ca[2] as f64;
        let lb = 0.2126 * cb[0] as f64 + 0.7152 * cb[1] as f64 + 0.0722 * cb[2] as f64;
        sum_a += la;
        sum_b += lb;
        sum_a2 += la * la;
        sum_b2 += lb * lb;
        sum_ab += la * lb;
    }

    let mean_diff = sum_diff / (n * 3.0);
    let mu_a = sum_a / n;
    let mu_b = sum_b / n;
    let var_a = (sum_a2 / n) - mu_a * mu_a;
    let var_b = (sum_b2 / n) - mu_b * mu_b;
    let cov = (sum_ab / n) - mu_a * mu_b;
    let c1 = (0.01 * 255.0_f64).powi(2);
    let c2 = (0.03 * 255.0_f64).powi(2);
    let ssim = ((2.0 * mu_a * mu_b + c1) * (2.0 * cov + c2))
        / ((mu_a * mu_a + mu_b * mu_b + c1) * (var_a + var_b + c2));
    (mean_diff, max_diff, ssim)
}

#[tokio::test]
#[ignore = "requires GPU + ffmpeg"]
async fn video_effects_real_export_golden_and_distinctness() {
    let instance = wgpu::Instance::default();
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        })
        .await
        .expect("No GPU adapter available");
    let info = adapter.get_info();
    println!(
        "GPU_ADAPTER|name={}|backend={:?}|device_type={:?}",
        info.name, info.backend, info.device_type
    );

    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor::default(), None)
        .await
        .expect("Failed to create wgpu device");

    let compositor = MultiTrackCompositor::new(&device, &queue, WIDTH, HEIGHT);
    let base_rgba = make_test_rgba(WIDTH, HEIGHT);

    let src_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("preset_src_v2"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &src_tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &base_rgba,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(WIDTH * 4),
            rows_per_image: Some(HEIGHT),
        },
        wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
    );
    let src_view = src_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let target_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("preset_target_v2"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let target_view = target_tex.create_view(&wgpu::TextureViewDescriptor::default());

    // Render and export baseline (no effect) for negative control
    let no_effect_layer = CompositeLayer::new(&src_view);
    compositor
        .composite_layers(&device, &queue, &target_view, &[no_effect_layer], None)
        .unwrap();
    let no_effect_raw = readback_texture(&device, &queue, &target_tex, WIDTH, HEIGHT);
    std::fs::create_dir_all(bundle_dir()).unwrap();
    image::RgbaImage::from_raw(WIDTH, HEIGHT, no_effect_raw.clone())
        .unwrap()
        .save(bundle_dir().join("no_effect.png"))
        .unwrap();
    let no_effect_export_mp4 = real_export_mp4_and_decode(&no_effect_raw, "no_effect");

    // 8 presets (28 pairs): 1 per verified WGSL renderer
    let presets: [(&str, &str, ColorGradeUniforms); 8] = [
        (
            "light",
            "cinema-vignette-tier2",
            ColorGradeUniforms {
                vignette: 0.88,
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "film",
            "35mm-film-grain",
            ColorGradeUniforms {
                grain_intensity: 0.22,
                grain_size: 1.2,
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "optical",
            "horizontal-anamorphic-ca",
            ColorGradeUniforms {
                chromatic_params: [12.0, 0.0, 0.75, 1.0],
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "optical",
            "diagonal-prism-split",
            ColorGradeUniforms {
                rgb_split_x: 14.0,
                rgb_split_y: 8.0,
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "distortion",
            "cyber-slice-glitch",
            ColorGradeUniforms {
                glitch_params: [28.0, 0.4, 18.0, 1.4],
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "light",
            "warm-amber-leak",
            ColorGradeUniforms {
                light_leak_color_strength: [1.0, 0.702, 0.278, 0.55],
                light_leak_params: [0.6109, 0.5, 0.0, 0.0], // 35 deg
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "stylize",
            "retro-8bit-mosaic",
            ColorGradeUniforms {
                pixelate_size: 24.0,
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "light",
            "ethereal-bloom-glow",
            ColorGradeUniforms {
                glow_color_strength: [1.0, 0.894, 0.71, 0.55],
                glow_params: [32.0, 0.0, 0.0, 0.0],
                ..ColorGradeUniforms::default()
            },
        ),
    ];

    let mut exported_frames: Vec<(&str, Vec<u8>)> = Vec::new();
    let out_root = bundle_dir();

    for (category, id, grade) in presets {
        // 1. Unencoded native preview frame
        let mut preview_layer = CompositeLayer::new(&src_view);
        preview_layer.color_grade = grade;
        compositor
            .composite_layers(&device, &queue, &target_view, &[preview_layer], None)
            .unwrap();
        let preview_rgba = readback_texture(&device, &queue, &target_tex, WIDTH, HEIGHT);

        let png_path = out_root.join(category).join(format!("{id}.png"));
        std::fs::create_dir_all(png_path.parent().unwrap()).unwrap();
        image::RgbaImage::from_raw(WIDTH, HEIGHT, preview_rgba.clone())
            .unwrap()
            .save(&png_path)
            .unwrap();

        // 2. Real exported MP4 frame (unencoded preview vs decoded MP4!)
        let export_mp4_rgba = real_export_mp4_and_decode(&preview_rgba, id);
        let (mean, max, ssim) = compute_metrics(&preview_rgba, &export_mp4_rgba);

        // 3. Negative control: exported preset MP4 vs exported no-effect MP4 MUST differ!
        let (neg_mean, neg_max, neg_ssim) =
            compute_metrics(&export_mp4_rgba, &no_effect_export_mp4);

        println!(
            "GOLDEN_REAL|{id}|preview_vs_mp4_mean={mean:.4}|max={max}|ssim={ssim:.6}|vs_no_effect_mean={neg_mean:.4}|vs_no_effect_max={neg_max}|vs_no_effect_ssim={neg_ssim:.6}"
        );

        assert!(
            mean <= 4.0 && ssim >= 0.95,
            "Preset {id} failed preview-vs-MP4 tolerance: mean={mean}, ssim={ssim}"
        );
        // Negative control threshold: preset export must differ from no-effect export by mean >= 1.5 or max >= 25
        assert!(
            neg_mean >= 1.5 || neg_max >= 25,
            "Negative control failed for {id}: export looks identical to no-effect (mean={neg_mean}, max={neg_max})"
        );

        exported_frames.push((id, export_mp4_rgba));
    }

    // 4. Pairwise distinctness across all 8 exported presets (28 pairs; threshold: mean >= 1.5 or max >= 25)
    let mut min_pair_mean = f64::MAX;
    let mut min_pair_max = u8::MAX;
    let mut tightest_pair = ("", "");
    for i in 0..exported_frames.len() {
        for j in (i + 1)..exported_frames.len() {
            let (id_a, ref buf_a) = exported_frames[i];
            let (id_b, ref buf_b) = exported_frames[j];
            let (p_mean, p_max, p_ssim) = compute_metrics(buf_a, buf_b);
            if p_mean < min_pair_mean {
                min_pair_mean = p_mean;
                tightest_pair = (id_a, id_b);
            }
            if p_max < min_pair_max {
                min_pair_max = p_max;
            }
            assert!(
                p_mean >= 1.5 || p_max >= 25,
                "Pairwise distinctness failed for {id_a} vs {id_b}: mean={p_mean:.3}, max={p_max}, ssim={p_ssim:.4}"
            );
        }
    }
    println!(
        "PAIRWISE_DISTINCTNESS|pairs={}|tightest_pair={}_vs_{}|min_mean={min_pair_mean:.4}|min_max={min_pair_max}|threshold=mean>=1.5||max>=25|PASS",
        (exported_frames.len() * (exported_frames.len() - 1)) / 2,
        tightest_pair.0,
        tightest_pair.1
    );

    // 5. Multi-time real-export check (t = 0.0, 0.5, 1.2) for time-varying glitch & light_leak
    let sample_times = [0.0f32, 0.5f32, 1.2f32];
    for t in sample_times {
        let glitch_grade = ColorGradeUniforms {
            glitch_params: [28.0, t, 18.0, 1.4],
            ..ColorGradeUniforms::default()
        };
        let mut g_layer = CompositeLayer::new(&src_view);
        g_layer.color_grade = glitch_grade;
        compositor
            .composite_layers(&device, &queue, &target_view, &[g_layer], None)
            .unwrap();
        let g_prev = readback_texture(&device, &queue, &target_tex, WIDTH, HEIGHT);
        let g_mp4 = real_export_mp4_and_decode(&g_prev, &format!("glitch_t{t}"));
        let (gm, gmax, gssim) = compute_metrics(&g_prev, &g_mp4);
        println!("TIME_CHECK|glitch|t={t:.1}|mean={gm:.4}|max={gmax}|ssim={gssim:.6}");
        assert!(gm <= 4.0 && gssim >= 0.95);

        let leak_grade = ColorGradeUniforms {
            light_leak_color_strength: [1.0, 0.702, 0.278, 0.55],
            light_leak_params: [0.6109, t, 0.0, 0.0],
            ..ColorGradeUniforms::default()
        };
        let mut l_layer = CompositeLayer::new(&src_view);
        l_layer.color_grade = leak_grade;
        compositor
            .composite_layers(&device, &queue, &target_view, &[l_layer], None)
            .unwrap();
        let l_prev = readback_texture(&device, &queue, &target_tex, WIDTH, HEIGHT);
        let l_mp4 = real_export_mp4_and_decode(&l_prev, &format!("leak_t{t}"));
        let (lm, lmax, lssim) = compute_metrics(&l_prev, &l_mp4);
        println!("TIME_CHECK|light_leak|t={t:.1}|mean={lm:.4}|max={lmax}|ssim={lssim:.6}");
        assert!(lm <= 4.0 && lssim >= 0.95);
    }

    // 6. Extreme bounds for the new WGSL renderers (zero NaN / full blowout)
    let extremes: [(&str, ColorGradeUniforms); 4] = [
        (
            "glitch_max",
            ColorGradeUniforms {
                glitch_params: [60.0, 1.0, 64.0, 2.0],
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "light_leak_max",
            ColorGradeUniforms {
                light_leak_color_strength: [1.0, 0.8, 0.4, 1.0],
                light_leak_params: [1.57, 1.0, 0.0, 0.0],
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "pixelate_max",
            ColorGradeUniforms {
                pixelate_size: 64.0,
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "glow_max",
            ColorGradeUniforms {
                glow_color_strength: [1.0, 1.0, 1.0, 1.0],
                glow_params: [64.0, 0.0, 0.0, 0.0],
                ..ColorGradeUniforms::default()
            },
        ),
    ];
    for (name, grade) in extremes {
        let mut layer = CompositeLayer::new(&src_view);
        layer.color_grade = grade;
        compositor
            .composite_layers(&device, &queue, &target_view, &[layer], None)
            .unwrap();
        let rgba = readback_texture(&device, &queue, &target_tex, WIDTH, HEIGHT);
        let white_pixels = rgba
            .chunks_exact(4)
            .filter(|px| px[0] == 255 && px[1] == 255 && px[2] == 255)
            .count();
        let total = (WIDTH * HEIGHT) as usize;
        println!("EXTREME_CHECK|{name}|white_pixels={white_pixels}/{total}");
        assert!(
            white_pixels < total / 2,
            "Extreme {name} blew out {white_pixels}/{total}"
        );
    }
}

#[tokio::test]
#[ignore = "requires GPU (60s manual playback benchmark)"]
async fn manual_60s_effect_playback_drops_and_freezes() {
    let instance = wgpu::Instance::default();
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        })
        .await
        .expect("No GPU adapter available");
    let info = adapter.get_info();
    println!(
        "PLAYBACK_60S_GPU|name={}|backend={:?}|device_type={:?}",
        info.name, info.backend, info.device_type
    );

    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor::default(), None)
        .await
        .expect("Failed to create wgpu device");

    let compositor = MultiTrackCompositor::new(&device, &queue, WIDTH, HEIGHT);
    let base_rgba = make_test_rgba(WIDTH, HEIGHT);

    let src_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("pb60_src"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &src_tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &base_rgba,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(WIDTH * 4),
            rows_per_image: Some(HEIGHT),
        },
        wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
    );
    let src_view = src_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let target_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("pb60_target"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let target_view = target_tex.create_view(&wgpu::TextureViewDescriptor::default());

    // 60 seconds @ 30fps = 1,800 frames with active animated glitch + vignette effect clip
    let total_frames = 1800u32;
    let mut frame_ms = Vec::with_capacity(total_frames as usize);
    let start_all = std::time::Instant::now();

    for f in 0..total_frames {
        let t = f as f32 / 30.0;
        let t0 = std::time::Instant::now();
        let mut layer = CompositeLayer::new(&src_view);
        layer.color_grade = ColorGradeUniforms {
            vignette: 0.88,
            glitch_params: [28.0, t, 18.0, 1.4],
            ..ColorGradeUniforms::default()
        };
        compositor
            .composite_layers(&device, &queue, &target_view, &[layer], None)
            .unwrap();
        device.poll(wgpu::Maintain::Wait);
        frame_ms.push(t0.elapsed().as_secs_f64() * 1000.0);
    }

    let elapsed_s = start_all.elapsed().as_secs_f64();
    frame_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let mean_ms = frame_ms.iter().sum::<f64>() / frame_ms.len() as f64;
    let p95_ms = frame_ms[(frame_ms.len() as f64 * 0.95) as usize];
    let max_ms = *frame_ms.last().unwrap();
    let drops_30fps = frame_ms.iter().filter(|&&ms| ms > 33.333).count();
    let drops_60fps = frame_ms.iter().filter(|&&ms| ms > 16.667).count();
    let freezes = frame_ms.iter().filter(|&&ms| ms > 100.0).count();
    let achieved_fps = total_frames as f64 / elapsed_s;

    println!(
        "PLAYBACK_60S_RESULT|frames={total_frames}|elapsed_s={elapsed_s:.2}|achieved_fps={achieved_fps:.1}|mean_ms={mean_ms:.2}|p95_ms={p95_ms:.2}|max_ms={max_ms:.2}|drops_30fps={drops_30fps}|drops_60fps={drops_60fps}|freezes_gt_100ms={freezes}"
    );
    assert_eq!(freezes, 0, "Detected {freezes} freezes > 100ms");
}

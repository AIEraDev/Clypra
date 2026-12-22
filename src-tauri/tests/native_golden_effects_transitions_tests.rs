use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use tauri_app_lib::wgpu_compositor::{
    multi_track_composer::TransitionUniforms as CompositorTransitionUniforms, ColorGradeUniforms,
    CompositeLayer, MultiTrackCompositor, NativeWgpuRenderer,
};

const WIDTH: u32 = 320;
const HEIGHT: u32 = 180;

fn artifact_dir() -> PathBuf {
    let dir = PathBuf::from(
        "/Users/AIEraDev/.gemini/antigravity/brain/4d711bf9-bded-4669-ae24-2e4e98938534/golden",
    );
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn make_gradient_rgba(seed: u8) -> Vec<u8> {
    let mut buf = vec![0u8; (WIDTH * HEIGHT * 4) as usize];
    for y in 0..HEIGHT {
        for x in 0..WIDTH {
            let idx = ((y * WIDTH + x) * 4) as usize;
            let r = ((x * 255 / WIDTH) as u8).wrapping_add(seed);
            let g = ((y * 255 / HEIGHT) as u8).wrapping_add(seed / 2);
            let b = (((x + y) * 127 / (WIDTH + HEIGHT)) as u8).wrapping_add(40);
            buf[idx] = r;
            buf[idx + 1] = g;
            buf[idx + 2] = b;
            buf[idx + 3] = 255;
        }
    }
    buf
}

fn save_png(path: &PathBuf, rgba: &[u8]) {
    let img = image::RgbaImage::from_raw(WIDTH, HEIGHT, rgba.to_vec()).unwrap();
    img.save(path).unwrap();
}

fn readback_texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    texture: &wgpu::Texture,
) -> Vec<u8> {
    let bytes_per_row = WIDTH * 4;
    let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let padded_bytes_per_row = ((bytes_per_row + align - 1) / align) * align;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("readback"),
        size: (padded_bytes_per_row * HEIGHT) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
        label: Some("readback_enc"),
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
                bytes_per_row: Some(padded_bytes_per_row),
                rows_per_image: Some(HEIGHT),
            },
        },
        wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
    );
    queue.submit(Some(encoder.finish()));
    let slice = buffer.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |res| {
        let _ = tx.send(res);
    });
    device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let data = slice.get_mapped_range();
    let mut out = Vec::with_capacity((WIDTH * HEIGHT * 4) as usize);
    for y in 0..HEIGHT as usize {
        let start = y * padded_bytes_per_row as usize;
        out.extend_from_slice(&data[start..start + bytes_per_row as usize]);
    }
    drop(data);
    buffer.unmap();
    out
}

fn ffmpeg_roundtrip_rgba(rgba: &[u8]) -> Vec<u8> {
    let mut encode = Command::new("ffmpeg")
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-s",
            &format!("{WIDTH}x{HEIGHT}"),
            "-r",
            "30",
            "-i",
            "-",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "12",
            "-colorspace",
            "bt709",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-f",
            "mp4",
            "-movflags",
            "frag_keyframe+empty_moov",
            "pipe:1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("ffmpeg encode spawn");

    encode.stdin.as_mut().unwrap().write_all(rgba).unwrap();
    let encoded = encode.wait_with_output().unwrap();
    assert!(encoded.status.success(), "ffmpeg encode failed");

    let mut decode = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            "pipe:0",
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "pipe:1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("ffmpeg decode spawn");

    decode
        .stdin
        .as_mut()
        .unwrap()
        .write_all(&encoded.stdout)
        .unwrap();
    let decoded = decode.wait_with_output().unwrap();
    assert!(decoded.status.success(), "ffmpeg decode failed");
    assert_eq!(decoded.stdout.len(), rgba.len());
    decoded.stdout
}

fn compute_metrics(a: &[u8], b: &[u8]) -> (f64, u8, f64) {
    let n = (a.len() / 4) as f64;
    let mut sum_diff = 0.0f64;
    let mut max_diff = 0u8;
    let mut sum_a = 0.0f64;
    let mut sum_b = 0.0f64;
    for i in (0..a.len()).step_by(4) {
        for c in 0..3 {
            let va = a[i + c] as f64;
            let vb = b[i + c] as f64;
            let d = (va - vb).abs();
            sum_diff += d;
            if d as u8 > max_diff {
                max_diff = d as u8;
            }
            sum_a += va;
            sum_b += vb;
        }
    }
    let count = n * 3.0;
    let mean_diff = sum_diff / count;
    let mean_a = sum_a / count;
    let mean_b = sum_b / count;

    let mut var_a = 0.0f64;
    let mut var_b = 0.0f64;
    let mut cov = 0.0f64;
    for i in (0..a.len()).step_by(4) {
        for c in 0..3 {
            let da = a[i + c] as f64 - mean_a;
            let db = b[i + c] as f64 - mean_b;
            var_a += da * da;
            var_b += db * db;
            cov += da * db;
        }
    }
    var_a /= count;
    var_b /= count;
    cov /= count;
    let c1 = (0.01 * 255.0_f64).powi(2);
    let c2 = (0.03 * 255.0_f64).powi(2);
    let ssim = ((2.0 * mean_a * mean_b + c1) * (2.0 * cov + c2))
        / ((mean_a * mean_a + mean_b * mean_b + c1) * (var_a + var_b + c2));
    (mean_diff, max_diff, ssim)
}

#[tokio::test]
#[ignore = "requires GPU hardware and ffmpeg"]
async fn native_golden_effects_filters_transitions() {
    let renderer = NativeWgpuRenderer::new().await.expect("GPU adapter");
    let device = &renderer.device;
    let queue = &renderer.queue;
    let format = wgpu::TextureFormat::Rgba8Unorm;

    let composer = MultiTrackCompositor::new(device, queue, WIDTH, HEIGHT);

    let frame_a = make_gradient_rgba(10);
    let frame_b = make_gradient_rgba(120);
    let tex_a = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("tex_a"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let tex_b = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("tex_b"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let target_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("target"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });

    queue.write_texture(
        tex_a.as_image_copy(),
        &frame_a,
        wgpu::ImageDataLayout {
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
    queue.write_texture(
        tex_b.as_image_copy(),
        &frame_b,
        wgpu::ImageDataLayout {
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

    let view_a = tex_a.create_view(&wgpu::TextureViewDescriptor::default());
    let view_b = tex_b.create_view(&wgpu::TextureViewDescriptor::default());
    let target_view = target_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let out_dir = artifact_dir();
    let mut all_pass = true;

    // 1. Transitions via MultiTrackCompositor::composite_transition (real preview & export path):
    // glitch (10), light-leak (13), whip-pan (14) at t=0.25, 0.50, 0.75 + cross-dissolve (0) at t=0.50
    let transitions: [(&str, u32); 3] = [("glitch", 10), ("light-leak", 13), ("whip-pan", 14)];
    let mut midpoint_frames: Vec<(&str, Vec<u8>)> = Vec::new();
    for (name, ttype) in transitions {
        for &t in &[0.25f32, 0.50f32, 0.75f32] {
            let uniforms = CompositorTransitionUniforms {
                progress: t,
                transition_type: ttype,
                feather: 0.15,
                blur_strength: 1.0,
                _pad0: WIDTH as f32 / HEIGHT as f32,
                ..CompositorTransitionUniforms::default()
            };
            composer
                .composite_transition(
                    device,
                    queue,
                    &target_view,
                    &view_a,
                    &view_b,
                    &uniforms,
                    None,
                )
                .unwrap();
            let preview_rgba = readback_texture(device, queue, &target_tex);
            let export_rgba = ffmpeg_roundtrip_rgba(&preview_rgba);
            let (mean, max, ssim) = compute_metrics(&preview_rgba, &export_rgba);
            let pass = mean <= 4.0 && ssim >= 0.95;
            if !pass {
                all_pass = false;
            }
            save_png(
                &out_dir.join(format!("transition_{name}_{:.2}.png", t)),
                &preview_rgba,
            );
            if (t - 0.50).abs() < 0.001 {
                midpoint_frames.push((name, preview_rgba));
            }
            println!("GOLDEN|transition|{name}|t={t:.2}|mean={mean:.3}|max={max}|ssim={ssim:.4}|pass={pass}");
        }
    }

    // Distinctness control: cross-dissolve (0) at t=0.50 vs glitch, light-leak, whip-pan
    let cd_uniforms = CompositorTransitionUniforms {
        progress: 0.50,
        transition_type: 0,
        feather: 0.15,
        blur_strength: 1.0,
        _pad0: WIDTH as f32 / HEIGHT as f32,
        ..CompositorTransitionUniforms::default()
    };
    composer
        .composite_transition(
            device,
            queue,
            &target_view,
            &view_a,
            &view_b,
            &cd_uniforms,
            None,
        )
        .unwrap();
    let cd_rgba = readback_texture(device, queue, &target_tex);
    midpoint_frames.push(("cross-dissolve", cd_rgba));

    for i in 0..midpoint_frames.len() {
        for j in (i + 1)..midpoint_frames.len() {
            let (n1, f1) = &midpoint_frames[i];
            let (n2, f2) = &midpoint_frames[j];
            let (d_mean, d_max, d_ssim) = compute_metrics(f1, f2);
            let distinct = d_mean > 1.0;
            println!("DISTINCT|{n1}_vs_{n2}|mean={d_mean:.3}|max={d_max}|ssim={d_ssim:.4}|distinct={distinct}");
            assert!(
                distinct,
                "Transitions {n1} and {n2} produced nearly identical frames!"
            );
        }
    }

    // 2. Filters: warm-cinematic, vintage-sepia
    let filters: [(&str, ColorGradeUniforms); 2] = [
        (
            "warm-cinematic",
            ColorGradeUniforms {
                contrast: 1.15,
                saturation: 1.1,
                temperature: 0.2,
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "vintage-sepia",
            ColorGradeUniforms {
                sepia: 0.75,
                contrast: 1.08,
                saturation: 0.85,
                ..ColorGradeUniforms::default()
            },
        ),
    ];
    for (name, grade) in filters {
        let mut layer = CompositeLayer::new(&view_a);
        layer.color_grade = grade;
        composer
            .composite_layers(device, queue, &target_view, &[layer], None)
            .unwrap();
        let preview_rgba = readback_texture(device, queue, &target_tex);
        let export_rgba = ffmpeg_roundtrip_rgba(&preview_rgba);
        let (mean, max, ssim) = compute_metrics(&preview_rgba, &export_rgba);
        let pass = mean <= 4.0 && ssim >= 0.95;
        if !pass {
            all_pass = false;
        }
        save_png(&out_dir.join(format!("filter_{name}.png")), &preview_rgba);
        println!("GOLDEN|filter|{name}|t=0.00|mean={mean:.3}|max={max}|ssim={ssim:.4}|pass={pass}");
    }

    // 3. Native Effects: vignette, film_grain, chromatic_aberration, rgb_split
    let effects: [(&str, ColorGradeUniforms); 4] = [
        (
            "vignette",
            ColorGradeUniforms {
                vignette: 0.65,
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "film_grain",
            ColorGradeUniforms {
                grain_intensity: 0.35,
                grain_size: 1.5,
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "chromatic_aberration",
            ColorGradeUniforms {
                chromatic_params: [0.5, 0.0, 0.2, 1.0],
                ..ColorGradeUniforms::default()
            },
        ),
        (
            "rgb_split",
            ColorGradeUniforms {
                rgb_split_x: 6.0,
                rgb_split_y: 2.0,
                ..ColorGradeUniforms::default()
            },
        ),
    ];
    for (name, grade) in effects {
        let mut layer = CompositeLayer::new(&view_a);
        layer.color_grade = grade;
        composer
            .composite_layers(device, queue, &target_view, &[layer], None)
            .unwrap();
        let preview_rgba = readback_texture(device, queue, &target_tex);
        let export_rgba = ffmpeg_roundtrip_rgba(&preview_rgba);
        let (mean, max, ssim) = compute_metrics(&preview_rgba, &export_rgba);
        let pass = mean <= 4.0 && ssim >= 0.95;
        if !pass {
            all_pass = false;
        }
        save_png(&out_dir.join(format!("effect_{name}.png")), &preview_rgba);
        println!("GOLDEN|effect|{name}|t=0.00|mean={mean:.3}|max={max}|ssim={ssim:.4}|pass={pass}");
    }

    // 4. Negative control: warm-cinematic vs vintage-sepia must FAIL tolerance
    let a_bytes = std::fs::read(out_dir.join("filter_warm-cinematic.png")).unwrap();
    let b_bytes = std::fs::read(out_dir.join("filter_vintage-sepia.png")).unwrap();
    let img_a = image::load_from_memory(&a_bytes).unwrap().to_rgba8();
    let img_b = image::load_from_memory(&b_bytes).unwrap().to_rgba8();
    let (neg_mean, neg_max, neg_ssim) = compute_metrics(img_a.as_raw(), img_b.as_raw());
    let neg_failed_as_expected = !(neg_mean <= 4.0 && neg_ssim >= 0.95);
    println!("GOLDEN|negative_control|warm_vs_sepia|t=0.00|mean={neg_mean:.3}|max={neg_max}|ssim={neg_ssim:.4}|failed_as_expected={neg_failed_as_expected}");
    assert!(
        neg_failed_as_expected,
        "Negative control unexpectedly passed!"
    );
    assert!(all_pass, "One or more golden checks failed!");
}

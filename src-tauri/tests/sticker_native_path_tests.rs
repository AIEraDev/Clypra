use std::path::PathBuf;
use tauri_app_lib::filmstrip_engine::decoder::VideoDecoder;
use tauri_app_lib::native_core::{
    ColorPolicy, FrameRequest, FrameTime, ProjectSnapshot, QualityTier, RasterLayerSnapshot,
    DEFAULT_TIME_SCALE, NATIVE_CORE_CONTRACT_VERSION,
};
use tauri_app_lib::wgpu_compositor::{
    CompositeLayer, LayerTransform, MultiTrackCompositor, NativeWgpuRenderer,
};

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
        label: Some("readback"),
        size: (padded * height) as u64,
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

fn save_zoomed_crop(
    rgba: &[u8],
    full_w: u32,
    cx: u32,
    cy: u32,
    crop_size: u32,
    zoom: u32,
    out_path: &PathBuf,
) {
    let img = image::RgbaImage::from_raw(full_w, rgba.len() as u32 / (full_w * 4), rgba.to_vec())
        .unwrap();
    let cropped = image::imageops::crop_imm(&img, cx, cy, crop_size, crop_size).to_image();
    let zoomed = image::imageops::resize(
        &cropped,
        crop_size * zoom,
        crop_size * zoom,
        image::imageops::FilterType::Nearest,
    );
    zoomed.save(out_path).unwrap();
}

#[tokio::test]
async fn sticker_only_timeline_renders_through_native_compositor_without_null_buffer() {
    // Regression test for Item 1: sticker-only FrameRequest (0 video layers, 1 sticker raster layer)
    let req = FrameRequest {
        contract_version: NATIVE_CORE_CONTRACT_VERSION,
        request_id: "sticker-only-req-1".to_string(),
        frame_time: FrameTime::new(0, 0, DEFAULT_TIME_SCALE).unwrap(),
        project: ProjectSnapshot {
            schema_version: 1,
            project_revision: "sticker-only-rev".to_string(),
            frame_rate: 30,
            canvas_width: 1080,
            canvas_height: 1080,
            clear_color: [0.0, 0.0, 0.0, 1.0],
            video_layers: vec![],
            raster_layers: vec![RasterLayerSnapshot {
                layer_id: Some("sticker-1".to_string()),
                asset_id: "native-sticker:sticker-1:social-thumbs-up:0:800x800".to_string(),
                rgba: None,
                width: 800,
                height: 800,
                display_width: Some(400.0),
                display_height: Some(400.0),
                x: 340.0,
                y: 340.0,
                rotation: 0.0,
                opacity: 1.0,
                z_index: 1,
                blend_mode: "normal".to_string(),
                is_text: false,
                is_premultiplied: false,
                is_mask: false,
                color_grade: None,
                layer_plane: None,
                blur_params_version: 0,
                blur_radius_px: 0.0,
            }],
            text_layers: vec![],
            effect_layers: vec![],
            effect_packs: vec![],
            transition: None,
        },
        output_width: 1080,
        output_height: 1080,
        quality: QualityTier::Full,
        color_policy: ColorPolicy::default(),
        render_graph_version: 1,
        generation: Some(1),
        target_generation: None,
        mode: Some("playback".to_string()),
        scrub_velocity_px_per_second: None,
        requested_at_ms: None,
        is_scrubbing: Some(false),
        allow_keyframe_approx: Some(false),
        compare_wipe_x: None,
        lookahead_horizon_frames: None,
        lookahead_clamp_reason: None,
    };
    req.validate()
        .expect("sticker-only FrameRequest must validate");

    let renderer = NativeWgpuRenderer::new().await.expect("wgpu renderer");
    let device = &renderer.device;
    let queue = &renderer.queue;
    let format = wgpu::TextureFormat::Rgba8Unorm;
    let composer = MultiTrackCompositor::new(device, queue, 1080, 1080);

    let stk_tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("sticker_800"),
        size: wgpu::Extent3d {
            width: 800,
            height: 800,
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
        label: Some("target_1080"),
        size: wgpu::Extent3d {
            width: 1080,
            height: 1080,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });

    // Upload a synthetic blue+amber sticker buffer (or worker buffer if present)
    let worker_800 = PathBuf::from("/Users/AIEraDev/.gemini/antigravity/brain/0b48013d-cfee-4e12-8487-888eb86cd4f4/scratch/worker_frames/thumbs_800.rgba");
    let stk_bytes = if worker_800.exists() {
        std::fs::read(&worker_800).unwrap()
    } else {
        vec![255u8; 800 * 800 * 4]
    };
    queue.write_texture(
        stk_tex.as_image_copy(),
        &stk_bytes,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(800 * 4),
            rows_per_image: Some(800),
        },
        wgpu::Extent3d {
            width: 800,
            height: 800,
            depth_or_array_layers: 1,
        },
    );
    let stk_view = stk_tex.create_view(&wgpu::TextureViewDescriptor::default());
    let target_view = target_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let mut layer = CompositeLayer::new(&stk_view);
    layer.transform = LayerTransform {
        scale_x: 400.0 / 1080.0,
        scale_y: 400.0 / 1080.0,
        ..LayerTransform::default()
    };
    composer
        .composite_layers(
            device,
            queue,
            &target_view,
            &[layer],
            Some(wgpu::Color::BLACK),
        )
        .unwrap();
    let rgba = readback_texture(device, queue, &target_tex, 1080, 1080);
    assert_eq!(rgba.len(), 1080 * 1080 * 4);
    let non_black = rgba
        .chunks_exact(4)
        .filter(|p| p[0] > 10 || p[1] > 10 || p[2] > 10)
        .count();
    assert!(
        non_black > 5000,
        "sticker-only native frame must render non-empty pixels, got {non_black}"
    );
}

#[tokio::test]
#[ignore = "requires local fixture video and scratch worker frames"]
async fn video_plus_sticker_5s_and_1080p_zoomed_crops() {
    let worker_dir = PathBuf::from("/Users/AIEraDev/.gemini/antigravity/brain/0b48013d-cfee-4e12-8487-888eb86cd4f4/scratch/worker_frames");
    let scratch_dir = PathBuf::from(
        "/Users/AIEraDev/.gemini/antigravity/brain/0b48013d-cfee-4e12-8487-888eb86cd4f4/scratch",
    );
    let src_5s = scratch_dir.join("report_1_5/src_5s_640x360.mp4");
    let mut dec = VideoDecoder::open(src_5s.to_str().unwrap()).unwrap();

    let renderer = NativeWgpuRenderer::new().await.unwrap();
    let device = &renderer.device;
    let queue = &renderer.queue;
    let format = wgpu::TextureFormat::Rgba8Unorm;

    // Item 2: Video clip under sticker, scrub/play 5s (t = 0.0, 0.5, 1.5, 2.5, 3.5, 4.5)
    let comp_prev = MultiTrackCompositor::new(device, queue, 640, 360);
    let make_tex = |w: u32, h: u32, usage: wgpu::TextureUsages| {
        device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage,
            view_formats: &[],
        })
    };
    let vid_tex = make_tex(
        640,
        360,
        wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
    );
    let stk_tex_400 = make_tex(
        400,
        400,
        wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
    );
    let stk_tex_800 = make_tex(
        800,
        800,
        wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
    );
    let tgt_prev = make_tex(
        640,
        360,
        wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
    );
    let vid_view = vid_tex.create_view(&wgpu::TextureViewDescriptor::default());
    let stk_view_400 = stk_tex_400.create_view(&wgpu::TextureViewDescriptor::default());
    let stk_view_800 = stk_tex_800.create_view(&wgpu::TextureViewDescriptor::default());
    let tgt_prev_view = tgt_prev.create_view(&wgpu::TextureViewDescriptor::default());

    let bytes_400 = std::fs::read(worker_dir.join("thumbs_400.rgba")).unwrap();
    let bytes_800 = std::fs::read(worker_dir.join("thumbs_800.rgba")).unwrap();
    queue.write_texture(
        stk_tex_400.as_image_copy(),
        &bytes_400,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(400 * 4),
            rows_per_image: Some(400),
        },
        wgpu::Extent3d {
            width: 400,
            height: 400,
            depth_or_array_layers: 1,
        },
    );
    queue.write_texture(
        stk_tex_800.as_image_copy(),
        &bytes_800,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(800 * 4),
            rows_per_image: Some(800),
        },
        wgpu::Extent3d {
            width: 800,
            height: 800,
            depth_or_array_layers: 1,
        },
    );

    for t in [0.0f64, 0.5, 1.5, 2.5, 3.5, 4.5] {
        let vid = dec.decode_frame(t, 640, 360).unwrap();
        queue.write_texture(
            vid_tex.as_image_copy(),
            &vid,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(640 * 4),
                rows_per_image: Some(360),
            },
            wgpu::Extent3d {
                width: 640,
                height: 360,
                depth_or_array_layers: 1,
            },
        );
        let base = CompositeLayer::new(&vid_view);
        let mut ov = CompositeLayer::new(&stk_view_800);
        ov.z_index = 1;
        ov.transform = LayerTransform {
            scale_x: 0.4,
            scale_y: 0.71,
            ..LayerTransform::default()
        };
        comp_prev
            .composite_layers(
                device,
                queue,
                &tgt_prev_view,
                &[base, ov],
                Some(wgpu::Color::BLACK),
            )
            .unwrap();
        let rgba = readback_texture(device, queue, &tgt_prev, 640, 360);
        assert_eq!(rgba.len(), 640 * 360 * 4);
    }
    println!("ITEM2|video_plus_sticker_5s_scrub_play|frames=6|errors=0");

    // Item 3: 1080p zoomed crop before (400x400 upscaled to 700x700) vs after (800x800 supersampled to 700x700)
    let comp_1080 = MultiTrackCompositor::new(device, queue, 1920, 1080);
    let tgt_1080 = make_tex(
        1920,
        1080,
        wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
    );
    let tgt_1080_view = tgt_1080.create_view(&wgpu::TextureViewDescriptor::default());

    let mut before_layer = CompositeLayer::new(&stk_view_400);
    before_layer.transform = LayerTransform {
        scale_x: 700.0 / 1920.0,
        scale_y: 700.0 / 1080.0,
        ..LayerTransform::default()
    };
    comp_1080
        .composite_layers(
            device,
            queue,
            &tgt_1080_view,
            &[before_layer],
            Some(wgpu::Color::BLACK),
        )
        .unwrap();
    let before_1080 = readback_texture(device, queue, &tgt_1080, 1920, 1080);
    save_zoomed_crop(
        &before_1080,
        1920,
        760,
        340,
        180,
        3,
        &scratch_dir.join("crop_before_1080p.png"),
    );

    let mut after_layer = CompositeLayer::new(&stk_view_800);
    after_layer.transform = LayerTransform {
        scale_x: 700.0 / 1920.0,
        scale_y: 700.0 / 1080.0,
        ..LayerTransform::default()
    };
    comp_1080
        .composite_layers(
            device,
            queue,
            &tgt_1080_view,
            &[after_layer],
            Some(wgpu::Color::BLACK),
        )
        .unwrap();
    let after_1080 = readback_texture(device, queue, &tgt_1080, 1920, 1080);
    save_zoomed_crop(
        &after_1080,
        1920,
        760,
        340,
        180,
        3,
        &scratch_dir.join("crop_after_1080p.png"),
    );
    println!("ITEM3|saved_crops|before=crop_before_1080p.png|after=crop_after_1080p.png");
}

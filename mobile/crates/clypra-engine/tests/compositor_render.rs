use clypra_engine::compositor::{
    BlendMode, BodyEffectUniforms, ChromaKeyUniforms, ColorGradeUniforms, CompositeLayer,
    CropMargins, GpuContext, LayerTransform, MultiTrackCompositor,
};
use clypra_engine_api::EngineConfig;
use wgpu::util::DeviceExt;

#[test]
fn headless_wgpu_composites_rgba_layer_offscreen() {
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
    let config = EngineConfig::mobile_default();
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    let gpu = rt
        .block_on(GpuContext::select_best_gpu(&instance, &config))
        .expect("select GPU adapter");

    let width = 64u32;
    let height = 64u32;
    let src_pixels: Vec<u8> = [240u8, 64, 32, 255].repeat((width * height) as usize);
    let src_tex = gpu.device.create_texture_with_data(
        &gpu.queue,
        &wgpu::TextureDescriptor {
            label: Some("Source RGBA Layer"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        },
        wgpu::util::TextureDataOrder::LayerMajor,
        &src_pixels,
    );
    let src_view = src_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let out_tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("Composite Output"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let out_view = out_tex.create_view(&wgpu::TextureViewDescriptor::default());

    let composer =
        MultiTrackCompositor::new_with_target_format(&gpu.device, &gpu.queue, width, height, wgpu::TextureFormat::Rgba8Unorm);

    let layer = CompositeLayer {
        texture_view: &src_view,
        transform: LayerTransform::default(),
        crop: CropMargins::default(),
        opacity: 1.0,
        blend_mode: BlendMode::Normal,
        z_index: 0,
        color_grade: ColorGradeUniforms::default(),
        chroma_key: ChromaKeyUniforms::default(),
        body_effect: BodyEffectUniforms::default(),
        lut: None,
        mask_view: None,
        is_premultiplied: false,
    };

    composer
        .composite_layers(
            &gpu.device,
            &gpu.queue,
            &out_view,
            &[layer],
            Some(wgpu::Color::BLACK),
        )
        .expect("composite_layers");

    // Readback center pixel to prove real GPU execution.
    let bytes_per_row = width * 4;
    let staging = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("Readback Staging"),
        size: (bytes_per_row * height) as u64,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut encoder = gpu
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("Readback Encoder"),
        });
    encoder.copy_texture_to_buffer(
        out_tex.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &staging,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(bytes_per_row),
                rows_per_image: Some(height),
            },
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    gpu.queue.submit(std::iter::once(encoder.finish()));

    let slice = staging.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |res| {
        let _ = tx.send(res);
    });
    gpu.device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().expect("map readback");

    let data = slice.get_mapped_range();
    let center = ((height / 2 * width + width / 2) * 4) as usize;
    let r = data[center];
    let g = data[center + 1];
    let b = data[center + 2];
    let a = data[center + 3];
    assert!((r as i16 - 240).abs() <= 4, "unexpected R={r}");
    assert!((g as i16 - 64).abs() <= 4, "unexpected G={g}");
    assert!((b as i16 - 32).abs() <= 4, "unexpected B={b}");
    assert_eq!(a, 255);
}

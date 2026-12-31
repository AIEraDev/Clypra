//! Step 3b-ii: True two-pass separable Gaussian blur pipeline (`blur_params_version = 1`).
//!
//! Legacy `blur_params_version = 0` keeps `multi_track_blend.wgsl`'s existing
//! 17-tap H+V averaged `sample_blurred_color` bit-identical.
//!
//! Shared cross-platform convention (Spec Rev 4):
//! - `BLUR_SIGMA_PER_RADIUS = 3.0 / 8.0` (`sigma_px = radius_px * 3/8`)
//! - `BLUR_PADDING_MULTIPLIER = 1.25` (`pad_px >= ceil(1.25 * max_blur_radius_px)`)

use bytemuck::{Pod, Zeroable};
use std::borrow::Cow;
use wgpu::util::DeviceExt;

pub const BLUR_PARAMS_VERSION_LEGACY: u32 = 0;
pub const BLUR_PARAMS_VERSION_SEPARABLE_V1: u32 = 1;
pub const BLUR_SIGMA_PER_RADIUS: f32 = 3.0 / 8.0;
pub const BLUR_PADDING_MULTIPLIER: f32 = 1.25;

#[inline]
pub fn blur_radius_to_sigma_px(radius_px: f32) -> f32 {
    if !radius_px.is_finite() || radius_px <= 0.0 {
        0.0
    } else {
        radius_px * BLUR_SIGMA_PER_RADIUS
    }
}

#[inline]
pub fn required_blur_padding_px(max_blur_radius_px: f32) -> u32 {
    if !max_blur_radius_px.is_finite() || max_blur_radius_px <= 0.0 {
        0
    } else {
        (max_blur_radius_px * BLUR_PADDING_MULTIPLIER).ceil() as u32
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct BlurUniforms {
    pub dir: [f32; 2],
    pub radius_px: f32,
    pub sigma_px: f32,
    pub tex_size: [f32; 2],
    pub _pad: [f32; 2],
}

pub struct SeparableBlurPipeline {
    pipeline: wgpu::RenderPipeline,
    bind_group_layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
}

impl SeparableBlurPipeline {
    pub fn new(device: &wgpu::Device, target_format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Separable Gaussian Blur Shader"),
            source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(include_str!(
                "../shaders/separable_gaussian_blur.wgsl"
            ))),
        });

        let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Separable Blur BGL"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Separable Blur Pipeline Layout"),
            bind_group_layouts: &[&bind_group_layout],
            push_constant_ranges: &[],
        });

        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Separable Blur Pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                buffers: &[],
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: target_format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: Default::default(),
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Separable Blur Clamp Sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        Self {
            pipeline,
            bind_group_layout,
            sampler,
        }
    }

    /// Encodes a true 2-pass separable Gaussian blur (H pass -> `temp_view`, V pass -> `dst_view`).
    pub fn encode_blur_passes(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        src_view: &wgpu::TextureView,
        temp_view: &wgpu::TextureView,
        dst_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        radius_px: f32,
    ) {
        self.encode_blur_passes_with_sigma(
            device,
            encoder,
            src_view,
            temp_view,
            dst_view,
            width,
            height,
            blur_radius_to_sigma_px(radius_px),
            radius_px,
        );
    }

    /// Fixed internal width cap for `matte_params_version = 1` separable mask feather.
    /// Keeps 540p, 1080p, and 4K feather cost constant (`<= 3 ms` GPU-wait) and identical
    /// across preview and export; hardware bilinear upsampling yields smooth ramps (`<= 8/255`).
    pub const FEATHER_INTERNAL_MAX_WIDTH: u32 = 960;

    /// Computes the fixed internal feather texture dimensions preserving aspect ratio.
    pub fn feather_internal_dims(mask_width: u32, mask_height: u32) -> (u32, u32) {
        let w = mask_width.max(1);
        let h = mask_height.max(1);
        if w <= Self::FEATHER_INTERNAL_MAX_WIDTH {
            return (w, h);
        }
        let scale = Self::FEATHER_INTERNAL_MAX_WIDTH as f32 / w as f32;
        (
            Self::FEATHER_INTERNAL_MAX_WIDTH,
            ((h as f32 * scale).round() as u32).max(1),
        )
    }

    /// Encodes a fixed-resolution (`<= 960 px` wide) 2-pass separable Gaussian mask feather.
    /// `feather_frac` is a fraction of output width; `sigma_int` is scaled directly to the
    /// internal texture width so the upsampled 10-90% rise matches `feather_frac * out_w`.
    #[allow(clippy::too_many_arguments)]
    pub fn encode_fixed_res_feather_passes(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        src_view: &wgpu::TextureView,
        temp_view: &wgpu::TextureView,
        dst_view: &wgpu::TextureView,
        int_width: u32,
        int_height: u32,
        feather_frac: f32,
    ) {
        let feather_px_int = feather_frac.clamp(0.0, 0.05) * int_width.max(1) as f32;
        let sigma_int = (feather_px_int / 2.5631).max(0.4);
        self.encode_blur_passes_with_sigma(
            device,
            encoder,
            src_view,
            temp_view,
            dst_view,
            int_width,
            int_height,
            sigma_int,
            sigma_int * (8.0 / 3.0),
        );
    }

    /// Encodes a true 2-pass separable Gaussian blur using an explicit `sigma_px`
    /// (used by `matte_params_version = 1` spatial feather: `sigma_px = feather_px / 2.5631`).
    #[allow(clippy::too_many_arguments)]
    pub fn encode_blur_passes_with_sigma(
        &self,
        device: &wgpu::Device,
        encoder: &mut wgpu::CommandEncoder,
        src_view: &wgpu::TextureView,
        temp_view: &wgpu::TextureView,
        dst_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        sigma_px: f32,
        radius_px: f32,
    ) {
        let tex_size = [width.max(1) as f32, height.max(1) as f32];

        let h_uniform = BlurUniforms {
            dir: [1.0, 0.0],
            radius_px,
            sigma_px,
            tex_size,
            _pad: [0.0, 0.0],
        };
        let v_uniform = BlurUniforms {
            dir: [0.0, 1.0],
            radius_px,
            sigma_px,
            tex_size,
            _pad: [0.0, 0.0],
        };

        let h_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Separable Blur H Uniforms"),
            contents: bytemuck::bytes_of(&h_uniform),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let v_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Separable Blur V Uniforms"),
            contents: bytemuck::bytes_of(&v_uniform),
            usage: wgpu::BufferUsages::UNIFORM,
        });

        let h_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Separable Blur H BG"),
            layout: &self.bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: h_buf.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(src_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
            ],
        });
        let v_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Separable Blur V BG"),
            layout: &self.bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: v_buf.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(temp_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
            ],
        });

        for (label, target, bg) in [
            ("Separable Blur H Pass", temp_view, &h_bg),
            ("Separable Blur V Pass", dst_view, &v_bg),
        ] {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some(label),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                occlusion_query_set: None,
                timestamp_writes: None,
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, bg, &[]);
            pass.draw(0..3, 0..1);
        }
    }
}

/// CPU reference matching `separable_gaussian_blur.wgsl` exactly (for tests).
pub fn separable_gaussian_cpu(src: &[u8], width: usize, height: usize, radius_px: f32) -> Vec<u8> {
    let sigma = blur_radius_to_sigma_px(radius_px) as f64;
    if sigma <= 0.05 {
        return src.to_vec();
    }
    let half_taps = ((sigma * 3.0).ceil() as usize).clamp(1, 64);
    let mut kernel = vec![0.0f64; half_taps * 2 + 1];
    let mut sum = 0.0f64;
    for i in 0..=half_taps {
        let w = (-((i as f64) * (i as f64)) / (2.0 * sigma * sigma)).exp();
        kernel[half_taps + i] = w;
        kernel[half_taps - i] = w;
        sum += if i == 0 { w } else { 2.0 * w };
    }
    for w in &mut kernel {
        *w /= sum;
    }

    let mut tmp = vec![0.0f64; width * height * 4];
    for y in 0..height {
        for x in 0..width {
            let mut acc = [0.0f64; 4];
            for k in 0..kernel.len() {
                let dx = k as isize - half_taps as isize;
                let xx = (x as isize + dx).clamp(0, width as isize - 1) as usize;
                let i = (y * width + xx) * 4;
                let kw = kernel[k];
                for c in 0..4 {
                    acc[c] += src[i + c] as f64 * kw;
                }
            }
            let o = (y * width + x) * 4;
            tmp[o..o + 4].copy_from_slice(&acc);
        }
    }

    let mut out = vec![0u8; width * height * 4];
    for x in 0..width {
        for y in 0..height {
            let mut acc = [0.0f64; 4];
            for k in 0..kernel.len() {
                let dy = k as isize - half_taps as isize;
                let yy = (y as isize + dy).clamp(0, height as isize - 1) as usize;
                let i = (yy * width + x) * 4;
                let kw = kernel[k];
                for c in 0..4 {
                    acc[c] += tmp[i + c] * kw;
                }
            }
            let o = (y * width + x) * 4;
            for c in 0..4 {
                out[o + c] = acc[c].round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sigma_and_padding_match_spec_rev4_conventions() {
        assert_eq!(BLUR_PARAMS_VERSION_LEGACY, 0);
        assert_eq!(BLUR_PARAMS_VERSION_SEPARABLE_V1, 1);
        assert!((blur_radius_to_sigma_px(16.0) - 6.0).abs() < 1e-6);
        assert!((blur_radius_to_sigma_px(0.012 * 1920.0) - 8.64).abs() < 1e-4);
        assert_eq!(required_blur_padding_px(0.012 * 1920.0), 29);
        assert_eq!(blur_radius_to_sigma_px(-5.0), 0.0);
        assert_eq!(required_blur_padding_px(0.0), 0);
    }

    #[test]
    fn gpu_separable_blur_matches_cpu_reference() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
            let Some(adapter) = instance
                .request_adapter(&wgpu::RequestAdapterOptions::default())
                .await
            else {
                return;
            };
            let (device, queue) = adapter
                .request_device(&wgpu::DeviceDescriptor::default(), None)
                .await
                .unwrap();

            let width = 128u32;
            let height = 96u32;
            let mut src = vec![0u8; (width * height * 4) as usize];
            for y in 28..68 {
                for x in 36..92 {
                    let border = (36..=38).contains(&x)
                        || (89..=91).contains(&x)
                        || (28..=30).contains(&y)
                        || (65..=67).contains(&y);
                    let bar = (62..=65).contains(&x);
                    if border || bar {
                        let i = ((y * width + x) * 4) as usize;
                        src[i] = 255;
                        src[i + 1] = 210;
                        src[i + 2] = 40;
                        src[i + 3] = 255;
                    }
                }
            }

            let make_tex = |label: &str, usage: wgpu::TextureUsages| {
                device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width,
                        height,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    usage,
                    view_formats: &[],
                })
            };

            let src_tex = make_tex(
                "src",
                wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            );
            queue.write_texture(
                src_tex.as_image_copy(),
                &src,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(width * 4),
                    rows_per_image: Some(height),
                },
                wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
            );
            let temp_tex = make_tex(
                "temp",
                wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            );
            let dst_tex = make_tex(
                "dst",
                wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            );

            let blur = SeparableBlurPipeline::new(&device, wgpu::TextureFormat::Rgba8Unorm);
            let radius_px = 12.0; // sigma = 4.5 px
            let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            blur.encode_blur_passes(
                &device,
                &mut encoder,
                &src_tex.create_view(&Default::default()),
                &temp_tex.create_view(&Default::default()),
                &dst_tex.create_view(&Default::default()),
                width,
                height,
                radius_px,
            );

            let aligned_row = ((width * 4 + 255) / 256) * 256;
            let readback = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("blur_readback"),
                size: (aligned_row * height) as u64,
                usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            encoder.copy_texture_to_buffer(
                dst_tex.as_image_copy(),
                wgpu::TexelCopyBufferInfo {
                    buffer: &readback,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(aligned_row),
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

            let slice = readback.slice(..);
            let (tx, rx) = std::sync::mpsc::channel();
            slice.map_async(wgpu::MapMode::Read, move |res| {
                tx.send(res).unwrap();
            });
            device.poll(wgpu::Maintain::Wait);
            rx.recv().unwrap().unwrap();
            let mapped = slice.get_mapped_range();
            let mut gpu = vec![0u8; (width * height * 4) as usize];
            for y in 0..height as usize {
                let s = y * aligned_row as usize;
                let d = y * width as usize * 4;
                gpu[d..d + width as usize * 4].copy_from_slice(&mapped[s..s + width as usize * 4]);
            }
            drop(mapped);
            readback.unmap();

            let cpu = separable_gaussian_cpu(&src, width as usize, height as usize, radius_px);
            let mse: f64 = gpu
                .iter()
                .zip(cpu.iter())
                .map(|(a, b)| {
                    let d = *a as f64 - *b as f64;
                    d * d
                })
                .sum::<f64>()
                / gpu.len() as f64;
            let psnr = if mse < 1e-12 {
                99.0
            } else {
                10.0 * ((255.0 * 255.0) / mse).log10()
            };
            assert!(
                psnr >= 45.0,
                "GPU 2-pass separable blur PSNR too low vs CPU ref: {psnr:.2} dB"
            );
        });
    }
}

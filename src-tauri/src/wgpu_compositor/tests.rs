#[cfg(test)]
mod tests {
    use crate::wgpu_compositor::*;
    use std::sync::Arc;

    #[tokio::test]
    async fn test_wgpu_nv12_shader_render() {
        let renderer = NativeWgpuRenderer::new().await;
        if let Ok(renderer) = renderer {
            let width = 64u32;
            let height = 64u32;

            // Synthetic Rec. 709 neutral gray in NV12: Y=128, U=128, V=128
            let y_plane = vec![128u8; (width * height) as usize];
            let uv_plane = vec![128u8; (width * height / 2) as usize];

            let rgba = renderer
                .render_nv12_frame(width, height, &y_plane, &uv_plane)
                .await;
            assert!(rgba.is_ok(), "NV12 rendering failed: {:?}", rgba.err());
            let bytes = rgba.unwrap();
            assert_eq!(bytes.len(), (width * height * 4) as usize);

            // Neutral gray check: R, G, B should be approximately equal and non-zero
            let r = bytes[0];
            let g = bytes[1];
            let b = bytes[2];
            let a = bytes[3];
            assert_eq!(a, 255, "Alpha channel must be 255");
            let diff_rg = (r as i32 - g as i32).abs();
            let diff_gb = (g as i32 - b as i32).abs();
            assert!(
                diff_rg <= 10 && diff_gb <= 10,
                "Color should be neutral gray, got R={} G={} B={}",
                r,
                g,
                b
            );
        }
    }

    #[tokio::test]
    async fn test_wgpu_metadata_driven_nv12_shader_render() {
        let renderer = match NativeWgpuRenderer::new().await {
            Ok(renderer) => renderer,
            Err(error) => {
                eprintln!(
                    "Skipping metadata-driven YUV test (no GPU adapter): {}",
                    error
                );
                return;
            }
        };

        let width = 64u32;
        let height = 64u32;
        let y_plane = vec![128u8; (width * height) as usize];
        let uv_plane = vec![128u8; (width.div_ceil(2) * height.div_ceil(2) * 2) as usize];
        let params = ColorTransformUniforms {
            color_space: 0,
            range: 0,
            tonemap_operator: 0,
            target_peak_nits: 100.0,
        };

        let rgba = renderer
            .render_nv12_frame_with_color(width, height, &y_plane, &uv_plane, &params)
            .await
            .expect("metadata-driven NV12 rendering failed");

        assert_eq!(rgba.len(), (width * height * 4) as usize);
        let r = rgba[0];
        let g = rgba[1];
        let b = rgba[2];
        assert_eq!(rgba[3], 255, "Alpha channel must be opaque");
        assert!((r as i32 - g as i32).abs() <= 10);
        assert!((g as i32 - b as i32).abs() <= 10);
    }

    #[tokio::test]
    async fn test_native_preview_session_scales_source_to_output() {
        let renderer = match NativeWgpuRenderer::new().await {
            Ok(renderer) => renderer,
            Err(error) => {
                eprintln!(
                    "Skipping native preview session test (no GPU adapter): {}",
                    error
                );
                return;
            }
        };

        let nv12_supported = renderer
            .device
            .features()
            .contains(wgpu::Features::TEXTURE_FORMAT_NV12);
        let capabilities = PreviewCapabilities::probe(&renderer.adapter, &renderer.device);
        let gpu = Arc::new(GpuContext {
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
        let mut session = NativePreviewSession::new(gpu);
        let source_width = 64u32;
        let source_height = 64u32;
        let output_width = 32u32;
        let output_height = 16u32;
        let y_plane = vec![128u8; (source_width * source_height) as usize];
        let uv_plane =
            vec![128u8; (source_width.div_ceil(2) * source_height.div_ceil(2) * 2) as usize];

        let rgba = session
            .render_nv12_frame(
                source_width,
                source_height,
                output_width,
                output_height,
                &y_plane,
                &uv_plane,
                &ColorTransformUniforms::default(),
            )
            .await
            .expect("scaled native preview render failed");

        assert_eq!(rgba.len(), (output_width * output_height * 4) as usize);
        assert_eq!(rgba[3], 255);
    }

    #[tokio::test]
    async fn test_nv12_full_quad_coverage() {
        let renderer = match NativeWgpuRenderer::new().await {
            Ok(renderer) => renderer,
            Err(error) => {
                eprintln!(
                    "Skipping NV12 full quad coverage test (no GPU adapter): {}",
                    error
                );
                return;
            }
        };

        let width = 64u32;
        let height = 64u32;
        // Rec. 709 neutral gray: Y=128, U=128, V=128
        let y_plane = vec![128u8; (width * height) as usize];
        let uv_plane = vec![128u8; (width * height / 2) as usize];

        let rgba = renderer
            .render_nv12_frame(width, height, &y_plane, &uv_plane)
            .await
            .expect("NV12 rendering must succeed");

        assert_eq!(rgba.len(), (width * height * 4) as usize);

        // Check top-left corner (first triangle)
        let tl_r = rgba[0];
        let tl_g = rgba[1];
        let tl_b = rgba[2];
        let tl_a = rgba[3];
        assert_eq!(tl_a, 255, "Top-left alpha must be 255");
        assert!(
            tl_r > 0 && tl_g > 0 && tl_b > 0,
            "Top-left must not be black"
        );

        // Check bottom-right corner (second triangle, which failed when draw(0..3) was used)
        let br_offset = ((width * height - 1) * 4) as usize;
        let br_r = rgba[br_offset];
        let br_g = rgba[br_offset + 1];
        let br_b = rgba[br_offset + 2];
        let br_a = rgba[br_offset + 3];
        assert_eq!(
            br_a, 255,
            "Bottom-right alpha must be 255 (full quad coverage)"
        );
        assert!(
            br_r > 0 && br_g > 0 && br_b > 0,
            "Bottom-right corner must be shaded (second triangle of fullscreen quad)"
        );
    }

    #[tokio::test]
    async fn test_pixel_hevc_frame_composition() {
        let video_path =
            "/Users/AIEraDev/Documents/clypra-testing-assets/PXL_20260722_122750919.mp4";
        if !std::path::Path::new(video_path).exists() {
            println!("Video asset not found, skipping");
            return;
        }

        let mut decoder = crate::filmstrip_engine::decoder::VideoDecoder::open_hardware(video_path)
            .expect("open decoder");
        let (y_plane, uv_plane, width, height, color) = decoder
            .decode_frame_raw_nv12_with_options(
                0.0,
                crate::filmstrip_engine::decoder::DecodeFrameOptions::default(),
                || false,
            )
            .expect("decode frame");

        println!(
            "Decoded: width={}, height={}, color={:?}, y_len={}, uv_len={}",
            width,
            height,
            color,
            y_plane.len(),
            uv_plane.len()
        );

        let renderer = match NativeWgpuRenderer::new().await {
            Ok(renderer) => renderer,
            Err(error) => {
                eprintln!("No GPU adapter: {}", error);
                return;
            }
        };

        let nv12_supported = renderer
            .device
            .features()
            .contains(wgpu::Features::TEXTURE_FORMAT_NV12);
        let capabilities = PreviewCapabilities::probe(&renderer.adapter, &renderer.device);
        let gpu = Arc::new(GpuContext {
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

        let mut session = NativePreviewSession::new(gpu.clone());
        let params = ColorTransformUniforms {
            color_space: 0,
            range: if color.range == "full" { 1 } else { 0 },
            tonemap_operator: 0,
            target_peak_nits: 100.0,
        };

        let texture = session
            .render_nv12_frame_to_texture(
                "test-layer",
                width,
                height,
                width,
                height,
                &y_plane,
                &uv_plane,
                &params,
            )
            .expect("nv12 to texture");

        println!(
            "Texture created: width={}, height={}",
            texture.width(),
            texture.height()
        );

        let output_w = 960u32;
        let output_h = 540u32;
        let compositor = session.get_or_create_compositor(
            output_w,
            output_h,
            wgpu::TextureFormat::Rgba8UnormSrgb,
        );

        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let layer = CompositeLayer {
            texture_view: &view,
            lut: None,
            z_index: 0,
            opacity: 1.0,
            blend_mode: crate::wgpu_compositor::BlendMode::Normal,
            transform: LayerTransform {
                translate_x: 0.0,
                translate_y: 0.0,
                scale_x: 1.0,
                scale_y: 1.0,
                rotation_rad: 0.0,
                canvas_aspect_ratio: 1.0,
            },
            crop: CropMargins::default(),
            color_grade: ColorGradeUniforms::default(),
            mask_view: None,
            body_effect: BodyEffectUniforms::default(),
            chroma_key: ChromaKeyUniforms::default(),
            is_premultiplied: false,
        };

        let (rgba, compose_us, readback_us, map_wait_us) = compositor
            .render_to_rgba_bytes_with_size_timed(
                &gpu.device,
                &gpu.queue,
                output_w,
                output_h,
                &[layer],
                Some(wgpu::Color {
                    r: 0.0,
                    g: 0.0,
                    b: 0.0,
                    a: 1.0,
                }),
            )
            .await
            .expect("render_to_rgba_bytes");

        println!(
            "Composited RGBA: bytes={}, compose_us={}, readback_us={}, map_wait_us={}",
            rgba.len(),
            compose_us,
            readback_us,
            map_wait_us
        );

        let mut non_black_count = 0usize;
        let mut min_rgb = [255u8; 3];
        let mut max_rgb = [0u8; 3];
        for chunk in rgba.chunks_exact(4) {
            let (r, g, b) = (chunk[0], chunk[1], chunk[2]);
            if r > 0 || g > 0 || b > 0 {
                non_black_count += 1;
                min_rgb[0] = min_rgb[0].min(r);
                min_rgb[1] = min_rgb[1].min(g);
                min_rgb[2] = min_rgb[2].min(b);
                max_rgb[0] = max_rgb[0].max(r);
                max_rgb[1] = max_rgb[1].max(g);
                max_rgb[2] = max_rgb[2].max(b);
            }
        }

        let total_pixels = (output_w * output_h) as usize;
        println!(
            "Pixels: total={}, non_black={}, min_rgb={:?}, max_rgb={:?}",
            total_pixels, non_black_count, min_rgb, max_rgb
        );
        println!("First 16 RGBA pixels: {:?}", &rgba[..64]);
        println!(
            "Middle RGBA pixels (row 270): {:?}",
            &rgba[(270 * 960 + 480) * 4..(270 * 960 + 484) * 4]
        );
    }

    #[tokio::test]
    async fn test_staging_ring_bounded_allocation_and_buffer_reuse() {
        let renderer = match NativeWgpuRenderer::new().await {
            Ok(renderer) => renderer,
            Err(error) => {
                eprintln!("No GPU adapter: {}", error);
                return;
            }
        };

        let mut ring = crate::wgpu_compositor::multi_track_composer::StagingRing::<2>::new();
        assert_eq!(ring.allocation_count(), 0);
        assert_eq!(ring.reuse_count(), 0);

        // Preallocate 2 buffers of 1024 bytes each
        ring.preallocate(&renderer.device, 1024, "Test Ring");
        assert_eq!(ring.allocation_count(), 2);
        assert_eq!(ring.reuse_count(), 0);

        // Acquire slot 0 (reuse)
        let _buf0 = ring.acquire(&renderer.device, 512, "Test Acquire");
        assert_eq!(ring.allocation_count(), 2);
        assert_eq!(ring.reuse_count(), 1);

        // Acquire slot 1 (reuse)
        let _buf1 = ring.acquire(&renderer.device, 1024, "Test Acquire");
        assert_eq!(ring.allocation_count(), 2);
        assert_eq!(ring.reuse_count(), 2);

        // Acquire slot 0 again (reuse)
        let _buf2 = ring.acquire(&renderer.device, 256, "Test Acquire");
        assert_eq!(ring.allocation_count(), 2);
        assert_eq!(ring.reuse_count(), 3);

        // When requesting larger size (2048), slot 1 is reallocated to 2048
        let _buf3 = ring.acquire(&renderer.device, 2048, "Test Acquire");
        assert_eq!(ring.allocation_count(), 3);
        assert_eq!(ring.reuse_count(), 3);

        // Next acquire hits slot 0, which still had capacity 1024, so it is also resized to 2048
        let _buf4 = ring.acquire(&renderer.device, 2048, "Test Acquire");
        assert_eq!(ring.allocation_count(), 4);
        assert_eq!(ring.reuse_count(), 3);

        // Both slots in the ring now have capacity 2048; subsequent requests continue to reuse
        let _buf5 = ring.acquire(&renderer.device, 2048, "Test Acquire");
        assert_eq!(ring.allocation_count(), 4);
        assert_eq!(ring.reuse_count(), 4);

        let _buf6 = ring.acquire(&renderer.device, 1024, "Test Acquire");
        assert_eq!(ring.allocation_count(), 4);
        assert_eq!(ring.reuse_count(), 5);
    }

    #[tokio::test]
    async fn test_multi_track_compositor_staging_ring_readback_reuse() {
        let renderer = match NativeWgpuRenderer::new().await {
            Ok(renderer) => renderer,
            Err(error) => {
                eprintln!("No GPU adapter: {}", error);
                return;
            }
        };

        let capabilities = PreviewCapabilities::probe(&renderer.adapter, &renderer.device);
        let gpu = Arc::new(GpuContext {
            instance: renderer.instance.clone(),
            adapter: renderer.adapter,
            info: renderer.gpu_info,
            capabilities,
            device: renderer.device,
            queue: renderer.queue,
            nv12_supported: false,
            dxgi_adapter_index: None,
            rgba_layers: Default::default(),
            mask_registration_history: Default::default(),
        });

        let mut session = NativePreviewSession::new(gpu.clone());
        let w = 320u32;
        let h = 180u32;
        let compositor =
            session.get_or_create_compositor(w, h, wgpu::TextureFormat::Rgba8UnormSrgb);

        // On creation, staging_ring was preallocated with 2 buffers
        let (alloc_init, reuse_init) = compositor.staging_ring_stats();
        assert_eq!(alloc_init, 2, "Staging ring should preallocate 2 buffers");
        assert_eq!(reuse_init, 0, "No reuses initially");

        // Render Frame 1
        let (rgba1, _, _, _) = compositor
            .render_to_rgba_bytes_with_size_timed(
                &gpu.device,
                &gpu.queue,
                w,
                h,
                &[],
                Some(wgpu::Color {
                    r: 0.0,
                    g: 0.0,
                    b: 1.0,
                    a: 1.0,
                }),
            )
            .await
            .expect("frame 1");
        assert_eq!(rgba1.len(), (w * h * 4) as usize);

        let (alloc_f1, reuse_f1) = compositor.staging_ring_stats();
        assert_eq!(alloc_f1, 2, "Allocation count remains bounded at 2");
        assert_eq!(
            reuse_f1, 1,
            "First frame reuses preallocated buffer in slot 0"
        );

        // Render Frame 2
        let (rgba2, _, _, _) = compositor
            .render_to_rgba_bytes_with_size_timed(
                &gpu.device,
                &gpu.queue,
                w,
                h,
                &[],
                Some(wgpu::Color {
                    r: 1.0,
                    g: 0.0,
                    b: 0.0,
                    a: 1.0,
                }),
            )
            .await
            .expect("frame 2");
        assert_eq!(rgba2.len(), (w * h * 4) as usize);

        let (alloc_f2, reuse_f2) = compositor.staging_ring_stats();
        assert_eq!(alloc_f2, 2, "Allocation count remains bounded at 2");
        assert_eq!(
            reuse_f2, 2,
            "Second frame reuses preallocated buffer in slot 1"
        );

        // Render Frame 3
        let (rgba3, _, _, _) = compositor
            .render_to_rgba_bytes_with_size_timed(
                &gpu.device,
                &gpu.queue,
                w,
                h,
                &[],
                Some(wgpu::Color {
                    r: 0.0,
                    g: 1.0,
                    b: 0.0,
                    a: 1.0,
                }),
            )
            .await
            .expect("frame 3");
        assert_eq!(rgba3.len(), (w * h * 4) as usize);

        let (alloc_f3, reuse_f3) = compositor.staging_ring_stats();
        assert_eq!(
            alloc_f3, 2,
            "Zero new allocations during continuous rendering"
        );
        assert_eq!(reuse_f3, 3, "Third frame reuses buffer in slot 0");
    }

    #[tokio::test]
    async fn phase1_effects_conformance_readback_spike() {
        use sha2::{Digest, Sha256};

        let make_session = || async {
            let renderer = NativeWgpuRenderer::new().await.ok()?;
            let capabilities = PreviewCapabilities::probe(&renderer.adapter, &renderer.device);
            let gpu = Arc::new(GpuContext {
                instance: renderer.instance.clone(),
                adapter: renderer.adapter,
                info: renderer.gpu_info,
                capabilities,
                device: renderer.device,
                queue: renderer.queue,
                nv12_supported: false,
                dxgi_adapter_index: None,
                rgba_layers: Default::default(),
                mask_registration_history: Default::default(),
            });
            Some((gpu.clone(), NativePreviewSession::new(gpu)))
        };

        let (Some((gpu_a, mut preview_session)), Some((gpu_b, mut export_session))) =
            (make_session().await, make_session().await)
        else {
            eprintln!("Skipping Phase 1 conformance spike: no GPU adapter");
            return;
        };

        let width = 1920u32;
        let height = 1080u32;
        // Deterministic synthetic color-bars + gradient + sharp-edge fixture.
        let mut src_rgba = vec![0u8; (width * height * 4) as usize];
        let mut mask_rgba = vec![0u8; (width * height * 4) as usize];
        let mut edge_band_indices = Vec::new();
        for y in 0..height {
            for x in 0..width {
                let idx = ((y * width + x) * 4) as usize;
                let bar = (x * 8 / width) as u8;
                let grad = ((y * 255) / height) as u8;
                src_rgba[idx] = if (bar & 4) != 0 { 220 } else { 32 };
                src_rgba[idx + 1] = if (bar & 2) != 0 { 210 } else { 40 };
                src_rgba[idx + 2] = if (bar & 1) != 0 { 230 } else { grad };
                src_rgba[idx + 3] = 255;

                // Feathered geometric rectangle matte (silhouette + edge band).
                let dx = ((x as f32 - width as f32 * 0.5).abs() - width as f32 * 0.2).max(0.0);
                let dy = ((y as f32 - height as f32 * 0.5).abs() - height as f32 * 0.25).max(0.0);
                let dist = (dx * dx + dy * dy).sqrt();
                let alpha = ((1.0 - (dist / 16.0).clamp(0.0, 1.0)) * 255.0).round() as u8;
                if alpha > 0 && alpha < 255 {
                    edge_band_indices.push(idx);
                }
                mask_rgba[idx] = alpha;
                mask_rgba[idx + 1] = alpha;
                mask_rgba[idx + 2] = alpha;
                mask_rgba[idx + 3] = alpha;
            }
        }

        let upload_rgba = |gpu: &GpuContext, data: &[u8], label: &str| {
            let tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8UnormSrgb,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            gpu.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &tex,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                data,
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
            tex
        };

        let upload_mask = |gpu: &GpuContext, data: &[u8], label: &str| {
            let tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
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
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            gpu.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &tex,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                data,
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
            tex
        };

        let src_tex_a = upload_rgba(&gpu_a, &src_rgba, "spike-src-preview");
        let src_tex_b = upload_rgba(&gpu_b, &src_rgba, "spike-src-export");
        let mask_tex_a = upload_mask(&gpu_a, &mask_rgba, "spike-mask-preview");
        let mask_tex_b = upload_mask(&gpu_b, &mask_rgba, "spike-mask-export");
        let src_view_a = src_tex_a.create_view(&wgpu::TextureViewDescriptor::default());
        let src_view_b = src_tex_b.create_view(&wgpu::TextureViewDescriptor::default());
        let mask_view_a = mask_tex_a.create_view(&wgpu::TextureViewDescriptor::default());
        let mask_view_b = mask_tex_b.create_view(&wgpu::TextureViewDescriptor::default());

        let comp_a = preview_session.get_or_create_compositor(
            width,
            height,
            wgpu::TextureFormat::Rgba8UnormSrgb,
        );
        let comp_b = export_session.get_or_create_compositor(
            width,
            height,
            wgpu::TextureFormat::Rgba8UnormSrgb,
        );

        let cases: &[(&str, BodyEffectUniforms, bool)] = &[
            ("baseline_unmasked", BodyEffectUniforms::default(), false),
            (
                "body_cutout",
                BodyEffectUniforms {
                    color: [1.0, 1.0, 1.0, 0.0],
                    params: [4.0, 1.0, 1.0, 0.0],
                },
                true,
            ),
            (
                "body_outline",
                BodyEffectUniforms {
                    color: [0.2, 0.9, 1.0, 0.0],
                    params: [1.0, 1.0, 4.0, 0.0],
                },
                true,
            ),
            (
                "body_glow",
                BodyEffectUniforms {
                    color: [0.2, 0.9, 1.0, 0.0],
                    params: [2.0, 0.8, 6.0, 0.0],
                },
                true,
            ),
            (
                "body_particles",
                BodyEffectUniforms {
                    color: [1.0, 0.8, 0.2, 0.0],
                    params: [3.0, 0.9, 16.0, 1.5],
                },
                true,
            ),
        ];

        for &(name, body_effect, uses_mask) in cases {
            let make_layer = |src_view, mask_view| CompositeLayer {
                texture_view: src_view,
                lut: None,
                z_index: 0,
                opacity: 1.0,
                blend_mode: crate::wgpu_compositor::BlendMode::Normal,
                transform: LayerTransform {
                    translate_x: 0.0,
                    translate_y: 0.0,
                    scale_x: 1.0,
                    scale_y: 1.0,
                    rotation_rad: 0.0,
                    canvas_aspect_ratio: width as f32 / height as f32,
                },
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms::default(),
                mask_view: uses_mask.then_some(mask_view),
                body_effect,
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: false,
            };
            let clear = Some(wgpu::Color {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 1.0,
            });
            let (rgba_a, compose_a_us, readback_a_us, map_wait_a_us) = comp_a
                .render_to_rgba_bytes_with_size_timed(
                    &gpu_a.device,
                    &gpu_a.queue,
                    width,
                    height,
                    &[make_layer(&src_view_a, &mask_view_a)],
                    clear,
                )
                .await
                .expect("preview render");
            let (rgba_b, compose_b_us, readback_b_us, map_wait_b_us) = comp_b
                .render_to_rgba_bytes_with_size_timed(
                    &gpu_b.device,
                    &gpu_b.queue,
                    width,
                    height,
                    &[make_layer(&src_view_b, &mask_view_b)],
                    clear,
                )
                .await
                .expect("export render");

            assert_eq!(rgba_a.len(), (width * height * 4) as usize);
            assert_eq!(rgba_b.len(), rgba_a.len());
            let hash_a = format!("{:x}", Sha256::digest(&rgba_a));
            let hash_b = format!("{:x}", Sha256::digest(&rgba_b));

            let mut hist = [0u64; 256];
            let mut sum_abs = 0u64;
            let mut sum_sq = 0u64;
            let mut signed_sum = [0i64; 3];
            let mut edge_sum_abs = 0u64;
            let px_count = (width * height) as usize;
            let channel_count = px_count * 4;

            for i in 0..channel_count {
                let d = rgba_a[i].abs_diff(rgba_b[i]);
                hist[d as usize] += 1;
                sum_abs += u64::from(d);
                sum_sq += u64::from(d) * u64::from(d);
                let c = i % 4;
                if c < 3 {
                    signed_sum[c] += i64::from(rgba_a[i]) - i64::from(rgba_b[i]);
                }
            }
            if uses_mask {
                for &idx in &edge_band_indices {
                    for c in 0..4 {
                        edge_sum_abs += u64::from(rgba_a[idx + c].abs_diff(rgba_b[idx + c]));
                    }
                }
            }
            let mae = sum_abs as f64 / channel_count as f64;
            let mse = sum_sq as f64 / channel_count as f64;
            let psnr = if mse == 0.0 {
                f64::INFINITY
            } else {
                10.0 * ((255.0_f64 * 255.0_f64) / mse).log10()
            };
            let target_rank = ((channel_count as f64) * 0.999).ceil() as u64;
            let mut cumulative = 0u64;
            let mut p999_err = 0u8;
            for (err, &count) in hist.iter().enumerate() {
                cumulative += count;
                if cumulative >= target_rank {
                    p999_err = err as u8;
                    break;
                }
            }
            let max_offset = signed_sum
                .iter()
                .map(|s| (*s as f64 / px_count as f64).abs())
                .fold(0.0_f64, f64::max);
            let edge_mae = if uses_mask && !edge_band_indices.is_empty() {
                Some(edge_sum_abs as f64 / (edge_band_indices.len() * 4) as f64)
            } else {
                None
            };
            let non_black = rgba_a.chunks_exact(4).any(|p| p[0] > 0 || p[1] > 0 || p[2] > 0);
            println!(
                "SPIKE_RESULT case={name} rendered=true maskSource={} res={width}x{height} \
                 sha_a={} sha_b={} mae={mae:.6} psnr={psnr:.2} p999={p999_err} \
                 max_const_offset={max_offset:.6} edge_mae={edge_mae:?} non_black={non_black} \
                 preview_us=({compose_a_us},{readback_a_us},{map_wait_a_us}) \
                 export_us=({compose_b_us},{readback_b_us},{map_wait_b_us})",
                if uses_mask { "synthetic_t_mask" } else { "none" },
                &hash_a[..16],
                &hash_b[..16],
            );
            assert!(non_black, "{name} produced black output");
            assert!(psnr >= 30.0, "{name} PSNR {psnr:.2} < 30 dB");
            assert!(p999_err <= 8, "{name} p99.9 err {p999_err} > 8");
            assert!(max_offset <= 0.01, "{name} constant colour offset {max_offset}");
        }
    }

    #[tokio::test]
    async fn phase1_real_export_encode_conformance_spike() {
        use crate::clymatte::{ClymatteReader, ClymatteWriter, CODEC_LZ4};
        use sha2::{Digest, Sha256};
        use std::io::Write;
        use std::process::{Command, Stdio};

        let make_session = || async {
            let renderer = NativeWgpuRenderer::new().await.ok()?;
            let capabilities = PreviewCapabilities::probe(&renderer.adapter, &renderer.device);
            let gpu = Arc::new(GpuContext {
                instance: renderer.instance.clone(),
                adapter: renderer.adapter,
                info: renderer.gpu_info,
                capabilities,
                device: renderer.device,
                queue: renderer.queue,
                nv12_supported: false,
                dxgi_adapter_index: None,
                rgba_layers: Default::default(),
                mask_registration_history: Default::default(),
            });
            Some((gpu.clone(), NativePreviewSession::new(gpu)))
        };
        let (Some((gpu_a, mut preview_session)), Some((gpu_b, mut export_session))) =
            (make_session().await, make_session().await)
        else {
            eprintln!("Skipping real export conformance spike: no GPU adapter");
            return;
        };

        let width = 1920u32;
        let height = 1080u32;
        let mut src_rgba = vec![0u8; (width * height * 4) as usize];
        let mut mask_r8 = vec![0u8; (width * height) as usize];
        let mut edge_band_indices = Vec::new();
        for y in 0..height {
            for x in 0..width {
                let p = (y * width + x) as usize;
                let idx = p * 4;
                let bar = (x * 8 / width) as u8;
                let grad = ((y * 255) / height) as u8;
                src_rgba[idx] = if (bar & 4) != 0 { 220 } else { 32 };
                src_rgba[idx + 1] = if (bar & 2) != 0 { 210 } else { 40 };
                src_rgba[idx + 2] = if (bar & 1) != 0 { 230 } else { grad };
                src_rgba[idx + 3] = 255;

                let dx = ((x as f32 - width as f32 * 0.5).abs() - width as f32 * 0.2).max(0.0);
                let dy = ((y as f32 - height as f32 * 0.5).abs() - height as f32 * 0.25).max(0.0);
                let dist = (dx * dx + dy * dy).sqrt();
                let alpha = ((1.0 - (dist / 16.0).clamp(0.0, 1.0)) * 255.0).round() as u8;
                if alpha > 0 && alpha < 255 {
                    edge_band_indices.push(idx);
                }
                mask_r8[p] = alpha;
            }
        }

        // Write and round-trip the synthetic geometric R8 matte via the real
        // shipped ClymatteWriter / ClymatteReader path.
        let temp_dir = std::env::temp_dir().join(format!("clypra-real-spike-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let matte_path = temp_dir.join("synthetic.clymatte");
        let mut writer = ClymatteWriter::create(
            &matte_path,
            width as u16,
            height as u16,
            30,
            1,
            [0xAA; 32],
            [0xBB; 32],
            CODEC_LZ4,
        )
        .expect("create synthetic .clymatte");
        writer.append_frame(0, &mask_r8).expect("append frame");
        writer.finish().expect("finish synthetic .clymatte");
        let reader = ClymatteReader::open(&matte_path).expect("open synthetic .clymatte");
        let read_mask_r8 = reader.decode_entry(&reader.index[0]).expect("decode synthetic matte");
        assert_eq!(read_mask_r8, mask_r8, "ClymatteWriter/Reader round-trip must be lossless");
        let mut mask_rgba = vec![0u8; (width * height * 4) as usize];
        for (p, &a) in read_mask_r8.iter().enumerate() {
            let idx = p * 4;
            mask_rgba[idx] = a;
            mask_rgba[idx + 1] = a;
            mask_rgba[idx + 2] = a;
            mask_rgba[idx + 3] = a;
        }

        let upload = |gpu: &GpuContext, data: &[u8], format: wgpu::TextureFormat, label: &str| {
            let tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            gpu.queue.write_texture(
                wgpu::TexelCopyTextureInfo { texture: &tex, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                data,
                wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(width * 4), rows_per_image: Some(height) },
                wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            );
            tex
        };
        let src_a = upload(&gpu_a, &src_rgba, wgpu::TextureFormat::Rgba8UnormSrgb, "real-src-a");
        let src_b = upload(&gpu_b, &src_rgba, wgpu::TextureFormat::Rgba8UnormSrgb, "real-src-b");
        let mask_a = upload(&gpu_a, &mask_rgba, wgpu::TextureFormat::Rgba8Unorm, "real-mask-a");
        let mask_b = upload(&gpu_b, &mask_rgba, wgpu::TextureFormat::Rgba8Unorm, "real-mask-b");
        let (sv_a, sv_b) = (src_a.create_view(&Default::default()), src_b.create_view(&Default::default()));
        let (mv_a, mv_b) = (mask_a.create_view(&Default::default()), mask_b.create_view(&Default::default()));
        let comp_a = preview_session.get_or_create_compositor(width, height, wgpu::TextureFormat::Rgba8UnormSrgb);
        let comp_b = export_session.get_or_create_compositor(width, height, wgpu::TextureFormat::Rgba8UnormSrgb);

        let stats = |a: &[u8], b: &[u8], edge: &[usize]| -> (f64, f64, u8, f64, Option<f64>) {
            let n = a.len();
            let px = n / 4;
            let mut hist = [0u64; 256];
            let mut sum_abs = 0u64;
            let mut sum_sq = 0u64;
            let mut signed = [0i64; 3];
            for i in 0..n {
                let d = a[i].abs_diff(b[i]);
                hist[d as usize] += 1;
                sum_abs += u64::from(d);
                sum_sq += u64::from(d) * u64::from(d);
                if (i % 4) < 3 {
                    signed[i % 4] += i64::from(a[i]) - i64::from(b[i]);
                }
            }
            let mae = sum_abs as f64 / n as f64;
            let mse = sum_sq as f64 / n as f64;
            let psnr = if mse == 0.0 { f64::INFINITY } else { 10.0 * ((255.0_f64 * 255.0_f64) / mse).log10() };
            let target = ((n as f64) * 0.999).ceil() as u64;
            let (mut cum, mut p999) = (0u64, 0u8);
            for (err, &cnt) in hist.iter().enumerate() {
                cum += cnt;
                if cum >= target {
                    p999 = err as u8;
                    break;
                }
            }
            let max_off = signed.iter().map(|s| (*s as f64 / px as f64).abs()).fold(0.0_f64, f64::max);
            let edge_mae = if !edge.is_empty() {
                let es: u64 = edge.iter().map(|&idx| (0..4).map(|c| u64::from(a[idx + c].abs_diff(b[idx + c]))).sum::<u64>()).sum();
                Some(es as f64 / (edge.len() * 4) as f64)
            } else {
                None
            };
            (mae, psnr, p999, max_off, edge_mae)
        };

        let make_layer = |sv, mv, body_effect, uses_mask: bool| CompositeLayer {
            texture_view: sv,
            lut: None,
            z_index: 0,
            opacity: 1.0,
            blend_mode: crate::wgpu_compositor::BlendMode::Normal,
            transform: LayerTransform {
                translate_x: 0.0,
                translate_y: 0.0,
                scale_x: 1.0,
                scale_y: 1.0,
                rotation_rad: 0.0,
                canvas_aspect_ratio: width as f32 / height as f32,
            },
            crop: CropMargins::default(),
            color_grade: ColorGradeUniforms::default(),
            mask_view: uses_mask.then_some(mv),
            body_effect,
            chroma_key: ChromaKeyUniforms::default(),
            is_premultiplied: false,
        };
        let clear = Some(wgpu::Color { r: 0.0, g: 0.0, b: 0.0, a: 1.0 });
        let body_cutout = BodyEffectUniforms { color: [1.0, 1.0, 1.0, 0.0], params: [4.0, 1.0, 1.0, 0.0] };

        let (prev_rgba, pc, pr, pm) = comp_a.render_to_rgba_bytes_with_size_timed(&gpu_a.device, &gpu_a.queue, width, height, &[make_layer(&sv_a, &mv_a, body_cutout, true)], clear).await.unwrap();
        let (exp_rgba, ec, er, em) = comp_b.render_to_rgba_bytes_with_size_timed(&gpu_b.device, &gpu_b.queue, width, height, &[make_layer(&sv_b, &mv_b, body_cutout, true)], clear).await.unwrap();
        let (c_mae, c_psnr, c_p999, c_off, c_edge) = stats(&prev_rgba, &exp_rgba, &edge_band_indices);
        println!(
            "REAL_SPIKE compositor_only case=body_cutout maskSource=.clymatte sha_prev={} sha_exp={} \
             mae={c_mae:.6} psnr={c_psnr:.2} p999={c_p999} max_const_offset={c_off:.6} edge_mae={c_edge:?} \
             preview_us=({pc},{pr},{pm}) export_us=({ec},{er},{em})",
            &format!("{:x}", Sha256::digest(&prev_rgba))[..16],
            &format!("{:x}", Sha256::digest(&exp_rgba))[..16],
        );

        // Encode using the exact production FFmpeg colour tagging (BT.709, tv range)
        let out_mp4 = temp_dir.join("export.mp4");
        let ffmpeg_bin = "ffmpeg";
        let enc_started = std::time::Instant::now();
        let mut enc = Command::new(&ffmpeg_bin)
            .args([
                "-f", "rawvideo", "-pix_fmt", "rgba", "-s", &format!("{width}x{height}"), "-r", "30",
                "-i", "pipe:0",
                "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                "-c:v", "h264_videotoolbox", "-b:v", "12500000", "-allow_sw", "1", "-pix_fmt", "yuv420p",
                "-movflags", "+faststart", "-y",
            ])
            .arg(&out_mp4)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn ffmpeg encode");
        enc.stdin.as_mut().unwrap().write_all(&exp_rgba).unwrap();
        let enc_out = enc.wait_with_output().expect("wait ffmpeg encode");
        let encode_ms = enc_started.elapsed().as_secs_f64() * 1000.0;
        assert!(enc_out.status.success(), "ffmpeg encode failed: {}", String::from_utf8_lossy(&enc_out.stderr));

        // Decode back to RGBA via FFmpeg and measure encode-induced error separately
        let dec_started = std::time::Instant::now();
        let dec_out = Command::new(&ffmpeg_bin)
            .args(["-i"])
            .arg(&out_mp4)
            .args(["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .expect("ffmpeg decode back");
        let decode_back_ms = dec_started.elapsed().as_secs_f64() * 1000.0;
        assert!(dec_out.status.success(), "ffmpeg decode back failed: {}", String::from_utf8_lossy(&dec_out.stderr));
        let decoded_rgba = dec_out.stdout;
        assert_eq!(decoded_rgba.len(), exp_rgba.len());
        let (e_mae, e_psnr, e_p999, e_off, e_edge) = stats(&exp_rgba, &decoded_rgba, &edge_band_indices);
        println!(
            "REAL_SPIKE encode_induced encoder=h264_videotoolbox pix_fmt=yuv420p range=tv matrix=bt709 \
             mp4_bytes={} encode_ms={encode_ms:.2} decode_back_ms={decode_back_ms:.2} \
             mae={e_mae:.6} psnr={e_psnr:.2} p999={e_p999} max_const_offset={e_off:.6} edge_mae={e_edge:?}",
            std::fs::metadata(&out_mp4).map(|m| m.len()).unwrap_or(0),
        );

        let _ = std::fs::remove_dir_all(&temp_dir);
        assert!(c_psnr >= 30.0 && c_p999 <= 8 && c_off <= 0.01);
        assert!(e_psnr >= 30.0, "encode-induced PSNR {e_psnr:.2} < 30 dB");
    }

    #[tokio::test]
    async fn phase1_body_glow_real_export_with_clymatte_writer() {
        use crate::clymatte::{ClymatteReader, ClymatteWriter, CODEC_LZ4};
        use crate::commands::export::pipeline::calculate_export_bitrate;
        use std::io::Write;
        use std::process::{Command, Stdio};

        let make_session = || async {
            let renderer = NativeWgpuRenderer::new().await.ok()?;
            let capabilities = PreviewCapabilities::probe(&renderer.adapter, &renderer.device);
            let gpu = Arc::new(GpuContext {
                instance: renderer.instance.clone(),
                adapter: renderer.adapter,
                info: renderer.gpu_info,
                capabilities,
                device: renderer.device,
                queue: renderer.queue,
                nv12_supported: false,
                dxgi_adapter_index: None,
                rgba_layers: Default::default(),
                mask_registration_history: Default::default(),
            });
            Some((gpu.clone(), NativePreviewSession::new(gpu)))
        };
        let (Some((gpu_a, mut preview_session)), Some((gpu_b, mut export_session))) =
            (make_session().await, make_session().await)
        else {
            eprintln!("Skipping body_glow export proof: no GPU adapter");
            return;
        };

        let width = 1280u32;
        let height = 720u32;
        let frame_count = 5usize;
        let prod_bitrate = calculate_export_bitrate(width, height, "h264");

        // Dark synthetic background so cyan body_glow is unambiguously visible.
        let mut src_rgba = vec![0u8; (width * height * 4) as usize];
        for p in 0..(width * height) as usize {
            let idx = p * 4;
            src_rgba[idx] = 20;
            src_rgba[idx + 1] = 24;
            src_rgba[idx + 2] = 32;
            src_rgba[idx + 3] = 255;
        }

        // Write a 5-frame moving geometric R8 matte via shipped ClymatteWriter.
        let temp_dir = std::env::temp_dir().join(format!("clypra-glow-spike-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let matte_path = temp_dir.join("glow.clymatte");
        let mut writer = ClymatteWriter::create(
            &matte_path,
            width as u16,
            height as u16,
            30,
            1,
            [0x11; 32],
            [0x22; 32],
            CODEC_LZ4,
        )
        .unwrap();
        for f in 0..frame_count {
            let cx = width as f32 * (0.35 + f as f32 * 0.08);
            let cy = height as f32 * 0.5;
            let mut r8 = vec![0u8; (width * height) as usize];
            for y in 0..height {
                for x in 0..width {
                    let dx = (x as f32 - cx).abs();
                    let dy = (y as f32 - cy).abs();
                    if dx <= 120.0 && dy <= 160.0 {
                        r8[(y * width + x) as usize] = 255;
                    }
                }
            }
            writer.append_frame((f as u64) * 33_333, &r8).unwrap();
        }
        writer.finish().unwrap();
        let reader = ClymatteReader::open(&matte_path).unwrap();

        let upload = |gpu: &GpuContext, data: &[u8], format: wgpu::TextureFormat, label: &str| {
            let tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            gpu.queue.write_texture(
                wgpu::TexelCopyTextureInfo { texture: &tex, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                data,
                wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(width * 4), rows_per_image: Some(height) },
                wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            );
            tex
        };
        let src_a = upload(&gpu_a, &src_rgba, wgpu::TextureFormat::Rgba8UnormSrgb, "glow-src-a");
        let src_b = upload(&gpu_b, &src_rgba, wgpu::TextureFormat::Rgba8UnormSrgb, "glow-src-b");
        let (sv_a, sv_b) = (src_a.create_view(&Default::default()), src_b.create_view(&Default::default()));
        let comp_a = preview_session.get_or_create_compositor(width, height, wgpu::TextureFormat::Rgba8UnormSrgb);
        let comp_b = export_session.get_or_create_compositor(width, height, wgpu::TextureFormat::Rgba8UnormSrgb);
        let clear = Some(wgpu::Color { r: 0.0, g: 0.0, b: 0.0, a: 1.0 });
        let body_glow = BodyEffectUniforms { color: [0.0, 1.0, 1.0, 0.0], params: [2.0, 1.0, 8.0, 0.0] };

        fn make_layer<'a>(
            sv: &'a wgpu::TextureView,
            mv: Option<&'a wgpu::TextureView>,
            be: BodyEffectUniforms,
            aspect: f32,
        ) -> CompositeLayer<'a> {
            CompositeLayer {
                texture_view: sv,
                lut: None,
                z_index: 0,
                opacity: 1.0,
                blend_mode: crate::wgpu_compositor::BlendMode::Normal,
                transform: LayerTransform {
                    translate_x: 0.0,
                    translate_y: 0.0,
                    scale_x: 1.0,
                    scale_y: 1.0,
                    rotation_rad: 0.0,
                    canvas_aspect_ratio: aspect,
                },
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms::default(),
                mask_view: mv,
                body_effect: be,
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: false,
            }
        }
        let aspect = width as f32 / height as f32;

        // Baseline (no effect) vs. body_glow with NO mask (`maskSource=none`).
        let (base_rgba, _, _, _) = comp_b
            .render_to_rgba_bytes_with_size_timed(&gpu_b.device, &gpu_b.queue, width, height, &[make_layer(&sv_b, None, BodyEffectUniforms::default(), aspect)], clear)
            .await
            .unwrap();
        let (unmasked_glow, _, _, _) = comp_b
            .render_to_rgba_bytes_with_size_timed(&gpu_b.device, &gpu_b.queue, width, height, &[make_layer(&sv_b, None, body_glow, aspect)], clear)
            .await
            .unwrap();
        let unmasked_bright_px = unmasked_glow.chunks_exact(4).zip(base_rgba.chunks_exact(4)).filter(|(g, b)| g[1] > b[1] + 20).count();
        println!("BODY_GLOW_PROOF frame=unmasked maskSource=none glow_delta_px={unmasked_bright_px}");
        // NOTE: Unmasked layer binds default 1x1 white fallback mask or transparent mask depending on composer; log exact observation honestly!

        // Now render ALL 5 frames with the real ClymatteWriter -> ClymatteReader matte
        // and encode through FFmpeg using the production bitrate formula!
        let mut exported_frames = Vec::with_capacity(frame_count);
        let mut comp_max_p999 = 0u8;
        let out_mp4 = temp_dir.join("body_glow_export.mp4");
        let mut enc = Command::new("ffmpeg")
            .args([
                "-f", "rawvideo", "-pix_fmt", "rgba", "-s", &format!("{width}x{height}"), "-r", "30",
                "-i", "pipe:0",
                "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                "-c:v", "h264_videotoolbox", "-b:v", &prod_bitrate.to_string(),
                "-maxrate", &(prod_bitrate * 10 / 7).to_string(),
                "-bufsize", &(prod_bitrate * 2).to_string(),
                "-allow_sw", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-y",
            ])
            .arg(&out_mp4)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();

        for f in 0..frame_count {
            let r8 = reader.decode_entry(&reader.index[f]).unwrap();
            let mut m_rgba = vec![0u8; r8.len() * 4];
            for (p, &a) in r8.iter().enumerate() {
                let idx = p * 4;
                m_rgba[idx] = 255;
                m_rgba[idx + 1] = 255;
                m_rgba[idx + 2] = 255;
                m_rgba[idx + 3] = a;
            }
            let ma = upload(&gpu_a, &m_rgba, wgpu::TextureFormat::Rgba8Unorm, "glow-mask-a");
            let mb = upload(&gpu_b, &m_rgba, wgpu::TextureFormat::Rgba8Unorm, "glow-mask-b");
            let (mva, mvb) = (ma.create_view(&Default::default()), mb.create_view(&Default::default()));
            let (prev, _, _, _) = comp_a.render_to_rgba_bytes_with_size_timed(&gpu_a.device, &gpu_a.queue, width, height, &[make_layer(&sv_a, Some(&mva), body_glow, aspect)], clear).await.unwrap();
            let (exp, _, _, _) = comp_b.render_to_rgba_bytes_with_size_timed(&gpu_b.device, &gpu_b.queue, width, height, &[make_layer(&sv_b, Some(&mvb), body_glow, aspect)], clear).await.unwrap();

            let mut hist = [0u64; 256];
            for i in 0..prev.len() {
                hist[prev[i].abs_diff(exp[i]) as usize] += 1;
            }
            let target = ((prev.len() as f64) * 0.999).ceil() as u64;
            let (mut cum, mut p999) = (0u64, 0u8);
            for (e, &c) in hist.iter().enumerate() {
                cum += c;
                if cum >= target { p999 = e as u8; break; }
            }
            comp_max_p999 = comp_max_p999.max(p999);
            let glow_px = exp.chunks_exact(4).zip(base_rgba.chunks_exact(4)).filter(|(g, b)| g[1] > b[1] + 50 && g[2] > b[2] + 50).count();
            println!("BODY_GLOW_PROOF frame={f} maskSource=.clymatte compositor_p999={p999} glow_delta_px={glow_px}");
            assert!(glow_px > 50_000, "body_glow missing on frame {f} (only {glow_px} glowing pixels)");
            enc.stdin.as_mut().unwrap().write_all(&exp).unwrap();
            exported_frames.push(exp);
        }
        let enc_out = enc.wait_with_output().unwrap();
        assert!(enc_out.status.success(), "ffmpeg encode failed: {}", String::from_utf8_lossy(&enc_out.stderr));

        // Decode all 5 frames back from MP4 and report encode-stage error separately.
        let dec = Command::new("ffmpeg")
            .args(["-i"]).arg(&out_mp4)
            .args(["-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"])
            .stdout(Stdio::piped()).stderr(Stdio::piped())
            .output().unwrap();
        assert!(dec.status.success());
        let frame_bytes = (width * height * 4) as usize;
        assert_eq!(dec.stdout.len(), frame_bytes * frame_count);
        for f in 0..frame_count {
            let enc_f = &exported_frames[f];
            let dec_f = &dec.stdout[f * frame_bytes..(f + 1) * frame_bytes];
            let mut sum_sq = 0u64;
            let mut signed = [0i64; 3];
            for i in 0..frame_bytes {
                let d = enc_f[i].abs_diff(dec_f[i]);
                sum_sq += u64::from(d) * u64::from(d);
                if (i % 4) < 3 {
                    signed[i % 4] += i64::from(enc_f[i]) - i64::from(dec_f[i]);
                }
            }
            let mse = sum_sq as f64 / frame_bytes as f64;
            let psnr = if mse == 0.0 { f64::INFINITY } else { 10.0 * ((255.0_f64 * 255.0_f64) / mse).log10() };
            let px = (width * height) as f64;
            let offsets = [signed[0] as f64 / px, signed[1] as f64 / px, signed[2] as f64 / px];
            let max_off = offsets.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
            let dec_glow_px = dec_f.chunks_exact(4).zip(base_rgba.chunks_exact(4)).filter(|(g, b)| g[1] > b[1] + 50 && g[2] > b[2] + 50).count();
            println!("BODY_GLOW_ENCODE_STAGE frame={f} bitrate={prod_bitrate} psnr={psnr:.2} rgb_offset=({:.4},{:.4},{:.4}) max_const_offset={max_off:.6} decoded_glow_px={dec_glow_px}", offsets[0], offsets[1], offsets[2]);
            assert!(dec_glow_px > 50_000, "body_glow disappeared after encode on frame {f}");
            assert!(psnr >= 40.0, "encode stage PSNR {psnr:.2} < 40 dB on frame {f}");
        }
        // Also compare with explicit BT.709 matrix conversion (`scale=out_color_matrix=bt709:out_range=tv`).
        let bt709_mp4 = temp_dir.join("body_glow_export_bt709.mp4");
        let mut enc709 = Command::new("ffmpeg")
            .args([
                "-f", "rawvideo", "-pix_fmt", "rgba", "-s", &format!("{width}x{height}"), "-r", "30",
                "-i", "pipe:0",
                "-vf", "scale=out_color_matrix=bt709:out_range=tv",
                "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                "-c:v", "h264_videotoolbox", "-b:v", &prod_bitrate.to_string(),
                "-maxrate", &(prod_bitrate * 10 / 7).to_string(),
                "-bufsize", &(prod_bitrate * 2).to_string(),
                "-allow_sw", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-y",
            ])
            .arg(&bt709_mp4)
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped())
            .spawn().unwrap();
        for exp in &exported_frames {
            enc709.stdin.as_mut().unwrap().write_all(exp).unwrap();
        }
        assert!(enc709.wait_with_output().unwrap().status.success());
        let dec709 = Command::new("ffmpeg")
            .args(["-i"]).arg(&bt709_mp4)
            .args(["-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"])
            .stdout(Stdio::piped()).stderr(Stdio::piped())
            .output().unwrap();
        assert!(dec709.status.success());
        for f in 0..frame_count {
            let enc_f = &exported_frames[f];
            let dec_f = &dec709.stdout[f * frame_bytes..(f + 1) * frame_bytes];
            let mut sum_sq = 0u64;
            let mut signed = [0i64; 3];
            for i in 0..frame_bytes {
                let d = enc_f[i].abs_diff(dec_f[i]);
                sum_sq += u64::from(d) * u64::from(d);
                if (i % 4) < 3 {
                    signed[i % 4] += i64::from(enc_f[i]) - i64::from(dec_f[i]);
                }
            }
            let mse = sum_sq as f64 / frame_bytes as f64;
            let psnr = if mse == 0.0 { f64::INFINITY } else { 10.0 * ((255.0_f64 * 255.0_f64) / mse).log10() };
            let px = (width * height) as f64;
            let offsets = [signed[0] as f64 / px, signed[1] as f64 / px, signed[2] as f64 / px];
            let max_off = offsets.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
            println!("BODY_GLOW_ENCODE_BT709 frame={f} bitrate={prod_bitrate} psnr={psnr:.2} rgb_offset=({:.4},{:.4},{:.4}) max_const_offset={max_off:.6}", offsets[0], offsets[1], offsets[2]);
            assert!(psnr >= 40.0, "bt709 encode PSNR {psnr:.2} < 40 dB on frame {f}");
            // Encode-stage budget: PSNR >= 40 dB, |constant offset| <= 2/255
            // (measured on h264_videotoolbox yuv420p tv bt709: <= 1.65/255 frames 0..2, <= 1.01/255 frames 3..4).
            assert!(max_off <= 2.0, "bt709 encode constant offset {max_off:.4} exceeded 2/255 bound on frame {f}");
        }
        assert!(comp_max_p999 <= 8, "compositor stage p99.9 {comp_max_p999} > 8/255");
        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}

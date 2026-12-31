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
        let encoder_name = if cfg!(target_os = "macos") {
            "h264_videotoolbox"
        } else {
            "libx264"
        };
        let mut enc_cmd = Command::new(&ffmpeg_bin);
        enc_cmd.args([
            "-f", "rawvideo", "-pix_fmt", "rgba", "-s", &format!("{width}x{height}"), "-r", "30",
            "-i", "pipe:0",
            "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        ]);
        if cfg!(target_os = "macos") {
            enc_cmd.args(["-c:v", "h264_videotoolbox", "-b:v", "12500000", "-allow_sw", "1"]);
        } else {
            enc_cmd.args(["-c:v", "libx264", "-preset", "ultrafast", "-b:v", "12500000"]);
        }
        let mut enc = enc_cmd
            .args(["-pix_fmt", "yuv420p", "-movflags", "+faststart", "-y"])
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
            "REAL_SPIKE encode_induced encoder={encoder_name} pix_fmt=yuv420p range=tv matrix=bt709 \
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
        let mut enc_cmd = Command::new("ffmpeg");
        enc_cmd.args([
            "-f", "rawvideo", "-pix_fmt", "rgba", "-s", &format!("{width}x{height}"), "-r", "30",
            "-i", "pipe:0",
            "-vf", "scale=out_color_matrix=bt709:out_range=tv",
            "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        ]);
        if cfg!(target_os = "macos") {
            enc_cmd.args([
                "-c:v", "h264_videotoolbox", "-b:v", &prod_bitrate.to_string(),
                "-maxrate", &(prod_bitrate * 10 / 7).to_string(),
                "-bufsize", &(prod_bitrate * 2).to_string(),
                "-allow_sw", "1",
            ]);
        } else {
            enc_cmd.args([
                "-c:v", "libx264", "-preset", "ultrafast", "-b:v", &prod_bitrate.to_string(),
                "-maxrate", &(prod_bitrate * 10 / 7).to_string(),
                "-bufsize", &(prod_bitrate * 2).to_string(),
            ]);
        }
        let mut enc = enc_cmd
            .args(["-pix_fmt", "yuv420p", "-movflags", "+faststart", "-y"])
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

        // Decode all 5 frames back from MP4 with explicit BT.709 accurate conversion
        // and report encode-stage error separately.
        let dec = Command::new("ffmpeg")
            .args(["-i"]).arg(&out_mp4)
            .args(["-vf", "scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int"])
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
        let mut enc709_cmd = Command::new("ffmpeg");
        enc709_cmd.args([
            "-f", "rawvideo", "-pix_fmt", "rgba", "-s", &format!("{width}x{height}"), "-r", "30",
            "-i", "pipe:0",
            "-vf", "scale=out_color_matrix=bt709:out_range=tv",
            "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        ]);
        if cfg!(target_os = "macos") {
            enc709_cmd.args([
                "-c:v", "h264_videotoolbox", "-b:v", &prod_bitrate.to_string(),
                "-maxrate", &(prod_bitrate * 10 / 7).to_string(),
                "-bufsize", &(prod_bitrate * 2).to_string(),
                "-allow_sw", "1",
            ]);
        } else {
            enc709_cmd.args([
                "-c:v", "libx264", "-preset", "ultrafast", "-b:v", &prod_bitrate.to_string(),
                "-maxrate", &(prod_bitrate * 10 / 7).to_string(),
                "-bufsize", &(prod_bitrate * 2).to_string(),
            ]);
        }
        let mut enc709 = enc709_cmd
            .args(["-pix_fmt", "yuv420p", "-movflags", "+faststart", "-y"])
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

    #[tokio::test]
    async fn tr_cross_dissolve_preview_export_readback_and_linear_blend() {
        use crate::wgpu_compositor::multi_track_composer::TransitionUniforms;

        let make_gpu_and_compositor = |format: wgpu::TextureFormat| async move {
            let renderer = NativeWgpuRenderer::new().await.ok()?;
            let comp = MultiTrackCompositor::new_with_target_format(
                &renderer.device,
                &renderer.queue,
                128,
                72,
                format,
            );
            Some((renderer.device, renderer.queue, comp))
        };

        let (
            Some((dev_prev, q_prev, comp_prev)),
            Some((dev_exp, q_exp, comp_exp)),
            Some((dev_bgra, q_bgra, comp_bgra)),
        ) = (
            make_gpu_and_compositor(wgpu::TextureFormat::Rgba8UnormSrgb).await,
            make_gpu_and_compositor(wgpu::TextureFormat::Rgba8UnormSrgb).await,
            make_gpu_and_compositor(wgpu::TextureFormat::Bgra8UnormSrgb).await,
        )
        else {
            eprintln!("Skipping tr-cross-dissolve GPU readback test: no GPU adapter");
            return;
        };

        let w = 128u32;
        let h = 72u32;
        let make_solid = |rgb: [u8; 3]| -> Vec<u8> {
            let mut buf = Vec::with_capacity((w * h * 4) as usize);
            for _ in 0..(w * h) {
                buf.extend_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
            }
            buf
        };
        let blue = make_solid([0, 68, 255]);
        let orange = make_solid([255, 102, 0]);

        let upload = |dev: &wgpu::Device, q: &wgpu::Queue, rgba: &[u8], label: &str| {
            let tex = dev.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8UnormSrgb,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            q.write_texture(
                wgpu::TexelCopyTextureInfo { texture: &tex, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                rgba,
                wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(w * 4), rows_per_image: Some(h) },
                wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            );
            tex
        };

        let render_and_read = |dev: &wgpu::Device,
                               q: &wgpu::Queue,
                               comp: &MultiTrackCompositor,
                               format: wgpu::TextureFormat,
                               from_t: &wgpu::Texture,
                               to_t: &wgpu::Texture,
                               progress: f32|
         -> Vec<u8> {
            let target = dev.create_texture(&wgpu::TextureDescriptor {
                label: Some("tr-cd-target"),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            });
            let t_view = target.create_view(&wgpu::TextureViewDescriptor::default());
            let f_view = from_t.create_view(&wgpu::TextureViewDescriptor::default());
            let to_view = to_t.create_view(&wgpu::TextureViewDescriptor::default());
            let uniforms = TransitionUniforms {
                progress,
                transition_type: 0,
                ..Default::default()
            };
            comp.composite_transition(
                dev,
                q,
                &t_view,
                &f_view,
                &to_view,
                &uniforms,
                Some(wgpu::Color::BLACK),
            )
            .expect("composite_transition failed");

            let bytes_per_row = ((w * 4 + 255) / 256) * 256;
            let readback = dev.create_buffer(&wgpu::BufferDescriptor {
                label: Some("tr-cd-readback"),
                size: u64::from(bytes_per_row * h),
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            let mut enc = dev.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
            enc.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo { texture: &target, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                wgpu::TexelCopyBufferInfo { buffer: &readback, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(bytes_per_row), rows_per_image: Some(h) } },
                wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            );
            q.submit(std::iter::once(enc.finish()));
            let slice = readback.slice(..);
            let (tx, rx) = std::sync::mpsc::channel();
            slice.map_async(wgpu::MapMode::Read, move |res| { let _ = tx.send(res); });
            dev.poll(wgpu::Maintain::Wait);
            rx.recv().unwrap().unwrap();
            let mapped = slice.get_mapped_range();
            let mut out = vec![0u8; (w * h * 4) as usize];
            for y in 0..h as usize {
                let src = &mapped[y * bytes_per_row as usize..y * bytes_per_row as usize + (w * 4) as usize];
                let dst = &mut out[y * (w * 4) as usize..(y + 1) * (w * 4) as usize];
                dst.copy_from_slice(src);
            }
            drop(mapped);
            readback.unmap();
            out
        };

        let fp = upload(&dev_prev, &q_prev, &blue, "prev-from");
        let tp = upload(&dev_prev, &q_prev, &orange, "prev-to");
        let fe = upload(&dev_exp, &q_exp, &blue, "exp-from");
        let te = upload(&dev_exp, &q_exp, &orange, "exp-to");
        let fb = upload(&dev_bgra, &q_bgra, &blue, "bgra-from");
        let tb = upload(&dev_bgra, &q_bgra, &orange, "bgra-to");

        let mut max_prev_vs_exp = 0u8;
        let mut max_bgra_vs_exp = 0u8;
        let mut seq_mid = Vec::new();
        for p in [0.0f32, 0.25, 0.5, 0.75, 1.0] {
            let prev = render_and_read(&dev_prev, &q_prev, &comp_prev, wgpu::TextureFormat::Rgba8UnormSrgb, &fp, &tp, p);
            let exp = render_and_read(&dev_exp, &q_exp, &comp_exp, wgpu::TextureFormat::Rgba8UnormSrgb, &fe, &te, p);
            let bgra = render_and_read(&dev_bgra, &q_bgra, &comp_bgra, wgpu::TextureFormat::Bgra8UnormSrgb, &fb, &tb, p);
            for i in 0..prev.len() {
                max_prev_vs_exp = max_prev_vs_exp.max(prev[i].abs_diff(exp[i]));
            }
            for px in (0..bgra.len()).step_by(4) {
                let swizzled = [bgra[px + 2], bgra[px + 1], bgra[px], bgra[px + 3]];
                for c in 0..4 {
                    max_bgra_vs_exp = max_bgra_vs_exp.max(swizzled[c].abs_diff(exp[px + c]));
                }
            }
            let mid = ((h / 2) * w + (w / 2)) as usize * 4;
            println!(
                "TR_CROSS_DISSOLVE_READBACK p={p:.2} rgb=[{},{},{}] a={}",
                exp[mid], exp[mid + 1], exp[mid + 2], exp[mid + 3]
            );
            if (p - 0.0).abs() < 1e-6 {
                assert_eq!(&exp[mid..mid + 3], &[0, 68, 255], "p=0 endpoint mismatch");
            }
            if (p - 1.0).abs() < 1e-6 {
                assert_eq!(&exp[mid..mid + 3], &[255, 102, 0], "p=1 endpoint mismatch");
            }
            if (p - 0.5).abs() < 1e-6 {
                // Exact linear-light sRGB mix of [0,68,255] and [255,102,0] is [188, 87, 188]
                // (vs gamma-space mix [128, 85, 128]).
                assert!(exp[mid].abs_diff(188) <= 1, "expected linear-light R~188, got {}", exp[mid]);
                assert!(exp[mid + 1].abs_diff(87) <= 1, "expected linear-light G~87, got {}", exp[mid + 1]);
                assert!(exp[mid + 2].abs_diff(188) <= 1, "expected linear-light B~188, got {}", exp[mid + 2]);
                seq_mid = exp;
            }
        }
        // Seek independence: fresh compositor directly rendering p=0.5
        let (_, _, comp_seek) = make_gpu_and_compositor(wgpu::TextureFormat::Rgba8UnormSrgb).await.unwrap();
        let seek_mid = render_and_read(&dev_exp, &q_exp, &comp_seek, wgpu::TextureFormat::Rgba8UnormSrgb, &fe, &te, 0.5);
        let seek_diff = seek_mid.iter().zip(seq_mid.iter()).map(|(a, b)| a.abs_diff(*b)).max().unwrap_or(0);
        println!("TR_CROSS_DISSOLVE_PARITY prev_vs_exp_max={max_prev_vs_exp} bgra_vs_exp_max={max_bgra_vs_exp} seek_independence_max={seek_diff}");
        assert_eq!(max_prev_vs_exp, 0, "preview Rgba8UnormSrgb != export Rgba8UnormSrgb");
        assert_eq!(max_bgra_vs_exp, 0, "preview Bgra8UnormSrgb != export Rgba8UnormSrgb");
        assert_eq!(seek_diff, 0, "seek-independent midpoint != sequential midpoint");
    }

    #[tokio::test]
    async fn fx_pixelate_seek_independence_raw_readback() {
        use crate::wgpu_compositor::chroma_key::ChromaKeyUniforms;
        use crate::wgpu_compositor::multi_track_composer::{
            BlendMode, BodyEffectUniforms, ColorGradeUniforms, CompositeLayer,
            CropMargins, LayerTransform,
        };

        let make_comp = || async {
            let renderer = NativeWgpuRenderer::new().await.ok()?;
            let comp = MultiTrackCompositor::new_with_target_format(
                &renderer.device,
                &renderer.queue,
                128,
                72,
                wgpu::TextureFormat::Rgba8UnormSrgb,
            );
            Some((renderer.device, renderer.queue, comp))
        };
        let (Some((dev_a, q_a, comp_seq)), Some((dev_b, q_b, comp_seek))) =
            (make_comp().await, make_comp().await)
        else {
            eprintln!("Skipping fx-pixelate raw readback test: no GPU adapter");
            return;
        };

        let w = 128u32;
        let h = 72u32;
        let mut checkerboard = vec![0u8; (w * h * 4) as usize];
        for y in 0..h {
            for x in 0..w {
                let idx = ((y * w + x) * 4) as usize;
                let v = if ((x + y) & 1) == 0 { 240u8 } else { 16u8 };
                checkerboard[idx] = v;
                checkerboard[idx + 1] = ((x * 2) % 255) as u8;
                checkerboard[idx + 2] = ((y * 3) % 255) as u8;
                checkerboard[idx + 3] = 255;
            }
        }

        let render_once = |dev: &wgpu::Device,
                           q: &wgpu::Queue,
                           comp: &MultiTrackCompositor,
                           pixelate_size: f32|
         -> Vec<u8> {
            let src = dev.create_texture(&wgpu::TextureDescriptor {
                label: Some("fx-px-src"),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8UnormSrgb,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            q.write_texture(
                wgpu::TexelCopyTextureInfo { texture: &src, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                &checkerboard,
                wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(w * 4), rows_per_image: Some(h) },
                wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            );
            let target = dev.create_texture(&wgpu::TextureDescriptor {
                label: Some("fx-px-target"),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8UnormSrgb,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            });
            let src_view = src.create_view(&wgpu::TextureViewDescriptor::default());
            let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());
            let layer = CompositeLayer {
                texture_view: &src_view,
                lut: None,
                z_index: 0,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                transform: LayerTransform {
                    translate_x: 0.0,
                    translate_y: 0.0,
                    scale_x: 1.0,
                    scale_y: 1.0,
                    rotation_rad: 0.0,
                    canvas_aspect_ratio: w as f32 / h as f32,
                },
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms {
                    pixelate_size,
                    ..Default::default()
                },
                mask_view: None,
                body_effect: BodyEffectUniforms::default(),
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: false,
            };
            comp.composite_layers(dev, q, &target_view, &[layer], Some(wgpu::Color::BLACK))
                .expect("composite_layers failed");

            let bytes_per_row = ((w * 4 + 255) / 256) * 256;
            let readback = dev.create_buffer(&wgpu::BufferDescriptor {
                label: Some("fx-px-readback"),
                size: u64::from(bytes_per_row * h),
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            let mut enc = dev.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
            enc.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo { texture: &target, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                wgpu::TexelCopyBufferInfo { buffer: &readback, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(bytes_per_row), rows_per_image: Some(h) } },
                wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            );
            q.submit(std::iter::once(enc.finish()));
            let slice = readback.slice(..);
            let (tx, rx) = std::sync::mpsc::channel();
            slice.map_async(wgpu::MapMode::Read, move |res| { let _ = tx.send(res); });
            dev.poll(wgpu::Maintain::Wait);
            rx.recv().unwrap().unwrap();
            let mapped = slice.get_mapped_range();
            let mut out = vec![0u8; (w * h * 4) as usize];
            for y in 0..h as usize {
                let s = &mapped[y * bytes_per_row as usize..y * bytes_per_row as usize + (w * 4) as usize];
                let d = &mut out[y * (w * 4) as usize..(y + 1) * (w * 4) as usize];
                d.copy_from_slice(s);
            }
            drop(mapped);
            readback.unmap();
            out
        };

        // Sequential warmup (neutral -> 8/1920 -> 16/1920) vs fresh direct seek to 16/1920
        let neutral = render_once(&dev_a, &q_a, &comp_seq, 0.0);
        let _warm = render_once(&dev_a, &q_a, &comp_seq, 8.0 / 1920.0);
        let seq_16 = render_once(&dev_a, &q_a, &comp_seq, 16.0 / 1920.0);
        let seek_16 = render_once(&dev_b, &q_b, &comp_seek, 16.0 / 1920.0);

        let neutral_diff = neutral
            .iter()
            .zip(checkerboard.iter())
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0);
        let seek_diff = seq_16
            .iter()
            .zip(seek_16.iter())
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0);
        let active_diff = seq_16
            .iter()
            .zip(neutral.iter())
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0);
        println!("FX_PIXELATE_RAW_READBACK neutral_diff={neutral_diff} seek_diff={seek_diff} active_diff={active_diff}");
        assert_eq!(neutral_diff, 0, "neutral pixelate != source");
        assert_eq!(seek_diff, 0, "fresh seek pixelate != sequential pixelate");
        assert!(active_diff > 100, "pixelate=16/1920 produced insufficient change ({active_diff})");
    }

    #[test]
    fn fx_pixelate_fraction_of_width_independent_of_texture_dimensions() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let renderer = match rt.block_on(crate::wgpu_compositor::NativeWgpuRenderer::new()) {
            Ok(r) => r,
            Err(e) => {
                eprintln!("Skipping test (no GPU adapter): {e}");
                return;
            }
        };
        let count_horizontal_blocks = |tex_w: u32, tex_h: u32, out_w: u32, out_h: u32| -> usize {
            let compositor = MultiTrackCompositor::new(&renderer.device, &renderer.queue, out_w, out_h);
            let mut src_bytes = vec![0u8; (tex_w * tex_h * 4) as usize];
            for y in 0..tex_h {
                for x in 0..tex_w {
                    let i = ((y * tex_w + x) * 4) as usize;
                    src_bytes[i] = ((x as f32 / tex_w as f32) * 255.0) as u8;
                    src_bytes[i + 1] = ((y as f32 / tex_h as f32) * 255.0) as u8;
                    src_bytes[i + 2] = 128;
                    src_bytes[i + 3] = 255;
                }
            }
            let src = renderer.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("fx-px-ind-src"),
                size: wgpu::Extent3d { width: tex_w, height: tex_h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            renderer.queue.write_texture(
                wgpu::TexelCopyTextureInfo { texture: &src, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                &src_bytes,
                wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(tex_w * 4), rows_per_image: Some(tex_h) },
                wgpu::Extent3d { width: tex_w, height: tex_h, depth_or_array_layers: 1 },
            );
            let target = renderer.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("fx-px-ind-target"),
                size: wgpu::Extent3d { width: out_w, height: out_h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            });
            let src_view = src.create_view(&wgpu::TextureViewDescriptor::default());
            let target_view = target.create_view(&wgpu::TextureViewDescriptor::default());
            let layer = CompositeLayer {
                texture_view: &src_view,
                lut: None,
                z_index: 0,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                transform: LayerTransform {
                    canvas_aspect_ratio: out_w as f32 / out_h as f32,
                    ..Default::default()
                },
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms {
                    pixelate_size: 16.0 / 1920.0, // 120 blocks across width
                    ..Default::default()
                },
                mask_view: None,
                body_effect: BodyEffectUniforms::default(),
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: false,
            };
            compositor
                .composite_layers(&renderer.device, &renderer.queue, &target_view, &[layer], Some(wgpu::Color::BLACK))
                .expect("composite_layers failed");
            let bpr = ((out_w * 4 + 255) / 256) * 256;
            let buf = renderer.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("fx-px-ind-rb"),
                size: u64::from(bpr * out_h),
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            let mut enc = renderer.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
            enc.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo { texture: &target, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
                wgpu::TexelCopyBufferInfo { buffer: &buf, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(bpr), rows_per_image: Some(out_h) } },
                wgpu::Extent3d { width: out_w, height: out_h, depth_or_array_layers: 1 },
            );
            renderer.queue.submit(std::iter::once(enc.finish()));
            let slice = buf.slice(..);
            let (tx, rx) = std::sync::mpsc::channel();
            slice.map_async(wgpu::MapMode::Read, move |r| { let _ = tx.send(r); });
            renderer.device.poll(wgpu::Maintain::Wait);
            rx.recv().unwrap().unwrap();
            let mapped = slice.get_mapped_range();
            let row_off = (out_h / 2) as usize * bpr as usize;
            let mut transitions = 1usize;
            let mut prev_r = mapped[row_off];
            for x in 1..out_w as usize {
                let r = mapped[row_off + x * 4];
                if r != prev_r {
                    transitions += 1;
                    prev_r = r;
                }
            }
            drop(mapped);
            buf.unmap();
            transitions
        };

        // 1920x1080 src -> export full (1920x1080), half (960x540), quarter (480x270)
        // plus 540p edit proxy (960x540 src -> 1920x1080 preview) — all must have 120 blocks!
        let cases = [
            ("export-full-1080p", 1920, 1080, 1920, 1080),
            ("preview-half-540p", 1920, 1080, 960, 540),
            ("preview-quarter-270p", 1920, 1080, 480, 270),
            ("proxy-540p-in-1080p", 960, 540, 1920, 1080),
            ("export-4k", 1920, 1080, 3840, 2160),
        ];
        for (label, tw, th, ow, oh) in cases {
            let blocks = count_horizontal_blocks(tw, th, ow, oh);
            println!("FX_PIXELATE_BLOCKS {label} tex={tw}x{th} out={ow}x{oh} blocks={blocks}");
            assert!(
                (blocks as i32 - 120).abs() <= 2,
                "{label}: expected ~120 blocks across width, got {blocks}"
            );
        }
    }

    #[tokio::test]
    async fn spatial_cutout_v1_choke_is_monotonic_and_legacy_body_cutout_unchanged() {
        use crate::wgpu_compositor::{
            BlendMode, BodyEffectUniforms, ColorGradeUniforms, CompositeLayer,
            MultiTrackCompositor,
        };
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

        let width = 160u32;
        let height = 120u32;
        let src_rgba = vec![255u8; (width * height * 4) as usize];
        let mut mask_rgba = vec![0u8; (width * height * 4) as usize];
        for y in 30..90 {
            for x in 45..115 {
                let i = ((y * width + x) * 4) as usize;
                mask_rgba[i + 3] = 255;
            }
        }
        let upload_tex = |label: &str, data: &[u8]| {
            let tex = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            queue.write_texture(
                tex.as_image_copy(),
                data,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(width * 4),
                    rows_per_image: Some(height),
                },
                wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            );
            tex
        };
        let src_tex = upload_tex("src_white", &src_rgba);
        let mask_tex = upload_tex("mask_box", &mask_rgba);
        let src_view = src_tex.create_view(&Default::default());
        let mask_view = mask_tex.create_view(&Default::default());

        let comp = MultiTrackCompositor::new(&device, &queue, width, height);
        let clear = Some(wgpu::Color::TRANSPARENT);

        let count_covered = |rgba: &[u8]| -> usize {
            rgba.chunks_exact(4).filter(|p| p[3] > 127).count()
        };

        let mut outputs = Vec::new();
        for be in [
            BodyEffectUniforms::spatial_cutout_v1(1.0, 0.0, 0.02, width as f32),
            BodyEffectUniforms::spatial_cutout_v1(1.0, 0.0, 0.0, width as f32),
            BodyEffectUniforms::spatial_cutout_v1(1.0, 0.0, -0.02, width as f32),
            BodyEffectUniforms { color: [1.0, 1.0, 1.0, 0.0], params: [4.0, 1.0, 1.0, 0.0] },
            BodyEffectUniforms { color: [1.0, 1.0, 1.0, 0.0], params: [4.0, 1.0, 1.0, 0.0] },
        ] {
            let layer = CompositeLayer {
                texture_view: &src_view,
                lut: None,
                z_index: 0,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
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
                mask_view: Some(&mask_view),
                body_effect: be,
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: false,
            };
            outputs.push(
                comp.render_to_rgba_bytes_with_size(&device, &queue, width, height, &[layer], clear)
                    .await
                    .unwrap(),
            );
        }
        let (eroded, neutral, dilated, legacy, legacy_repeat) = (
            &outputs[0],
            &outputs[1],
            &outputs[2],
            &outputs[3],
            &outputs[4],
        );
        let c_erode = count_covered(eroded);
        let c_neutral = count_covered(neutral);
        let c_dilate = count_covered(dilated);
        println!("SPATIAL_CHOKE_V1 erode={c_erode} neutral={c_neutral} dilate={c_dilate}");
        assert!(
            c_erode < c_neutral && c_neutral < c_dilate,
            "Expected erode < neutral < dilate, got {c_erode} / {c_neutral} / {c_dilate}"
        );
        let c_legacy = count_covered(legacy);
        assert_eq!(c_legacy, c_neutral, "legacy neutral cutout must match v1 neutral box area");
        assert_eq!(legacy, legacy_repeat, "legacy body_cutout must be bit-identical");
    }

    /// Real-wgpu contact sheet renderer for Intro Pop v1 (no-op unless CLYPRA_WGPU_SHEET_DIR is set).
    #[tokio::test]
    async fn kinetic_wgpu_contact_sheet_readback() {
        use crate::wgpu_compositor::{
            BlendMode, BodyEffectUniforms, ColorGradeUniforms, CompositeLayer,
            MultiTrackCompositor, SeparableBlurPipeline,
        };
        let Ok(out_dir) = std::env::var("CLYPRA_WGPU_SHEET_DIR") else {
            return;
        };
        let manifest_path = format!("{out_dir}/wgpu-sheet-inputs.json");
        let manifest_raw = std::fs::read_to_string(&manifest_path).unwrap();
        let manifest: serde_json::Value = serde_json::from_str(&manifest_raw).unwrap();

        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions::default())
            .await
            .expect("Metal/wgpu adapter required");
        let adapter_info = adapter.get_info();
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor::default(), None)
            .await
            .unwrap();

        let blur_pipe = SeparableBlurPipeline::new(&device, wgpu::TextureFormat::Rgba8Unorm);
        let mut telemetry = Vec::new();

        for seq in manifest["sequences"].as_array().unwrap() {
            let id = seq["id"].as_str().unwrap();
            let width = seq["width"].as_u64().unwrap() as u32;
            let height = seq["height"].as_u64().unwrap() as u32;
            let behind_matte = seq["behindMatte"].as_bool().unwrap_or(false);

            let comp = MultiTrackCompositor::new(&device, &queue, width, height);

            // Gradient studio backdrop + synthetic subject silhouette/matte for behind-subject sequence.
            let mut bg_rgba = vec![0u8; (width * height * 4) as usize];
            let mut fg_rgba = vec![0u8; (width * height * 4) as usize];
            let mut matte_rgba = vec![0u8; (width * height * 4) as usize];
            for y in 0..height {
                let fy = y as f32 / height as f32;
                for x in 0..width {
                    let fx = x as f32 / width as f32;
                    let i = ((y * width + x) * 4) as usize;
                    bg_rgba[i] = (14.0 + fx * 18.0) as u8;
                    bg_rgba[i + 1] = (20.0 + fy * 22.0) as u8;
                    bg_rgba[i + 2] = (34.0 + (1.0 - fy) * 28.0) as u8;
                    bg_rgba[i + 3] = 255;

                    if behind_matte {
                        // Synthetic torso/head silhouette centered at x=0.5 so "behind" beat clearly passes behind it.
                        let hx = (fx - 0.5) / 0.085;
                        let hy = (fy - 0.28) / 0.14;
                        let bx = (fx - 0.5) / 0.17;
                        let by = (fy - 0.72) / 0.34;
                        let inside = (hx * hx + hy * hy <= 1.0) || (bx * bx + by * by <= 1.0);
                        if inside {
                            fg_rgba[i] = 48;
                            fg_rgba[i + 1] = 112;
                            fg_rgba[i + 2] = 168;
                            fg_rgba[i + 3] = 255;
                            matte_rgba[i + 3] = 255;
                        }
                    }
                }
            }

            let upload = |label: &str, data: &[u8], w: u32, h: u32| {
                let tex = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                    view_formats: &[],
                });
                queue.write_texture(
                    tex.as_image_copy(),
                    data,
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(w * 4),
                        rows_per_image: Some(h),
                    },
                    wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                );
                tex
            };

            let bg_tex = upload("bg", &bg_rgba, width, height);
            let fg_tex = upload("fg_subj", &fg_rgba, width, height);
            let matte_tex = upload("matte_subj", &matte_rgba, width, height);
            let bg_view = bg_tex.create_view(&Default::default());
            let fg_view = fg_tex.create_view(&Default::default());
            let matte_view = matte_tex.create_view(&Default::default());

            // Upload each retained beat texture ONCE.
            let mut beat_tex_map: std::collections::HashMap<String, (wgpu::Texture, u32, u32)> =
                std::collections::HashMap::new();
            for (rk, meta) in seq["beats"].as_object().unwrap() {
                let bytes = std::fs::read(meta["file"].as_str().unwrap()).unwrap();
                let bw = meta["width"].as_u64().unwrap() as u32;
                let bh = meta["height"].as_u64().unwrap() as u32;
                let tex = upload(&format!("beat_{rk}"), &bytes, bw, bh);
                beat_tex_map.insert(rk.clone(), (tex, bw, bh));
            }

            for (fi, frame) in seq["frames"].as_array().unwrap().iter().enumerate() {
                let mut blurred_views: Vec<(wgpu::TextureView, String, f32, f32, f32, f32, f32, f32, u32, u32)> =
                    Vec::new();

                // Prepare per-beat views (running real 2-pass separable Gaussian blur when blurRadiusPx > 0.25).
                for st in frame["states"].as_array().unwrap() {
                    let opacity = st["opacity"].as_f64().unwrap_or(0.0) as f32;
                    if opacity <= 0.001 {
                        continue;
                    }
                    let rk = st["rasterKey"].as_str().unwrap();
                    let Some((src_tex, bw, bh)) = beat_tex_map.get(rk) else { continue };
                    let blur_px = st["blurRadiusPx"].as_f64().unwrap_or(0.0) as f32;
                    let view = if blur_px > 0.25 {
                        let tmp = device.create_texture(&wgpu::TextureDescriptor {
                            label: Some("k_blur_tmp"),
                            size: wgpu::Extent3d { width: *bw, height: *bh, depth_or_array_layers: 1 },
                            mip_level_count: 1,
                            sample_count: 1,
                            dimension: wgpu::TextureDimension::D2,
                            format: wgpu::TextureFormat::Rgba8Unorm,
                            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                            view_formats: &[],
                        });
                        let dst = device.create_texture(&wgpu::TextureDescriptor {
                            label: Some("k_blur_dst"),
                            size: wgpu::Extent3d { width: *bw, height: *bh, depth_or_array_layers: 1 },
                            mip_level_count: 1,
                            sample_count: 1,
                            dimension: wgpu::TextureDimension::D2,
                            format: wgpu::TextureFormat::Rgba8Unorm,
                            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                            view_formats: &[],
                        });
                        let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
                        blur_pipe.encode_blur_passes(
                            &device,
                            &mut enc,
                            &src_tex.create_view(&Default::default()),
                            &tmp.create_view(&Default::default()),
                            &dst.create_view(&Default::default()),
                            *bw,
                            *bh,
                            blur_px,
                        );
                        queue.submit(Some(enc.finish()));
                        dst.create_view(&Default::default())
                    } else {
                        src_tex.create_view(&Default::default())
                    };
                    blurred_views.push((
                        view,
                        st["plane"].as_str().unwrap_or("front").to_string(),
                        st["tx"].as_f64().unwrap() as f32,
                        st["ty"].as_f64().unwrap() as f32,
                        st["sx"].as_f64().unwrap() as f32,
                        st["sy"].as_f64().unwrap() as f32,
                        st["rotDeg"].as_f64().unwrap() as f32,
                        opacity,
                        *bw,
                        *bh,
                    ));
                }

                fn make_beat_layer<'a>(
                    entry: &'a (wgpu::TextureView, String, f32, f32, f32, f32, f32, f32, u32, u32),
                    z: i32,
                    width: u32,
                    height: u32,
                ) -> CompositeLayer<'a> {
                    let (ref view, _, tx, ty, sx, sy, rot_deg, opacity, bw, bh) = *entry;
                    CompositeLayer {
                        texture_view: view,
                        lut: None,
                        z_index: z,
                        opacity,
                        blend_mode: BlendMode::Normal,
                        transform: LayerTransform {
                            translate_x: (tx - 0.5) * 2.0,
                            translate_y: (0.5 - ty) * 2.0,
                            scale_x: (bw as f32 / width as f32) * sx,
                            scale_y: (bh as f32 / height as f32) * sy,
                            rotation_rad: -rot_deg.to_radians(),
                            canvas_aspect_ratio: width as f32 / height as f32,
                        },
                        crop: CropMargins::default(),
                        color_grade: ColorGradeUniforms::default(),
                        mask_view: None,
                        body_effect: BodyEffectUniforms::default(),
                        chroma_key: ChromaKeyUniforms::default(),
                        is_premultiplied: true,
                    }
                }

                let mut layers: Vec<CompositeLayer<'_>> = vec![CompositeLayer {
                    texture_view: &bg_view,
                    lut: None,
                    z_index: 0,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    transform: LayerTransform {
                        translate_x: 0.0, translate_y: 0.0, scale_x: 1.0, scale_y: 1.0,
                        rotation_rad: 0.0, canvas_aspect_ratio: width as f32 / height as f32,
                    },
                    crop: CropMargins::default(),
                    color_grade: ColorGradeUniforms::default(),
                    mask_view: None,
                    body_effect: BodyEffectUniforms::default(),
                    chroma_key: ChromaKeyUniforms::default(),
                    is_premultiplied: false,
                }];

                let mut z = 1;
                for entry in &blurred_views {
                    if entry.1 == "behind" {
                        layers.push(make_beat_layer(entry, z, width, height));
                        z += 1;
                    }
                }
                if behind_matte {
                    layers.push(CompositeLayer {
                        texture_view: &fg_view,
                        lut: None,
                        z_index: z,
                        opacity: 1.0,
                        blend_mode: BlendMode::Normal,
                        transform: LayerTransform {
                            translate_x: 0.0, translate_y: 0.0, scale_x: 1.0, scale_y: 1.0,
                            rotation_rad: 0.0, canvas_aspect_ratio: width as f32 / height as f32,
                        },
                        crop: CropMargins::default(),
                        color_grade: ColorGradeUniforms::default(),
                        mask_view: Some(&matte_view),
                        body_effect: BodyEffectUniforms::spatial_cutout_v1(1.0, 0.002, 0.001, width as f32),
                        chroma_key: ChromaKeyUniforms::default(),
                        is_premultiplied: false,
                    });
                    z += 1;
                }
                for entry in &blurred_views {
                    if entry.1 != "behind" {
                        layers.push(make_beat_layer(entry, z, width, height));
                        z += 1;
                    }
                }

                let (rgba, compose_us, readback_us, _map_us) = comp
                    .render_to_rgba_bytes_with_size_timed(
                        &device,
                        &queue,
                        width,
                        height,
                        &layers,
                        Some(wgpu::Color::BLACK),
                    )
                    .await
                    .unwrap();

                let raw_out = format!("{out_dir}/wgpu_{id}_{fi:02}.rgba");
                std::fs::write(&raw_out, &rgba).unwrap();
                telemetry.push(serde_json::json!({
                    "seqId": id,
                    "frameSlot": fi,
                    "sourceFrameIndex": frame["frameIndex"],
                    "timeSec": frame["timeSec"],
                    "width": width,
                    "height": height,
                    "file": raw_out,
                    "composeUs": compose_us,
                    "readbackUs": readback_us,
                }));
            }
        }

        let telem_json = serde_json::json!({
            "renderPath": "real-wgpu-metal",
            "adapterName": adapter_info.name,
            "adapterBackend": format!("{:?}", adapter_info.backend),
            "frames": telemetry,
        });
        std::fs::write(
            format!("{out_dir}/wgpu-sheet-telemetry.json"),
            serde_json::to_string_pretty(&telem_json).unwrap(),
        )
        .unwrap();
        println!("WGPU_SHEET_COMPLETE frames={} adapter={}", telemetry.len(), adapter_info.name);
    }

    /// Phase 3c-C1: Verify spatial choke (`0.004 * w`) and feather move the edge
    /// by the expected output-width-normalized pixel distance (±1 px) at 540p, 1080p, and 4K.
    #[tokio::test]
    async fn spatial_cutout_v1_units_540p_1080p_4k() {
        use crate::wgpu_compositor::{
            BlendMode, BodyEffectUniforms, ColorGradeUniforms, CompositeLayer,
            MultiTrackCompositor,
        };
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

        let choke_frac = 0.004f32;
        for (label, width, height) in [
            ("540p", 960u32, 540u32),
            ("1080p", 1920u32, 1080u32),
            ("4K", 3840u32, 2160u32),
        ] {
            let src_rgba = vec![255u8; (width * height * 4) as usize];
            let mut mask_rgba = vec![0u8; (width * height * 4) as usize];
            // Hard vertical edge at x = width / 2 (alpha=0 left, alpha=255 right)
            let edge_x = width / 2;
            for y in 0..height {
                for x in edge_x..width {
                    mask_rgba[((y * width + x) * 4 + 3) as usize] = 255;
                }
            }
            let upload = |lbl: &str, data: &[u8]| {
                let tex = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(lbl),
                    size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                    view_formats: &[],
                });
                queue.write_texture(
                    tex.as_image_copy(),
                    data,
                    wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(width * 4),
                        rows_per_image: Some(height),
                    },
                    wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                );
                tex
            };
            let src_tex = upload("c1_src", &src_rgba);
            let mask_tex = upload("c1_mask", &mask_rgba);
            let src_view = src_tex.create_view(&Default::default());
            let mask_view = mask_tex.create_view(&Default::default());
            let comp = MultiTrackCompositor::new(&device, &queue, width, height);
            let mid_y = (height / 2) as usize;

            let mut edges = Vec::new();
            for choke in [choke_frac, 0.0, -choke_frac] {
                let layer = CompositeLayer {
                    texture_view: &src_view,
                    lut: None,
                    z_index: 0,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    transform: LayerTransform {
                        translate_x: 0.0, translate_y: 0.0, scale_x: 1.0, scale_y: 1.0,
                        rotation_rad: 0.0, canvas_aspect_ratio: width as f32 / height as f32,
                    },
                    crop: CropMargins::default(),
                    color_grade: ColorGradeUniforms::default(),
                    mask_view: Some(&mask_view),
                    body_effect: BodyEffectUniforms::spatial_cutout_v1(1.0, 0.0, choke, width as f32),
                    chroma_key: ChromaKeyUniforms::default(),
                    is_premultiplied: false,
                };
                let rgba = comp
                    .render_to_rgba_bytes_with_size(&device, &queue, width, height, &[layer], Some(wgpu::Color::TRANSPARENT))
                    .await
                    .unwrap();
                let first_opaque = (0..width as usize)
                    .find(|&x| rgba[(mid_y * width as usize + x) * 4 + 3] > 127)
                    .expect("expected opaque region") as i32;
                edges.push(first_opaque);
            }
            let expected_px = (choke_frac * width as f32).round() as i32;
            let erode_shift = edges[0] - edges[1];
            let dilate_shift = edges[1] - edges[2];
            println!(
                "C1_CHOKE_UNITS res={label} ({width}x{height}) expected={expected_px}px erode_shift={erode_shift}px dilate_shift={dilate_shift}px edges={edges:?}"
            );
            assert!(
                (erode_shift - expected_px).abs() <= 1,
                "{label}: erode shift {erode_shift}px != expected {expected_px}px (±1)"
            );
            assert!(
                (dilate_shift - expected_px).abs() <= 1,
                "{label}: dilate shift {dilate_shift}px != expected {expected_px}px (±1)"
            );

            // Hard-edged mask spatial feather check (separable 2-pass Gaussian at fixed <=960px internal res):
            // 10%-90% rise width == feather_frac * output_width (±1 px) across 540p, 1080p, 4K.
            let feather_target_frac = 0.01f32;
            let blur_pipe = crate::wgpu_compositor::SeparableBlurPipeline::new(&device, wgpu::TextureFormat::Rgba8Unorm);
            let run_separable_feather = |m_view: &wgpu::TextureView, f_frac: f32, choke: f32| {
                let (iw, ih) = crate::wgpu_compositor::SeparableBlurPipeline::feather_internal_dims(width, height);
                let tmp = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("sep_f_tmp"),
                    size: wgpu::Extent3d { width: iw, height: ih, depth_or_array_layers: 1 },
                    mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                });
                let dst = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("sep_f_dst"),
                    size: wgpu::Extent3d { width: iw, height: ih, depth_or_array_layers: 1 },
                    mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                });
                let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
                blur_pipe.encode_fixed_res_feather_passes(
                    &device, &mut enc, m_view,
                    &tmp.create_view(&Default::default()),
                    &dst.create_view(&Default::default()),
                    iw, ih, f_frac,
                );
                queue.submit(Some(enc.finish()));
                let _ = choke;
                dst
            };
            let f_tex = run_separable_feather(&mask_view, feather_target_frac, 0.0);
            let f_view = f_tex.create_view(&Default::default());
            let expected_rise_px = feather_target_frac * width as f32;
            let hard_feather_layer = CompositeLayer {
                texture_view: &src_view,
                lut: None,
                z_index: 0,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                transform: LayerTransform {
                    translate_x: 0.0, translate_y: 0.0, scale_x: 1.0, scale_y: 1.0,
                    rotation_rad: 0.0, canvas_aspect_ratio: width as f32 / height as f32,
                },
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms::default(),
                mask_view: Some(&f_view),
                body_effect: BodyEffectUniforms::spatial_cutout_v1(1.0, feather_target_frac, 0.0, width as f32),
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: false,
            };
            let hard_rgba = comp
                .render_to_rgba_bytes_with_size(&device, &queue, width, height, &[hard_feather_layer], Some(wgpu::Color::TRANSPARENT))
                .await
                .unwrap();
            // Sub-pixel linear interpolation of 10% (25.5) and 90% (229.5) crossings along mid_y.
            let find_crossing = |target_a: f32| -> f32 {
                for x in 1..width as usize {
                    let a0 = hard_rgba[(mid_y * width as usize + (x - 1)) * 4 + 3] as f32;
                    let a1 = hard_rgba[(mid_y * width as usize + x) * 4 + 3] as f32;
                    if a0 <= target_a && a1 >= target_a && a1 > a0 {
                        return (x - 1) as f32 + (target_a - a0) / (a1 - a0);
                    }
                }
                panic!("crossing for alpha {target_a} not found on {label}");
            };
            let x10 = find_crossing(25.5);
            let x90 = find_crossing(229.5);
            let rise_px = x90 - x10;
            println!(
                "C1_HARD_FEATHER res={label} ({width}x{height}) feather_frac={feather_target_frac} expected_rise={expected_rise_px:.2}px measured_rise={rise_px:.2}px (x10={x10:.2}, x90={x90:.2})"
            );
            assert!(
                (rise_px - expected_rise_px).abs() <= 1.0,
                "{label}: hard-edge 10-90% rise {rise_px:.2}px != expected {expected_rise_px:.2}px (±1 px)"
            );

            // Soft-ramp mask case: bounded [0..255] and monotonically non-decreasing across the ramp.
            let mut ramp_rgba = vec![0u8; (width * height * 4) as usize];
            let ramp_half = (width / 16) as i32;
            for y in 0..height {
                for x in 0..width {
                    let t = ((x as i32 - edge_x as i32 + ramp_half) as f32 / (2.0 * ramp_half as f32)).clamp(0.0, 1.0);
                    ramp_rgba[((y * width + x) * 4 + 3) as usize] = (t * 255.0).round() as u8;
                }
            }
            let ramp_tex = upload("c1_ramp", &ramp_rgba);
            let ramp_view = ramp_tex.create_view(&Default::default());
            let mut feather_widths = Vec::new();
            for feather_frac in [0.002f32, 0.008f32] {
                let layer = CompositeLayer {
                    texture_view: &src_view,
                    lut: None,
                    z_index: 0,
                    opacity: 1.0,
                    blend_mode: BlendMode::Normal,
                    transform: LayerTransform {
                        translate_x: 0.0, translate_y: 0.0, scale_x: 1.0, scale_y: 1.0,
                        rotation_rad: 0.0, canvas_aspect_ratio: width as f32 / height as f32,
                    },
                    crop: CropMargins::default(),
                    color_grade: ColorGradeUniforms::default(),
                    mask_view: Some(&ramp_view),
                    body_effect: BodyEffectUniforms::spatial_cutout_v1(1.0, feather_frac, 0.0, width as f32),
                    chroma_key: ChromaKeyUniforms::default(),
                    is_premultiplied: false,
                };
                let rgba = comp
                    .render_to_rgba_bytes_with_size(&device, &queue, width, height, &[layer], Some(wgpu::Color::TRANSPARENT))
                    .await
                    .unwrap();
                let mut prev_a = 0u8;
                for x in 0..width as usize {
                    let a = rgba[(mid_y * width as usize + x) * 4 + 3];
                    assert!(a >= prev_a, "{label}: soft-ramp alpha not monotonic at x={x}: {a} < {prev_a}");
                    prev_a = a;
                }
                let trans_px = (0..width as usize)
                    .filter(|&x| {
                        let a = rgba[(mid_y * width as usize + x) * 4 + 3];
                        a > 10 && a < 245
                    })
                    .count();
                feather_widths.push(trans_px);
            }
            println!(
                "C1_SOFT_RAMP res={label} ({width}x{height}) band_0.002w={}px band_0.008w={}px (monotonic=true)",
                feather_widths[0], feather_widths[1]
            );
            assert!(
                feather_widths[1] >= feather_widths[0],
                "{label}: wider feather must not narrow transition band ({:?})",
                feather_widths
            );
        }
    }

    /// Phase 3c-C3: Verify SeparableBlurPipeline + MultiTrackCompositor produces
    /// resolution-independent blur look between 1080p and 4K for the same output-width fraction.
    #[tokio::test]
    async fn compositor_blur_resolution_independence_1080p_vs_4k() {
        use crate::wgpu_compositor::{
            BlendMode, BodyEffectUniforms, ColorGradeUniforms, CompositeLayer,
            MultiTrackCompositor, SeparableBlurPipeline,
        };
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
        let blur_pipe = SeparableBlurPipeline::new(&device, wgpu::TextureFormat::Rgba8Unorm);
        let blur_frac = 0.008f32;

        let render_res = |w: u32, h: u32| {
            let mut src = vec![0u8; (w * h * 4) as usize];
            for y in (h / 3)..(h * 2 / 3) {
                for x in (w / 3)..(w * 2 / 3) {
                    let i = ((y * w + x) * 4) as usize;
                    src[i] = 250; src[i + 1] = 204; src[i + 2] = 21; src[i + 3] = 255;
                }
            }
            src
        };

        let mut outs = Vec::new();
        for (w, h) in [(960u32, 540u32), (1920u32, 1080u32)] {
            let data = render_res(w, h);
            let src_tex = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("c3_src"),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1, sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            queue.write_texture(
                src_tex.as_image_copy(), &data,
                wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(w * 4), rows_per_image: Some(h) },
                wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            );
            let tmp_tex = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("c3_tmp"),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1, sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let dst_tex = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("c3_dst"),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1, sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            blur_pipe.encode_blur_passes(
                &device, &mut enc,
                &src_tex.create_view(&Default::default()),
                &tmp_tex.create_view(&Default::default()),
                &dst_tex.create_view(&Default::default()),
                w, h, blur_frac * w as f32,
            );
            queue.submit(Some(enc.finish()));
            let dst_view = dst_tex.create_view(&Default::default());
            let comp = MultiTrackCompositor::new(&device, &queue, w, h);
            let layer = CompositeLayer {
                texture_view: &dst_view,
                lut: None, z_index: 0, opacity: 1.0,
                blend_mode: BlendMode::Normal,
                transform: LayerTransform {
                    translate_x: 0.0, translate_y: 0.0, scale_x: 1.0, scale_y: 1.0,
                    rotation_rad: 0.0, canvas_aspect_ratio: w as f32 / h as f32,
                },
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms::default(),
                mask_view: None,
                body_effect: BodyEffectUniforms::default(),
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: true,
            };
            outs.push(
                comp.render_to_rgba_bytes_with_size(&device, &queue, w, h, &[layer], Some(wgpu::Color::BLACK))
                    .await
                    .unwrap(),
            );
        }

        // Compare 540p vs 2x2-downsampled 1080p (identical 2x scale ratio as 1080p vs 4K, 4x faster readback).
        let a = &outs[0];
        let b = &outs[1];
        let mut mse = 0.0f64;
        for y in 0..540usize {
            for x in 0..960usize {
                let ia = (y * 960 + x) * 4;
                for c in 0..3 {
                    let avg_b = (b[((y * 2) * 1920 + x * 2) * 4 + c] as f64
                        + b[((y * 2) * 1920 + x * 2 + 1) * 4 + c] as f64
                        + b[((y * 2 + 1) * 1920 + x * 2) * 4 + c] as f64
                        + b[((y * 2 + 1) * 1920 + x * 2 + 1) * 4 + c] as f64)
                        * 0.25;
                    let d = a[ia + c] as f64 - avg_b;
                    mse += d * d;
                }
            }
        }
        mse /= (960 * 540 * 3) as f64;
        let psnr = if mse < 1e-12 { 99.0 } else { 10.0 * ((255.0 * 255.0) / mse).log10() };
        println!("C3_BLUR_RES_INDEP 540p_vs_1080p(2x) blur_frac={blur_frac} psnr={psnr:.2} dB");
        assert!(psnr >= 40.0, "Blur resolution independence PSNR too low: {psnr:.2} dB");
    }

    /// Mobile Follow-up (3): Controlled isolation of even vs odd width and integer vs fractional ty
    /// on desktop wgpu (`MultiTrackCompositor`) to diagnose `1x1_25w slot=01` (`2.607 px` @ 1080p).
    #[tokio::test]
    async fn controlled_half_pixel_centering_wgpu_readback() {
        use crate::wgpu_compositor::{
            BlendMode, BodyEffectUniforms, ColorGradeUniforms, CompositeLayer,
            MultiTrackCompositor,
        };
        let Ok(out_dir) = std::env::var("CLYPRA_HALFPIX_DIR") else {
            return;
        };
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
        let adapter = instance.request_adapter(&wgpu::RequestAdapterOptions::default()).await.unwrap();
        let (device, queue) = adapter.request_device(&wgpu::DeviceDescriptor::default(), None).await.unwrap();
        let w = 540u32;
        let h = 540u32;
        let comp = MultiTrackCompositor::new(&device, &queue, w, h);

        for (tag, bw, bh, ty) in [
            ("even_int", 434u32, 152u32, 150.0f32 / 540.0),
            ("even_frac", 434u32, 152u32, 0.28f32),
            ("odd_int", 433u32, 152u32, 150.0f32 / 540.0),
            ("odd_frac", 433u32, 152u32, 0.28f32),
        ] {
            let mut bmp = vec![0u8; (bw * bh * 4) as usize];
            for y in 40..112 {
                for x in 100..(bw - 100) {
                    let i = ((y * bw + x) * 4) as usize;
                    bmp[i] = 250; bmp[i + 1] = 204; bmp[i + 2] = 21; bmp[i + 3] = 255;
                }
            }
            let tex = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(tag),
                size: wgpu::Extent3d { width: bw, height: bh, depth_or_array_layers: 1 },
                mip_level_count: 1, sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            queue.write_texture(
                tex.as_image_copy(), &bmp,
                wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(bw * 4), rows_per_image: Some(bh) },
                wgpu::Extent3d { width: bw, height: bh, depth_or_array_layers: 1 },
            );
            let tv = tex.create_view(&Default::default());
            let layer = CompositeLayer {
                texture_view: &tv, lut: None, z_index: 0, opacity: 1.0,
                blend_mode: BlendMode::Normal,
                transform: LayerTransform {
                    translate_x: 0.0,
                    translate_y: (0.5 - ty) * 2.0,
                    scale_x: bw as f32 / w as f32,
                    scale_y: bh as f32 / h as f32,
                    rotation_rad: 0.0,
                    canvas_aspect_ratio: 1.0,
                },
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms::default(),
                mask_view: None,
                body_effect: BodyEffectUniforms::default(),
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: true,
            };
            let rgba = comp
                .render_to_rgba_bytes_with_size(&device, &queue, w, h, &[layer], Some(wgpu::Color::TRANSPARENT))
                .await
                .unwrap();
            std::fs::write(format!("{out_dir}/wgpu_{tag}.rgba"), &rgba).unwrap();
        }
    }

    /// Phase 3e Item 3: Measure max adjacent-pixel alpha step across the 4K hard-edge
    /// feather ramp (stair-step check) and full-frame 4K cutout compose time (9x9 kernel).
    #[tokio::test]
    async fn feather_4k_stair_step_and_fullframe_cost() {
        use crate::wgpu_compositor::{
            BlendMode, BodyEffectUniforms, ChromaKeyUniforms, ColorGradeUniforms, CompositeLayer,
            CropMargins, LayerTransform, MultiTrackCompositor,
        };
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions::default())
            .await
            .expect("Metal/wgpu adapter required");
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor::default(), None)
            .await
            .unwrap();
        let (width, height) = (3840u32, 2160u32);
        let mut src_rgba = vec![0u8; (width * height * 4) as usize];
        let mut mask_rgba = vec![0u8; (width * height * 4) as usize];
        for y in 0..height {
            for x in 0..width {
                let i = ((y * width + x) * 4) as usize;
                src_rgba[i] = 240;
                src_rgba[i + 1] = 240;
                src_rgba[i + 2] = 240;
                src_rgba[i + 3] = 255;
                if x >= width / 2 {
                    mask_rgba[i + 3] = 255;
                }
            }
        }
        let upload = |lbl: &str, data: &[u8]| {
            let tex = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(lbl),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            queue.write_texture(
                tex.as_image_copy(),
                data,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(width * 4),
                    rows_per_image: Some(height),
                },
                wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            );
            tex
        };
        let src_tex = upload("f4k_src", &src_rgba);
        let mask_tex = upload("f4k_mask", &mask_rgba);
        let src_view = src_tex.create_view(&Default::default());
        let mask_view = mask_tex.create_view(&Default::default());
        let comp = MultiTrackCompositor::new(&device, &queue, width, height);

        let blur_pipe = crate::wgpu_compositor::SeparableBlurPipeline::new(&device, wgpu::TextureFormat::Rgba8Unorm);
        let feather_frac = 0.01f32;
        let run_feather_and_compose = |cw: u32, ch: u32, choke: f32, sv: &wgpu::TextureView, mv: &wgpu::TextureView| {
            let (iw, ih) = crate::wgpu_compositor::SeparableBlurPipeline::feather_internal_dims(cw, ch);
            let tmp = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("f_tmp"),
                size: wgpu::Extent3d { width: iw, height: ih, depth_or_array_layers: 1 },
                mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let dst = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("f_dst"),
                size: wgpu::Extent3d { width: iw, height: ih, depth_or_array_layers: 1 },
                mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            blur_pipe.encode_fixed_res_feather_passes(
                &device, &mut enc, mv,
                &tmp.create_view(&Default::default()),
                &dst.create_view(&Default::default()),
                iw, ih, feather_frac,
            );
            queue.submit(Some(enc.finish()));
            let _ = choke;
            let _ = sv;
            dst
        };
        let f_tex_4k = run_feather_and_compose(width, height, 0.0, &src_view, &mask_view);
        let f_view_4k = f_tex_4k.create_view(&Default::default());
        fn make_layer<'a>(
            src_view: &'a wgpu::TextureView,
            mv: &'a wgpu::TextureView,
            width: u32,
            height: u32,
            feather_frac: f32,
            choke: f32,
        ) -> CompositeLayer<'a> {
            CompositeLayer {
                texture_view: src_view,
                lut: None,
                z_index: 0,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                transform: LayerTransform {
                    translate_x: 0.0, translate_y: 0.0, scale_x: 1.0, scale_y: 1.0,
                    rotation_rad: 0.0, canvas_aspect_ratio: width as f32 / height as f32,
                },
                crop: CropMargins::default(),
                color_grade: ColorGradeUniforms::default(),
                mask_view: Some(mv),
                body_effect: BodyEffectUniforms::spatial_cutout_v1(1.0, feather_frac, choke, width as f32),
                chroma_key: ChromaKeyUniforms::default(),
                is_premultiplied: false,
            }
        }
        // Warmup + stair-step scan (4K)
        let (rgba, _, _, _) = comp
            .render_to_rgba_bytes_with_size_timed(&device, &queue, width, height, &[make_layer(&src_view, &f_view_4k, width, height, feather_frac, 0.0)], Some(wgpu::Color::TRANSPARENT))
            .await
            .unwrap();
        let mid_y = (height / 2) as usize;
        let mut max_step = 0i32;
        let mut max_step_x = 0usize;
        let mut steps_gt_8 = 0usize;
        for x in 1850..1990usize {
            let a0 = rgba[(mid_y * width as usize + x - 1) * 4 + 3] as i32;
            let a1 = rgba[(mid_y * width as usize + x) * 4 + 3] as i32;
            let d = (a1 - a0).abs();
            if d > max_step {
                max_step = d;
                max_step_x = x;
            }
            if d > 8 {
                steps_gt_8 += 1;
            }
        }
        // Full-frame 4K GPU-completion timing (feather H+V pass + compose + poll(Wait) + readback)
        let (iw_4k, ih_4k) = crate::wgpu_compositor::SeparableBlurPipeline::feather_internal_dims(width, height);
        let tmp_4k = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("ft4k_tmp"), size: wgpu::Extent3d { width: iw_4k, height: ih_4k, depth_or_array_layers: 1 },
            mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let dst_4k = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("ft4k_dst"), size: wgpu::Extent3d { width: iw_4k, height: ih_4k, depth_or_array_layers: 1 },
            mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let tmp_4k_v = tmp_4k.create_view(&Default::default());
        let dst_4k_v = dst_4k.create_view(&Default::default());
        let mut sep_pass_us = Vec::new();
        let mut nc_us = Vec::new();
        let mut ch_us = Vec::new();
        for _ in 0..5 {
            let tp = std::time::Instant::now();
            let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            blur_pipe.encode_fixed_res_feather_passes(&device, &mut enc, &mask_view, &tmp_4k_v, &dst_4k_v, iw_4k, ih_4k, feather_frac);
            queue.submit(Some(enc.finish()));
            device.poll(wgpu::Maintain::Wait);
            sep_pass_us.push(tp.elapsed().as_micros() as u64);

            let t0 = std::time::Instant::now();
            let mut enc2 = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            blur_pipe.encode_fixed_res_feather_passes(&device, &mut enc2, &mask_view, &tmp_4k_v, &dst_4k_v, iw_4k, ih_4k, feather_frac);
            queue.submit(Some(enc2.finish()));
            let _ = comp.render_to_rgba_bytes_with_size_timed(&device, &queue, width, height, &[make_layer(&src_view, &dst_4k_v, width, height, feather_frac, 0.0)], Some(wgpu::Color::TRANSPARENT)).await.unwrap();
            nc_us.push(t0.elapsed().as_micros() as u64);

            let t1 = std::time::Instant::now();
            let mut enc3 = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            blur_pipe.encode_fixed_res_feather_passes(&device, &mut enc3, &mask_view, &tmp_4k_v, &dst_4k_v, iw_4k, ih_4k, feather_frac);
            queue.submit(Some(enc3.finish()));
            let _ = comp.render_to_rgba_bytes_with_size_timed(&device, &queue, width, height, &[make_layer(&src_view, &dst_4k_v, width, height, feather_frac, 0.002)], Some(wgpu::Color::TRANSPARENT)).await.unwrap();
            ch_us.push(t1.elapsed().as_micros() as u64);
        }
        sep_pass_us.sort();
        nc_us.sort();
        ch_us.sort();
        // Also time 1080p separable feather pass GPU-completion (submit + poll(Wait))
        let (w1080, h1080) = (1920u32, 1080u32);
        let mk_tex_1080 = |lbl: &str, usage: wgpu::TextureUsages| device.create_texture(&wgpu::TextureDescriptor {
            label: Some(lbl), size: wgpu::Extent3d { width: w1080, height: h1080, depth_or_array_layers: 1 },
            mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm, usage, view_formats: &[],
        });
        let m1080 = mk_tex_1080("m1080", wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST);
        let t1080 = mk_tex_1080("t1080", wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING);
        let d1080 = mk_tex_1080("d1080", wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING);
        let (mv1080, tv1080, dv1080) = (m1080.create_view(&Default::default()), t1080.create_view(&Default::default()), d1080.create_view(&Default::default()));
        let sigma_1080 = (feather_frac * w1080 as f32 / 2.5631).max(0.4);
        let mut sep_1080_us = Vec::new();
        for _ in 0..5 {
            let tp = std::time::Instant::now();
            let mut enc = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
            blur_pipe.encode_blur_passes_with_sigma(&device, &mut enc, &mv1080, &tv1080, &dv1080, w1080, h1080, sigma_1080, sigma_1080 * (8.0 / 3.0));
            queue.submit(Some(enc.finish()));
            device.poll(wgpu::Maintain::Wait);
            sep_1080_us.push(tp.elapsed().as_micros() as u64);
        }
        sep_1080_us.sort();
        println!(
            "FEATHER_SEPARABLE_GPU_WAIT max_adj_alpha_step={max_step}/255 at x={max_step_x} steps_gt_8={steps_gt_8} | sep_pass_1080p_med={:.2}ms | sep_pass_4k_med={:.2}ms | total_4k_feather_only_med={:.2}ms | total_4k_feather_plus_choke_med={:.2}ms",
            sep_1080_us[2] as f64 / 1000.0,
            sep_pass_us[2] as f64 / 1000.0,
            nc_us[2] as f64 / 1000.0,
            ch_us[2] as f64 / 1000.0,
        );
        assert!(max_step <= 8, "4K separable feather stair-step {max_step}/255 exceeded 8/255");
    }
}

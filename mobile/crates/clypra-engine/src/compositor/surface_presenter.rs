use super::gpu_context::GpuContext;
use super::multi_track_composer::{CompositeLayer, MultiTrackCompositor};
use clypra_engine_api::{EngineError, EngineErrorCode, RawSurfaceHandle, SurfaceSize};
use std::ffi::c_void;
use std::ptr::NonNull;

/// Swapchain presenter owning a `wgpu::Surface<'static>` attached to a native
/// `CAMetalLayer`, `ANativeWindow`, or desktop window handle.
pub struct NativeSurfacePresenter {
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    format: wgpu::TextureFormat,
}

impl NativeSurfacePresenter {
    pub fn attach(
        gpu: &GpuContext,
        handle: RawSurfaceHandle,
        size: SurfaceSize,
    ) -> Result<Option<Self>, EngineError> {
        let width = size.width.max(1);
        let height = size.height.max(1);
        let surface = match handle {
            RawSurfaceHandle::Headless { .. } => return Ok(None),
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            RawSurfaceHandle::MetalLayer { layer_ptr } => {
                if layer_ptr == 0 {
                    return Err(EngineError::new(
                        EngineErrorCode::SurfaceUnavailable,
                        "CAMetalLayer pointer must not be null",
                    ));
                }
                // Safety: host guarantees `layer_ptr` is a live `CAMetalLayer*` across surface lifetime.
                unsafe {
                    gpu.instance
                        .create_surface_unsafe(wgpu::SurfaceTargetUnsafe::CoreAnimationLayer(
                            layer_ptr as *mut c_void,
                        ))
                }
                .map_err(|e| {
                    EngineError::new(
                        EngineErrorCode::SurfaceUnavailable,
                        format!("Failed to create Metal surface from CAMetalLayer: {e}"),
                    )
                })?
            }
            #[cfg(not(any(target_os = "macos", target_os = "ios")))]
            RawSurfaceHandle::MetalLayer { .. } => {
                return Err(EngineError::new(
                    EngineErrorCode::SurfaceUnavailable,
                    "MetalLayer surface is only supported on Apple platforms",
                ));
            }
            RawSurfaceHandle::AndroidNativeWindow { window_ptr } => {
                let nn = NonNull::new(window_ptr as *mut c_void).ok_or_else(|| {
                    EngineError::new(
                        EngineErrorCode::SurfaceUnavailable,
                        "ANativeWindow pointer must not be null",
                    )
                })?;
                let raw_window_handle =
                    wgpu::rwh::RawWindowHandle::AndroidNdk(wgpu::rwh::AndroidNdkWindowHandle::new(nn));
                let raw_display_handle =
                    wgpu::rwh::RawDisplayHandle::Android(wgpu::rwh::AndroidDisplayHandle::new());
                // Safety: host guarantees `ANativeWindow*` remains valid while attached.
                unsafe {
                    gpu.instance.create_surface_unsafe(wgpu::SurfaceTargetUnsafe::RawHandle {
                        raw_display_handle,
                        raw_window_handle,
                    })
                }
                .map_err(|e| {
                    EngineError::new(
                        EngineErrorCode::SurfaceUnavailable,
                        format!("Failed to create surface from ANativeWindow: {e}"),
                    )
                })?
            }
            #[cfg(target_os = "macos")]
            RawSurfaceHandle::AppKitView { view_ptr } => {
                let nn = NonNull::new(view_ptr as *mut c_void).ok_or_else(|| {
                    EngineError::new(
                        EngineErrorCode::SurfaceUnavailable,
                        "NSView pointer must not be null",
                    )
                })?;
                let raw_window_handle =
                    wgpu::rwh::RawWindowHandle::AppKit(wgpu::rwh::AppKitWindowHandle::new(nn));
                let raw_display_handle =
                    wgpu::rwh::RawDisplayHandle::AppKit(wgpu::rwh::AppKitDisplayHandle::new());
                unsafe {
                    gpu.instance.create_surface_unsafe(wgpu::SurfaceTargetUnsafe::RawHandle {
                        raw_display_handle,
                        raw_window_handle,
                    })
                }
                .map_err(|e| {
                    EngineError::new(
                        EngineErrorCode::SurfaceUnavailable,
                        format!("Failed to create AppKit surface: {e}"),
                    )
                })?
            }
            #[cfg(not(target_os = "macos"))]
            RawSurfaceHandle::AppKitView { .. } => {
                return Err(EngineError::new(
                    EngineErrorCode::SurfaceUnavailable,
                    "AppKitView surface is macOS-only",
                ));
            }
            RawSurfaceHandle::Win32Hwnd { .. } => {
                return Err(EngineError::new(
                    EngineErrorCode::SurfaceUnavailable,
                    "Win32Hwnd surface presenter is not enabled in mobile sandbox",
                ));
            }
        };

        let caps = surface.get_capabilities(&gpu.adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| {
                matches!(
                    f,
                    wgpu::TextureFormat::Bgra8UnormSrgb
                        | wgpu::TextureFormat::Bgra8Unorm
                        | wgpu::TextureFormat::Rgba8UnormSrgb
                        | wgpu::TextureFormat::Rgba8Unorm
                )
            })
            .or_else(|| caps.formats.first().copied())
            .ok_or_else(|| {
                EngineError::new(
                    EngineErrorCode::SurfaceUnavailable,
                    "Surface reported no compatible swapchain texture formats",
                )
            })?;

        let present_mode = if caps.present_modes.contains(&wgpu::PresentMode::Fifo) {
            wgpu::PresentMode::Fifo
        } else {
            caps.present_modes[0]
        };

        let alpha_mode = caps.alpha_modes.first().copied().unwrap_or(wgpu::CompositeAlphaMode::Auto);

        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            width,
            height,
            present_mode,
            alpha_mode,
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&gpu.device, &config);

        Ok(Some(Self {
            surface,
            config,
            format,
        }))
    }

    pub fn format(&self) -> wgpu::TextureFormat {
        self.format
    }

    pub fn size(&self) -> (u32, u32) {
        (self.config.width, self.config.height)
    }

    pub fn resize(&mut self, gpu: &GpuContext, width: u32, height: u32) {
        let w = width.max(1);
        let h = height.max(1);
        if self.config.width == w && self.config.height == h {
            return;
        }
        self.config.width = w;
        self.config.height = h;
        self.surface.configure(&gpu.device, &self.config);
    }

    pub fn present_layers(
        &mut self,
        gpu: &GpuContext,
        composer: &MultiTrackCompositor,
        layers: &[CompositeLayer],
        clear_color: wgpu::Color,
    ) -> Result<(), EngineError> {
        let frame = match self.surface.get_current_texture() {
            Ok(frame) => frame,
            Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                self.surface.configure(&gpu.device, &self.config);
                self.surface.get_current_texture().map_err(|e| {
                    EngineError::new(
                        EngineErrorCode::SurfaceLost,
                        format!("Failed to acquire swapchain texture after reconfigure: {e}"),
                    )
                })?
            }
            Err(e) => {
                return Err(EngineError::new(
                    EngineErrorCode::RenderFailed,
                    format!("Swapchain acquire failed: {e}"),
                ));
            }
        };

        let view = frame
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        composer
            .composite_layers(&gpu.device, &gpu.queue, &view, layers, Some(clear_color))
            .map_err(|e| EngineError::new(EngineErrorCode::RenderFailed, e))?;
        frame.present();
        Ok(())
    }

    pub fn present_transition(
        &mut self,
        gpu: &GpuContext,
        composer: &MultiTrackCompositor,
        from_view: &wgpu::TextureView,
        to_view: &wgpu::TextureView,
        uniforms: &crate::compositor::TransitionUniforms,
        clear_color: wgpu::Color,
    ) -> Result<(), EngineError> {
        let frame = match self.surface.get_current_texture() {
            Ok(frame) => frame,
            Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                self.surface.configure(&gpu.device, &self.config);
                self.surface.get_current_texture().map_err(|e| {
                    EngineError::new(
                        EngineErrorCode::SurfaceLost,
                        format!("Failed to acquire swapchain texture after reconfigure: {e}"),
                    )
                })?
            }
            Err(e) => {
                return Err(EngineError::new(
                    EngineErrorCode::RenderFailed,
                    format!("Swapchain acquire failed: {e}"),
                ));
            }
        };

        let view = frame
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());
        composer
            .composite_transition(
                &gpu.device,
                &gpu.queue,
                &view,
                from_view,
                to_view,
                uniforms,
                Some(clear_color),
            )
            .map_err(|e| EngineError::new(EngineErrorCode::RenderFailed, e))?;
        frame.present();
        Ok(())
    }
}

use crate::compositor::{
    BlendMode, BodyEffectUniforms, ChromaKeyUniforms, ColorGradeUniforms, CompositeLayer,
    CropMargins, GpuContext, LayerTransform, MultiTrackCompositor, NativeSurfacePresenter,
};
use crate::decode::resolve_decode_path;
use crate::runtime::EngineExecutor;
use crate::scheduler::{DemandKind, LookaheadScheduler};
use crate::session::RenderSession;
use crate::telemetry::TelemetryCollector;
#[cfg(feature = "ffmpeg")]
use clypra_engine_api::MediaHandle;
use clypra_engine_api::{
    EngineApiVersion, EngineCommand, EngineConfig, EngineError,
    EngineErrorCode, EngineEvent, EngineLifecycleState, EngineTelemetrySnapshot, Executor,
    FramePresentedEvent, FrameRequest, MediaTime, NativePlaybackFrameDemand,
    PlatformServices, PlaybackMode, PlaybackStateSnapshot, QualityTier, RawSurfaceHandle,
    RenderPathKind, SessionId, SurfaceHost, SurfaceSize, TimelineFrame,
};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
#[cfg(feature = "ffmpeg")]
use wgpu::util::DeviceExt;

struct EngineState {
    lifecycle: EngineLifecycleState,
    config: EngineConfig,
    surface: Option<Arc<dyn SurfaceHost>>,
    surface_handle: Option<RawSurfaceHandle>,
    presenter: Option<NativeSurfacePresenter>,
    session: Option<RenderSession>,
    scheduler: LookaheadScheduler,
    active_render_path: Option<RenderPathKind>,
    gpu: Option<Arc<GpuContext>>,
    composer: Option<(MultiTrackCompositor, u32, u32, wgpu::TextureFormat)>,
    #[cfg(feature = "ffmpeg")]
    transition_textures: Option<(wgpu::TextureView, wgpu::TextureView, u32, u32, wgpu::TextureFormat)>,
}

struct EngineInner {
    state: Mutex<EngineState>,
    services: PlatformServices,
    default_executor: Option<Arc<dyn Executor>>,
    telemetry: Arc<TelemetryCollector>,
    next_session_id: AtomicU64,
    #[cfg(feature = "ffmpeg")]
    decoder_cache: Mutex<Vec<(String, crate::decode::PortableVideoDecoder)>>,
    #[cfg(feature = "ffmpeg")]
    image_texture_cache: Mutex<Vec<(String, wgpu::TextureView)>>,
    #[cfg(feature = "ffmpeg")]
    last_video_layer_cache: Mutex<Vec<(String, i64, u32, u32, u32, RenderPathKind, wgpu::TextureView)>>,
    #[cfg(feature = "ffmpeg")]
    lut_cache: Mutex<Vec<(String, Arc<crate::compositor::GpuLut3D>)>>,
    #[cfg(feature = "ffmpeg")]
    last_transition_log: Mutex<Option<String>>,
    #[cfg(feature = "ffmpeg")]
    prewarm_in_flight: Arc<Mutex<Vec<String>>>,
    #[cfg(feature = "ffmpeg")]
    prewarm_ready: Arc<Mutex<Vec<PrewarmDecoderEntry>>>,
}

#[cfg(feature = "ffmpeg")]
struct PrewarmDecoderEntry {
    key: String,
    decoder: crate::decode::PortableVideoDecoder,
}

// SAFETY: PortableVideoDecoder (including its internal SwsContext) is exclusively owned
// by one thread at a time inside the prewarm channel/Mutex before being moved into
// decoder_cache on the render thread.
#[cfg(feature = "ffmpeg")]
unsafe impl Send for PrewarmDecoderEntry {}

/// Primary instance-based engine handle (ADR-0005).
/// Owns all playback state, scheduler state, caches, and telemetry without any globals.
#[derive(Clone)]
pub struct Engine {
    inner: Arc<EngineInner>,
}

#[cfg(feature = "ffmpeg")]
struct DecodedLayerView {
    layer_id: String,
    view: wgpu::TextureView,
    opacity: f32,
    z_index: i32,
    transform: LayerTransform,
    crop: CropMargins,
    blend_mode: BlendMode,
    color_grade: ColorGradeUniforms,
    lut: Option<Arc<crate::compositor::GpuLut3D>>,
}

impl Engine {
    pub fn new(config: EngineConfig, services: PlatformServices) -> Result<Self, EngineError> {
        let telemetry = Arc::new(TelemetryCollector::default());
        let default_executor: Option<Arc<dyn Executor>> = if services.executor.is_some() {
            None
        } else {
            Some(Arc::new(EngineExecutor::new(config.worker_threads)?))
        };

        let mut initial_lifecycle = EngineLifecycleState::Created;
        let mut initial_handle = None;
        if let Some(surface) = &services.surface_host {
            initial_handle = Some(surface.raw_handle()?);
            initial_lifecycle = EngineLifecycleState::SurfaceAttached;
        }

        let scheduler = LookaheadScheduler::new(config.max_lookahead_frames, Arc::clone(&telemetry));
        let surface = services.surface_host.clone();

        Ok(Self {
            inner: Arc::new(EngineInner {
                state: Mutex::new(EngineState {
                    lifecycle: initial_lifecycle,
                    config,
                    surface,
                    surface_handle: initial_handle,
                    presenter: None,
                    session: None,
                    scheduler,
                    active_render_path: None,
                    gpu: None,
                    composer: None,
                    #[cfg(feature = "ffmpeg")]
                    transition_textures: None,
                }),
                services,
                default_executor,
                telemetry,
                next_session_id: AtomicU64::new(1),
                #[cfg(feature = "ffmpeg")]
                decoder_cache: Mutex::new(Vec::new()),
                #[cfg(feature = "ffmpeg")]
                image_texture_cache: Mutex::new(Vec::new()),
                #[cfg(feature = "ffmpeg")]
                last_video_layer_cache: Mutex::new(Vec::new()),
                #[cfg(feature = "ffmpeg")]
                lut_cache: Mutex::new(Vec::new()),
                #[cfg(feature = "ffmpeg")]
                last_transition_log: Mutex::new(None),
                #[cfg(feature = "ffmpeg")]
                prewarm_in_flight: Arc::new(Mutex::new(Vec::new())),
                #[cfg(feature = "ffmpeg")]
                prewarm_ready: Arc::new(Mutex::new(Vec::new())),
            }),
        })
    }

    #[cfg(feature = "ffmpeg")]
    fn resolve_gpu_lut(
        &self,
        gpu: &GpuContext,
        lut_key: &str,
    ) -> Option<Arc<crate::compositor::GpuLut3D>> {
        // LRU cache hit (max 8 GPU 3D textures)
        {
            let mut cache = self.inner.lut_cache.lock();
            if let Some(pos) = cache.iter().position(|(k, _)| k == lut_key) {
                let item = cache.remove(pos);
                let out = Arc::clone(&item.1);
                cache.push(item);
                return Some(out);
            }
        }
        let parsed = if let Some(id) = lut_key.strip_prefix("builtin:") {
            crate::compositor::ParsedLut3D::builtin(id)
        } else {
            // Restrict custom .cube file reads to <= 8 MB
            let meta = std::fs::metadata(lut_key).ok()?;
            if meta.len() == 0 || meta.len() > 8 * 1024 * 1024 {
                crate::devlog::log_json(
                    "render",
                    "warn",
                    "lut_rejected_size",
                    &format!("{{\"bytes\":{}}}", meta.len()),
                );
                return None;
            }
            match std::fs::read_to_string(lut_key)
                .map_err(|e| e.to_string())
                .and_then(|txt| crate::compositor::ParsedLut3D::parse_cube_str(&txt))
            {
                Ok(lut) => Some(lut),
                Err(err) => {
                    crate::devlog::log_json(
                        "render",
                        "warn",
                        "lut_parse_error",
                        &format!("{{\"err\":{:?}}}", err),
                    );
                    None
                }
            }
        }?;
        let gpu_lut = Arc::new(crate::compositor::GpuLut3D::from_parsed(
            &gpu.device,
            &gpu.queue,
            &parsed,
        ));
        {
            let mut cache = self.inner.lut_cache.lock();
            if cache.len() >= 8 {
                cache.remove(0);
            }
            cache.push((lut_key.to_string(), Arc::clone(&gpu_lut)));
        }
        crate::devlog::log_json(
            "render",
            "info",
            "lut_loaded",
            &format!("{{\"size\":{},\"title\":{:?}}}", parsed.size, parsed.title),
        );
        Some(gpu_lut)
    }

    pub const fn api_version(&self) -> EngineApiVersion {
        EngineApiVersion::CURRENT
    }

    pub fn lifecycle_state(&self) -> EngineLifecycleState {
        self.inner.state.lock().lifecycle
    }

    pub fn telemetry_snapshot(&self) -> EngineTelemetrySnapshot {
        self.inner.telemetry.snapshot()
    }

    pub fn state_snapshot(&self) -> PlaybackStateSnapshot {
        let state = self.inner.state.lock();
        if let Some(session) = &state.session {
            let telemetry = self.inner.telemetry.snapshot();
            PlaybackStateSnapshot {
                lifecycle: state.lifecycle,
                position: session.position,
                timeline_frame: session.timeline_frame,
                duration: MediaTime::ZERO,
                mode: session.mode,
                is_playing: session.mode == PlaybackMode::Play,
                quality_tier: session.quality_tier,
                buffered_until: session.position,
                dropped_frames: telemetry.dropped_frames,
                presented_fps: 0.0,
                generation: session.generation,
            }
        } else {
            PlaybackStateSnapshot {
                lifecycle: state.lifecycle,
                ..PlaybackStateSnapshot::default()
            }
        }
    }

    pub fn attach_surface(&self, host: Arc<dyn SurfaceHost>) -> Result<(), EngineError> {
        let raw = host.raw_handle()?;
        let transition = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            let prev = state.lifecycle;
            let next = if state.session.is_some() && prev == EngineLifecycleState::SurfaceLost {
                EngineLifecycleState::Active
            } else {
                EngineLifecycleState::SurfaceAttached
            };
            transition_lifecycle(&mut state.lifecycle, next)?;
            state.surface = Some(host);
            state.surface_handle = Some(raw);
            state.presenter = None;
            if prev == EngineLifecycleState::SurfaceLost {
                self.inner.telemetry.record_dirty_recovery();
            }
            (prev, state.lifecycle)
        };
        self.emit_lifecycle(transition);
        Ok(())
    }

    /// Configures the native presenter before the first render. On iOS this must
    /// be called by the main thread because wgpu configures the backing CAMetalLayer.
    pub fn prepare_surface(&self, size: SurfaceSize) -> Result<(), EngineError> {
        let mut state = self.inner.state.lock();
        ensure_not_destroyed(state.lifecycle)?;
        let surface = state.surface.as_ref().ok_or_else(|| {
            EngineError::new(EngineErrorCode::SurfaceUnavailable, "No render surface attached")
        })?;
        surface.resize(SurfaceSize::new(size.width.max(1), size.height.max(1)))?;
        let handle = state.surface_handle.ok_or_else(|| {
            EngineError::new(EngineErrorCode::SurfaceUnavailable, "No render surface handle attached")
        })?;
        let gpu = ensure_gpu_locked(&mut state)?;
        state.presenter = NativeSurfacePresenter::attach(
            &gpu,
            handle,
            SurfaceSize::new(size.width.max(1), size.height.max(1)),
        )?;
        if state.presenter.is_none() {
            return Err(EngineError::new(
                EngineErrorCode::SurfaceUnavailable,
                "Attached surface is headless and cannot present directly",
            ));
        }
        Ok(())
    }

    pub fn surface_lost(&self) -> Result<(), EngineError> {
        let transition = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            let prev = state.lifecycle;
            transition_lifecycle(&mut state.lifecycle, EngineLifecycleState::SurfaceLost)?;
            state.surface_handle = None;
            state.presenter = None;
            state.scheduler.clear();
            if let Some(session) = &mut state.session {
                session.mode = PlaybackMode::Idle;
            }
            (prev, state.lifecycle)
        };
        self.emit_lifecycle(transition);
        Ok(())
    }

    pub fn suspend(&self) -> Result<(), EngineError> {
        let transition = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            let prev = state.lifecycle;
            transition_lifecycle(&mut state.lifecycle, EngineLifecycleState::Suspended)?;
            state.presenter = None;
            state.scheduler.clear();
            if let Some(session) = &mut state.session {
                session.mode = PlaybackMode::Idle;
            }
            (prev, state.lifecycle)
        };
        self.emit_lifecycle(transition);
        Ok(())
    }

    pub fn resume(&self) -> Result<(), EngineError> {
        let transition = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            let prev = state.lifecycle;
            let next = match (&state.surface_handle, &state.session) {
                (Some(_), Some(_)) => EngineLifecycleState::Active,
                (Some(_), None) => EngineLifecycleState::SurfaceAttached,
                (None, _) => EngineLifecycleState::SurfaceLost,
            };
            transition_lifecycle(&mut state.lifecycle, next)?;
            (prev, state.lifecycle)
        };
        self.emit_lifecycle(transition);
        Ok(())
    }

    pub fn load_scene(&self, request: FrameRequest) -> Result<(), EngineError> {
        request.validate()?;
        let (transition, decision) = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            if state.surface_handle.is_none() {
                return Err(EngineError::new(
                    EngineErrorCode::SurfaceUnavailable,
                    "Cannot load scene before attaching a render surface",
                ));
            }
            let prev = state.lifecycle;
            transition_lifecycle(&mut state.lifecycle, EngineLifecycleState::Active)?;

            let gen = request.generation.unwrap_or(0);
            state.scheduler.observe_generation(gen);
            if let Some(session) = &mut state.session {
                session.update_scene(request.clone());
                session.position = request.frame_time.media_time()?;
                session.timeline_frame = request.frame_time.timeline_frame();
                session.generation = gen;
            } else {
                let id = SessionId(self.inner.next_session_id.fetch_add(1, Ordering::Relaxed));
                state.session = Some(RenderSession::new(id, request.clone()));
            }
            state.scheduler.schedule_lookahead(&request, gen);

            let metal_ok = state
                .gpu
                .as_ref()
                .map(|g| g.capabilities.metal_import && g.nv12_supported)
                .unwrap_or_else(|| {
                    matches!(
                        state.surface_handle,
                        Some(RawSurfaceHandle::MetalLayer { .. } | RawSurfaceHandle::AppKitView { .. })
                    )
                });
            let dxgi_ok = matches!(state.surface_handle, Some(RawSurfaceHandle::Win32Hwnd { .. }));
            let decision = resolve_decode_path(&state.config, metal_ok, dxgi_ok);
            state.active_render_path = Some(decision.chosen);
            ((prev, state.lifecycle), decision)
        };

        self.emit_lifecycle(transition);
        self.inner
            .services
            .event_sink
            .emit(EngineEvent::DecodePathSelected(decision));
        self.inner
            .services
            .event_sink
            .emit(EngineEvent::StateSnapshot(self.state_snapshot()));
        Ok(())
    }

    pub fn submit_demand(&self, demand: NativePlaybackFrameDemand) -> Result<(), EngineError> {
        let state_snapshot = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            let gen = demand.generation.unwrap_or(0);
            if let Some(session) = &mut state.session {
                session.position = demand.frame_time.media_time()?;
                session.timeline_frame = demand.frame_time.timeline_frame();
                session.generation = gen;
                if demand.is_scrubbing {
                    session.mode = PlaybackMode::Scrub;
                }
            }
            state.scheduler.submit_urgent(demand);
            drop(state);
            self.state_snapshot()
        };
        self.inner
            .services
            .event_sink
            .emit(EngineEvent::StateSnapshot(state_snapshot));
        Ok(())
    }

    /// Advances the next scheduled demand on an engine worker (or fake test runner).
    pub fn step_scheduler_once(&self) -> Result<Option<DemandKind>, EngineError> {
        let (next, event) = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            if state.lifecycle != EngineLifecycleState::Active {
                return Ok(None);
            }
            let popped = state.scheduler.pop_next();
            let event = match (&popped, &state.session) {
                (Some(DemandKind::Urgent(demand)), Some(_)) => {
                    self.inner.telemetry.record_decode_attempt();
                    self.inner.telemetry.record_frame_presented();
                    Some(EngineEvent::FramePresented(FramePresentedEvent {
                        request_id: demand.request_id.clone(),
                        frame_index: demand.frame_time.frame_index,
                        pts: demand.frame_time.media_time()?,
                        generation: demand.generation.unwrap_or(0),
                        render_path: state.active_render_path.unwrap_or(RenderPathKind::CpuUpload),
                        present_latency_us: 0,
                    }))
                }
                (Some(DemandKind::Lookahead { request_id, frame_index, generation }), Some(session)) => {
                    self.inner.telemetry.record_decode_attempt();
                    let _ = (request_id, frame_index, generation, session);
                    None
                }
                _ => None,
            };
            (popped, event)
        };
        if let Some(ev) = event {
            self.inner.services.event_sink.emit(ev);
        }
        Ok(next)
    }

    pub fn dispatch(&self, command: EngineCommand) -> Result<(), EngineError> {
        match command {
            EngineCommand::Play => {
                let mut state = self.inner.state.lock();
                ensure_not_destroyed(state.lifecycle)?;
                let scene = state.session.as_ref().map(|s| s.scene.clone());
                if let Some(session) = &mut state.session {
                    session.mode = PlaybackMode::Play;
                    let gen = session.generation;
                    if let Some(scene) = scene {
                        state.scheduler.schedule_lookahead(&scene, gen);
                    }
                }
            }
            EngineCommand::Pause => {
                let mut state = self.inner.state.lock();
                ensure_not_destroyed(state.lifecycle)?;
                if let Some(session) = &mut state.session {
                    session.mode = PlaybackMode::Idle;
                }
            }
            EngineCommand::Seek {
                target_time,
                generation,
            } => {
                let mut state = self.inner.state.lock();
                ensure_not_destroyed(state.lifecycle)?;
                state.scheduler.observe_generation(generation);
                if let Some(session) = &mut state.session {
                    session.position = target_time;
                    session.mode = PlaybackMode::Seek;
                    session.generation = generation;
                }
            }
            EngineCommand::Scrub {
                target_time,
                generation,
            } => {
                let mut state = self.inner.state.lock();
                ensure_not_destroyed(state.lifecycle)?;
                state.scheduler.observe_generation(generation);
                if let Some(session) = &mut state.session {
                    session.position = target_time;
                    session.mode = PlaybackMode::Scrub;
                    session.generation = generation;
                }
            }
            EngineCommand::Step {
                delta_frames,
                generation,
            } => {
                let mut state = self.inner.state.lock();
                ensure_not_destroyed(state.lifecycle)?;
                state.scheduler.observe_generation(generation);
                if let Some(session) = &mut state.session {
                    let current = session.timeline_frame.0 as i64;
                    session.timeline_frame = TimelineFrame((current + delta_frames as i64).max(0) as u64);
                    session.mode = PlaybackMode::FrameStep;
                    session.generation = generation;
                }
            }
            EngineCommand::SetQuality(tier) => {
                {
                    let mut state = self.inner.state.lock();
                    ensure_not_destroyed(state.lifecycle)?;
                    if let Some(session) = &mut state.session {
                        session.quality_tier = tier;
                    }
                }
                self.inner.services.event_sink.emit(EngineEvent::QualityChanged {
                    tier,
                    reason: "host_command".to_string(),
                });
            }
            EngineCommand::Suspend => return self.suspend(),
            EngineCommand::Resume => return self.resume(),
            EngineCommand::SurfaceLost => return self.surface_lost(),
            EngineCommand::MemoryWarning => {
                let mut state = self.inner.state.lock();
                ensure_not_destroyed(state.lifecycle)?;
                state.scheduler.clear();
                if let Some(session) = &mut state.session {
                    session.quality_tier = QualityTier::Quarter;
                }
                drop(state);
                self.inner.services.event_sink.emit(EngineEvent::QualityChanged {
                    tier: QualityTier::Quarter,
                    reason: "memory_warning".to_string(),
                });
            }
            EngineCommand::Destroy => return self.destroy(),
        }
        self.inner
            .services
            .event_sink
            .emit(EngineEvent::StateSnapshot(self.state_snapshot()));
        Ok(())
    }

    /// Decodes the currently loaded scene's video layers and composites an
    /// offscreen `Rgba8Unorm` frame via the `wgpu` GPU compositor, updating
    /// instance telemetry and emitting `EngineEvent::FramePresented`.
    #[cfg(feature = "ffmpeg")]
    pub fn render_scene_offscreen(&self) -> Result<(u32, u32, Vec<u8>), EngineError> {
        let started = std::time::Instant::now();
        let (config, scene, gpu) = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            let scene = state
                .session
                .as_ref()
                .map(|s| s.scene.clone())
                .ok_or_else(|| {
                    EngineError::new(
                        EngineErrorCode::InvalidState,
                        "No scene loaded in active Engine session",
                    )
                })?;
            let config = state.config.clone();
            let gpu = ensure_gpu_locked(&mut state)?;
            (config, scene, gpu)
        };

        let out_w = scene.output_width.max(1);
        let out_h = scene.output_height.max(1);
        let (layer_textures, actual_render_path) =
            self.decode_scene_video_layers(&gpu, &config, &scene)?;

        let composer = MultiTrackCompositor::new_with_target_format(
            &gpu.device,
            &gpu.queue,
            out_w,
            out_h,
            wgpu::TextureFormat::Rgba8Unorm,
        );
        let out_tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Engine Offscreen Target"),
            size: wgpu::Extent3d {
                width: out_w,
                height: out_h,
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
        let composite_layers: Vec<CompositeLayer> = layer_textures
            .iter()
            .map(|layer| CompositeLayer {
                texture_view: &layer.view,
                transform: layer.transform,
                crop: CropMargins::default(),
                opacity: layer.opacity,
                blend_mode: BlendMode::Normal,
                z_index: layer.z_index,
                color_grade: ColorGradeUniforms::default(),
                chroma_key: ChromaKeyUniforms::default(),
                body_effect: BodyEffectUniforms::default(),
                lut: layer.lut.as_deref(),
                mask_view: None,
                is_premultiplied: false,
            })
            .collect();

        composer
            .composite_layers(
                &gpu.device,
                &gpu.queue,
                &out_view,
                &composite_layers,
                Some(wgpu::Color {
                    r: scene.project.clear_color[0] as f64,
                    g: scene.project.clear_color[1] as f64,
                    b: scene.project.clear_color[2] as f64,
                    a: scene.project.clear_color[3] as f64,
                }),
            )
            .map_err(|e| EngineError::new(EngineErrorCode::RenderFailed, e))?;

        let unpadded_bpr = out_w * 4;
        let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let padded_bpr = unpadded_bpr.div_ceil(align) * align;
        let staging = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Engine Offscreen Readback"),
            size: (padded_bpr * out_h) as u64,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut encoder = gpu
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("Engine Readback Encoder"),
            });
        encoder.copy_texture_to_buffer(
            out_tex.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &staging,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded_bpr),
                    rows_per_image: Some(out_h),
                },
            },
            wgpu::Extent3d {
                width: out_w,
                height: out_h,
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
        rx.recv()
            .map_err(|e| EngineError::new(EngineErrorCode::RenderFailed, format!("Readback channel closed: {e}")))?
            .map_err(|e| EngineError::new(EngineErrorCode::RenderFailed, format!("Readback map error: {e}")))?;

        let mapped = slice.get_mapped_range();
        let mut rgba = Vec::with_capacity((unpadded_bpr * out_h) as usize);
        for row in 0..out_h as usize {
            let start = row * padded_bpr as usize;
            rgba.extend_from_slice(&mapped[start..start + unpadded_bpr as usize]);
        }

        self.inner.telemetry.record_frame_presented();
        self.inner
            .services
            .event_sink
            .emit(EngineEvent::FramePresented(FramePresentedEvent {
                request_id: scene.request_id.clone(),
                frame_index: scene.frame_time.frame_index,
                pts: scene.frame_time.media_time()?,
                generation: scene.generation.unwrap_or(0),
                render_path: actual_render_path,
                present_latency_us: started.elapsed().as_micros().min(u64::MAX as u128) as u64,
            }));
        Ok((out_w, out_h, rgba))
    }

    pub fn resize_surface(&self, size: SurfaceSize) -> Result<(), EngineError> {
        let mut state = self.inner.state.lock();
        ensure_not_destroyed(state.lifecycle)?;
        if let Some(surface) = &state.surface {
            surface.resize(size)?;
        }
        let gpu = state.gpu.clone();
        if let (Some(presenter), Some(gpu)) = (&mut state.presenter, gpu.as_ref()) {
            presenter.resize(gpu, size.width, size.height);
        }
        Ok(())
    }

    /// Presents a frame directly to the attached native surface (`CAMetalLayer`,
    /// `ANativeWindow`, or `NSView`) without IPC or pixel readback.
    /// When no scene is loaded, renders a solid diagnostic frame to verify swapchain readiness.
    pub fn render_to_surface(&self) -> Result<(), EngineError> {
        let started = std::time::Instant::now();
        let (config, gpu, scene, default_path) = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            #[cfg(not(target_os = "ios"))]
            let handle = state.surface_handle.ok_or_else(|| {
                EngineError::new(
                    EngineErrorCode::SurfaceUnavailable,
                    "No render surface attached",
                )
            })?;
            #[cfg(not(target_os = "ios"))]
            let size = state
                .surface
                .as_ref()
                .map(|s| s.size())
                .unwrap_or_else(|| SurfaceSize::new(1280, 720));
            let gpu = ensure_gpu_locked(&mut state)?;
            #[cfg(not(target_os = "ios"))]
            if state.presenter.is_none() {
                state.presenter = NativeSurfacePresenter::attach(&gpu, handle, size)?;
            }
            if state.presenter.is_none() {
                return Err(EngineError::new(
                    EngineErrorCode::SurfaceUnavailable,
                    "Attached surface is headless and cannot present directly",
                ));
            }
            let config = state.config.clone();
            let scene = state.session.as_ref().map(|s| s.scene.clone());
            let path = state.active_render_path.unwrap_or(RenderPathKind::CpuUpload);
            (config, gpu, scene, path)
        };

        #[cfg(feature = "ffmpeg")]
        let (decoded_layers, actual_path) = if let Some(s) = &scene {
            if s.project.video_layers.is_empty() {
                (Vec::new(), default_path)
            } else {
                self.decode_scene_video_layers(&gpu, &config, s)?
            }
        } else {
            (Vec::new(), default_path)
        };
        #[cfg(not(feature = "ffmpeg"))]
        let (decoded_layers, actual_path): (Vec<(wgpu::TextureView, f32, i32)>, RenderPathKind) = {
            let _ = &config;
            (Vec::new(), default_path)
        };

        let clear = if let Some(s) = &scene {
            wgpu::Color {
                r: s.project.clear_color[0] as f64,
                g: s.project.clear_color[1] as f64,
                b: s.project.clear_color[2] as f64,
                a: s.project.clear_color[3] as f64,
            }
        } else {
            wgpu::Color {
                r: 0.08,
                g: 0.14,
                b: 0.24,
                a: 1.0,
            }
        };

        let (request_id, frame_index, pts, generation) = if let Some(s) = &scene {
            (
                s.request_id.clone(),
                s.frame_time.frame_index,
                s.frame_time.media_time()?,
                s.generation.unwrap_or(0),
            )
        } else {
            ("surface-probe:0".to_string(), 0, MediaTime::ZERO, 0)
        };

        let mut state = self.inner.state.lock();
        let (w, h, fmt) = {
            let presenter = state.presenter.as_ref().ok_or_else(|| {
                EngineError::new(
                    EngineErrorCode::SurfaceLost,
                    "Render surface was detached before present",
                )
            })?;
            let (pw, ph) = presenter.size();
            (pw, ph, presenter.format())
        };
        let needs_rebuild = !matches!(
            &state.composer,
            Some((_, cw, ch, cfmt)) if *cw == w && *ch == h && *cfmt == fmt
        );
        if needs_rebuild {
            state.composer = Some((
                create_compositor_with_expanded_stack(Arc::clone(&gpu), w, h, fmt)?,
                w,
                h,
                fmt,
            ));
        }
        let EngineState {
            ref mut presenter,
            ref composer,
            ..
        } = *state;
        let presenter = presenter.as_mut().ok_or_else(|| {
            EngineError::new(
                EngineErrorCode::SurfaceLost,
                "Render surface was detached before present",
            )
        })?;
        let composer = &composer.as_ref().unwrap().0;
        #[cfg(feature = "ffmpeg")]
        let composite_layers: Vec<CompositeLayer<'_>> = decoded_layers
            .iter()
            .map(|layer| CompositeLayer {
                texture_view: &layer.view,
                transform: layer.transform,
                crop: layer.crop,
                opacity: layer.opacity,
                blend_mode: layer.blend_mode,
                z_index: layer.z_index,
                color_grade: layer.color_grade,
                chroma_key: ChromaKeyUniforms::default(),
                body_effect: BodyEffectUniforms::default(),
                lut: layer.lut.as_deref(),
                mask_view: None,
                is_premultiplied: false,
            })
            .collect();
        #[cfg(not(feature = "ffmpeg"))]
        let composite_layers: Vec<CompositeLayer<'_>> = decoded_layers
            .iter()
            .map(|(view, opacity, z_index)| CompositeLayer {
                texture_view: view,
                transform: LayerTransform::default(),
                crop: CropMargins::default(),
                opacity: *opacity,
                blend_mode: BlendMode::Normal,
                z_index: *z_index,
                color_grade: ColorGradeUniforms::default(),
                chroma_key: ChromaKeyUniforms::default(),
                body_effect: BodyEffectUniforms::default(),
                lut: None,
                mask_view: None,
                is_premultiplied: false,
            })
            .collect();
        #[cfg(feature = "ffmpeg")]
        let active_transition = scene.as_ref().and_then(|s| s.project.transition.as_ref());
        #[cfg(feature = "ffmpeg")]
        let transition_pair = active_transition.and_then(|tr| {
            let from_idx = decoded_layers.iter().position(|l| l.layer_id == tr.outgoing_layer)?;
            let to_idx = decoded_layers.iter().position(|l| l.layer_id == tr.incoming_layer)?;
            let aspect = (w as f32).max(1.0) / (h as f32).max(1.0);
            Some((from_idx, to_idx, transition_uniforms_from_snapshot(tr, aspect)))
        });
        #[cfg(feature = "ffmpeg")]
        if let Some((from_idx, to_idx, uniforms)) = transition_pair {
            if let Some(tr) = active_transition {
                let sig = format!("{}|{}|{}|{}", tr.outgoing_layer, tr.incoming_layer, tr.transition_type, uniforms.transition_type);
                let mut last_tr = self.inner.last_transition_log.lock();
                if last_tr.as_deref() != Some(sig.as_str()) {
                    *last_tr = Some(sig);
                    crate::devlog::log_json(
                        "transition",
                        "info",
                        "transition_active",
                        &format!(
                            "{{\"raw_key\":\"{}\",\"type\":{},\"angle_rad\":{:.4},\"feather\":{:.3},\"from\":\"{}\",\"to\":\"{}\"}}",
                            tr.transition_type.replace('"', ""),
                            uniforms.transition_type,
                            uniforms.angle_rad,
                            uniforms.feather,
                            tr.outgoing_layer.replace('"', ""),
                            tr.incoming_layer.replace('"', "")
                        ),
                    );
                }
            }
            // Composite outgoing & incoming layers into cached canvas-sized intermediate
            // textures first so aspect ratio, letterboxing, rotation, flip, scale, and
            // filters match normal single-layer rendering (never stretch raw frames
            // edge-to-edge) without allocating two GPU textures every frame.
            let fmt = presenter.format();
            let needs_tr_tex = !matches!(
                &state.transition_textures,
                Some((_, _, tw, th, tfmt)) if *tw == w.max(1) && *th == h.max(1) && *tfmt == fmt
            );
            if needs_tr_tex {
                let tex_desc = |label| wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width: w.max(1),
                        height: h.max(1),
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: fmt,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                };
                let from_tex = gpu.device.create_texture(&tex_desc("Mobile Transition From"));
                let to_tex = gpu.device.create_texture(&tex_desc("Mobile Transition To"));
                let from_view = from_tex.create_view(&wgpu::TextureViewDescriptor::default());
                let to_view = to_tex.create_view(&wgpu::TextureViewDescriptor::default());
                state.transition_textures = Some((from_view, to_view, w.max(1), h.max(1), fmt));
            }
            let EngineState {
                ref mut presenter,
                ref composer,
                ref transition_textures,
                ..
            } = *state;
            let presenter = presenter.as_mut().unwrap();
            let composer = &composer.as_ref().unwrap().0;
            let (from_view, to_view, _, _, _) = transition_textures.as_ref().unwrap();
            let mut from_layer = composite_layers[from_idx].clone();
            from_layer.opacity = 1.0;
            let mut to_layer = composite_layers[to_idx].clone();
            to_layer.opacity = 1.0;
            let _ = composer.composite_layers(
                &gpu.device,
                &gpu.queue,
                from_view,
                std::slice::from_ref(&from_layer),
                Some(clear),
            );
            let _ = composer.composite_layers(
                &gpu.device,
                &gpu.queue,
                to_view,
                std::slice::from_ref(&to_layer),
                Some(clear),
            );
            presenter.present_transition(&gpu, &composer, from_view, to_view, &uniforms, clear)?;
        } else {
            *self.inner.last_transition_log.lock() = None;
            presenter.present_layers(&gpu, &composer, &composite_layers, clear)?;
        }
        #[cfg(not(feature = "ffmpeg"))]
        presenter.present_layers(&gpu, &composer, &composite_layers, clear)?;
        drop(state);

        self.inner.telemetry.record_frame_presented();
        let latency_us = started.elapsed().as_micros().min(u64::MAX as u128) as u64;
        crate::devlog::log_json(
            "render",
            "info",
            "frame_presented",
            &format!(
                "{{\"frame\":{frame_index},\"gen\":{generation},\"path\":\"{actual_path:?}\",\"us\":{latency_us},\"layers\":{}}}",
                composite_layers.len()
            ),
        );
        self.inner
            .services
            .event_sink
            .emit(EngineEvent::FramePresented(FramePresentedEvent {
                request_id,
                frame_index,
                pts,
                generation,
                render_path: actual_path,
                present_latency_us: latency_us,
            }));
        Ok(())
    }

    #[cfg(feature = "ffmpeg")]
    fn decode_scene_video_layers(
        &self,
        gpu: &GpuContext,
        config: &EngineConfig,
        scene: &FrameRequest,
    ) -> Result<(Vec<DecodedLayerView>, RenderPathKind), EngineError> {
        use crate::decode::{DecodedVideoFrame, PortableVideoDecoder};

        let prefer_hw = matches!(
            config.decode_preference,
            clypra_engine_api::DecodePreference::Auto | clypra_engine_api::DecodePreference::Metal
        ) && !config.disable_metal_zero_copy;

        let mut layer_textures: Vec<DecodedLayerView> = Vec::new();
        #[allow(unused_mut)]
        let mut actual_render_path = RenderPathKind::CpuUpload;

        let canvas_w = (scene.project.canvas_width as f32).max(1.0);
        let canvas_h = (scene.project.canvas_height as f32).max(1.0);
        let canvas_aspect = canvas_w / canvas_h;

        // Drain any decoders finished by background pre-warm threads into decoder_cache.
        {
            let ready: Vec<PrewarmDecoderEntry> = self.inner.prewarm_ready.lock().drain(..).collect();
            if !ready.is_empty() {
                let mut cache_guard = self.inner.decoder_cache.lock();
                for entry in ready {
                    if !cache_guard.iter().any(|(k, _)| k == &entry.key) {
                        if cache_guard.len() >= 8 {
                            cache_guard.remove(0);
                        }
                        cache_guard.push((entry.key, entry.decoder));
                    }
                }
            }
        }

        // Background pre-warm for an upcoming transition's incoming clip so the
        // ~109ms FFmpeg open + ~111-164ms first-keyframe decode never stalls the
        // render thread on frame 1 of the transition.
        if let Some(target) = scene.prewarm_layer.as_ref() {
            let trimmed = target.video_path.trim();
            let lower = trimmed.to_ascii_lowercase();
            let is_img = lower.ends_with(".rgba")
                || lower.ends_with(".png")
                || lower.ends_with(".jpg")
                || lower.ends_with(".jpeg")
                || lower.ends_with(".webp")
                || lower.ends_with(".bmp");
            if !trimmed.is_empty() && !is_img {
                let resolved_prewarm = if let Some(media_src) = &self.inner.services.media_source {
                    if let Ok(opened) = media_src.open(trimmed) {
                        let p = match &opened.handle {
                            MediaHandle::FilePath(p) => p.clone(),
                            _ => trimmed.to_string(),
                        };
                        media_src.close(opened.id);
                        p
                    } else {
                        trimmed.to_string()
                    }
                } else {
                    trimmed.to_string()
                };
                let prewarm_key = format!("{}|{}", target.layer_id, resolved_prewarm);
                let already_cached = self
                    .inner
                    .decoder_cache
                    .lock()
                    .iter()
                    .any(|(k, _)| k == &prewarm_key);
                if !already_cached {
                    let mut in_flight = self.inner.prewarm_in_flight.lock();
                    if !in_flight.iter().any(|k| k == &prewarm_key) {
                        in_flight.push(prewarm_key.clone());
                        drop(in_flight);
                        let ready_q = Arc::clone(&self.inner.prewarm_ready);
                        let in_flight_q = Arc::clone(&self.inner.prewarm_in_flight);
                        let cfg = config.clone();
                        let target_us = target.target_us.max(0);
                        let layer_id = target.layer_id.clone();
                        std::thread::spawn(move || {
                            let open_started = std::time::Instant::now();
                            let opened = PortableVideoDecoder::open(&resolved_prewarm, &cfg, prefer_hw);
                            let open_us = open_started.elapsed().as_micros().min(u64::MAX as u128) as u64;
                            if let Ok(mut decoder) = opened {
                                let dec_started = std::time::Instant::now();
                                let _ = decoder.decode_at_micros(target_us);
                                let first_decode_us =
                                    dec_started.elapsed().as_micros().min(u64::MAX as u128) as u64;
                                crate::devlog::log_json(
                                    "decode",
                                    "info",
                                    "decoder_prewarmed",
                                    &format!(
                                        "{{\"layer\":\"{}\",\"open_us\":{open_us},\"first_decode_us\":{first_decode_us},\"target_us\":{target_us}}}",
                                        layer_id.replace('"', "")
                                    ),
                                );
                                ready_q.lock().push(PrewarmDecoderEntry {
                                    key: prewarm_key.clone(),
                                    decoder,
                                });
                            }
                            in_flight_q.lock().retain(|k| k != &prewarm_key);
                        });
                    }
                }
            }
        }

        for layer in &scene.project.video_layers {
            self.inner.telemetry.record_decode_attempt();
            let resolved_path = if let Some(media_src) = &self.inner.services.media_source {
                let opened = media_src.open(&layer.video_path)?;
                let path = match &opened.handle {
                    MediaHandle::FilePath(p) => p.clone(),
                    _ => layer.video_path.clone(),
                };
                media_src.close(opened.id);
                path
            } else {
                layer.video_path.clone()
            };

            let layer_w = if layer.width > 0.0 { layer.width } else { canvas_w };
            let layer_h = if layer.height > 0.0 { layer.height } else { canvas_h };
            let rot_mod = (layer.rotation.round() as i32).rem_euclid(360);
            let (eff_w, eff_h) = if rot_mod == 90 || rot_mod == 270 {
                (layer_h, layer_w)
            } else {
                (layer_w, layer_h)
            };
            let layer_transform = LayerTransform {
                translate_x: ((layer.x + layer_w * 0.5) - canvas_w * 0.5) / (canvas_w * 0.5),
                translate_y: -((layer.y + layer_h * 0.5) - canvas_h * 0.5) / (canvas_h * 0.5),
                scale_x: eff_w / canvas_w,
                scale_y: eff_h / canvas_h,
                rotation_rad: -(layer.rotation.to_radians()),
                canvas_aspect_ratio: canvas_aspect,
            };

            let layer_crop = layer
                .crop
                .map(|c| CropMargins {
                    left: c.left.clamp(0.0, 0.99),
                    top: c.top.clamp(0.0, 0.99),
                    right: c.right.clamp(0.0, 0.99),
                    bottom: c.bottom.clamp(0.0, 0.99),
                })
                .unwrap_or_default();
            let layer_blend = parse_blend_mode(&layer.blend_mode);
            let layer_color_grade = color_grade_from_snapshot(layer.color_grade.as_ref());
            let layer_lut = layer
                .color_grade
                .as_ref()
                .and_then(|g| g.lut_path.as_deref())
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .and_then(|p| self.resolve_gpu_lut(gpu, p));

            let lower_path = resolved_path.to_ascii_lowercase();
            let is_raw_rgba = lower_path.ends_with(".rgba");
            let is_still_image = is_raw_rgba
                || lower_path.ends_with(".png")
                || lower_path.ends_with(".jpg")
                || lower_path.ends_with(".jpeg")
                || lower_path.ends_with(".webp")
                || lower_path.ends_with(".bmp");
            if is_still_image {
                let mut img_guard = self.inner.image_texture_cache.lock();
                if let Some(pos) = img_guard.iter().position(|(p, _)| p == &resolved_path) {
                    let view = img_guard[pos].1.clone();
                    let last = img_guard.len() - 1;
                    if pos != last {
                        let item = img_guard.remove(pos);
                        img_guard.push(item);
                    }
                    layer_textures.push(DecodedLayerView {
                        layer_id: layer.layer_id.clone(),
                        view,
                        opacity: layer.opacity,
                        z_index: layer.z_index,
                        transform: apply_layer_flip(layer_transform, layer.flip_x, layer.flip_y),
                        crop: layer_crop,
                        blend_mode: layer_blend,
                        color_grade: layer_color_grade,
                        lut: layer_lut.clone(),
                    });
                    continue;
                }
            }
            if is_raw_rgba {
                let bytes = std::fs::read(&resolved_path).map_err(|e| {
                    EngineError::new(
                        EngineErrorCode::MediaOpenFailed,
                        format!("Failed to read raw RGBA image {resolved_path}: {e}"),
                    )
                })?;
                if bytes.len() < 8 {
                    return Err(EngineError::new(
                        EngineErrorCode::DecodeFailed,
                        "Raw RGBA image header too short",
                    ));
                }
                let width = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]).max(1);
                let height = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]).max(1);
                let expected = 8usize + (width as usize) * (height as usize) * 4;
                if bytes.len() < expected {
                    return Err(EngineError::new(
                        EngineErrorCode::DecodeFailed,
                        "Raw RGBA image payload truncated",
                    ));
                }
                let tex = gpu.device.create_texture_with_data(
                    &gpu.queue,
                    &wgpu::TextureDescriptor {
                        label: Some("Engine Raw RGBA Image Layer"),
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
                    },
                    wgpu::util::TextureDataOrder::LayerMajor,
                    &bytes[8..expected],
                );
                let tex_view = tex.create_view(&wgpu::TextureViewDescriptor::default());
                {
                    let mut img_guard = self.inner.image_texture_cache.lock();
                    if img_guard.len() >= 16 {
                        img_guard.remove(0);
                    }
                    img_guard.push((resolved_path.clone(), tex_view.clone()));
                }
                layer_textures.push(DecodedLayerView {
                    layer_id: layer.layer_id.clone(),
                    view: tex_view,
                    opacity: layer.opacity,
                    z_index: layer.z_index,
                    transform: apply_layer_flip(layer_transform, layer.flip_x, layer.flip_y),
                    crop: layer_crop,
                    blend_mode: layer_blend,
                    color_grade: layer_color_grade,
                    lut: layer_lut.clone(),
                });
                continue;
            }

            // Key decoder & cached frame by (layer_id, resolved_path) so two clips split
            // from the same source video NEVER thrash a single decoder with ping-pong
            // keyframe seeks during a transition.
            let decoder_key = format!("{}|{}", layer.layer_id, resolved_path);
            let mut decoder_open_us: Option<u64> = None;
            let mut cache_guard = self.inner.decoder_cache.lock();
            if let Some(pos) = cache_guard.iter().position(|(k, _)| k == &decoder_key) {
                let last = cache_guard.len() - 1;
                if pos != last {
                    let item = cache_guard.remove(pos);
                    cache_guard.push(item);
                }
            } else {
                if cache_guard.len() >= 8 {
                    cache_guard.remove(0);
                }
                let open_started = std::time::Instant::now();
                let opened = PortableVideoDecoder::open(&resolved_path, config, prefer_hw)
                    .inspect_err(|_| self.inner.telemetry.record_decode_failure())?;
                decoder_open_us = Some(open_started.elapsed().as_micros().min(u64::MAX as u128) as u64);
                cache_guard.push((decoder_key.clone(), opened));
            }
            let target_micros = layer.source_time.media_time()?.as_micros();
            let frame_dur_micros = (1_000_000.0 / (scene.project.frame_rate.max(1) as f64))
                .round() as i64;
            let decoder = &mut cache_guard.last_mut().unwrap().1;
            let decoder_rotation = decoder.geometry().rotation;

            // Reuse cached GPU texture when playhead lands inside the current frame
            // (eliminates backward seeks & redundant uploads during 60Hz ticks on 30fps media).
            if !is_still_image && decoder.should_reuse_current(target_micros, frame_dur_micros) {
                let last_guard = self.inner.last_video_layer_cache.lock();
                if let Some((_, _, cw, ch, rot, path_kind, cached_view)) =
                    last_guard.iter().find(|(k, _, _, _, _, _, _)| k == &decoder_key)
                {
                    actual_render_path = *path_kind;
                    let user_scale = (layer_w / canvas_w).max(0.01);
                    let user_ox = (layer.x + layer_w * 0.5) - canvas_w * 0.5;
                    let user_oy = (layer.y + layer_h * 0.5) - canvas_h * 0.5;
                    let (disp_w, disp_h) = if *path_kind == RenderPathKind::MetalZeroCopy
                        && (*rot == 90 || *rot == 270)
                    {
                        (*ch as f32, *cw as f32)
                    } else {
                        (*cw as f32, *ch as f32)
                    };
                    let (fit_x, fit_y, fit_w, fit_h) = crate::decode::resolve_conform(
                        crate::decode::ConformMode::parse(&layer.fit_mode),
                        disp_w,
                        disp_h,
                        canvas_w,
                        canvas_h,
                        user_scale,
                        user_ox,
                        user_oy,
                    );
                    let transform = if *path_kind == RenderPathKind::MetalZeroCopy {
                        let (sx, sy, sw, sh, srot) =
                            crate::decode::apply_source_rotation_to_spec_geometry(
                                fit_x, fit_y, fit_w, fit_h, layer.rotation, *rot,
                            );
                        project_layer_transform_values(sx, sy, sw, sh, srot, canvas_w, canvas_h)
                    } else {
                        project_layer_transform_values(
                            fit_x, fit_y, fit_w, fit_h, layer.rotation, canvas_w, canvas_h,
                        )
                    };
                    layer_textures.push(DecodedLayerView {
                        layer_id: layer.layer_id.clone(),
                        view: cached_view.clone(),
                        opacity: layer.opacity,
                        z_index: layer.z_index,
                        transform: apply_layer_flip(transform, layer.flip_x, layer.flip_y),
                        crop: layer_crop,
                        blend_mode: layer_blend,
                        color_grade: layer_color_grade,
                        lut: layer_lut.clone(),
                    });
                    continue;
                }
            }

            let decode_started = std::time::Instant::now();
            let frame = decoder
                .decode_at_micros(target_micros)
                .inspect_err(|_| self.inner.telemetry.record_decode_failure())?;
            if let Some(open_us) = decoder_open_us {
                let first_decode_us = decode_started.elapsed().as_micros().min(u64::MAX as u128) as u64;
                crate::devlog::log_json(
                    "decode",
                    "info",
                    "decoder_open",
                    &format!(
                        "{{\"layer\":\"{}\",\"open_us\":{open_us},\"first_decode_us\":{first_decode_us},\"target_us\":{target_micros}}}",
                        layer.layer_id.replace('"', "")
                    ),
                );
            }
            let decoded_pts = decoder.last_pts_micros();

            match frame {
                DecodedVideoFrame::CpuRgba {
                    width,
                    height,
                    rgba,
                    ..
                } => {
                    if config.zero_copy_guard {
                        self.inner.telemetry.record_zero_copy_violation();
                    }
                    let tex = gpu.device.create_texture_with_data(
                        &gpu.queue,
                        &wgpu::TextureDescriptor {
                            label: Some("Engine Decoded CPU Layer"),
                            size: wgpu::Extent3d {
                                width,
                                height,
                                depth_or_array_layers: 1,
                            },
                            mip_level_count: 1,
                            sample_count: 1,
                            dimension: wgpu::TextureDimension::D2,
                            format: wgpu::TextureFormat::Rgba8UnormSrgb,
                            usage: wgpu::TextureUsages::TEXTURE_BINDING
                                | wgpu::TextureUsages::COPY_DST,
                            view_formats: &[],
                        },
                        wgpu::util::TextureDataOrder::LayerMajor,
                        &rgba,
                    );
                    let tex_view = tex.create_view(&wgpu::TextureViewDescriptor::default());
                    if is_still_image {
                        let mut img_guard = self.inner.image_texture_cache.lock();
                        if img_guard.len() >= 16 {
                            img_guard.remove(0);
                        }
                        img_guard.push((resolved_path.clone(), tex_view.clone()));
                    } else {
                        let mut last_guard = self.inner.last_video_layer_cache.lock();
                        last_guard.retain(|(k, _, _, _, _, _, _)| k != &decoder_key);
                        if last_guard.len() >= 8 {
                            last_guard.remove(0);
                        }
                        last_guard.push((
                            decoder_key.clone(),
                            decoded_pts,
                            width,
                            height,
                            decoder_rotation,
                            RenderPathKind::CpuUpload,
                            tex_view.clone(),
                        ));
                    }
                    // Decoded CPU RGBA pixels are already rotated upright inside
                    // PortableVideoDecoder::extract_frame (matching desktop's contract).
                    // Apply desktop's resolve_conform (fit/fill/smart/none/stretch) with
                    // user scale/offset derived from the layer rect.
                    let user_scale = (layer_w / canvas_w).max(0.01);
                    let user_ox = (layer.x + layer_w * 0.5) - canvas_w * 0.5;
                    let user_oy = (layer.y + layer_h * 0.5) - canvas_h * 0.5;
                    let (fit_x, fit_y, fit_w, fit_h) = crate::decode::resolve_conform(
                        crate::decode::ConformMode::parse(&layer.fit_mode),
                        width as f32,
                        height as f32,
                        canvas_w,
                        canvas_h,
                        user_scale,
                        user_ox,
                        user_oy,
                    );
                    let final_transform = project_layer_transform_values(
                        fit_x,
                        fit_y,
                        fit_w,
                        fit_h,
                        layer.rotation,
                        canvas_w,
                        canvas_h,
                    );
                    layer_textures.push(DecodedLayerView {
                        layer_id: layer.layer_id.clone(),
                        view: tex_view,
                        opacity: layer.opacity,
                        z_index: layer.z_index,
                        transform: apply_layer_flip(final_transform, layer.flip_x, layer.flip_y),
                        crop: layer_crop,
                        blend_mode: layer_blend,
                        color_grade: layer_color_grade,
                        lut: layer_lut.clone(),
                    });
                }
                #[cfg(any(target_os = "macos", target_os = "ios"))]
                DecodedVideoFrame::MetalShared { frame, .. } => {
                    use crate::compositor::{
                        create_nv12_bind_group_layout, create_nv12_render_pipeline,
                        create_nv12_sampler, metal_import::import_into_wgpu,
                    };
                    let width = frame.width;
                    let height = frame.height;
                    let imported = import_into_wgpu(&gpu.device, frame).map_err(|reason| {
                        self.inner.telemetry.record_zero_copy_violation();
                        EngineError::new(
                            EngineErrorCode::RenderFailed,
                            format!("Metal zero-copy import failed: {reason:?}"),
                        )
                    })?;
                    actual_render_path = RenderPathKind::MetalZeroCopy;
                    let bgl = create_nv12_bind_group_layout(&gpu.device);
                    let sampler = create_nv12_sampler(&gpu.device);
                    let pipeline = create_nv12_render_pipeline(
                        &gpu.device,
                        &bgl,
                        wgpu::TextureFormat::Rgba8UnormSrgb,
                    );
                    let rgba_tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
                        label: Some("Metal ZeroCopy Converted RGBA"),
                        size: wgpu::Extent3d {
                            width,
                            height,
                            depth_or_array_layers: 1,
                        },
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: wgpu::TextureFormat::Rgba8UnormSrgb,
                        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                            | wgpu::TextureUsages::TEXTURE_BINDING,
                        view_formats: &[],
                    });
                    let rgba_view = rgba_tex.create_view(&wgpu::TextureViewDescriptor::default());
                    let bind_group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
                        label: Some("Metal ZeroCopy NV12 BindGroup"),
                        layout: &bgl,
                        entries: &[
                            wgpu::BindGroupEntry {
                                binding: 0,
                                resource: wgpu::BindingResource::TextureView(&imported.y_view),
                            },
                            wgpu::BindGroupEntry {
                                binding: 1,
                                resource: wgpu::BindingResource::Sampler(&sampler),
                            },
                            wgpu::BindGroupEntry {
                                binding: 2,
                                resource: wgpu::BindingResource::TextureView(&imported.uv_view),
                            },
                            wgpu::BindGroupEntry {
                                binding: 3,
                                resource: wgpu::BindingResource::Sampler(&sampler),
                            },
                        ],
                    });
                    let mut encoder =
                        gpu.device
                            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                                label: Some("Metal ZeroCopy NV12 Convert Encoder"),
                            });
                    {
                        let mut rpass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("Metal ZeroCopy NV12 Convert Pass"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: &rgba_view,
                                resolve_target: None,
                                ops: wgpu::Operations {
                                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                                    store: wgpu::StoreOp::Store,
                                },
                            })],
                            depth_stencil_attachment: None,
                            timestamp_writes: None,
                            occlusion_query_set: None,
                        });
                        rpass.set_pipeline(&pipeline);
                        rpass.set_bind_group(0, &bind_group, &[]);
                        rpass.draw(0..6, 0..1);
                    }
                    gpu.queue.submit(std::iter::once(encoder.finish()));
                    {
                        let mut last_guard = self.inner.last_video_layer_cache.lock();
                        last_guard.retain(|(k, _, _, _, _, _, _)| k != &decoder_key);
                        if last_guard.len() >= 8 {
                            last_guard.remove(0);
                        }
                        last_guard.push((
                            decoder_key.clone(),
                            decoded_pts,
                            width,
                            height,
                            decoder_rotation,
                            RenderPathKind::MetalZeroCopy,
                            rgba_view.clone(),
                        ));
                    }
                    // Metal zero-copy frames remain in encoded pixel orientation; apply
                    // desktop's resolve_conform + apply_source_rotation_to_spec_geometry.
                    let (disp_w, disp_h) = if decoder_rotation == 90 || decoder_rotation == 270 {
                        (height as f32, width as f32)
                    } else {
                        (width as f32, height as f32)
                    };
                    let user_scale = (layer_w / canvas_w).max(0.01);
                    let user_ox = (layer.x + layer_w * 0.5) - canvas_w * 0.5;
                    let user_oy = (layer.y + layer_h * 0.5) - canvas_h * 0.5;
                    let (fit_x, fit_y, fit_w, fit_h) = crate::decode::resolve_conform(
                        crate::decode::ConformMode::parse(&layer.fit_mode),
                        disp_w,
                        disp_h,
                        canvas_w,
                        canvas_h,
                        user_scale,
                        user_ox,
                        user_oy,
                    );
                    let (spec_x, spec_y, spec_w, spec_h, spec_rot) =
                        crate::decode::apply_source_rotation_to_spec_geometry(
                            fit_x,
                            fit_y,
                            fit_w,
                            fit_h,
                            layer.rotation,
                            decoder_rotation,
                        );
                    let metal_transform = project_layer_transform_values(
                        spec_x, spec_y, spec_w, spec_h, spec_rot, canvas_w, canvas_h,
                    );
                    layer_textures.push(DecodedLayerView {
                        layer_id: layer.layer_id.clone(),
                        view: rgba_view,
                        opacity: layer.opacity,
                        z_index: layer.z_index,
                        transform: apply_layer_flip(metal_transform, layer.flip_x, layer.flip_y),
                        crop: layer_crop,
                        blend_mode: layer_blend,
                        color_grade: layer_color_grade,
                        lut: layer_lut.clone(),
                    });
                }
            }
        }

        Ok((layer_textures, actual_render_path))
    }

    pub fn spawn_background(&self, future: clypra_engine_api::BoxFuture) {
        if let Some(exec) = &self.inner.services.executor {
            exec.spawn(future);
        } else if let Some(exec) = &self.inner.default_executor {
            exec.spawn(future);
        }
    }

    pub fn destroy(&self) -> Result<(), EngineError> {
        let transition = {
            let mut state = self.inner.state.lock();
            if state.lifecycle == EngineLifecycleState::Destroyed {
                return Ok(());
            }
            let prev = state.lifecycle;
            transition_lifecycle(&mut state.lifecycle, EngineLifecycleState::Destroyed)?;
            state.scheduler.clear();
            state.session = None;
            state.presenter = None;
            state.surface = None;
            state.surface_handle = None;
            state.composer = None;
            (prev, state.lifecycle)
        };
        self.emit_lifecycle(transition);
        Ok(())
    }

    fn emit_lifecycle(&self, (previous, current): (EngineLifecycleState, EngineLifecycleState)) {
        if previous != current {
            self.inner
                .services
                .event_sink
                .emit(EngineEvent::LifecycleChanged { previous, current });
        }
    }
}

/// Naga's recursive WGSL validator can exceed the small stack used by GCD
/// dispatch queues on iOS when validating the full compositor shader. Build
/// shader-backed compositor pipelines on a dedicated Rust thread with a normal
/// native stack instead of risking a process-level stack-guard SIGBUS.
fn create_compositor_with_expanded_stack(
    gpu: Arc<GpuContext>,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> Result<MultiTrackCompositor, EngineError> {
    std::thread::Builder::new()
        .name("clypra-compositor-init".to_string())
        .stack_size(8 * 1024 * 1024)
        .spawn(move || {
            MultiTrackCompositor::new_with_target_format(
                &gpu.device,
                &gpu.queue,
                width,
                height,
                format,
            )
        })
        .map_err(|err| {
            EngineError::new(
                EngineErrorCode::GpuInitFailed,
                format!("Failed to start compositor initialization thread: {err}"),
            )
        })?
        .join()
        .map_err(|_| {
            EngineError::new(
                EngineErrorCode::GpuInitFailed,
                "Compositor initialization thread panicked while validating shaders",
            )
        })
}

fn ensure_gpu_locked(state: &mut EngineState) -> Result<Arc<GpuContext>, EngineError> {
    if let Some(existing) = &state.gpu {
        return Ok(Arc::clone(existing));
    }
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| {
            EngineError::new(
                EngineErrorCode::GpuInitFailed,
                format!("Failed to create GPU init runtime: {e}"),
            )
        })?;
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
    let created = Arc::new(rt.block_on(GpuContext::select_best_gpu(&instance, &state.config))?);
    state.gpu = Some(Arc::clone(&created));
    Ok(created)
}

fn ensure_not_destroyed(lifecycle: EngineLifecycleState) -> Result<(), EngineError> {
    if lifecycle == EngineLifecycleState::Destroyed {
        return Err(EngineError::non_recoverable(
            EngineErrorCode::Destroyed,
            "Engine instance has been destroyed",
        ));
    }
    Ok(())
}

fn transition_lifecycle(
    current: &mut EngineLifecycleState,
    next: EngineLifecycleState,
) -> Result<(), EngineError> {
    if !current.can_transition_to(next) {
        return Err(EngineError::new(
            EngineErrorCode::InvalidState,
            format!("Invalid lifecycle transition from {current:?} to {next:?}"),
        ));
    }
    *current = next;
    Ok(())
}

#[cfg(any(feature = "ffmpeg", test))]
fn parse_blend_mode(mode: &str) -> BlendMode {
    match mode.trim().to_ascii_lowercase().as_str() {
        "multiply" => BlendMode::Multiply,
        "screen" => BlendMode::Screen,
        "overlay" => BlendMode::Overlay,
        "additive" | "add" | "lighter" => BlendMode::Additive,
        "difference" => BlendMode::Difference,
        "darken" => BlendMode::Darken,
        "lighten" => BlendMode::Lighten,
        "colordodge" | "color-dodge" | "color_dodge" => BlendMode::ColorDodge,
        "colorburn" | "color-burn" | "color_burn" => BlendMode::ColorBurn,
        "hardlight" | "hard-light" | "hard_light" => BlendMode::HardLight,
        "softlight" | "soft-light" | "soft_light" => BlendMode::SoftLight,
        "exclusion" => BlendMode::Exclusion,
        _ => BlendMode::Normal,
    }
}

/// Ported from desktop `color_grade_from_snapshot`
/// (`src-tauri/src/commands/native_preview/mod.rs:617–652`).
#[cfg(any(feature = "ffmpeg", test))]
fn color_grade_from_snapshot(
    snapshot: Option<&clypra_engine_api::ColorGradeSnapshot>,
) -> ColorGradeUniforms {
    let mut out = ColorGradeUniforms::default();
    if let Some(g) = snapshot {
        out.exposure = g.exposure;
        out.contrast = g.contrast;
        out.saturation = g.saturation;
        out.temperature = g.temperature;
        out.tint = g.tint;
        out.brightness = g.brightness;
        out.sepia = g.sepia;
        out.grayscale = g.grayscale;
        out.hue_rotate = g.hue_rotate;
        out.vignette = g.vignette;
        out.grain_intensity = g.grain_intensity;
        out.grain_size = if g.grain_size > 0.0 {
            g.grain_size.clamp(0.1, 10.0)
        } else if g.grain_intensity > 0.0 {
            1.5
        } else {
            1.0
        };
        out.blur_strength = g.blur_strength;
        out.lut_intensity = g.lut_intensity.clamp(0.0, 1.0);
        out.blur_radius = g.blur_radius;
        out.pixelate_size = g.pixelate_size.max(0.0);
        out.rgb_split_x = g.rgb_split_x.max(0.0);
        out.rgb_split_y = g.rgb_split_y.max(0.0);
        if g.chromatic_amount > 0.0 {
            out.chromatic_params = [
                g.chromatic_amount.max(0.0),
                g.chromatic_angle_degrees,
                g.chromatic_edge_feather.clamp(0.0, 1.0),
                1.0,
            ];
        }
        if g.glitch_intensity > 0.0 && g.glitch_slice_count > 0.0 {
            out.glitch_params = [
                g.glitch_intensity.max(0.0),
                g.glitch_time.max(0.0),
                g.glitch_slice_count.max(1.0),
                g.glitch_color_shift.clamp(0.0, 2.0),
            ];
        }
        if g.glow_strength > 0.0 {
            out.glow_color_strength = [1.0, 0.96, 0.88, g.glow_strength];
            out.glow_params = [8.0, 0.0, 0.0, 0.0];
        }
    }
    out
}

#[cfg(any(feature = "ffmpeg", test))]
fn transition_uniforms_from_snapshot(
    t: &clypra_engine_api::TransitionSnapshot,
    aspect_ratio: f32,
) -> crate::compositor::TransitionUniforms {
    let resolved = clypra_transitions_core::resolve_transition(&t.transition_type);
    let fade_color = t.fade_color.unwrap_or(resolved.default_fade_color);
    crate::compositor::TransitionUniforms {
        progress: t.progress.clamp(0.0, 1.0),
        transition_type: resolved.transition_type,
        feather: t.feather.clamp(0.0, 1.0),
        angle_rad: resolved.angle_rad,
        blur_strength: clypra_transitions_core::resolve_blur_strength(
            resolved.transition_type,
            t.intensity,
        ),
        _pad0: aspect_ratio.max(0.01),
        _pad1: 0.0,
        _pad2: 0.0,
        fade_color,
    }
}

#[cfg(any(feature = "ffmpeg", test))]
fn apply_layer_flip(mut transform: LayerTransform, flip_x: bool, flip_y: bool) -> LayerTransform {
    if flip_x {
        transform.scale_x = -transform.scale_x;
    }
    if flip_y {
        transform.scale_y = -transform.scale_y;
    }
    transform
}

/// Port of desktop `project_layer_transform_values`
/// (`src-tauri/src/commands/native_preview/mod.rs`).
#[cfg(any(feature = "ffmpeg", test))]
fn project_layer_transform_values(
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    rotation: f32,
    canvas_width: f32,
    canvas_height: f32,
) -> LayerTransform {
    let vis_w = canvas_width.max(1.0);
    let vis_h = canvas_height.max(1.0);
    let center_x = x + width * 0.5;
    let center_y = y + height * 0.5;

    LayerTransform {
        translate_x: (center_x / vis_w) * 2.0 - 1.0,
        translate_y: 1.0 - (center_y / vis_h) * 2.0,
        scale_x: width / vis_w,
        scale_y: height / vis_h,
        rotation_rad: -rotation.to_radians(),
        canvas_aspect_ratio: vis_w / vis_h,
    }
}

#[cfg(test)]
mod transform_tests {
    use super::*;

    #[test]
    fn metal_rotated_portrait_in_landscape_canvas_projects_upright_without_stretch() {
        let canvas_w = 1920.0;
        let canvas_h = 1080.0;
        let dec_rot = 90u32;
        let (fit_x, fit_y, fit_w, fit_h) =
            crate::decode::compute_aspect_fit_rect(1080.0, 1920.0, 0.0, 0.0, canvas_w, canvas_h);
        let (raw_w, raw_h) = (fit_h, fit_w);
        let mat = project_layer_transform_values(
            fit_x + (fit_w - raw_w) * 0.5,
            fit_y + (fit_h - raw_h) * 0.5,
            raw_w,
            raw_h,
            dec_rot as f32,
            canvas_w,
            canvas_h,
        )
        .to_matrix();

        // Transform local X axis (1, 0) and local Y axis (0, 1) into canvas pixels (Y down)
        let x_dx = mat[0][0] * (canvas_w * 0.5);
        let x_dy = -mat[0][1] * (canvas_h * 0.5);
        let y_dx = mat[1][0] * (canvas_w * 0.5);
        let y_dy = -mat[1][1] * (canvas_h * 0.5);

        // 90° CW in NDC (+Y is up = top of frame):
        // +X (right edge) points down (+Y canvas), +Y (top edge) points right (+X canvas).
        assert!(x_dx.abs() < 0.01 && (x_dy - 540.0).abs() < 0.01, "x=({x_dx},{x_dy})");
        assert!((y_dx - 303.75).abs() < 0.01 && y_dy.abs() < 0.01, "y=({y_dx},{y_dy})");
    }

    #[test]
    fn metal_rotated_portrait_in_portrait_canvas_fills_full_frame() {
        let canvas_w = 1080.0;
        let canvas_h = 1920.0;
        let dec_rot = 90u32;
        let (fit_x, fit_y, fit_w, fit_h) =
            crate::decode::compute_aspect_fit_rect(1080.0, 1920.0, 0.0, 0.0, canvas_w, canvas_h);
        let (raw_w, raw_h) = (fit_h, fit_w);
        let mat = project_layer_transform_values(
            fit_x + (fit_w - raw_w) * 0.5,
            fit_y + (fit_h - raw_h) * 0.5,
            raw_w,
            raw_h,
            dec_rot as f32,
            canvas_w,
            canvas_h,
        )
        .to_matrix();

        let x_dx = mat[0][0] * (canvas_w * 0.5);
        let x_dy = -mat[0][1] * (canvas_h * 0.5);
        let y_dx = mat[1][0] * (canvas_w * 0.5);
        let y_dy = -mat[1][1] * (canvas_h * 0.5);

        assert!(x_dx.abs() < 0.01 && (x_dy - 960.0).abs() < 0.01, "x=({x_dx},{x_dy})");
        assert!((y_dx - 540.0).abs() < 0.01 && y_dy.abs() < 0.01, "y=({y_dx},{y_dy})");
    }

    #[test]
    fn end_to_end_canvas_conform_matrix_across_all_mobile_aspects() {
        let canvases = [
            ("9:16", 1080.0f32, 1920.0f32),
            ("16:9", 1920.0f32, 1080.0f32),
            ("1:1", 1080.0f32, 1080.0f32),
            ("21:9", 2520.0f32, 1080.0f32),
        ];
        let sources = [
            ("portrait", 1080.0f32, 1920.0f32),
            ("landscape", 1920.0f32, 1080.0f32),
            ("square", 1080.0f32, 1080.0f32),
            ("cinema", 2520.0f32, 1080.0f32),
        ];

        for (c_name, cw, ch) in canvases {
            for (s_name, sw, sh) in sources {
                let (fx, fy, fw, fh) =
                    crate::decode::compute_aspect_fit_rect(sw, sh, 0.0, 0.0, cw, ch);
                // 1. Fitted box stays strictly inside canvas bounds
                assert!(fx >= -0.01 && fy >= -0.01, "{s_name}->{c_name} origin ({fx},{fy})");
                assert!(fx + fw <= cw + 0.01 && fy + fh <= ch + 0.01, "{s_name}->{c_name} end");
                // 2. Exact aspect ratio preservation (zero stretch)
                let src_ar = sw / sh;
                let fit_ar = fw / fh;
                assert!((src_ar - fit_ar).abs() < 0.002, "{s_name}->{c_name} ar {src_ar} != {fit_ar}");
                // 3. Touches at least one canvas edge (maximally refitted)
                let touches_w = (fw - cw).abs() < 0.1;
                let touches_h = (fh - ch).abs() < 0.1;
                assert!(touches_w || touches_h, "{s_name}->{c_name} not maximally fitted");
                // 4. Matrix centers exactly at NDC (0,0)
                let t = project_layer_transform_values(fx, fy, fw, fh, 0.0, cw, ch);
                assert!(t.translate_x.abs() < 0.001 && t.translate_y.abs() < 0.001);
            }
        }
    }

    #[test]
    fn user_rotation_45_deg_preserves_screen_angle_on_non_square_canvases() {
        for (cw, ch) in [(1920.0f32, 1080.0f32), (1080.0f32, 1920.0f32), (2520.0f32, 1080.0f32)] {
            let mat = project_layer_transform_values(400.0, 300.0, 400.0, 120.0, -45.0, cw, ch)
                .to_matrix();
            let dx = mat[0][0] * cw;
            let dy = -mat[0][1] * ch;
            let angle = dy.atan2(dx).to_degrees();
            assert!((angle - (-45.0)).abs() < 0.01, "{cw}x{ch}: expected -45°, got {angle}°");
        }
    }

    #[test]
    fn live_editing_blend_and_color_grade_map_faithfully() {
        assert_eq!(parse_blend_mode("Multiply"), BlendMode::Multiply);
        assert_eq!(parse_blend_mode("screen"), BlendMode::Screen);
        assert_eq!(parse_blend_mode("Overlay"), BlendMode::Overlay);
        assert_eq!(parse_blend_mode("color-dodge"), BlendMode::ColorDodge);
        assert_eq!(parse_blend_mode("unknown"), BlendMode::Normal);

        let snap = clypra_engine_api::ColorGradeSnapshot {
            exposure: 0.5,
            contrast: 1.25,
            saturation: 0.8,
            temperature: -0.1,
            tint: 0.0,
            brightness: 0.0,
            sepia: 0.2,
            grayscale: 0.0,
            hue_rotate: 0.0,
            vignette: 0.35,
            grain_intensity: 0.22,
            grain_size: 1.2,
            blur_strength: 1.0,
            blur_radius: 10.0,
            glow_strength: 0.55,
            pixelate_size: 16.0,
            rgb_split_x: 14.0,
            rgb_split_y: 8.0,
            chromatic_amount: 12.0,
            chromatic_angle_degrees: 0.0,
            chromatic_edge_feather: 0.75,
            glitch_intensity: 28.0,
            glitch_time: 1.25,
            glitch_slice_count: 18.0,
            glitch_color_shift: 0.4,
            lut_path: Some("builtin:teal-orange".to_string()),
            lut_intensity: 0.72,
        };
        let u = color_grade_from_snapshot(Some(&snap));
        assert!((u.exposure - 0.5).abs() < 1e-6);
        assert!((u.contrast - 1.25).abs() < 1e-6);
        assert!((u.saturation - 0.8).abs() < 1e-6);
        assert!((u.vignette - 0.35).abs() < 1e-6);
        assert!((u.grain_intensity - 0.22).abs() < 1e-6);
        assert!((u.grain_size - 1.2).abs() < 1e-6);
        assert!((u.lut_intensity - 0.72).abs() < 1e-6);
        assert!((u.blur_radius - 10.0).abs() < 1e-6);
        assert!((u.glow_color_strength[3] - 0.55).abs() < 1e-6);
        assert!((u.pixelate_size - 16.0).abs() < 1e-6);
        assert!((u.rgb_split_x - 14.0).abs() < 1e-6);
        assert!((u.rgb_split_y - 8.0).abs() < 1e-6);
        assert!((u.chromatic_params[0] - 12.0).abs() < 1e-6);
        assert!((u.chromatic_params[2] - 0.75).abs() < 1e-6);
        assert!((u.chromatic_params[3] - 1.0).abs() < 1e-6);
        assert!((u.glitch_params[0] - 28.0).abs() < 1e-6);
        assert!((u.glitch_params[1] - 1.25).abs() < 1e-6);
        assert!((u.glitch_params[2] - 18.0).abs() < 1e-6);
        assert!((u.glitch_params[3] - 0.4).abs() < 1e-6);

        let tr = clypra_engine_api::TransitionSnapshot {
            outgoing_layer: "a".to_string(),
            incoming_layer: "b".to_string(),
            transition_type: "tr-cross-dissolve".to_string(),
            progress: 0.42,
            feather: 0.08,
            intensity: 1.0,
            fade_color: None,
        };
        let tu = transition_uniforms_from_snapshot(&tr, 9.0 / 16.0);
        assert_eq!(tu.transition_type, 0);
        assert!((tu.progress - 0.42).abs() < 1e-6);
        assert!((tu._pad0 - 9.0 / 16.0).abs() < 1e-6);
        let wipe = clypra_engine_api::TransitionSnapshot {
            transition_type: "directional-wipe".to_string(),
            ..tr.clone()
        };
        assert_eq!(transition_uniforms_from_snapshot(&wipe, 1.0).transition_type, 1);
    }

    #[test]
    fn flip_x_and_flip_y_mirror_around_center_without_moving_translation() {
        let base = project_layer_transform_values(200.0, 100.0, 400.0, 300.0, 0.0, 1080.0, 1920.0);
        let fx = apply_layer_flip(base, true, false);
        assert_eq!(fx.scale_x, -base.scale_x);
        assert_eq!(fx.scale_y, base.scale_y);
        assert_eq!(fx.translate_x, base.translate_x);
        assert_eq!(fx.translate_y, base.translate_y);

        let fy = apply_layer_flip(base, false, true);
        assert_eq!(fy.scale_x, base.scale_x);
        assert_eq!(fy.scale_y, -base.scale_y);
        assert_eq!(fy.translate_x, base.translate_x);
        assert_eq!(fy.translate_y, base.translate_y);

        let both = apply_layer_flip(base, true, true);
        assert_eq!(both.scale_x, -base.scale_x);
        assert_eq!(both.scale_y, -base.scale_y);
        assert_eq!(both.translate_x, base.translate_x);
        assert_eq!(both.translate_y, base.translate_y);
    }
}

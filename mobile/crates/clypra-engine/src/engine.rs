use crate::runtime::EngineExecutor;
use crate::scheduler::{DemandKind, LookaheadScheduler};
use crate::session::RenderSession;
use crate::telemetry::TelemetryCollector;
use clypra_engine_api::{
    DecodePathDecision, EngineApiVersion, EngineCommand, EngineConfig, EngineError,
    EngineErrorCode, EngineEvent, EngineLifecycleState, EngineTelemetrySnapshot, Executor,
    FramePresentedEvent, FrameRequest, MediaTime, NativePlaybackFrameDemand,
    PlatformServices, PlaybackMode, PlaybackStateSnapshot, QualityTier, RawSurfaceHandle,
    RenderPathKind, SessionId, SurfaceHost, TimelineFrame,
};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

struct EngineState {
    lifecycle: EngineLifecycleState,
    config: EngineConfig,
    surface: Option<Arc<dyn SurfaceHost>>,
    surface_handle: Option<RawSurfaceHandle>,
    session: Option<RenderSession>,
    scheduler: LookaheadScheduler,
    active_render_path: Option<RenderPathKind>,
}

struct EngineInner {
    state: Mutex<EngineState>,
    services: PlatformServices,
    default_executor: Option<Arc<dyn Executor>>,
    telemetry: Arc<TelemetryCollector>,
    next_session_id: AtomicU64,
}

/// Primary instance-based engine handle (ADR-0005).
/// Owns all playback state, scheduler state, caches, and telemetry without any globals.
#[derive(Clone)]
pub struct Engine {
    inner: Arc<EngineInner>,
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
                    session: None,
                    scheduler,
                    active_render_path: None,
                }),
                services,
                default_executor,
                telemetry,
                next_session_id: AtomicU64::new(1),
            }),
        })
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
            if prev == EngineLifecycleState::SurfaceLost {
                self.inner.telemetry.record_dirty_recovery();
            }
            (prev, state.lifecycle)
        };
        self.emit_lifecycle(transition);
        Ok(())
    }

    pub fn surface_lost(&self) -> Result<(), EngineError> {
        let transition = {
            let mut state = self.inner.state.lock();
            ensure_not_destroyed(state.lifecycle)?;
            let prev = state.lifecycle;
            transition_lifecycle(&mut state.lifecycle, EngineLifecycleState::SurfaceLost)?;
            state.surface_handle = None;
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

            let chosen = select_default_render_path(&state.config, state.surface_handle);
            state.active_render_path = Some(chosen);
            let decision = DecodePathDecision {
                chosen,
                rejections: Vec::new(),
                hardware_zero_copy: matches!(
                    chosen,
                    RenderPathKind::MetalZeroCopy | RenderPathKind::DxgiZeroCopy
                ),
            };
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
            state.surface = None;
            state.surface_handle = None;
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

fn select_default_render_path(
    config: &EngineConfig,
    surface: Option<RawSurfaceHandle>,
) -> RenderPathKind {
    match surface {
        Some(RawSurfaceHandle::MetalLayer { .. } | RawSurfaceHandle::AppKitView { .. })
            if !config.disable_metal_zero_copy =>
        {
            RenderPathKind::MetalZeroCopy
        }
        Some(RawSurfaceHandle::Win32Hwnd { .. }) if !config.disable_dxgi_zero_copy => {
            RenderPathKind::DxgiZeroCopy
        }
        Some(RawSurfaceHandle::AndroidNativeWindow { .. }) => RenderPathKind::VulkanSoftware,
        _ => RenderPathKind::CpuUpload,
    }
}

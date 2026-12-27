use crate::telemetry::TelemetryCollector;
use clypra_engine_api::{FrameRequest, NativePlaybackFrameDemand};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq)]
pub enum DemandKind {
    Urgent(NativePlaybackFrameDemand),
    Lookahead {
        request_id: String,
        frame_index: u64,
        generation: u64,
    },
}

/// Generation-fenced scheduler separating urgent interactive demands (seek/scrub/present)
/// from speculative lookahead work so background prefetch never starves visible frames.
pub struct LookaheadScheduler {
    latest_generation: Arc<AtomicU64>,
    urgent_slot: Option<NativePlaybackFrameDemand>,
    lookahead_queue: VecDeque<(u64, String, u64)>,
    max_lookahead_frames: usize,
    telemetry: Arc<TelemetryCollector>,
}

impl LookaheadScheduler {
    pub fn new(max_lookahead_frames: u8, telemetry: Arc<TelemetryCollector>) -> Self {
        Self {
            latest_generation: Arc::new(AtomicU64::new(0)),
            urgent_slot: None,
            lookahead_queue: VecDeque::with_capacity(max_lookahead_frames as usize),
            max_lookahead_frames: max_lookahead_frames.max(1) as usize,
            telemetry,
        }
    }

    pub fn generation_handle(&self) -> Arc<AtomicU64> {
        Arc::clone(&self.latest_generation)
    }

    pub fn current_generation(&self) -> u64 {
        self.latest_generation.load(Ordering::Acquire)
    }

    pub fn observe_generation(&mut self, generation: u64) {
        let current = self.latest_generation.load(Ordering::Acquire);
        if generation > current {
            self.latest_generation.store(generation, Ordering::Release);
            let preempted = self.lookahead_queue.len();
            if preempted > 0 {
                self.lookahead_queue.clear();
                for _ in 0..preempted {
                    self.telemetry.record_lookahead_preempted();
                }
            }
        }
    }

    pub fn is_generation_current(&self, generation: u64) -> bool {
        generation >= self.current_generation()
    }

    /// Submit a latest-wins urgent demand (coalescing superseded pending demands).
    pub fn submit_urgent(&mut self, demand: NativePlaybackFrameDemand) {
        let generation = demand.generation.unwrap_or_else(|| self.current_generation());
        self.observe_generation(generation);
        if !self.is_generation_current(generation) {
            self.telemetry.record_stale_lookahead_discarded();
            return;
        }
        self.urgent_slot = Some(demand);
    }

    /// Queue lookahead frames behind any urgent demand, bounded by `max_lookahead_frames`.
    pub fn schedule_lookahead(&mut self, scene: &FrameRequest, generation: u64) -> usize {
        if !self.is_generation_current(generation) {
            self.telemetry.record_stale_lookahead_discarded();
            return 0;
        }
        let start = scene.frame_time.frame_index.saturating_add(1);
        let mut added = 0usize;
        for offset in 0..self.max_lookahead_frames {
            if self.lookahead_queue.len() >= self.max_lookahead_frames {
                break;
            }
            let frame_index = start + offset as u64;
            let key = format!("{}:{frame_index}:{generation}", scene.project.project_revision);
            if !self.lookahead_queue.iter().any(|(f, _, _)| *f == frame_index) {
                self.lookahead_queue.push_back((frame_index, key, generation));
                added += 1;
            }
        }
        added
    }

    /// Urgent interactive work always drains before speculative lookahead frames.
    pub fn pop_next(&mut self) -> Option<DemandKind> {
        if let Some(urgent) = self.urgent_slot.take() {
            return Some(DemandKind::Urgent(urgent));
        }
        while let Some((frame_index, request_id, generation)) = self.lookahead_queue.pop_front() {
            if !self.is_generation_current(generation) {
                self.telemetry.record_stale_lookahead_discarded();
                continue;
            }
            return Some(DemandKind::Lookahead {
                request_id,
                frame_index,
                generation,
            });
        }
        None
    }

    pub fn clear(&mut self) {
        self.urgent_slot = None;
        self.lookahead_queue.clear();
    }

    pub fn pending_lookahead_len(&self) -> usize {
        self.lookahead_queue.len()
    }
}

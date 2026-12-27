use clypra_engine_api::EngineTelemetrySnapshot;
use std::sync::atomic::{AtomicU64, Ordering};

/// Instance-scoped telemetry collector (zero global statics).
#[derive(Debug, Default)]
pub struct TelemetryCollector {
    presented_frames: AtomicU64,
    dropped_frames: AtomicU64,
    decode_attempts: AtomicU64,
    decode_failures: AtomicU64,
    zero_copy_violations: AtomicU64,
    stale_lookahead_discarded: AtomicU64,
    lookahead_preempted: AtomicU64,
    dirty_recoveries: AtomicU64,
}

impl TelemetryCollector {
    pub fn record_frame_presented(&self) {
        self.presented_frames.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_frame_dropped(&self) {
        self.dropped_frames.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_decode_attempt(&self) {
        self.decode_attempts.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_decode_failure(&self) {
        self.decode_failures.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_zero_copy_violation(&self) {
        self.zero_copy_violations.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_stale_lookahead_discarded(&self) {
        self.stale_lookahead_discarded.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_lookahead_preempted(&self) {
        self.lookahead_preempted.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_dirty_recovery(&self) {
        self.dirty_recoveries.fetch_add(1, Ordering::Relaxed);
    }

    pub fn snapshot(&self) -> EngineTelemetrySnapshot {
        EngineTelemetrySnapshot {
            presented_frames: self.presented_frames.load(Ordering::Relaxed),
            dropped_frames: self.dropped_frames.load(Ordering::Relaxed),
            decode_attempts: self.decode_attempts.load(Ordering::Relaxed),
            decode_failures: self.decode_failures.load(Ordering::Relaxed),
            zero_copy_violations: self.zero_copy_violations.load(Ordering::Relaxed),
            stale_lookahead_discarded: self.stale_lookahead_discarded.load(Ordering::Relaxed),
            lookahead_preempted: self.lookahead_preempted.load(Ordering::Relaxed),
            dirty_recoveries: self.dirty_recoveries.load(Ordering::Relaxed),
        }
    }
}

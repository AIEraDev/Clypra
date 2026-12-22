use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NativePreviewLifecycleState {
    Open,
    Closing,
}

/// Owns cancellation for native preview operations that may outlive the UI
/// request which started them.
pub struct NativePreviewLifecycle {
    current: Mutex<CancellationToken>,
    shutting_down: AtomicBool,
}

impl NativePreviewLifecycle {
    pub fn new() -> Self {
        Self {
            current: Mutex::new(CancellationToken::new()),
            shutting_down: AtomicBool::new(false),
        }
    }

    pub fn begin_operation(&self) -> Result<CancellationToken, &'static str> {
        if self.shutting_down.load(Ordering::Acquire) {
            return Err("Native preview is shutting down");
        }
        let current = self
            .current
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if self.shutting_down.load(Ordering::Acquire) {
            return Err("Native preview is shutting down");
        }
        Ok(current.child_token())
    }

    pub fn begin_shutdown(&self) {
        self.shutting_down.store(true, Ordering::Release);
        crate::engine::ENGINE_TELEMETRY.mark_session_closing();
        let current = self
            .current
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        current.cancel();
    }

    pub fn state(&self) -> NativePreviewLifecycleState {
        if self.is_shutting_down() {
            NativePreviewLifecycleState::Closing
        } else {
            NativePreviewLifecycleState::Open
        }
    }

    pub fn rearm(&self) {
        let mut current = self
            .current
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *current = CancellationToken::new();
        self.shutting_down.store(false, Ordering::Release);
        crate::engine::ENGINE_TELEMETRY.begin_session();
    }

    pub fn is_shutting_down(&self) -> bool {
        self.shutting_down.load(Ordering::Acquire)
    }
}

impl Default for NativePreviewLifecycle {
    fn default() -> Self {
        Self::new()
    }
}

pub type SharedNativePreviewLifecycle = Arc<NativePreviewLifecycle>;

#[cfg(test)]
mod tests {
    use super::NativePreviewLifecycle;

    #[tokio::test]
    async fn shutdown_cancels_operations_and_rearm_allows_new_session() {
        let lifecycle = NativePreviewLifecycle::new();
        let token = lifecycle.begin_operation().expect("operation should start");

        lifecycle.begin_shutdown();
        assert!(lifecycle.is_shutting_down());
        assert!(token.is_cancelled());
        assert!(lifecycle.begin_operation().is_err());

        lifecycle.rearm();
        let next = lifecycle
            .begin_operation()
            .expect("next session should start");
        assert!(!lifecycle.is_shutting_down());
        assert!(!next.is_cancelled());
        assert_eq!(lifecycle.state(), super::NativePreviewLifecycleState::Open);
    }
}

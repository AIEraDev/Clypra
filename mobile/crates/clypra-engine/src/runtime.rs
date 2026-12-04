use clypra_engine_api::{BoxFuture, EngineError, EngineErrorCode, Executor};
use tokio::runtime::{Builder, Runtime};

/// Engine-owned async runtime adapter so callers never have to supply a Tokio runtime
/// (safe to invoke from plain OS threads or FFI callbacks).
pub struct EngineExecutor {
    runtime: Runtime,
}

impl EngineExecutor {
    pub fn new(worker_threads: usize) -> Result<Self, EngineError> {
        let threads = worker_threads.max(1);
        let runtime = Builder::new_multi_thread()
            .worker_threads(threads)
            .thread_name("clypra-engine-worker")
            .enable_all()
            .build()
            .map_err(|err| {
                EngineError::non_recoverable(
                    EngineErrorCode::InternalPanic,
                    format!("Failed to initialize engine executor: {err}"),
                )
            })?;
        Ok(Self { runtime })
    }
}

impl Executor for EngineExecutor {
    fn spawn(&self, future: BoxFuture) {
        let _handle = self.runtime.spawn(future);
    }
}

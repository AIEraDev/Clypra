use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Stable numeric error codes preserved across FFI and host IPC boundaries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u32)]
pub enum EngineErrorCode {
    InvalidContract = 1001,
    InvalidState = 1002,
    SurfaceUnavailable = 1003,
    SurfaceLost = 1004,
    MediaOpenFailed = 2001,
    DecodeFailed = 2002,
    GpuInitFailed = 3001,
    RenderFailed = 3002,
    Destroyed = 4001,
    InternalPanic = 9000,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Error)]
#[serde(rename_all = "camelCase")]
#[error("[{code:?}] {message}")]
pub struct EngineError {
    pub code: EngineErrorCode,
    pub message: String,
    pub recoverable: bool,
}

impl EngineError {
    pub fn new(code: EngineErrorCode, message: impl Into<String>) -> Self {
        let recoverable = !matches!(
            code,
            EngineErrorCode::Destroyed | EngineErrorCode::InternalPanic
        );
        Self {
            code,
            message: redact_paths(&message.into()),
            recoverable,
        }
    }

    pub fn non_recoverable(code: EngineErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: redact_paths(&message.into()),
            recoverable: false,
        }
    }
}

/// Scrubs user-identifying filesystem prefixes before errors or telemetry leave
/// the engine boundary (Architecture Invariant 14).
pub fn redact_paths(text: &str) -> String {
    let mut out = text.to_string();
    for prefix in ["/Users/", "/home/", "/var/mobile/", "C:\\Users\\"] {
        let mut cursor = 0;
        while let Some(rel_idx) = out[cursor..].find(prefix) {
            let after_prefix = cursor + rel_idx + prefix.len();
            let user_end = out[after_prefix..]
                .find(['/', '\\', ' ', '"', '\''])
                .map(|off| after_prefix + off)
                .unwrap_or(out.len());
            out.replace_range(after_prefix..user_end, "<redacted>");
            cursor = after_prefix + "<redacted>".len();
        }
    }
    out
}

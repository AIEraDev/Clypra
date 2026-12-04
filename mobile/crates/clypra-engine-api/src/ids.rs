use serde::{Deserialize, Serialize};
use std::fmt;

/// Engine contract semantic version checked at FFI/host handshake.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineApiVersion {
    pub major: u16,
    pub minor: u16,
}

impl EngineApiVersion {
    pub const CURRENT: Self = Self { major: 1, minor: 0 };
}

/// Opaque render destination identifier (instance-scoped, no global atomic counter).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct RenderTargetId(pub u64);

impl RenderTargetId {
    pub const PROGRAM: Self = Self(0);
    pub const SOURCE: Self = Self(1);
    pub const EXTERNAL: Self = Self(2);

    pub const fn from_raw(raw: u64) -> Self {
        Self(raw)
    }

    pub const fn raw(self) -> u64 {
        self.0
    }
}

impl Default for RenderTargetId {
    fn default() -> Self {
        Self::PROGRAM
    }
}

impl fmt::Display for RenderTargetId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *self {
            Self::PROGRAM => write!(f, "Program"),
            Self::SOURCE => write!(f, "Source"),
            Self::EXTERNAL => write!(f, "External"),
            Self(n) => write!(f, "Target({n})"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RenderTargetKind {
    ProgramMonitor,
    SourceMonitor,
    ExternalMonitor,
    Scope,
    Offscreen,
}

/// Opaque playback session identifier owned by an `Engine` instance.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct SessionId(pub u64);

/// Monotonic target/cancellation generation fence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Generation(pub u64);

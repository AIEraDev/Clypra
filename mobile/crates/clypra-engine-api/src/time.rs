use crate::errors::{EngineError, EngineErrorCode};
use serde::{Deserialize, Serialize};
use std::ops::{Add, Sub};

pub const DEFAULT_TIME_SCALE: u32 = 1_000_000;

/// Canonical timeline frame coordinate (project edit FPS domain).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct TimelineFrame(pub u64);

/// Source media frame coordinate (source clip FPS domain).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct MediaFrame(pub u64);

/// Presentation timestamp in microseconds (`1e-6` seconds).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Pts(pub i64);

impl Pts {
    pub const ZERO: Self = Self(0);

    #[inline]
    pub const fn from_micros(micros: i64) -> Self {
        Self(micros)
    }

    #[inline]
    pub const fn as_micros(self) -> i64 {
        self.0
    }
}

impl Add for Pts {
    type Output = Self;
    #[inline]
    fn add(self, rhs: Self) -> Self::Output {
        Self(self.0.saturating_add(rhs.0))
    }
}

impl Sub for Pts {
    type Output = Self;
    #[inline]
    fn sub(self, rhs: Self) -> Self::Output {
        Self(self.0.saturating_sub(rhs.0))
    }
}

/// Rational, drift-free media timestamp (`ticks / timescale` seconds).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaTime {
    pub ticks: i64,
    pub timescale: u32,
}

impl Default for MediaTime {
    fn default() -> Self {
        Self::ZERO
    }
}

impl MediaTime {
    pub const ZERO: Self = Self {
        ticks: 0,
        timescale: DEFAULT_TIME_SCALE,
    };

    pub fn new(ticks: i64, timescale: u32) -> Result<Self, EngineError> {
        if timescale == 0 {
            return Err(EngineError::new(
                EngineErrorCode::InvalidContract,
                "MediaTime timescale must be non-zero",
            ));
        }
        Ok(Self { ticks, timescale })
    }

    pub const fn from_micros(micros: i64) -> Self {
        Self {
            ticks: micros,
            timescale: DEFAULT_TIME_SCALE,
        }
    }

    pub fn from_secs_f64(secs: f64) -> Self {
        Self::from_micros((secs * 1_000_000.0).round() as i64)
    }

    #[inline]
    pub fn as_secs_f64(self) -> f64 {
        if self.timescale == 0 {
            0.0
        } else {
            self.ticks as f64 / self.timescale as f64
        }
    }

    #[inline]
    pub fn as_micros(self) -> i64 {
        if self.timescale == DEFAULT_TIME_SCALE {
            self.ticks
        } else if self.timescale == 0 {
            0
        } else {
            ((self.ticks as i128 * DEFAULT_TIME_SCALE as i128) / self.timescale as i128) as i64
        }
    }
}

/// Wire timestamp used on `FrameRequest` and `VideoLayerSnapshot` payloads.
/// Matches `clypra_native_core::contracts::FrameTime` JSON layout (`camelCase`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameTime {
    pub frame_index: u64,
    pub ticks: i64,
    pub timescale: u32,
}

impl FrameTime {
    pub fn new(frame_index: u64, ticks: i64, timescale: u32) -> Result<Self, EngineError> {
        if timescale == 0 {
            return Err(EngineError::new(
                EngineErrorCode::InvalidContract,
                "FrameTime timescale must be non-zero",
            ));
        }
        Ok(Self {
            frame_index,
            ticks,
            timescale,
        })
    }

    #[inline]
    pub fn timeline_frame(self) -> TimelineFrame {
        TimelineFrame(self.frame_index)
    }

    #[inline]
    pub fn media_time(self) -> Result<MediaTime, EngineError> {
        MediaTime::new(self.ticks, self.timescale)
    }

    #[inline]
    pub fn seconds(self) -> f64 {
        if self.timescale == 0 {
            0.0
        } else {
            self.ticks as f64 / self.timescale as f64
        }
    }
}

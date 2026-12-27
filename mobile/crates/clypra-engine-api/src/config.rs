use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DecodePreference {
    #[default]
    Auto,
    Cpu,
    Metal,
    Dxgi,
    Vulkan,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QualityTier {
    #[default]
    Full,
    Half,
    Quarter,
    Proxy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DecodeCapabilityPolicy {
    #[default]
    Full,
    Reduced,
    Proxy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheBudgets {
    pub gpu_frame_cache_bytes: usize,
    pub decoded_ring_frames: usize,
    pub filmstrip_cache_bytes: usize,
}

impl Default for CacheBudgets {
    fn default() -> Self {
        Self {
            gpu_frame_cache_bytes: 256 * 1024 * 1024,
            decoded_ring_frames: 16,
            filmstrip_cache_bytes: 128 * 1024 * 1024,
        }
    }
}

impl CacheBudgets {
    /// Conservative memory envelope for iOS/Android spike verification.
    pub fn mobile_default() -> Self {
        Self {
            gpu_frame_cache_bytes: 96 * 1024 * 1024,
            decoded_ring_frames: 8,
            filmstrip_cache_bytes: 32 * 1024 * 1024,
        }
    }
}

/// Explicit engine configuration built by the host.
/// Replaces all internal `std::env::var` reads (ADR-0005 §3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfig {
    pub decode_preference: DecodePreference,
    pub disable_metal_zero_copy: bool,
    pub disable_dxgi_zero_copy: bool,
    pub zero_copy_guard: bool,
    pub allow_unverified_override: bool,
    pub producer_download_stride: Option<usize>,
    pub ffmpeg_log_level: Option<String>,
    pub cache_budgets: CacheBudgets,
    pub worker_threads: usize,
    pub max_lookahead_frames: u8,
    pub profile_filmstrip: bool,
    pub skip_playback_cache_insert: bool,
}

impl Default for EngineConfig {
    fn default() -> Self {
        Self {
            decode_preference: DecodePreference::Auto,
            disable_metal_zero_copy: false,
            disable_dxgi_zero_copy: false,
            zero_copy_guard: false,
            allow_unverified_override: false,
            producer_download_stride: None,
            ffmpeg_log_level: None,
            cache_budgets: CacheBudgets::default(),
            worker_threads: 2,
            max_lookahead_frames: 8,
            profile_filmstrip: false,
            skip_playback_cache_insert: false,
        }
    }
}

impl EngineConfig {
    pub fn mobile_default() -> Self {
        Self {
            cache_budgets: CacheBudgets::mobile_default(),
            worker_threads: 2,
            max_lookahead_frames: 6,
            ..Self::default()
        }
    }
}

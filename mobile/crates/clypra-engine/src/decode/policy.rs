use clypra_engine_api::{
    DecodePathDecision, DecodePreference, EngineConfig, PathCandidateRejection, RenderPathKind,
};

/// Ordered capability negotiation driven purely by explicit `EngineConfig`
/// and probed GPU capabilities (zero `env::var` or `OnceLock` statics).
pub fn resolve_decode_path(
    config: &EngineConfig,
    metal_zero_copy_supported: bool,
    dxgi_zero_copy_supported: bool,
) -> DecodePathDecision {
    let mut rejections = Vec::new();

    match config.decode_preference {
        DecodePreference::Cpu => {
            rejections.push(PathCandidateRejection {
                path: RenderPathKind::MetalZeroCopy,
                reason: "policy-cpu-only".to_string(),
            });
            return DecodePathDecision {
                chosen: RenderPathKind::CpuUpload,
                rejections,
                hardware_zero_copy: false,
            };
        }
        DecodePreference::Metal | DecodePreference::Auto => {
            if cfg!(any(target_os = "macos", target_os = "ios")) {
                if config.disable_metal_zero_copy {
                    rejections.push(PathCandidateRejection {
                        path: RenderPathKind::MetalZeroCopy,
                        reason: "config-disable-metal-zero-copy".to_string(),
                    });
                } else if !metal_zero_copy_supported {
                    rejections.push(PathCandidateRejection {
                        path: RenderPathKind::MetalZeroCopy,
                        reason: "adapter-missing-metal-nv12".to_string(),
                    });
                } else {
                    return DecodePathDecision {
                        chosen: RenderPathKind::MetalZeroCopy,
                        rejections,
                        hardware_zero_copy: true,
                    };
                }
            } else {
                rejections.push(PathCandidateRejection {
                    path: RenderPathKind::MetalZeroCopy,
                    reason: "unsupported-os".to_string(),
                });
            }

            if cfg!(target_os = "windows") && config.decode_preference == DecodePreference::Auto {
                if config.disable_dxgi_zero_copy {
                    rejections.push(PathCandidateRejection {
                        path: RenderPathKind::DxgiZeroCopy,
                        reason: "config-disable-dxgi-zero-copy".to_string(),
                    });
                } else if !dxgi_zero_copy_supported {
                    rejections.push(PathCandidateRejection {
                        path: RenderPathKind::DxgiZeroCopy,
                        reason: "adapter-missing-dxgi-nv12".to_string(),
                    });
                } else {
                    return DecodePathDecision {
                        chosen: RenderPathKind::DxgiZeroCopy,
                        rejections,
                        hardware_zero_copy: true,
                    };
                }
            }
        }
        DecodePreference::Dxgi => {
            if cfg!(target_os = "windows")
                && !config.disable_dxgi_zero_copy
                && dxgi_zero_copy_supported
            {
                return DecodePathDecision {
                    chosen: RenderPathKind::DxgiZeroCopy,
                    rejections,
                    hardware_zero_copy: true,
                };
            }
            rejections.push(PathCandidateRejection {
                path: RenderPathKind::DxgiZeroCopy,
                reason: "dxgi-unavailable".to_string(),
            });
        }
        DecodePreference::Vulkan => {
            return DecodePathDecision {
                chosen: RenderPathKind::VulkanSoftware,
                rejections,
                hardware_zero_copy: false,
            };
        }
    }

    let fallback = if cfg!(target_os = "android") {
        RenderPathKind::VulkanSoftware
    } else {
        RenderPathKind::CpuUpload
    };
    DecodePathDecision {
        chosen: fallback,
        rejections,
        hardware_zero_copy: false,
    }
}

/// Sticky per-stream health tracker for candidate hardware decode paths.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct DecodePathHealth {
    consecutive_failures: u8,
    demoted: bool,
}

impl DecodePathHealth {
    pub const FAILURE_THRESHOLD: u8 = 3;

    pub const fn should_attempt(self) -> bool {
        !self.demoted
    }

    pub fn observe_success(&mut self) {
        self.consecutive_failures = 0;
    }

    pub fn observe_failure(&mut self) {
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        if self.consecutive_failures >= Self::FAILURE_THRESHOLD {
            self.demoted = true;
        }
    }
}

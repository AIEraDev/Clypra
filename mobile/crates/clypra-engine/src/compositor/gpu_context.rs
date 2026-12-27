use super::capabilities::PreviewCapabilities;
use super::rgba_layer_cache::RgbaLayerTextureCache;
use clypra_engine_api::{EngineConfig, EngineError, EngineErrorCode};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::Arc;
use wgpu::{Adapter, Device, DeviceType, Instance, Queue};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedGpuInfo {
    pub name: String,
    pub backend: String,
    pub device_type: String,
    pub vendor_id: u32,
    pub device_id: u32,
    pub is_discrete: bool,
    pub driver: String,
    pub driver_info: String,
    pub is_software_adapter: bool,
}

/// Instance-owned GPU device, queue, and texture caches (zero global statics or `env::var`).
pub struct GpuContext {
    pub instance: Instance,
    pub adapter: Adapter,
    pub info: SelectedGpuInfo,
    pub capabilities: PreviewCapabilities,
    pub device: Device,
    pub queue: Queue,
    pub nv12_supported: bool,
    pub rgba_layers: Arc<Mutex<RgbaLayerTextureCache>>,
    pub mask_registration_history: Arc<Mutex<HashSet<String>>>,
}

impl GpuContext {
    pub async fn select_best_gpu(
        instance: &Instance,
        config: &EngineConfig,
    ) -> Result<Self, EngineError> {
        let best_adapter = pick_adapter(instance).await?;
        let info = best_adapter.get_info();
        let gpu_info = SelectedGpuInfo {
            name: info.name.clone(),
            backend: format!("{:?}", info.backend),
            device_type: format!("{:?}", info.device_type),
            vendor_id: info.vendor,
            device_id: info.device,
            is_discrete: info.device_type == DeviceType::DiscreteGpu,
            driver: info.driver.clone(),
            driver_info: info.driver_info.clone(),
            is_software_adapter: info.device_type == DeviceType::Cpu,
        };

        let available_features = best_adapter.features();
        let mut required_features = wgpu::Features::empty();
        for candidate in [
            wgpu::Features::TEXTURE_FORMAT_16BIT_NORM,
            wgpu::Features::TEXTURE_FORMAT_NV12,
            wgpu::Features::TIMESTAMP_QUERY,
            wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS,
        ] {
            if available_features.contains(candidate) {
                required_features |= candidate;
            }
        }

        let (device, queue) = best_adapter
            .request_device(
                &wgpu::DeviceDescriptor {
                    label: Some("Clypra Portable Wgpu Device"),
                    required_features,
                    required_limits: best_adapter.limits(),
                    memory_hints: wgpu::MemoryHints::Performance,
                },
                None,
            )
            .await
            .map_err(|e| {
                EngineError::new(
                    EngineErrorCode::GpuInitFailed,
                    format!("Failed to request wgpu device: {e}"),
                )
            })?;

        let nv12_supported = device
            .features()
            .contains(wgpu::Features::TEXTURE_FORMAT_NV12);
        let capabilities = PreviewCapabilities::probe(&best_adapter, &device, config);

        Ok(Self {
            instance: instance.clone(),
            adapter: best_adapter,
            info: gpu_info,
            capabilities,
            device,
            queue,
            nv12_supported,
            rgba_layers: Arc::new(Mutex::new(RgbaLayerTextureCache::with_capacity_bytes(
                config.cache_budgets.gpu_frame_cache_bytes,
            ))),
            mask_registration_history: Arc::new(Mutex::new(HashSet::new())),
        })
    }
}

async fn pick_adapter(instance: &Instance) -> Result<Adapter, EngineError> {
    let adapters = instance.enumerate_adapters(wgpu::Backends::all());
    if !adapters.is_empty() {
        let mut scored: Vec<(u32, Adapter)> = adapters
            .into_iter()
            .map(|adapter| {
                let info = adapter.get_info();
                let mut score = match info.device_type {
                    DeviceType::DiscreteGpu => 1000,
                    DeviceType::IntegratedGpu => 200,
                    DeviceType::VirtualGpu => 50,
                    DeviceType::Cpu => 10,
                    DeviceType::Other => 0,
                };
                if cfg!(target_os = "windows") && info.backend == wgpu::Backend::Dx12 {
                    score += 500;
                }
                if cfg!(any(target_os = "macos", target_os = "ios"))
                    && info.backend == wgpu::Backend::Metal
                {
                    score += 500;
                }
                if cfg!(target_os = "android") && info.backend == wgpu::Backend::Vulkan {
                    score += 500;
                }
                (score, adapter)
            })
            .collect();
        scored.sort_by_key(|item| std::cmp::Reverse(item.0));
        return Ok(scored.remove(0).1);
    }

    for (power, fallback) in [
        (wgpu::PowerPreference::HighPerformance, false),
        (wgpu::PowerPreference::LowPower, false),
        (wgpu::PowerPreference::None, true),
    ] {
        if let Some(adapter) = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: power,
                compatible_surface: None,
                force_fallback_adapter: fallback,
            })
            .await
        {
            return Ok(adapter);
        }
    }

    Err(EngineError::new(
        EngineErrorCode::GpuInitFailed,
        "No compatible wgpu adapters found",
    ))
}

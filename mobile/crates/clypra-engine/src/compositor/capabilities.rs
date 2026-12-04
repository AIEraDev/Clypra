use clypra_engine_api::{DecodePreference, EngineConfig};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GpuTimestampCapabilities {
    pub adapter_supports_timestamp_query: bool,
    pub adapter_supports_timestamp_inside_encoders: bool,
    pub adapter_supports_timestamp_inside_passes: bool,
    pub device_enabled_timestamp_query: bool,
    pub device_enabled_timestamp_inside_encoders: bool,
    pub device_enabled_timestamp_inside_passes: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewCapabilities {
    pub wgpu_nv12: bool,
    pub dxgi_import: bool,
    pub metal_import: bool,
    pub hw_decode: bool,
    pub native_surface: bool,
    pub hdr: bool,
    pub gpu_timestamp_caps: GpuTimestampCapabilities,
}

impl PreviewCapabilities {
    pub fn probe(adapter: &wgpu::Adapter, device: &wgpu::Device, config: &EngineConfig) -> Self {
        let info = adapter.get_info();
        let adapter_features = adapter.features();
        let device_features = device.features();

        let wgpu_nv12 = device_features.contains(wgpu::Features::TEXTURE_FORMAT_NV12);
        let dxgi_import = cfg!(target_os = "windows")
            && info.backend == wgpu::Backend::Dx12
            && !config.disable_dxgi_zero_copy
            && config.decode_preference != DecodePreference::Cpu;
        let metal_import = cfg!(any(target_os = "macos", target_os = "ios"))
            && info.backend == wgpu::Backend::Metal
            && !config.disable_metal_zero_copy
            && config.decode_preference != DecodePreference::Cpu;
        let hw_decode = cfg!(any(
            target_os = "windows",
            target_os = "macos",
            target_os = "ios"
        )) && config.decode_preference != DecodePreference::Cpu;
        let hdr = device_features.contains(wgpu::Features::TEXTURE_FORMAT_16BIT_NORM);

        let gpu_timestamp_caps = GpuTimestampCapabilities {
            adapter_supports_timestamp_query: adapter_features
                .contains(wgpu::Features::TIMESTAMP_QUERY),
            adapter_supports_timestamp_inside_encoders: adapter_features
                .contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS),
            adapter_supports_timestamp_inside_passes: adapter_features
                .contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES),
            device_enabled_timestamp_query: device_features
                .contains(wgpu::Features::TIMESTAMP_QUERY),
            device_enabled_timestamp_inside_encoders: device_features
                .contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS),
            device_enabled_timestamp_inside_passes: device_features
                .contains(wgpu::Features::TIMESTAMP_QUERY_INSIDE_PASSES),
        };

        Self {
            wgpu_nv12,
            dxgi_import,
            metal_import,
            hw_decode,
            native_surface: true,
            hdr,
            gpu_timestamp_caps,
        }
    }

    pub fn zero_copy_available(&self) -> bool {
        self.wgpu_nv12 && (self.metal_import || self.dxgi_import)
    }
}

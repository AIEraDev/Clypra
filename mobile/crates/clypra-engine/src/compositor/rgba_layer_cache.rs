use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

pub const RGBA_LAYER_CACHE_BYTES: usize = 384 * 1024 * 1024;
pub const TEXT_LAYER_CACHE_BYTES: usize = 256 * 1024 * 1024;

struct RgbaLayerTextureCacheEntry {
    texture: Arc<wgpu::Texture>,
    width: u32,
    height: u32,
    bytes: usize,
}

/// Bounded GPU cache for browser-rendered assets such as Clypra Studio text.
/// Geometry and opacity remain per-frame compositor uniforms; only immutable
/// pixel data is retained here.
pub struct RgbaLayerTextureCache {
    entries: HashMap<String, RgbaLayerTextureCacheEntry>,
    order: VecDeque<String>,
    current_bytes: usize,
    max_bytes: usize,
}

impl Default for RgbaLayerTextureCache {
    fn default() -> Self {
        Self::new()
    }
}

impl RgbaLayerTextureCache {
    pub fn new() -> Self {
        Self::with_capacity_bytes(RGBA_LAYER_CACHE_BYTES)
    }

    pub fn with_capacity_bytes(max_bytes: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            current_bytes: 0,
            max_bytes: max_bytes.max(1024 * 1024),
        }
    }

    pub fn contains_key(&self, asset_id: &str) -> bool {
        self.entries.contains_key(asset_id)
    }

    pub fn get_any(&mut self, asset_id: &str) -> Option<(Arc<wgpu::Texture>, u32, u32)> {
        let entry = self.entries.get(asset_id)?;
        let texture = Arc::clone(&entry.texture);
        let width = entry.width;
        let height = entry.height;
        self.touch(asset_id);
        Some((texture, width, height))
    }

    pub fn get(&mut self, asset_id: &str, width: u32, height: u32) -> Option<Arc<wgpu::Texture>> {
        let entry = self.entries.get(asset_id)?;
        if entry.width != width || entry.height != height {
            self.remove(asset_id);
            return None;
        }
        let texture = Arc::clone(&entry.texture);
        self.touch(asset_id);
        Some(texture)
    }

    pub fn insert(&mut self, asset_id: String, texture: Arc<wgpu::Texture>, width: u32, height: u32) {
        let bytes = (width as usize)
            .saturating_mul(height as usize)
            .saturating_mul(4);
        if bytes == 0 || bytes > self.max_bytes {
            return;
        }
        self.remove(&asset_id);
        while self.current_bytes.saturating_add(bytes) > self.max_bytes {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(removed) = self.entries.remove(&oldest) {
                self.current_bytes = self.current_bytes.saturating_sub(removed.bytes);
            }
        }
        self.current_bytes = self.current_bytes.saturating_add(bytes);
        self.order.push_back(asset_id.clone());
        self.entries.insert(
            asset_id,
            RgbaLayerTextureCacheEntry {
                texture,
                width,
                height,
                bytes,
            },
        );
    }

    pub fn touch(&mut self, asset_id: &str) {
        self.order.retain(|item| item != asset_id);
        self.order.push_back(asset_id.to_string());
    }

    pub fn remove(&mut self, asset_id: &str) {
        self.order.retain(|item| item != asset_id);
        if let Some(removed) = self.entries.remove(asset_id) {
            self.current_bytes = self.current_bytes.saturating_sub(removed.bytes);
        }
    }
}


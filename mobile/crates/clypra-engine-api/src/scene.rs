use crate::config::QualityTier;
use crate::errors::{EngineError, EngineErrorCode};
use crate::ids::RenderTargetId;
use crate::time::FrameTime;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const NATIVE_CORE_CONTRACT_VERSION: u32 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PixelFormat {
    #[default]
    Rgba8Srgb,
    Rgba16Float,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorPolicy {
    pub version: u32,
    pub working_space: String,
    pub output_format: PixelFormat,
    pub tone_map_hdr_to_sdr: bool,
    pub display_profile: String,
}

impl Default for ColorPolicy {
    fn default() -> Self {
        Self {
            version: 1,
            working_space: "linear-rec709".to_string(),
            output_format: PixelFormat::Rgba8Srgb,
            tone_map_hdr_to_sdr: true,
            display_profile: "srgb-reference".to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CropMarginsSnapshot {
    #[serde(default)]
    pub left: f32,
    #[serde(default)]
    pub top: f32,
    #[serde(default)]
    pub right: f32,
    #[serde(default)]
    pub bottom: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BodyEffectSnapshot {
    pub mask_asset_id: String,
    pub renderer: String,
    pub color_r: f32,
    pub color_g: f32,
    pub color_b: f32,
    pub strength: f32,
    pub radius: f32,
    pub time: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorGradeSnapshot {
    #[serde(default)]
    pub exposure: f32,
    #[serde(default = "default_one")]
    pub contrast: f32,
    #[serde(default = "default_one")]
    pub saturation: f32,
    #[serde(default)]
    pub temperature: f32,
    #[serde(default)]
    pub tint: f32,
    #[serde(default)]
    pub brightness: f32,
    #[serde(default)]
    pub sepia: f32,
    #[serde(default)]
    pub grayscale: f32,
    #[serde(default)]
    pub hue_rotate: f32,
    #[serde(default)]
    pub vignette: f32,
    #[serde(default)]
    pub grain_intensity: f32,
    #[serde(default)]
    pub grain_size: f32,
    #[serde(default)]
    pub blur_strength: f32,
    #[serde(default)]
    pub blur_radius: f32,
    #[serde(default)]
    pub glow_strength: f32,
    #[serde(default)]
    pub pixelate_size: f32,
    #[serde(default)]
    pub rgb_split_x: f32,
    #[serde(default)]
    pub rgb_split_y: f32,
    #[serde(default)]
    pub chromatic_amount: f32,
    #[serde(default)]
    pub chromatic_angle_degrees: f32,
    #[serde(default)]
    pub chromatic_edge_feather: f32,
    #[serde(default)]
    pub glitch_intensity: f32,
    #[serde(default)]
    pub glitch_time: f32,
    #[serde(default)]
    pub glitch_slice_count: f32,
    #[serde(default)]
    pub glitch_color_shift: f32,
    #[serde(default)]
    pub lut_path: Option<String>,
    #[serde(default = "default_one")]
    pub lut_intensity: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionSnapshot {
    pub outgoing_layer: String,
    pub incoming_layer: String,
    pub transition_type: String,
    pub progress: f32,
    #[serde(default = "default_transition_feather")]
    pub feather: f32,
    #[serde(default = "default_one")]
    pub intensity: f32,
    #[serde(default)]
    pub fade_color: Option<[f32; 4]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoLayerSnapshot {
    #[serde(default)]
    pub layer_id: String,
    pub asset_id: String,
    pub video_path: String,
    pub source_time: FrameTime,
    #[serde(default)]
    pub x: f32,
    #[serde(default)]
    pub y: f32,
    #[serde(default = "default_layer_width")]
    pub width: f32,
    #[serde(default = "default_layer_height")]
    pub height: f32,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default)]
    pub flip_x: bool,
    #[serde(default)]
    pub flip_y: bool,
    #[serde(default = "default_one")]
    pub opacity: f32,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
    #[serde(default = "default_fit_mode")]
    pub fit_mode: String,
    #[serde(default)]
    pub crop: Option<CropMarginsSnapshot>,
    #[serde(default)]
    pub color_grade: Option<ColorGradeSnapshot>,
    #[serde(default)]
    pub body_effect: Option<BodyEffectSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RasterLayerSnapshot {
    #[serde(default)]
    pub layer_id: Option<String>,
    pub asset_id: String,
    #[serde(default)]
    pub rgba: Option<Vec<u8>>,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub display_width: Option<f32>,
    #[serde(default)]
    pub display_height: Option<f32>,
    #[serde(default)]
    pub x: f32,
    #[serde(default)]
    pub y: f32,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default = "default_one")]
    pub opacity: f32,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
    #[serde(default)]
    pub color_grade: Option<ColorGradeSnapshot>,
    #[serde(default)]
    pub is_mask: bool,
    #[serde(default)]
    pub is_text: bool,
    #[serde(default)]
    pub is_premultiplied: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transform2D {
    #[serde(default)]
    pub tx: f32,
    #[serde(default)]
    pub ty: f32,
    #[serde(default = "default_one")]
    pub sx: f32,
    #[serde(default = "default_one")]
    pub sy: f32,
    #[serde(default)]
    pub rotation: f32,
}

impl Default for Transform2D {
    fn default() -> Self {
        Self {
            tx: 0.0,
            ty: 0.0,
            sx: 1.0,
            sy: 1.0,
            rotation: 0.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectLayerSnapshot {
    #[serde(default)]
    pub layer_id: Option<String>,
    pub asset_path: String,
    pub frame: i64,
    #[serde(default)]
    pub x: f32,
    #[serde(default)]
    pub y: f32,
    #[serde(default)]
    pub width: Option<f32>,
    #[serde(default)]
    pub height: Option<f32>,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default = "default_one")]
    pub opacity: f32,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
    #[serde(default)]
    pub transform: Option<Transform2D>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TextParamValue {
    Float(f32),
    Color([f32; 4]),
    Vec2([f32; 2]),
    String(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextEffectPassSnapshot {
    pub primitive: String,
    #[serde(default)]
    pub tier: Option<String>,
    #[serde(default)]
    pub params: HashMap<String, TextParamValue>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextEffectDefinitionSnapshot {
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub passes: Vec<TextEffectPassSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextEffectInstance {
    pub effect_id: String,
    pub effect_version: u32,
    #[serde(default)]
    pub parameter_overrides: HashMap<String, TextParamValue>,
    #[serde(default)]
    pub definition: Option<TextEffectDefinitionSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextBackgroundSnapshot {
    pub color: [f32; 4],
    #[serde(default)]
    pub padding: f32,
    #[serde(default)]
    pub border_radius: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextRunSnapshot {
    pub text: String,
    #[serde(default)]
    pub color: Option<[f32; 4]>,
    #[serde(default)]
    pub highlighted: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextLayerSnapshot {
    #[serde(default)]
    pub layer_id: Option<String>,
    pub text: String,
    pub font_id: String,
    pub font_size: f32,
    #[serde(default = "default_text_weight")]
    pub font_weight: String,
    #[serde(default = "default_text_style")]
    pub font_style: String,
    #[serde(default)]
    pub letter_spacing: f32,
    #[serde(default)]
    pub line_height: f32,
    #[serde(default = "default_text_color")]
    pub color: [f32; 4],
    #[serde(default = "default_text_align")]
    pub text_align: String,
    #[serde(default = "default_text_vertical_align")]
    pub vertical_align: String,
    #[serde(default)]
    pub x: f32,
    #[serde(default)]
    pub y: f32,
    #[serde(default)]
    pub box_width: Option<f32>,
    #[serde(default)]
    pub box_height: Option<f32>,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default = "default_one")]
    pub opacity: f32,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
    #[serde(default)]
    pub stroke_color: Option<[f32; 4]>,
    #[serde(default)]
    pub stroke_width: Option<f32>,
    #[serde(default)]
    pub shadow_color: Option<[f32; 4]>,
    #[serde(default)]
    pub shadow_offset: Option<[f32; 2]>,
    #[serde(default)]
    pub shadow_blur: Option<f32>,
    #[serde(default)]
    pub background: Option<TextBackgroundSnapshot>,
    #[serde(default)]
    pub runs: Vec<TextRunSnapshot>,
    #[serde(default)]
    pub template_id: Option<String>,
    #[serde(default)]
    pub template_data: Option<serde_json::Value>,
    #[serde(default)]
    pub effect: Option<TextEffectInstance>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSnapshot {
    pub schema_version: u32,
    pub project_revision: String,
    #[serde(default = "default_frame_rate")]
    pub frame_rate: u32,
    pub canvas_width: u32,
    pub canvas_height: u32,
    pub clear_color: [f32; 4],
    pub video_layers: Vec<VideoLayerSnapshot>,
    #[serde(default)]
    pub raster_layers: Vec<RasterLayerSnapshot>,
    #[serde(default)]
    pub text_layers: Vec<TextLayerSnapshot>,
    #[serde(default)]
    pub effect_layers: Vec<EffectLayerSnapshot>,
    #[serde(default)]
    pub transition: Option<TransitionSnapshot>,
}

/// Wire-compatible scene submission request (matches `clypra-native-core::FrameRequest`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrewarmTarget {
    pub layer_id: String,
    pub video_path: String,
    pub target_us: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameRequest {
    pub contract_version: u32,
    pub request_id: String,
    pub frame_time: FrameTime,
    pub project: ProjectSnapshot,
    pub output_width: u32,
    pub output_height: u32,
    pub quality: QualityTier,
    pub color_policy: ColorPolicy,
    pub render_graph_version: u32,
    #[serde(default)]
    pub generation: Option<u64>,
    #[serde(default)]
    pub target_generation: Option<u64>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub scrub_velocity_px_per_second: Option<f64>,
    #[serde(default)]
    pub requested_at_ms: Option<f64>,
    #[serde(default)]
    pub is_scrubbing: Option<bool>,
    #[serde(default)]
    pub allow_keyframe_approx: Option<bool>,
    #[serde(default)]
    pub lookahead_horizon_frames: Option<u8>,
    #[serde(default)]
    pub lookahead_clamp_reason: Option<String>,
    #[serde(default)]
    pub render_target: Option<RenderTargetId>,
    #[serde(default)]
    pub prewarm_layer: Option<PrewarmTarget>,
}

impl FrameRequest {
    pub fn validate(&self) -> Result<(), EngineError> {
        if self.contract_version != NATIVE_CORE_CONTRACT_VERSION {
            return Err(EngineError::new(
                EngineErrorCode::InvalidContract,
                format!(
                    "Unsupported contractVersion {}, expected {NATIVE_CORE_CONTRACT_VERSION}",
                    self.contract_version
                ),
            ));
        }
        if self.request_id.trim().is_empty() {
            return Err(EngineError::new(
                EngineErrorCode::InvalidContract,
                "FrameRequest requestId must not be empty",
            ));
        }
        if self.frame_time.timescale == 0 {
            return Err(EngineError::new(
                EngineErrorCode::InvalidContract,
                "FrameRequest frameTime.timescale must be non-zero",
            ));
        }
        if self.project.canvas_width == 0
            || self.project.canvas_height == 0
            || self.output_width == 0
            || self.output_height == 0
        {
            return Err(EngineError::new(
                EngineErrorCode::InvalidContract,
                "Canvas and output dimensions must be non-zero",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NativeScrubDirection {
    Forward,
    Backward,
    Stationary,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePlaybackFrameDemand {
    pub contract_version: u32,
    pub request_id: String,
    pub frame_time: FrameTime,
    #[serde(default)]
    pub generation: Option<u64>,
    #[serde(default)]
    pub cancellation_epoch: Option<u64>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub is_scrubbing: bool,
    #[serde(default)]
    pub scrub_direction: Option<NativeScrubDirection>,
}

fn default_frame_rate() -> u32 {
    30
}
fn default_layer_width() -> f32 {
    1920.0
}
fn default_layer_height() -> f32 {
    1080.0
}
fn default_one() -> f32 {
    1.0
}
fn default_transition_feather() -> f32 {
    0.1
}
fn default_blend_mode() -> String {
    "normal".to_string()
}

fn default_fit_mode() -> String {
    "fit".to_string()
}
fn default_text_color() -> [f32; 4] {
    [1.0, 1.0, 1.0, 1.0]
}
fn default_text_align() -> String {
    "left".to_string()
}
fn default_text_vertical_align() -> String {
    "middle".to_string()
}
fn default_text_weight() -> String {
    "normal".to_string()
}
fn default_text_style() -> String {
    "normal".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn video_layer_flip_flags_default_false_and_roundtrip() {
        let legacy_json = r#"{
            "layerId":"c-1","assetId":"c-1","videoPath":"/tmp/a.mp4",
            "sourceTime":{"frameIndex":0,"ticks":0,"timescale":1000000}
        }"#;
        let legacy: VideoLayerSnapshot = serde_json::from_str(legacy_json).unwrap();
        assert!(!legacy.flip_x);
        assert!(!legacy.flip_y);

        let flipped_json = r#"{
            "layerId":"c-2","assetId":"c-2","videoPath":"/tmp/b.mp4",
            "sourceTime":{"frameIndex":0,"ticks":0,"timescale":1000000},
            "flipX":true,"flipY":true
        }"#;
        let flipped: VideoLayerSnapshot = serde_json::from_str(flipped_json).unwrap();
        assert!(flipped.flip_x);
        assert!(flipped.flip_y);
        let reencoded = serde_json::to_string(&flipped).unwrap();
        assert!(reencoded.contains("\"flipX\":true"));
        assert!(reencoded.contains("\"flipY\":true"));
    }
}

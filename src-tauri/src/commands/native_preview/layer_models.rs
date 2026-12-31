use crate::native_core::{
    BodyEffectSnapshot, ColorGradeSnapshot, FrameRequest, FrameTime, QualityTier,
    TextLayerSnapshot, Transform2D, TransitionSnapshot,
};
use crate::wgpu_compositor::BlendMode;
use serde::{Deserialize, Serialize};

pub fn default_clear_color() -> [f32; 4] {
    [0.0, 0.0, 0.0, 1.0]
}

pub fn default_opacity() -> f32 {
    1.0
}

pub fn default_blend_mode() -> String {
    "normal".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeProjectSolidLayer {
    pub color: [f32; 4],
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default = "default_opacity")]
    pub opacity: f32,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeProjectVideoLayer {
    #[serde(default)]
    pub layer_id: String,
    pub video_path: String,
    pub time_secs: f64,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default = "default_opacity")]
    pub opacity: f32,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
    #[serde(default)]
    pub crop: Option<crate::native_core::contracts::CropMarginsSnapshot>,
    #[serde(default)]
    pub color_grade: Option<ColorGradeSnapshot>,
    #[serde(default)]
    pub body_effect: Option<BodyEffectSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeProjectRasterLayer {
    #[serde(default)]
    pub layer_id: String,
    #[serde(default)]
    pub asset_id: String,
    #[serde(default)]
    pub rgba: Option<Vec<u8>>,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub display_width: Option<f32>,
    #[serde(default)]
    pub display_height: Option<f32>,
    pub x: f32,
    pub y: f32,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default = "default_opacity")]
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
    #[serde(default)]
    pub layer_plane: Option<String>,
    #[serde(default)]
    pub blur_params_version: u32,
    #[serde(default)]
    pub blur_radius_px: f32,
}

impl NativeProjectRasterLayer {
    pub fn display_width(&self) -> f32 {
        self.display_width.unwrap_or(self.width as f32)
    }

    pub fn display_height(&self) -> f32 {
        self.display_height.unwrap_or(self.height as f32)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRasterAssetRegistration {
    pub asset_id: String,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub rgba: Vec<u8>,
    #[serde(default)]
    pub rgba_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeProjectEffectLayer {
    #[serde(default)]
    pub layer_id: String,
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
    #[serde(default = "default_opacity")]
    pub opacity: f32,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default = "default_blend_mode")]
    pub blend_mode: String,
    #[serde(default)]
    pub transform: Option<Transform2D>,
}

impl NativeProjectEffectLayer {
    pub fn effective_x(&self) -> f32 {
        self.transform.as_ref().map(|t| t.tx).unwrap_or(self.x)
    }

    pub fn effective_y(&self) -> f32 {
        self.transform.as_ref().map(|t| t.ty).unwrap_or(self.y)
    }

    pub fn effective_scale_x(&self) -> f32 {
        self.transform.as_ref().map(|t| t.sx).unwrap_or(1.0)
    }

    pub fn effective_scale_y(&self) -> f32 {
        self.transform.as_ref().map(|t| t.sy).unwrap_or(1.0)
    }

    pub fn effective_rotation(&self) -> f32 {
        self.transform
            .as_ref()
            .map(|t| t.rotation)
            .unwrap_or(self.rotation)
    }
}

pub type EffectLayer = NativeProjectEffectLayer;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeEffectPackSpec {
    #[serde(default)]
    pub layer_id: String,
    pub id: String,
    pub wgsl: String,
    pub sha256: String,
    #[serde(default)]
    pub time: f32,
    #[serde(default = "default_one_f32")]
    pub duration: f32,
    #[serde(default)]
    pub progress: f32,
    #[serde(default)]
    pub params: Vec<f32>,
}

fn default_one_f32() -> f32 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeVideoProjectFrameRequest {
    /// End-to-end request identity retained for decoder diagnostics. Legacy
    /// callers may omit it; those incidents remain countable but unjoined.
    #[serde(default)]
    pub request_id: String,
    pub canvas_width: u32,
    pub canvas_height: u32,
    #[serde(default = "default_clear_color")]
    pub clear_color: [f32; 4],
    #[serde(default)]
    pub layers: Vec<NativeProjectVideoLayer>,
    #[serde(default)]
    pub raster_layers: Vec<NativeProjectRasterLayer>,
    #[serde(default)]
    pub text_layers: Vec<TextLayerSnapshot>,
    #[serde(default)]
    pub effect_layers: Vec<NativeProjectEffectLayer>,
    #[serde(default)]
    pub effect_packs: Vec<NativeEffectPackSpec>,
    #[serde(default)]
    pub transition: Option<TransitionSnapshot>,
    #[serde(default)]
    pub quality: QualityTier,
    #[serde(default)]
    pub compare_wipe_x: Option<f32>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub is_scrubbing: Option<bool>,
    #[serde(default)]
    pub allow_keyframe_approx: Option<bool>,
    #[serde(default)]
    pub generation: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeProjectFrameRequest {
    pub canvas_width: u32,
    pub canvas_height: u32,
    #[serde(default = "default_clear_color")]
    pub clear_color: [f32; 4],
    #[serde(default)]
    pub layers: Vec<NativeProjectSolidLayer>,
}

pub(crate) fn parse_blend_mode(value: &str) -> Result<BlendMode, String> {
    match value.to_ascii_lowercase().replace('_', "-").as_str() {
        "normal" => Ok(BlendMode::Normal),
        "multiply" => Ok(BlendMode::Multiply),
        "screen" => Ok(BlendMode::Screen),
        "overlay" => Ok(BlendMode::Overlay),
        "additive" | "add" => Ok(BlendMode::Additive),
        "difference" => Ok(BlendMode::Difference),
        "darken" => Ok(BlendMode::Darken),
        "lighten" => Ok(BlendMode::Lighten),
        "color-dodge" | "colordodge" => Ok(BlendMode::ColorDodge),
        "color-burn" | "colorburn" => Ok(BlendMode::ColorBurn),
        "hard-light" | "hardlight" => Ok(BlendMode::HardLight),
        "soft-light" | "softlight" => Ok(BlendMode::SoftLight),
        "exclusion" => Ok(BlendMode::Exclusion),
        "hue" | "saturation" | "color" | "luminosity" => Ok(BlendMode::Normal),
        other => Err(format!("Unsupported native blend mode: {}", other)),
    }
}

pub(crate) fn validate_transition(
    transition: &TransitionSnapshot,
    layer_ids: &[String],
    _raster_count: usize,
) -> Result<(), String> {
    if layer_ids.len() < 2 {
        return Err("Native transitions currently require at least two video layers".to_string());
    }
    if transition.outgoing_layer.trim().is_empty()
        || transition.incoming_layer.trim().is_empty()
        || transition.outgoing_layer == transition.incoming_layer
        || !layer_ids.iter().any(|id| id == &transition.outgoing_layer)
        || !layer_ids.iter().any(|id| id == &transition.incoming_layer)
        || !transition.progress.is_finite()
        || !transition.feather.is_finite()
        || !transition.intensity.is_finite()
        || transition
            .fade_color
            .map(|color| {
                color
                    .iter()
                    .any(|value| !value.is_finite() || !(0.0..=1.0).contains(value))
            })
            .unwrap_or(false)
        || !(0.0..=1.0).contains(&transition.progress)
        || !(0.0..=1.0).contains(&transition.feather)
        || transition.intensity < 0.0
    {
        return Err(
            "Native transition contains invalid layer references or parameters".to_string(),
        );
    }
    let supported = matches!(
        transition.transition_type.as_str(),
        "cross-dissolve"
            | "fade-through-color"
            | "wipe-left"
            | "wipe-right"
            | "wipe-up"
            | "wipe-down"
            | "wipe-diagonal"
            | "wipe-clockwise"
            | "circle-wipe"
            | "diamond-wipe"
            | "rectangle-wipe"
            | "slide-left"
            | "slide-right"
            | "slide-up"
            | "slide-down"
            | "zoom-blur"
            | "zoom-in"
            | "zoom-out"
            | "blur-fade"
            | "glitch"
            | "rgb-split"
            | "chromatic"
            | "film-burn"
            | "light-leak"
            | "whip-pan"
            | "iris-wipe"
    );
    if !supported {
        return Err(format!(
            "Unsupported native transition type: {}",
            transition.transition_type
        ));
    }
    Ok(())
}

pub fn validate_project_request(request: &NativeProjectFrameRequest) -> Result<(), String> {
    if request.canvas_width == 0 || request.canvas_height == 0 {
        return Err("Project canvas dimensions must be non-zero".to_string());
    }
    if request.canvas_width > 8192 || request.canvas_height > 8192 {
        return Err("Project canvas dimensions exceed the native preview limit".to_string());
    }
    if request.layers.len() > 256 {
        return Err("Native preview supports at most 256 layers per frame".to_string());
    }
    if request.clear_color.iter().any(|value| !value.is_finite()) {
        return Err("Native project clear color contains invalid color data".to_string());
    }
    for layer in &request.layers {
        if !layer.x.is_finite()
            || !layer.y.is_finite()
            || !layer.width.is_finite()
            || !layer.height.is_finite()
            || !layer.rotation.is_finite()
            || !layer.opacity.is_finite()
            || layer.width < 0.0
            || layer.height < 0.0
        {
            return Err("Native project layer contains invalid geometry".to_string());
        }
        if layer.color.iter().any(|value| !value.is_finite()) {
            return Err("Native project layer contains invalid color data".to_string());
        }
    }
    Ok(())
}

pub fn validate_video_project_request(
    request: &NativeVideoProjectFrameRequest,
) -> Result<(), String> {
    if request.canvas_width == 0 || request.canvas_height == 0 {
        return Err("Project canvas dimensions must be non-zero".to_string());
    }
    if request.canvas_width > 8192 || request.canvas_height > 8192 {
        return Err("Project canvas dimensions exceed the native preview limit".to_string());
    }
    if request.layers.len() > 256 {
        return Err("Native preview supports at most 256 layers per frame".to_string());
    }
    if request.raster_layers.len() > 64 {
        return Err("Native preview supports at most 64 raster layers per frame".to_string());
    }
    if request.clear_color.iter().any(|value| !value.is_finite()) {
        return Err("Native project clear color contains invalid color data".to_string());
    }
    for layer in &request.layers {
        if layer.video_path.trim().is_empty()
            || !layer.time_secs.is_finite()
            || layer.time_secs < 0.0
            || !layer.x.is_finite()
            || !layer.y.is_finite()
            || !layer.width.is_finite()
            || !layer.height.is_finite()
            || !layer.rotation.is_finite()
            || !layer.opacity.is_finite()
            || layer.width <= 0.0
            || layer.height <= 0.0
        {
            return Err("Native project video layer contains invalid data".to_string());
        }
        parse_blend_mode(&layer.blend_mode)?;
        if let Some(effect) = &layer.body_effect {
            if effect.mask_asset_id.trim().is_empty()
                || !matches!(
                    effect.renderer.as_str(),
                    "body_outline"
                        | "body_glow"
                        | "body_segmentation_glow"
                        | "body_particles"
                        | "body_cutout"
                        | "subject_cutout"
                        | "body_cutout_stroke_straight"
                        | "body_cutout_stroke_solid"
                        | "body_cutout_stroke_offset"
                        | "body_cutout_stroke_dotted"
                )
                || !effect.color_r.is_finite()
                || !effect.color_g.is_finite()
                || !effect.color_b.is_finite()
                || !effect.strength.is_finite()
                || !effect.radius.is_finite()
                || !effect.time.is_finite()
                || effect.color_r < 0.0
                || effect.color_r > 1.0
                || effect.color_g < 0.0
                || effect.color_g > 1.0
                || effect.color_b < 0.0
                || effect.color_b > 1.0
                || effect.strength < 0.0
                || effect.strength > 1.0
                || effect.radius < 0.0
                || effect.time < 0.0
                || {
                    let prefix = effect
                        .mask_asset_id
                        .split(':')
                        .next()
                        .unwrap_or(&effect.mask_asset_id);
                    !request.raster_layers.iter().any(|mask| {
                        mask.is_mask
                            && (mask.asset_id == effect.mask_asset_id
                                || mask.asset_id.starts_with(prefix))
                    })
                }
            {
                return Err(
                    "Native body effect contains an invalid or missing mask asset".to_string(),
                );
            }
        }
    }
    if let Some(transition) = request.transition.as_ref() {
        validate_transition(
            transition,
            &request
                .layers
                .iter()
                .map(|layer| layer.layer_id.clone())
                .collect::<Vec<_>>(),
            request.raster_layers.len(),
        )?;
    }
    let mut raster_bytes = 0usize;
    for layer in &request.raster_layers {
        let expected_bytes = (layer.width as usize)
            .checked_mul(layer.height as usize)
            .and_then(|pixels| pixels.checked_mul(4))
            .ok_or_else(|| "Native project raster dimensions overflow".to_string())?;
        if let Some(rgba) = &layer.rgba {
            raster_bytes = raster_bytes.saturating_add(expected_bytes);
            if rgba.len() != expected_bytes || rgba.len() > 64 * 1024 * 1024 {
                return Err("Native project raster layer contains invalid data".to_string());
            }
        } else if layer.asset_id.trim().is_empty() {
            return Err("Native project raster layer is missing a registered asset".to_string());
        }
        if layer.width == 0
            || layer.height == 0
            || layer.width > 8192
            || layer.height > 8192
            || !layer.x.is_finite()
            || !layer.y.is_finite()
            || !layer.rotation.is_finite()
            || !layer.opacity.is_finite()
        {
            return Err("Native project raster layer contains invalid data".to_string());
        }
        parse_blend_mode(&layer.blend_mode)?;
    }
    if raster_bytes > 128 * 1024 * 1024 {
        return Err("Native project raster layers exceed the byte limit".to_string());
    }
    if request.effect_layers.len() > 64 {
        return Err("Native preview supports at most 64 effect layers per frame".to_string());
    }
    for layer in &request.effect_layers {
        if layer.asset_path.trim().is_empty()
            || layer.frame < 0
            || !layer.x.is_finite()
            || !layer.y.is_finite()
            || !layer.rotation.is_finite()
            || !layer.opacity.is_finite()
            || layer.opacity < 0.0
            || layer.opacity > 1.0
            || layer
                .width
                .map(|w| !w.is_finite() || w <= 0.0)
                .unwrap_or(false)
            || layer
                .height
                .map(|h| !h.is_finite() || h <= 0.0)
                .unwrap_or(false)
            || layer
                .transform
                .map(|t| {
                    !t.tx.is_finite()
                        || !t.ty.is_finite()
                        || !t.sx.is_finite()
                        || !t.sy.is_finite()
                        || !t.rotation.is_finite()
                        || t.sx <= 0.0
                        || t.sy <= 0.0
                })
                .unwrap_or(false)
        {
            return Err("Native project effect layer contains invalid data".to_string());
        }
        parse_blend_mode(&layer.blend_mode)?;
    }
    Ok(())
}

pub(crate) fn frame_time_seconds(time: FrameTime) -> Result<f64, String> {
    if time.timescale == 0 || time.ticks < 0 {
        return Err("FrameTime must have a non-zero timescale and non-negative ticks".to_string());
    }
    let seconds = time.seconds();
    if !seconds.is_finite() || seconds < 0.0 {
        return Err("FrameTime resolves to an invalid timestamp".to_string());
    }
    Ok(seconds)
}

pub fn to_video_project_request(
    request: &FrameRequest,
) -> Result<NativeVideoProjectFrameRequest, String> {
    request.validate().map_err(|error| error.to_string())?;
    if request.project.canvas_width == 0 || request.project.canvas_height == 0 {
        return Err("ProjectSnapshot canvas dimensions must be non-zero".to_string());
    }

    let scale_x = request.output_width as f32 / request.project.canvas_width as f32;
    let scale_y = request.output_height as f32 / request.project.canvas_height as f32;
    let layers = request
        .project
        .video_layers
        .iter()
        .map(|layer| {
            Ok(NativeProjectVideoLayer {
                layer_id: layer.layer_id.clone(),
                video_path: crate::commands::media::normalize_file_path(&layer.video_path),
                time_secs: frame_time_seconds(layer.source_time)?,
                x: layer.x * scale_x,
                y: layer.y * scale_y,
                width: layer.width * scale_x,
                height: layer.height * scale_y,
                rotation: layer.rotation,
                opacity: layer.opacity,
                z_index: layer.z_index,
                blend_mode: layer.blend_mode.clone(),
                crop: layer.crop,
                color_grade: layer.color_grade.clone(),
                body_effect: layer.body_effect.clone(),
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let raster_layers = request
        .project
        .raster_layers
        .iter()
        .map(|layer| NativeProjectRasterLayer {
            layer_id: layer.layer_id.clone().unwrap_or_default(),
            asset_id: layer.asset_id.clone(),
            rgba: layer.rgba.clone(),
            width: layer.width,
            height: layer.height,
            display_width: Some(layer.display_width.unwrap_or(layer.width as f32) * scale_x),
            display_height: Some(layer.display_height.unwrap_or(layer.height as f32) * scale_y),
            x: layer.x * scale_x,
            y: layer.y * scale_y,
            rotation: layer.rotation,
            opacity: layer.opacity,
            z_index: layer.z_index,
            blend_mode: layer.blend_mode.clone(),
            color_grade: layer.color_grade.clone(),
            is_mask: layer.is_mask,
            is_text: layer.is_text,
            is_premultiplied: layer.is_premultiplied,
            layer_plane: layer.layer_plane.clone(),
            blur_params_version: layer.blur_params_version,
            blur_radius_px: layer.blur_radius_px,
        })
        .collect();
    let text_layers = request
        .project
        .text_layers
        .iter()
        .map(|layer| {
            let mut l = layer.clone();
            l.x *= scale_x;
            l.y *= scale_y;
            if let Some(bw) = l.box_width.as_mut() {
                *bw *= scale_x;
            }
            if let Some(bh) = l.box_height.as_mut() {
                *bh *= scale_y;
            }
            l
        })
        .collect();
    let effect_layers = request
        .project
        .effect_layers
        .iter()
        .map(|layer| NativeProjectEffectLayer {
            layer_id: layer.layer_id.clone().unwrap_or_default(),
            asset_path: crate::commands::media::normalize_file_path(&layer.asset_path),
            frame: layer.frame,
            x: layer.x * scale_x,
            y: layer.y * scale_y,
            width: layer.width.map(|w| w * scale_x),
            height: layer.height.map(|h| h * scale_y),
            rotation: layer.rotation,
            opacity: layer.opacity,
            z_index: layer.z_index,
            blend_mode: layer.blend_mode.clone(),
            transform: layer.transform.map(|t| Transform2D {
                tx: t.tx * scale_x,
                ty: t.ty * scale_y,
                sx: t.sx,
                sy: t.sy,
                rotation: t.rotation,
            }),
        })
        .collect();
    let effect_packs = request
        .project
        .effect_packs
        .iter()
        .map(|pack| NativeEffectPackSpec {
            layer_id: pack.layer_id.clone(),
            id: pack.id.clone(),
            wgsl: pack.wgsl.clone(),
            sha256: pack.sha256.clone(),
            time: pack.time,
            duration: pack.duration,
            progress: pack.progress,
            params: pack.params.clone(),
        })
        .collect();

    Ok(NativeVideoProjectFrameRequest {
        request_id: request.request_id.clone(),
        canvas_width: request.output_width,
        canvas_height: request.output_height,
        clear_color: request.project.clear_color,
        layers,
        raster_layers,
        text_layers,
        effect_layers,
        effect_packs,
        transition: request.project.transition.clone(),
        quality: request.quality,
        mode: request.mode.clone(),
        is_scrubbing: request.is_scrubbing,
        allow_keyframe_approx: request.allow_keyframe_approx,
        generation: request.generation,
        compare_wipe_x: request.compare_wipe_x,
    })
}

use bytemuck::{Pod, Zeroable};
use std::borrow::Cow;
use std::sync::{Arc, OnceLock};
use web_time::Instant;
use wgpu::util::DeviceExt;

use crate::wgpu_compositor::chroma_key::ChromaKeyUniforms;
use crate::wgpu_compositor::lut_texture::GpuLut3D;

/// Blend mode for multi-track layer compositing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[repr(u32)]
pub enum BlendMode {
    #[default]
    Normal = 0,
    Multiply = 1,
    Screen = 2,
    Overlay = 3,
    Additive = 4,
    Difference = 5,
    Darken = 6,
    Lighten = 7,
    ColorDodge = 8,
    ColorBurn = 9,
    HardLight = 10,
    SoftLight = 11,
    Exclusion = 12,
}

pub type LayerBlendMode = BlendMode;

/// Normalized crop margins [left, top, right, bottom] in range [0.0..1.0].
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct CropMargins {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

impl CropMargins {
    pub fn to_vec4(&self) -> [f32; 4] {
        [self.left, self.top, self.right, self.bottom]
    }
}

/// 2D Transform properties for a video layer.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LayerTransform {
    /// Normalized canvas X translation [-1.0..1.0] (0.0 = center)
    pub translate_x: f32,
    /// Normalized canvas Y translation [-1.0..1.0] (0.0 = center)
    pub translate_y: f32,
    /// Horizontal scale multiplier (1.0 = 100% canvas fit)
    pub scale_x: f32,
    /// Vertical scale multiplier (1.0 = 100% canvas fit)
    pub scale_y: f32,
    /// Rotation angle in radians
    pub rotation_rad: f32,
    /// Ratio of canvas width to canvas height. Rotation is authored in canvas
    /// pixels, not normalized-device coordinates, so this converts the
    /// otherwise non-uniform NDC axes back to a square coordinate space.
    pub canvas_aspect_ratio: f32,
}

impl Default for LayerTransform {
    fn default() -> Self {
        Self {
            translate_x: 0.0,
            translate_y: 0.0,
            scale_x: 1.0,
            scale_y: 1.0,
            rotation_rad: 0.0,
            canvas_aspect_ratio: 1.0,
        }
    }
}

impl LayerTransform {
    /// Generates the $4\times 4$ affine transformation matrix for vertex transformation.
    pub fn to_matrix(&self) -> [[f32; 4]; 4] {
        let cos_r = self.rotation_rad.cos();
        let sin_r = self.rotation_rad.sin();

        let sx = self.scale_x;
        let sy = self.scale_y;
        let aspect = if self.canvas_aspect_ratio.is_finite() && self.canvas_aspect_ratio > 0.0 {
            self.canvas_aspect_ratio
        } else {
            1.0
        };

        // The quad starts in normalized-device coordinates, whose X and Y
        // units have different physical lengths on a non-square canvas. A
        // conventional NDC rotation therefore changes the apparent screen
        // angle (for example, -45° becomes about -29° on a 16:9 canvas).
        //
        // Convert the off-diagonal terms through the canvas aspect ratio so
        // rotation happens in canvas-pixel space before the result is mapped
        // back to NDC. This preserves the authored angle for both raster and
        // video layers on every output aspect ratio.
        [
            [sx * cos_r, sx * aspect * sin_r, 0.0, 0.0],
            [-(sy / aspect) * sin_r, sy * cos_r, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
            [self.translate_x, self.translate_y, 0.0, 1.0],
        ]
    }
}

/// Color grading and procedural-effect uniforms matching multi_track_blend.wgsl.
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable, PartialEq)]
pub struct ColorGradeUniforms {
    pub exposure: f32,
    pub contrast: f32,
    pub saturation: f32,
    pub temperature: f32,
    pub tint: f32,
    pub brightness: f32,
    pub sepia: f32,
    pub grayscale: f32,
    pub hue_rotate: f32,
    pub vignette: f32,
    pub invert: f32,
    pub grain_intensity: f32,
    pub grain_size: f32,
    pub lut_intensity: f32,
    pub lut_size: f32,
    pub has_lut: u32,
    pub blur_strength: f32,
    pub blur_radius: f32,
    pub pixelate_size: f32,
    pub scanline_count: f32,
    pub scanline_intensity: f32,
    pub rgb_split_x: f32,
    pub rgb_split_y: f32,
    pub vibrance_amount: f32,
    pub vibrance_protected_hue_r: f32,
    pub vibrance_protected_hue_g: f32,
    pub vibrance_protected_hue_b: f32,
    pub lift: f32,
    pub cross_process_amount: f32,
    // Tonal range luma adjustments (−1..1, 0 = neutral)
    pub highlights: f32,                     // Reduce/boost bright tones
    pub shadows: f32,                        // Reduce/boost dark tones
    pub whites: f32,                         // Hard clip ceiling adjustment
    pub blacks: f32,                         // Hard clip floor adjustment
    pub fade: f32,                           // Mix towards mid-gray (0..1)
    pub compare_wipe_px: f32, // Screen-space X threshold (< 0 disables before/after wipe)
    pub lut_protect_skin_tone: f32, // 0.0 = off, 1.0 = dampen LUT on YCbCr skin tones (reuses 4-byte align slot)
    pub channel_mix: [f32; 4],      // RGB weights + enabled flag
    pub duotone_dark: [f32; 4],     // RGB + enabled flag
    pub duotone_light: [f32; 4],    // RGB + padding
    pub shadow_tint: [f32; 4],      // RGB + strength
    pub highlight_tint: [f32; 4],   // RGB + strength
    pub split_params: [f32; 4],     // balance + padding
    pub glow_color_strength: [f32; 4], // RGB + strength
    pub glow_params: [f32; 4],      // radius + padding
    pub flash_color_strength: [f32; 4], // RGB + strength
    pub temporal_effects: [f32; 4], // flicker, strobe frequency/time/strength
    pub light_leak_color_strength: [f32; 4], // RGB + strength
    pub light_leak_params: [f32; 4], // angle, time + padding
    pub glitch_params: [f32; 4],    // intensity, time, slice count, color shift
    pub distortion_params: [f32; 4], // type, strength, time, frequency
    pub fire_params: [f32; 4],      // height, particle count, intensity, time
    pub fire_color_1: [f32; 4],
    pub fire_color_2: [f32; 4],
    pub fire_color_3: [f32; 4],
    pub particle_params: [f32; 4], // count, size, drift speed, intensity
    pub particle_color: [f32; 4],  // RGB + mode/fade flag
    pub particle_time: [f32; 4],   // time + padding
    pub chromatic_params: [f32; 4], // amount, angle_degrees, edge_feather, enabled
    // Per-channel HSL: up to 8 color-range targets (red/orange/yellow/green/cyan/blue/purple/magenta)
    // Each vec4: [hue_offset_rad, sat_offset (−1..1), bri_offset (−1..1), center_hue_rad]
    pub hsl_channel_count: u32,
    // Geometric clip mask reusing the 12-byte alignment slot (zero size change):
    // mask_shape: 0=off, 1=rect, 2=circle, 3=split (negative = inverted)
    pub mask_shape: f32,
    pub mask_size: f32,    // 0.1..=1.0
    pub mask_feather: f32, // 0.0..=0.5
    pub hsl_channels: [[f32; 4]; 8],
    // Color Curves LUT resampled from monotone cubic Hermite splines (16 knots: x = i / 15.0).
    // Each vec4: [red, green, blue, master] output in [0.0..1.0].
    pub curves_enabled: u32,
    // Skin retouch reusing the 12-byte alignment slot (zero size change):
    pub retouch_smooth: f32,   // 0.0..=1.0
    pub retouch_brighten: f32, // 0.0..=1.0
    pub retouch_warmth: f32,   // -1.0..=1.0
    pub curve_lut: [[f32; 4]; 16],
}

/// Mask-driven body effect controls matching multi_track_blend.wgsl (32 bytes).
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable, PartialEq)]
pub struct BodyEffectUniforms {
    pub color: [f32; 4],  // RGB + padding (or [output_width_px, 0, 0, 0] for matte_params_version=1)
    pub params: [f32; 4], // renderer type, strength, radius/count/feather, time/choke
}

pub const MATTE_PARAMS_VERSION_LEGACY: u32 = 0;
pub const MATTE_PARAMS_VERSION_SPATIAL_V1: u32 = 1;
pub const BODY_CUTOUT_SPATIAL_V1_TYPE: f32 = 9.0;

impl BodyEffectUniforms {
    /// Builds a `matte_params_version = 1` cutout uniform with real spatial
    /// morphological choke and feather expressed as fractions of output width.
    /// Existing callers using `params.x = 4.0..8.0` stay bit-identical (`version = 0`).
    pub fn spatial_cutout_v1(
        strength: f32,
        feather_fraction_of_output_width: f32,
        choke_fraction_of_output_width: f32,
        output_width_px: f32,
    ) -> Self {
        Self {
            color: [output_width_px.max(1.0), 0.0, 0.0, 0.0],
            params: [
                BODY_CUTOUT_SPATIAL_V1_TYPE,
                strength.clamp(0.0, 1.0),
                feather_fraction_of_output_width.clamp(0.0, 0.05),
                choke_fraction_of_output_width.clamp(-0.02, 0.02),
            ],
        }
    }
}

impl Default for BodyEffectUniforms {
    fn default() -> Self {
        Self {
            color: [1.0, 1.0, 1.0, 0.0],
            params: [0.0, 0.0, 0.0, 0.0],
        }
    }
}

impl Default for ColorGradeUniforms {
    fn default() -> Self {
        Self {
            exposure: 0.0,
            contrast: 1.0,
            saturation: 1.0,
            temperature: 0.0,
            tint: 0.0,
            brightness: 0.0,
            sepia: 0.0,
            grayscale: 0.0,
            hue_rotate: 0.0,
            vignette: 0.0,
            invert: 0.0,
            grain_intensity: 0.0,
            grain_size: 1.0,
            lut_intensity: 1.0,
            lut_size: 33.0,
            has_lut: 0,
            blur_strength: 0.0,
            blur_radius: 0.0,
            pixelate_size: 0.0,
            scanline_count: 0.0,
            scanline_intensity: 0.0,
            rgb_split_x: 0.0,
            rgb_split_y: 0.0,
            vibrance_amount: 0.0,
            vibrance_protected_hue_r: 0.91,
            vibrance_protected_hue_g: 0.69,
            vibrance_protected_hue_b: 0.55,
            lift: 0.0,
            cross_process_amount: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            whites: 0.0,
            blacks: 0.0,
            fade: 0.0,
            compare_wipe_px: -1.0,
            lut_protect_skin_tone: 0.0,
            channel_mix: [0.0, 0.0, 0.0, 0.0],
            duotone_dark: [0.0, 0.0, 0.0, 0.0],
            duotone_light: [1.0, 1.0, 1.0, 0.0],
            shadow_tint: [1.0, 1.0, 1.0, 0.0],
            highlight_tint: [1.0, 1.0, 1.0, 0.0],
            split_params: [0.5, 0.0, 0.0, 0.0],
            glow_color_strength: [1.0, 1.0, 1.0, 0.0],
            glow_params: [0.0, 0.0, 0.0, 0.0],
            flash_color_strength: [1.0, 1.0, 1.0, 0.0],
            temporal_effects: [0.0, 0.0, 0.0, 0.0],
            light_leak_color_strength: [1.0, 1.0, 1.0, 0.0],
            light_leak_params: [std::f32::consts::FRAC_PI_4, 0.0, 0.0, 0.0],
            glitch_params: [0.0, 0.0, 0.0, 0.0],
            distortion_params: [0.0, 0.0, 0.0, 0.0],
            fire_params: [0.0, 0.0, 0.0, 0.0],
            fire_color_1: [1.0, 0.270_588_25, 0.0, 0.0],
            fire_color_2: [1.0, 0.647_058_84, 0.0, 0.0],
            fire_color_3: [1.0, 0.843_137_26, 0.0, 0.0],
            particle_params: [0.0, 0.0, 0.0, 0.0],
            particle_color: [1.0, 1.0, 1.0, 0.0],
            particle_time: [0.0, 0.0, 0.0, 0.0],
            chromatic_params: [0.0, 0.0, 0.0, 0.0],
            hsl_channel_count: 0,
            mask_shape: 0.0,
            mask_size: 0.75,
            mask_feather: 0.05,
            hsl_channels: [[0.0, 0.0, 0.0, 0.0]; 8],
            curves_enabled: 0,
            retouch_smooth: 0.0,
            retouch_brighten: 0.0,
            retouch_warmth: 0.0,
            curve_lut: std::array::from_fn(|i| {
                let v = i as f32 / 15.0;
                [v, v, v, v]
            }),
        }
    }
}

/// GPU Uniform layout matching multi_track_blend.wgsl.
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct LayerUniforms {
    pub transform_matrix: [[f32; 4]; 4], // 64 bytes
    pub crop_margins: [f32; 4],          // 16 bytes
    pub opacity: f32,                    // 4 bytes
    pub blend_mode: u32,                 // 4 bytes
    pub is_premultiplied: u32,           // 4 bytes
    pub grain_seed: f32,                 // 4 bytes; deterministic per-source-frame grain seed
    pub color_grade: ColorGradeUniforms, // 320 bytes
    pub chroma_key: ChromaKeyUniforms,   // 48 bytes
    pub body_effect: BodyEffectUniforms, // 32 bytes
    /// Motion blur: [displacement_x, displacement_y, sample_count, enabled(0/1)]
    /// displacement in UV-space units; enabled=1.0 activates the blur pass.
    pub motion_blur: [f32; 4], // 16 bytes
}

/// A single renderable layer on the timeline.
pub struct CompositeLayer<'a> {
    pub texture_view: &'a wgpu::TextureView,
    pub lut: Option<&'a GpuLut3D>,
    pub z_index: i32,
    pub opacity: f32,
    pub blend_mode: BlendMode,
    pub transform: LayerTransform,
    pub crop: CropMargins,
    pub color_grade: ColorGradeUniforms,
    pub chroma_key: ChromaKeyUniforms,
    pub mask_view: Option<&'a wgpu::TextureView>,
    pub body_effect: BodyEffectUniforms,
    pub is_premultiplied: bool,
}

impl<'a> CompositeLayer<'a> {
    pub fn new(texture_view: &'a wgpu::TextureView) -> Self {
        Self {
            texture_view,
            lut: None,
            z_index: 0,
            opacity: 1.0,
            blend_mode: BlendMode::Normal,
            transform: LayerTransform::default(),
            crop: CropMargins::default(),
            color_grade: ColorGradeUniforms::default(),
            chroma_key: ChromaKeyUniforms::default(),
            mask_view: None,
            body_effect: BodyEffectUniforms::default(),
            is_premultiplied: false,
        }
    }

    pub fn with_premultiplied(mut self, is_premultiplied: bool) -> Self {
        self.is_premultiplied = is_premultiplied;
        self
    }
}

#[repr(C)]
#[derive(Copy, Clone, Pod, Zeroable)]
struct QuadVertex {
    position: [f32; 2],
    uv: [f32; 2],
}

const QUAD_VERTEX_ATTRIBUTES: [wgpu::VertexAttribute; 2] = [
    wgpu::VertexAttribute {
        format: wgpu::VertexFormat::Float32x2,
        offset: 0,
        shader_location: 0,
    },
    wgpu::VertexAttribute {
        format: wgpu::VertexFormat::Float32x2,
        offset: 8,
        shader_location: 1,
    },
];

fn quad_vertex_layout() -> wgpu::VertexBufferLayout<'static> {
    wgpu::VertexBufferLayout {
        array_stride: std::mem::size_of::<QuadVertex>() as wgpu::BufferAddress,
        step_mode: wgpu::VertexStepMode::Vertex,
        attributes: &QUAD_VERTEX_ATTRIBUTES,
    }
}

/// Uniforms for dual-texture GPU transitions matching gpu_transitions.wgsl (48 bytes).
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable, PartialEq)]
pub struct TransitionUniforms {
    pub progress: f32,        // [0.0..1.0]
    pub transition_type: u32, // 0: Cross-Dissolve, 1: Directional Wipe, 2: Zoom Blur
    pub feather: f32,         // [0.0..1.0]
    pub angle_rad: f32,       // Angle in radians
    pub blur_strength: f32,   // Blur intensity
    pub _pad0: f32,
    pub _pad1: f32,
    pub _pad2: f32,
    pub fade_color: [f32; 4],
}

impl Default for TransitionUniforms {
    fn default() -> Self {
        Self {
            progress: 0.0,
            transition_type: 0,
            feather: 0.1,
            angle_rad: 0.0,
            blur_strength: 0.25,
            _pad0: 0.0,
            _pad1: 0.0,
            _pad2: 0.0,
            fade_color: [0.0, 0.0, 0.0, 1.0],
        }
    }
}

/// Dynamic Uniform Buffer Pool for zero-allocation per-frame uniform updates.
pub struct LayerUniformPool {
    pub buffer: wgpu::Buffer,
    pub max_layers: usize,
    pub aligned_stride: u64,
}

impl LayerUniformPool {
    pub fn new(device: &wgpu::Device, max_layers: usize) -> Self {
        let layer_size = std::mem::size_of::<LayerUniforms>() as u64;
        let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT as u64; // 256 bytes
        let aligned_stride = (layer_size + align - 1) & !(align - 1);
        let total_size = aligned_stride * max_layers.max(1) as u64;

        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Compositor Layer Uniform Dynamic Pool"),
            size: total_size,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        Self {
            buffer,
            max_layers,
            aligned_stride,
        }
    }

    pub fn write_uniforms(
        &self,
        queue: &wgpu::Queue,
        layer_index: usize,
        uniforms: &LayerUniforms,
    ) {
        if layer_index < self.max_layers {
            let offset = (layer_index as u64) * self.aligned_stride;
            queue.write_buffer(&self.buffer, offset, bytemuck::bytes_of(uniforms));
        }
    }

    pub fn dynamic_offset(&self, layer_index: usize) -> u32 {
        (layer_index as u64 * self.aligned_stride).min(u32::MAX as u64) as u32
    }
}

/// Double-buffered staging ring for GPU-to-CPU readbacks (export/filmstrip).
/// Pre-allocates and reuses up to N wgpu::Buffers to eliminate per-frame
/// staging buffer allocations, GPU heap churn, and memory latency spikes.
pub struct StagingRing<const N: usize = 2> {
    buffers: [Option<Arc<wgpu::Buffer>>; N],
    capacities: [u64; N],
    current: usize,
    allocation_count: usize,
    reuse_count: usize,
}

impl<const N: usize> StagingRing<N> {
    pub const fn new() -> Self {
        const INIT_OPT: Option<Arc<wgpu::Buffer>> = None;
        Self {
            buffers: [INIT_OPT; N],
            capacities: [0; N],
            current: 0,
            allocation_count: 0,
            reuse_count: 0,
        }
    }

    /// Pre-allocates all N staging buffers in the ring with the given byte capacity.
    pub fn preallocate(&mut self, device: &wgpu::Device, capacity: u64, label_prefix: &str) {
        for i in 0..N {
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(&format!("{label_prefix} Staging Buffer #{i}")),
                size: capacity,
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            self.buffers[i] = Some(Arc::new(buffer));
            self.capacities[i] = capacity;
            self.allocation_count += 1;
        }
    }

    /// Acquires the next buffer in the ring. If the buffer does not exist or
    /// its capacity is smaller than `required_size`, a new buffer is allocated.
    /// Otherwise, the existing buffer is reused.
    pub fn acquire(
        &mut self,
        device: &wgpu::Device,
        required_size: u64,
        label_prefix: &str,
    ) -> Arc<wgpu::Buffer> {
        let idx = self.current;
        self.current = (self.current + 1) % N;

        let needs_new = match &self.buffers[idx] {
            Some(_) => self.capacities[idx] < required_size,
            None => true,
        };

        if needs_new {
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(&format!("{label_prefix} Staging Buffer #{idx}")),
                size: required_size,
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            let arc = Arc::new(buffer);
            self.buffers[idx] = Some(Arc::clone(&arc));
            self.capacities[idx] = required_size;
            self.allocation_count += 1;
            arc
        } else {
            self.reuse_count += 1;
            Arc::clone(self.buffers[idx].as_ref().unwrap())
        }
    }

    pub fn allocation_count(&self) -> usize {
        self.allocation_count
    }

    pub fn reuse_count(&self) -> usize {
        self.reuse_count
    }

    pub fn current_index(&self) -> usize {
        self.current
    }
}

impl<const N: usize> Default for StagingRing<N> {
    fn default() -> Self {
        Self::new()
    }
}

/// High-performance GPU multi-track compositor supporting infinite layers, PIP, transforms, opacity, 3D LUT grading, Chroma Key, and Transitions.
pub struct MultiTrackCompositor {
    pub width: u32,
    pub height: u32,
    pub pipeline_normal: wgpu::RenderPipeline,
    pipeline_additive: OnceLock<wgpu::RenderPipeline>,
    pipeline_multiply: OnceLock<wgpu::RenderPipeline>,
    pipeline_screen: OnceLock<wgpu::RenderPipeline>,
    pipeline_difference: OnceLock<wgpu::RenderPipeline>,
    pipeline_darken: OnceLock<wgpu::RenderPipeline>,
    pipeline_lighten: OnceLock<wgpu::RenderPipeline>,
    pipeline_color_dodge: OnceLock<wgpu::RenderPipeline>,
    pipeline_transition: OnceLock<wgpu::RenderPipeline>,
    pipeline_checkerboard: OnceLock<wgpu::RenderPipeline>,
    layer_shader: wgpu::ShaderModule,
    transition_shader: wgpu::ShaderModule,
    pipeline_layout: wgpu::PipelineLayout,
    transition_pipeline_layout: wgpu::PipelineLayout,
    pub uniform_bind_group_layout: wgpu::BindGroupLayout,
    pub texture_bind_group_layout: wgpu::BindGroupLayout,
    pub transition_uniform_bind_group_layout: wgpu::BindGroupLayout,
    pub transition_texture_bind_group_layout: wgpu::BindGroupLayout,
    pub sampler: wgpu::Sampler,
    pub default_identity_lut: GpuLut3D,
    _default_mask_texture: wgpu::Texture,
    default_mask_view: wgpu::TextureView,
    target_format: wgpu::TextureFormat,
    quad_vertex_buffer: wgpu::Buffer,
    uniform_pool: LayerUniformPool,
    uniform_bind_group: wgpu::BindGroup,
    staging_ring: std::sync::Mutex<StagingRing<2>>,
    effect_pack_pipeline: std::sync::Mutex<super::effect_pack_pipeline::EffectPackPipeline>,
}

impl MultiTrackCompositor {
    fn create_layer_pipeline(
        device: &wgpu::Device,
        shader: &wgpu::ShaderModule,
        pipeline_layout: &wgpu::PipelineLayout,
        target_format: wgpu::TextureFormat,
        blend: wgpu::BlendState,
        label: &'static str,
    ) -> wgpu::RenderPipeline {
        let vertex_buffer_layout = quad_vertex_layout();
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(label),
            layout: Some(pipeline_layout),
            vertex: wgpu::VertexState {
                module: shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: std::slice::from_ref(&vertex_buffer_layout),
            },
            fragment: Some(wgpu::FragmentState {
                module: shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: target_format,
                    blend: Some(blend),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        })
    }

    fn blend_pipeline(&self, device: &wgpu::Device, mode: BlendMode) -> &wgpu::RenderPipeline {
        match mode {
            BlendMode::Additive => self.pipeline_additive.get_or_init(|| {
                Self::create_layer_pipeline(
                    device,
                    &self.layer_shader,
                    &self.pipeline_layout,
                    self.target_format,
                    wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::One,
                            operation: wgpu::BlendOperation::Add,
                        },
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::One,
                            operation: wgpu::BlendOperation::Add,
                        },
                    },
                    "Compositor Additive Render Pipeline",
                )
            }),
            BlendMode::Multiply => self.pipeline_multiply.get_or_init(|| {
                Self::create_layer_pipeline(
                    device,
                    &self.layer_shader,
                    &self.pipeline_layout,
                    self.target_format,
                    wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::Dst,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                    },
                    "Compositor Multiply Render Pipeline",
                )
            }),
            BlendMode::Screen => self.pipeline_screen.get_or_init(|| {
                Self::create_layer_pipeline(
                    device,
                    &self.layer_shader,
                    &self.pipeline_layout,
                    self.target_format,
                    wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::OneMinusSrc,
                            operation: wgpu::BlendOperation::Add,
                        },
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                    },
                    "Compositor Screen Render Pipeline",
                )
            }),
            BlendMode::Difference => self.pipeline_difference.get_or_init(|| {
                Self::create_layer_pipeline(
                    device,
                    &self.layer_shader,
                    &self.pipeline_layout,
                    self.target_format,
                    wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::One,
                            operation: wgpu::BlendOperation::ReverseSubtract,
                        },
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                    },
                    "Compositor Difference Render Pipeline",
                )
            }),
            BlendMode::Darken => self.pipeline_darken.get_or_init(|| {
                Self::create_layer_pipeline(
                    device,
                    &self.layer_shader,
                    &self.pipeline_layout,
                    self.target_format,
                    wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::One,
                            operation: wgpu::BlendOperation::Min,
                        },
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                    },
                    "Compositor Darken Render Pipeline",
                )
            }),
            BlendMode::Lighten => self.pipeline_lighten.get_or_init(|| {
                Self::create_layer_pipeline(
                    device,
                    &self.layer_shader,
                    &self.pipeline_layout,
                    self.target_format,
                    wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::One,
                            operation: wgpu::BlendOperation::Max,
                        },
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                    },
                    "Compositor Lighten Render Pipeline",
                )
            }),
            BlendMode::ColorDodge => self.pipeline_color_dodge.get_or_init(|| {
                Self::create_layer_pipeline(
                    device,
                    &self.layer_shader,
                    &self.pipeline_layout,
                    self.target_format,
                    wgpu::BlendState {
                        color: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::Dst,
                            dst_factor: wgpu::BlendFactor::One,
                            operation: wgpu::BlendOperation::Add,
                        },
                        alpha: wgpu::BlendComponent {
                            src_factor: wgpu::BlendFactor::One,
                            dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                            operation: wgpu::BlendOperation::Add,
                        },
                    },
                    "Compositor Color Dodge Render Pipeline",
                )
            }),
            _ => &self.pipeline_normal,
        }
    }

    fn transition_pipeline(&self, device: &wgpu::Device) -> &wgpu::RenderPipeline {
        self.pipeline_transition.get_or_init(|| {
            let vertex_buffer_layout = quad_vertex_layout();
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("Compositor Transition Render Pipeline"),
                layout: Some(&self.transition_pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &self.transition_shader,
                    entry_point: Some("vs_main"),
                    compilation_options: Default::default(),
                    buffers: std::slice::from_ref(&vertex_buffer_layout),
                },
                fragment: Some(wgpu::FragmentState {
                    module: &self.transition_shader,
                    entry_point: Some("fs_main"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: self.target_format,
                        blend: Some(wgpu::BlendState::REPLACE),
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    front_face: wgpu::FrontFace::Ccw,
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: None,
                multisample: wgpu::MultisampleState::default(),
                multiview: None,
                cache: None,
            })
        })
    }

    fn checkerboard_pipeline(&self, device: &wgpu::Device) -> &wgpu::RenderPipeline {
        self.pipeline_checkerboard.get_or_init(|| {
            let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("Native Preview Transparency Checkerboard Shader"),
                source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(include_str!(
                    "../shaders/transparency_checkerboard.wgsl"
                ))),
            });

            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("Native Preview Transparency Checkerboard Pipeline"),
                layout: None,
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some("vs_main"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some("fs_main"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: self.target_format,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    front_face: wgpu::FrontFace::Ccw,
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: None,
                multisample: wgpu::MultisampleState::default(),
                multiview: None,
                cache: None,
            })
        })
    }
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32) -> Self {
        Self::new_with_target_format(
            device,
            queue,
            width,
            height,
            wgpu::TextureFormat::Rgba8Unorm,
        )
    }

    /// Create a compositor whose render target matches the color encoding of
    /// the input layers. Native video layers use sRGB textures and therefore
    /// must use the sRGB target variant for display-ready readback bytes.
    pub fn new_with_target_format(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        target_format: wgpu::TextureFormat,
    ) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Multi-Track Blend Shader"),
            source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(include_str!(
                "../shaders/multi_track_blend.wgsl"
            ))),
        });

        let transition_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Dual-Texture Transition Shader"),
            source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(include_str!(
                "../shaders/gpu_transitions.wgsl"
            ))),
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("Compositor Linear Sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Nearest,
            ..Default::default()
        });

        let default_identity_lut = GpuLut3D::default_identity(device, queue);

        // A white default mask keeps the mask binding valid for every normal
        // layer without branching the bind-group layout or shader pipeline.
        let default_mask_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Compositor Default Body Mask"),
            size: wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &default_mask_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &[0, 0, 0, 0],
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(4),
                rows_per_image: Some(1),
            },
            wgpu::Extent3d {
                width: 1,
                height: 1,
                depth_or_array_layers: 1,
            },
        );
        let default_mask_view =
            default_mask_texture.create_view(&wgpu::TextureViewDescriptor::default());

        // Group 0: Uniform buffer for layer transforms, color grading, and chroma key
        let uniform_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("MultiTrack Layer Uniform Bind Group Layout"),
                entries: &[wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: true,
                        min_binding_size: None,
                    },
                    count: None,
                }],
            });

        // Group 1: diffuse + LUT + optional body-mask texture/sampler.
        let texture_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("MultiTrack Layer Texture + 3D LUT Bind Group Layout"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 2,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D3,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 3,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 4,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 5,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                ],
            });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("Compositor Pipeline Layout"),
            bind_group_layouts: &[&uniform_bind_group_layout, &texture_bind_group_layout],
            push_constant_ranges: &[],
        });

        // Transition Layouts
        let transition_uniform_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("Transition Uniform Bind Group Layout"),
                entries: &[wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                }],
            });

        let transition_texture_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("Transition Dual Texture Bind Group Layout"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 2,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 3,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                ],
            });

        let transition_pipeline_layout =
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("Transition Pipeline Layout"),
                bind_group_layouts: &[
                    &transition_uniform_bind_group_layout,
                    &transition_texture_bind_group_layout,
                ],
                push_constant_ranges: &[],
            });

        let vertex_buffer_layout = wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<QuadVertex>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &[
                wgpu::VertexAttribute {
                    format: wgpu::VertexFormat::Float32x2,
                    offset: 0,
                    shader_location: 0,
                },
                wgpu::VertexAttribute {
                    format: wgpu::VertexFormat::Float32x2,
                    offset: 8,
                    shader_location: 1,
                },
            ],
        };

        // Normal alpha blending pipeline (premultiplied alpha over)
        let pipeline_normal = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("Compositor Normal Render Pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: std::slice::from_ref(&vertex_buffer_layout),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: target_format,
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });

        // Additive blending pipeline
        let _legacy_pipeline_additive = if false {
            Some(
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("Compositor Additive Render Pipeline"),
                    layout: Some(&pipeline_layout),
                    vertex: wgpu::VertexState {
                        module: &shader,
                        entry_point: Some("vs_main"),
                        compilation_options: Default::default(),
                        buffers: std::slice::from_ref(&vertex_buffer_layout),
                    },
                    fragment: Some(wgpu::FragmentState {
                        module: &shader,
                        entry_point: Some("fs_main"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: target_format,
                            blend: Some(wgpu::BlendState {
                                color: wgpu::BlendComponent {
                                    src_factor: wgpu::BlendFactor::One,
                                    dst_factor: wgpu::BlendFactor::One,
                                    operation: wgpu::BlendOperation::Add,
                                },
                                alpha: wgpu::BlendComponent {
                                    src_factor: wgpu::BlendFactor::One,
                                    dst_factor: wgpu::BlendFactor::One,
                                    operation: wgpu::BlendOperation::Add,
                                },
                            }),
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    primitive: wgpu::PrimitiveState {
                        topology: wgpu::PrimitiveTopology::TriangleList,
                        front_face: wgpu::FrontFace::Ccw,
                        cull_mode: None,
                        ..Default::default()
                    },
                    depth_stencil: None,
                    multisample: wgpu::MultisampleState::default(),
                    multiview: None,
                    cache: None,
                }),
            )
        } else {
            None
        };

        // Multiply blending pipeline
        let _legacy_pipeline_multiply = if false {
            Some(
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("Compositor Multiply Render Pipeline"),
                    layout: Some(&pipeline_layout),
                    vertex: wgpu::VertexState {
                        module: &shader,
                        entry_point: Some("vs_main"),
                        compilation_options: Default::default(),
                        buffers: std::slice::from_ref(&vertex_buffer_layout),
                    },
                    fragment: Some(wgpu::FragmentState {
                        module: &shader,
                        entry_point: Some("fs_main"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: target_format,
                            blend: Some(wgpu::BlendState {
                                color: wgpu::BlendComponent {
                                    src_factor: wgpu::BlendFactor::Dst,
                                    dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                                    operation: wgpu::BlendOperation::Add,
                                },
                                alpha: wgpu::BlendComponent {
                                    src_factor: wgpu::BlendFactor::One,
                                    dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                                    operation: wgpu::BlendOperation::Add,
                                },
                            }),
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    primitive: wgpu::PrimitiveState {
                        topology: wgpu::PrimitiveTopology::TriangleList,
                        front_face: wgpu::FrontFace::Ccw,
                        cull_mode: None,
                        ..Default::default()
                    },
                    depth_stencil: None,
                    multisample: wgpu::MultisampleState::default(),
                    multiview: None,
                    cache: None,
                }),
            )
        } else {
            None
        };

        // Screen blending pipeline
        let _legacy_pipeline_screen = if false {
            Some(
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("Compositor Screen Render Pipeline"),
                    layout: Some(&pipeline_layout),
                    vertex: wgpu::VertexState {
                        module: &shader,
                        entry_point: Some("vs_main"),
                        compilation_options: Default::default(),
                        buffers: std::slice::from_ref(&vertex_buffer_layout),
                    },
                    fragment: Some(wgpu::FragmentState {
                        module: &shader,
                        entry_point: Some("fs_main"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: target_format,
                            blend: Some(wgpu::BlendState {
                                color: wgpu::BlendComponent {
                                    src_factor: wgpu::BlendFactor::One,
                                    dst_factor: wgpu::BlendFactor::OneMinusSrc,
                                    operation: wgpu::BlendOperation::Add,
                                },
                                alpha: wgpu::BlendComponent {
                                    src_factor: wgpu::BlendFactor::One,
                                    dst_factor: wgpu::BlendFactor::OneMinusSrcAlpha,
                                    operation: wgpu::BlendOperation::Add,
                                },
                            }),
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    primitive: wgpu::PrimitiveState {
                        topology: wgpu::PrimitiveTopology::TriangleList,
                        front_face: wgpu::FrontFace::Ccw,
                        cull_mode: None,
                        ..Default::default()
                    },
                    depth_stencil: None,
                    multisample: wgpu::MultisampleState::default(),
                    multiview: None,
                    cache: None,
                }),
            )
        } else {
            None
        };

        // Dual-texture transition pipeline
        let _legacy_pipeline_transition = if false {
            Some(
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("Compositor Transition Render Pipeline"),
                    layout: Some(&transition_pipeline_layout),
                    vertex: wgpu::VertexState {
                        module: &transition_shader,
                        entry_point: Some("vs_main"),
                        compilation_options: Default::default(),
                        buffers: &[vertex_buffer_layout],
                    },
                    fragment: Some(wgpu::FragmentState {
                        module: &transition_shader,
                        entry_point: Some("fs_main"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: target_format,
                            blend: Some(wgpu::BlendState::REPLACE),
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    primitive: wgpu::PrimitiveState {
                        topology: wgpu::PrimitiveTopology::TriangleList,
                        front_face: wgpu::FrontFace::Ccw,
                        cull_mode: None,
                        ..Default::default()
                    },
                    depth_stencil: None,
                    multisample: wgpu::MultisampleState::default(),
                    multiview: None,
                    cache: None,
                }),
            )
        } else {
            None
        };

        // Fullscreen quad [-1..1] with texture UVs [0..1]
        let vertices = &[
            QuadVertex {
                position: [-1.0, 1.0],
                uv: [0.0, 0.0],
            },
            QuadVertex {
                position: [-1.0, -1.0],
                uv: [0.0, 1.0],
            },
            QuadVertex {
                position: [1.0, -1.0],
                uv: [1.0, 1.0],
            },
            QuadVertex {
                position: [-1.0, 1.0],
                uv: [0.0, 0.0],
            },
            QuadVertex {
                position: [1.0, -1.0],
                uv: [1.0, 1.0],
            },
            QuadVertex {
                position: [1.0, 1.0],
                uv: [1.0, 0.0],
            },
        ];

        let quad_vertex_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Compositor Quad Vertex Buffer"),
            contents: bytemuck::cast_slice(vertices),
            usage: wgpu::BufferUsages::VERTEX,
        });

        // Uniform storage is a compositor resource, not a frame resource.
        // The old path allocated one buffer and bind group per layer on every
        // frame, which made the native presentation path spend more time in
        // allocation/descriptor setup than in actual GPU drawing.
        const MAX_COMPOSITOR_LAYERS: usize = 256;
        let uniform_pool = LayerUniformPool::new(device, MAX_COMPOSITOR_LAYERS);
        let uniform_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Compositor Dynamic Layer Uniform Bind Group"),
            layout: &uniform_bind_group_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                    buffer: &uniform_pool.buffer,
                    offset: 0,
                    size: Some(
                        std::num::NonZeroU64::new(std::mem::size_of::<LayerUniforms>() as u64)
                            .expect("LayerUniforms has non-zero size"),
                    ),
                }),
            }],
        });

        let mut staging_ring = StagingRing::new();
        let bytes_per_pixel = 4u32;
        let unpadded_bytes_per_row = width * bytes_per_pixel;
        let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let padded_bytes_per_row = (unpadded_bytes_per_row + align - 1) & !(align - 1);
        let output_buffer_size = (padded_bytes_per_row * height) as wgpu::BufferAddress;
        staging_ring.preallocate(device, output_buffer_size, "Compositor Output Readback");

        Self {
            width,
            height,
            pipeline_normal,
            pipeline_additive: OnceLock::new(),
            pipeline_multiply: OnceLock::new(),
            pipeline_screen: OnceLock::new(),
            pipeline_difference: OnceLock::new(),
            pipeline_darken: OnceLock::new(),
            pipeline_lighten: OnceLock::new(),
            pipeline_color_dodge: OnceLock::new(),
            pipeline_transition: OnceLock::new(),
            pipeline_checkerboard: OnceLock::new(),
            layer_shader: shader,
            transition_shader,
            pipeline_layout,
            transition_pipeline_layout,
            uniform_bind_group_layout,
            texture_bind_group_layout,
            transition_uniform_bind_group_layout,
            transition_texture_bind_group_layout,
            sampler,
            default_identity_lut,
            _default_mask_texture: default_mask_texture,
            default_mask_view,
            target_format,
            quad_vertex_buffer,
            uniform_pool,
            uniform_bind_group,
            staging_ring: std::sync::Mutex::new(staging_ring),
            effect_pack_pipeline: std::sync::Mutex::new(
                super::effect_pack_pipeline::EffectPackPipeline::new(device),
            ),
        }
    }

    /// Runs an Effect Pack pass (or pass-through on failure) using the shared compositor target format.
    /// Used by both preview and export so they match by construction.
    pub fn apply_effect_pack(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        src_tex: &wgpu::Texture,
        dst_tex: &wgpu::Texture,
        wgsl: &str,
        sha256: &str,
        uniforms: &super::effect_pack_pipeline::EffectPackUniforms,
    ) -> bool {
        let mut guard = self
            .effect_pack_pipeline
            .lock()
            .expect("effect_pack_pipeline mutex poisoned");
        guard.render_or_passthrough(
            device,
            queue,
            encoder,
            src_tex,
            dst_tex,
            self.target_format,
            wgsl,
            sha256,
            uniforms,
        )
    }

    /// Returns `(allocation_count, reuse_count)` for the double-buffered staging ring.
    pub fn staging_ring_stats(&self) -> (usize, usize) {
        let ring = self.staging_ring.lock().unwrap();
        (ring.allocation_count(), ring.reuse_count())
    }

    /// Bind group layout helper for diffuse texture + 3D LUT (Group 1)
    pub fn create_layer_texture_bind_group(
        device: &wgpu::Device,
        layout: &wgpu::BindGroupLayout,
        sampler_2d: &wgpu::Sampler,
        diffuse_view: &wgpu::TextureView,
        lut: &GpuLut3D,
        mask_view: &wgpu::TextureView,
        mask_sampler: &wgpu::Sampler,
    ) -> wgpu::BindGroup {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Layer Texture + 3D LUT BindGroup"),
            layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(diffuse_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(sampler_2d),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&lut.view),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::Sampler(&lut.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(mask_view),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::Sampler(mask_sampler),
                },
            ],
        })
    }

    /// Composites multiple timeline layers onto the target texture view in back-to-front Z-order.
    pub fn composite_layers(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        target_view: &wgpu::TextureView,
        layers: &[CompositeLayer],
        clear_color: Option<wgpu::Color>,
    ) -> Result<(), String> {
        self.composite_layers_with_options(device, queue, target_view, layers, clear_color, false)
    }

    /// Composite layers with an optional preview-only transparency backdrop.
    ///
    /// The backdrop is intentionally drawn into the target before the layers
    /// and is never enabled by the normal compositor API. This preserves true
    /// alpha for readback/export while allowing an opaque native preview
    /// surface to show transparent pixels as a checkerboard.
    pub fn composite_layers_with_options(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        target_view: &wgpu::TextureView,
        layers: &[CompositeLayer],
        clear_color: Option<wgpu::Color>,
        draw_checkerboard: bool,
    ) -> Result<(), String> {
        // Sort layer references ascending by z_index (back to front)
        let mut sorted_layers: Vec<&CompositeLayer> = layers.iter().collect();
        sorted_layers.sort_by_key(|l| l.z_index);

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("MultiTrack Composite Encoder"),
        });

        let mut texture_bind_groups = Vec::with_capacity(sorted_layers.len());

        if sorted_layers.len() > self.uniform_pool.max_layers {
            return Err(format!(
                "Compositor layer count {} exceeds the supported maximum {}",
                sorted_layers.len(),
                self.uniform_pool.max_layers
            ));
        }

        for (layer_index, layer) in sorted_layers.iter().enumerate() {
            let lut = layer.lut.unwrap_or(&self.default_identity_lut);

            let mut color_grade = layer.color_grade;
            if layer.lut.is_some() {
                color_grade.has_lut = 1;
                color_grade.lut_size = lut.size as f32;
            }

            let canvas_aspect = if layer.transform.canvas_aspect_ratio.is_finite()
                && layer.transform.canvas_aspect_ratio > 0.0
            {
                layer.transform.canvas_aspect_ratio
            } else {
                1.0
            };
            let sy = if layer.transform.scale_y.abs() > 1e-6 {
                layer.transform.scale_y.abs()
            } else {
                1.0
            };
            let mut chroma_key = layer.chroma_key;
            chroma_key._pad1 = (layer.transform.scale_x.abs() / sy) * canvas_aspect;

            let uniforms = LayerUniforms {
                transform_matrix: layer.transform.to_matrix(),
                crop_margins: layer.crop.to_vec4(),
                opacity: layer.opacity.clamp(0.0, 1.0),
                blend_mode: layer.blend_mode as u32,
                is_premultiplied: if layer.is_premultiplied { 1 } else { 0 },
                grain_seed: layer.chroma_key._pad0,
                color_grade,
                chroma_key,
                body_effect: layer.body_effect,
                // Motion blur: [dx_uv, dy_uv, sample_count, enabled]
                // Zeroed by default; callers set this from the evaluated per-frame
                // velocity vector when clip.motionBlur.enabled is true.
                motion_blur: [0.0, 0.0, 16.0, 0.0],
            };

            self.uniform_pool
                .write_uniforms(queue, layer_index, &uniforms);

            let texture_bind_group = Self::create_layer_texture_bind_group(
                device,
                &self.texture_bind_group_layout,
                &self.sampler,
                layer.texture_view,
                lut,
                layer.mask_view.unwrap_or(&self.default_mask_view),
                &self.sampler,
            );

            texture_bind_groups.push(texture_bind_group);
        }

        {
            let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("MultiTrack Composite Render Pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target_view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: if draw_checkerboard {
                            wgpu::LoadOp::Clear(wgpu::Color::BLACK)
                        } else if let Some(color) = clear_color {
                            wgpu::LoadOp::Clear(color)
                        } else {
                            wgpu::LoadOp::Load
                        },
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
            });

            if draw_checkerboard {
                render_pass.set_pipeline(self.checkerboard_pipeline(device));
                render_pass.draw(0..3, 0..1);
            }

            render_pass.set_vertex_buffer(0, self.quad_vertex_buffer.slice(..));

            for (idx, layer) in sorted_layers.iter().enumerate() {
                let pipeline = self.blend_pipeline(device, layer.blend_mode);

                render_pass.set_pipeline(pipeline);
                render_pass.set_bind_group(
                    0,
                    &self.uniform_bind_group,
                    &[self.uniform_pool.dynamic_offset(idx)],
                );
                render_pass.set_bind_group(1, &texture_bind_groups[idx], &[]);
                render_pass.draw(0..6, 0..1);
            }
        }

        queue.submit(Some(encoder.finish()));
        Ok(())
    }

    /// Primary render helper using default compositor dimensions.
    pub async fn render_to_rgba_bytes(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        layers: &[CompositeLayer<'_>],
        #[cfg(target_arch = "wasm32")] is_gl: bool,
    ) -> Result<Vec<u8>, String> {
        self.render_to_rgba_bytes_with_size(
            device,
            queue,
            self.width,
            self.height,
            layers,
            Some(wgpu::Color::BLACK),
            #[cfg(target_arch = "wasm32")]
            is_gl,
        )
        .await
    }

    /// Render to RGBA byte buffer with explicit dimensions and custom clear color.
    pub async fn render_to_rgba_bytes_with_size(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        layers: &[CompositeLayer<'_>],
        clear_color: Option<wgpu::Color>,
        #[cfg(target_arch = "wasm32")] is_gl: bool,
    ) -> Result<Vec<u8>, String> {
        self.render_to_rgba_bytes_with_size_timed(
            device,
            queue,
            width,
            height,
            layers,
            clear_color,
            #[cfg(target_arch = "wasm32")]
            is_gl,
        )
        .await
        .map(|(bytes, _, _, _)| bytes)
    }

    /// Render to RGBA bytes and return CPU-observable composition and readback
    /// durations. The readback duration includes GPU completion/map latency.
    pub async fn render_to_rgba_bytes_with_size_timed(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        layers: &[CompositeLayer<'_>],
        clear_color: Option<wgpu::Color>,
        #[cfg(target_arch = "wasm32")] is_gl: bool,
    ) -> Result<(Vec<u8>, u64, u64, u64), String> {
        let texture_desc = wgpu::TextureDescriptor {
            label: Some("Compositor Render Target"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: self.target_format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        };

        let target_texture = device.create_texture(&texture_desc);
        let target_view = target_texture.create_view(&wgpu::TextureViewDescriptor::default());

        let compose_started = Instant::now();
        self.composite_layers(device, queue, &target_view, layers, clear_color)?;
        let compose_us = compose_started.elapsed().as_micros() as u64;
        let readback_started = Instant::now();

        let bytes_per_pixel = 4u32;
        let unpadded_bytes_per_row = width * bytes_per_pixel;
        let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let padded_bytes_per_row = (unpadded_bytes_per_row + align - 1) & !(align - 1);
        let output_buffer_size = (padded_bytes_per_row * height) as wgpu::BufferAddress;

        let output_buffer = {
            let mut ring = self.staging_ring.lock().unwrap();
            ring.acquire(device, output_buffer_size, "Compositor Output Readback")
        };

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("Readback Copy Encoder"),
        });

        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &target_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &output_buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded_bytes_per_row),
                    rows_per_image: Some(height),
                },
            },
            texture_desc.size,
        );

        queue.submit(Some(encoder.finish()));

        // This bracket distinguishes command encoding/submission from the
        // driver-visible wait for GPU completion and CPU mapping. It is a
        // coarse CPU-side measurement when timestamp queries are unavailable.
        let map_started = Instant::now();
        let buffer_slice = output_buffer.slice(..);

        // map_async bridges a GPU callback into async/await. The two targets
        // need different channel primitives:
        //
        // Native (tokio): tokio::sync::oneshot is a real Future with Waker
        //   semantics — .await suspends without blocking the thread while
        //   asynchronous polling with Maintain::Poll drives completion.
        //
        // WASM (browser): tokio is unavailable. futures::channel::oneshot is
        //   also a real Future/Waker channel and works correctly on the
        //   single-threaded browser main thread. device.poll() is a no-op on
        //   WASM — wgpu-on-WebGPU fires the map_async callback as a JS
        //   microtask when the GPU work completes, and .await yields to the
        //   event loop so that microtask can run before we try to read.
        //
        // Do NOT use std::sync::Mutex here: a bare lock().unwrap().take()
        //   after poll() runs before the JS microtask callback on WASM and
        //   always returns None (fast-fail, not deadlock, but still wrong).

        #[cfg(not(target_arch = "wasm32"))]
        let map_err: Result<(), String> = {
            let (sender, mut receiver) = tokio::sync::oneshot::channel();
            buffer_slice.map_async(wgpu::MapMode::Read, move |result| {
                let _ = sender.send(result);
            });

            // Asynchronous non-blocking poll with cooperative yields
            device.poll(wgpu::Maintain::Poll);
            let mut spins = 0usize;
            loop {
                match receiver.try_recv() {
                    Ok(res) => {
                        break res.map_err(|e| format!("Buffer map async error: {:?}", e));
                    }
                    Err(tokio::sync::oneshot::error::TryRecvError::Closed) => {
                        break Err("Buffer map channel dropped unexpectedly".to_string());
                    }
                    Err(tokio::sync::oneshot::error::TryRecvError::Empty) => {
                        spins += 1;
                        if spins > 2000 {
                            device.poll(wgpu::Maintain::Wait);
                            break receiver
                                .await
                                .map_err(|e| format!("Channel error: {}", e))
                                .and_then(|res| {
                                    res.map_err(|e| format!("Buffer map error: {:?}", e))
                                });
                        }
                        if spins.is_multiple_of(10) {
                            tokio::time::sleep(std::time::Duration::from_micros(100)).await;
                        } else {
                            tokio::task::yield_now().await;
                        }
                        device.poll(wgpu::Maintain::Poll);
                    }
                }
            }
        };

        #[cfg(target_arch = "wasm32")]
        let map_err: Result<(), String> = {
            // On WebGPU: the callback fires as a JS microtask → need .await.
            // On WebGL2/ANGLE: the GL backend maps synchronously inside
            // map_async — the callback fires before map_async returns, so
            // futures::channel::oneshot + .await hangs forever because nothing
            // drives the future on the single-threaded WASM main thread.
            //
            // Distinguish at runtime using the backend string stored in GpuContext.
            // This avoids any compile-time cfg chain and correctly handles the
            // case where the same binary runs both paths (e.g. "Force WebGL2" test).

            if !is_gl {
                // WebGPU path: callback is a JS microtask, .await yields to the loop.
                let (sender, receiver) = futures::channel::oneshot::channel();
                buffer_slice.map_async(wgpu::MapMode::Read, move |result| {
                    let _ = sender.send(result);
                });
                device.poll(wgpu::Maintain::Poll);
                receiver
                    .await
                    .map_err(|e| e.to_string())?
                    .map_err(|e| e.to_string())?;
            } else {
                // WebGL2/ANGLE path: callback fires synchronously inside map_async.
                // Mutex flag is Some() immediately — no async needed.
                let flag = std::sync::Arc::new(std::sync::Mutex::new(
                    None::<Result<(), wgpu::BufferAsyncError>>,
                ));
                let flag_cb = flag.clone();
                buffer_slice.map_async(wgpu::MapMode::Read, move |result| {
                    *flag_cb.lock().unwrap() = Some(result);
                });
                device.poll(wgpu::Maintain::Wait);
                flag.lock()
                    .unwrap()
                    .take()
                    .ok_or_else(|| "GL map_async callback was not invoked".to_string())?
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        };

        map_err?;
        let map_wait_us = map_started.elapsed().as_micros() as u64;

        let mapped_range = buffer_slice.get_mapped_range();
        let mut unpadded_rgba = Vec::with_capacity((width * height * bytes_per_pixel) as usize);

        for row in 0..height {
            let start = (row * padded_bytes_per_row) as usize;
            let end = start + unpadded_bytes_per_row as usize;
            unpadded_rgba.extend_from_slice(&mapped_range[start..end]);
        }

        drop(mapped_range);
        output_buffer.unmap();

        Ok((
            unpadded_rgba,
            compose_us,
            readback_started.elapsed().as_micros() as u64,
            map_wait_us,
        ))
    }

    /// Composites a dual-texture transition (from -> to) onto the target view.
    #[allow(clippy::too_many_arguments)]
    pub fn composite_transition(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        target_view: &wgpu::TextureView,
        from_view: &wgpu::TextureView,
        to_view: &wgpu::TextureView,
        uniforms: &TransitionUniforms,
        clear_color: Option<wgpu::Color>,
    ) -> Result<(), String> {
        let uniform_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("Transition Uniform Buffer"),
            contents: bytemuck::bytes_of(uniforms),
            usage: wgpu::BufferUsages::UNIFORM,
        });

        let uniform_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Transition Uniform Bind Group"),
            layout: &self.transition_uniform_bind_group_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform_buf.as_entire_binding(),
            }],
        });

        let texture_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("Transition Dual Texture Bind Group"),
            layout: &self.transition_texture_bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(from_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(to_view),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
            ],
        });

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("Transition Composite Encoder"),
        });

        {
            let mut render_pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Transition Render Pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target_view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: if let Some(color) = clear_color {
                            wgpu::LoadOp::Clear(color)
                        } else {
                            wgpu::LoadOp::Load
                        },
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
            });

            render_pass.set_vertex_buffer(0, self.quad_vertex_buffer.slice(..));
            render_pass.set_pipeline(self.transition_pipeline(device));
            render_pass.set_bind_group(0, &uniform_bind_group, &[]);
            render_pass.set_bind_group(1, &texture_bind_group, &[]);
            render_pass.draw(0..6, 0..1);
        }

        queue.submit(Some(encoder.finish()));
        Ok(())
    }

    /// Render a dual-texture transition to RGBA bytes.
    #[allow(clippy::too_many_arguments)]
    pub async fn render_transition_to_rgba_bytes(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        from_view: &wgpu::TextureView,
        to_view: &wgpu::TextureView,
        uniforms: &TransitionUniforms,
        #[cfg(target_arch = "wasm32")] is_gl: bool,
    ) -> Result<Vec<u8>, String> {
        self.render_transition_to_rgba_bytes_timed(
            device,
            queue,
            width,
            height,
            from_view,
            to_view,
            uniforms,
            #[cfg(target_arch = "wasm32")]
            is_gl,
        )
        .await
        .map(|(bytes, _, _, _)| bytes)
    }

    /// Render a transition and return CPU-observable composition and readback
    /// durations.
    #[allow(clippy::too_many_arguments)]
    pub async fn render_transition_to_rgba_bytes_timed(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        from_view: &wgpu::TextureView,
        to_view: &wgpu::TextureView,
        uniforms: &TransitionUniforms,
        #[cfg(target_arch = "wasm32")] is_gl: bool,
    ) -> Result<(Vec<u8>, u64, u64, u64), String> {
        self.render_transition_with_overlays_to_rgba_bytes_timed(
            device,
            queue,
            width,
            height,
            from_view,
            to_view,
            uniforms,
            &[],
            Some(wgpu::Color::BLACK),
            #[cfg(target_arch = "wasm32")]
            is_gl,
        )
        .await
    }

    /// Render a transition with text/overlay layers on top and return CPU-observable
    /// composition and readback durations.
    #[allow(clippy::too_many_arguments)]
    pub async fn render_transition_with_overlays_to_rgba_bytes_timed(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        from_view: &wgpu::TextureView,
        to_view: &wgpu::TextureView,
        uniforms: &TransitionUniforms,
        overlays: &[CompositeLayer<'_>],
        clear_color: Option<wgpu::Color>,
        #[cfg(target_arch = "wasm32")] is_gl: bool,
    ) -> Result<(Vec<u8>, u64, u64, u64), String> {
        let texture_desc = wgpu::TextureDescriptor {
            label: Some("Transition Render Target"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: self.target_format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        };

        let target_texture = device.create_texture(&texture_desc);
        let target_view = target_texture.create_view(&wgpu::TextureViewDescriptor::default());

        let compose_started = Instant::now();
        self.composite_transition(
            device,
            queue,
            &target_view,
            from_view,
            to_view,
            uniforms,
            clear_color.or(Some(wgpu::Color::BLACK)),
        )?;

        if !overlays.is_empty() {
            self.composite_layers(device, queue, &target_view, overlays, None)?;
        }
        let compose_us = compose_started.elapsed().as_micros() as u64;
        let readback_started = Instant::now();

        let bytes_per_pixel = 4u32;
        let unpadded_bytes_per_row = width * bytes_per_pixel;
        let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let padded_bytes_per_row = (unpadded_bytes_per_row + align - 1) & !(align - 1);
        let output_buffer_size = (padded_bytes_per_row * height) as wgpu::BufferAddress;

        let output_buffer = {
            let mut ring = self.staging_ring.lock().unwrap();
            ring.acquire(device, output_buffer_size, "Transition Output Readback")
        };

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("Transition Readback Encoder"),
        });

        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &target_texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &output_buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded_bytes_per_row),
                    rows_per_image: Some(height),
                },
            },
            texture_desc.size,
        );

        queue.submit(Some(encoder.finish()));

        // See the non-transition path above. This is deliberately measured
        // around map_async rather than attributed to IPC.
        let map_started = Instant::now();
        let buffer_slice = output_buffer.slice(..);

        // map_async bridges a GPU callback into async/await. The two targets
        // need different channel primitives:
        //
        // Native (tokio): tokio::sync::oneshot is a real Future with Waker
        //   semantics — .await suspends without blocking the thread while
        //   asynchronous polling with Maintain::Poll drives completion.
        //
        // WASM (browser): tokio is unavailable. futures::channel::oneshot is
        //   also a real Future/Waker channel and works correctly on the
        //   single-threaded browser main thread. device.poll() is a no-op on
        //   WASM — wgpu-on-WebGPU fires the map_async callback as a JS
        //   microtask when the GPU work completes, and .await yields to the
        //   event loop so that microtask can run before we try to read.
        //
        // Do NOT use std::sync::Mutex here: a bare lock().unwrap().take()
        //   after poll() runs before the JS microtask callback on WASM and
        //   always returns None (fast-fail, not deadlock, but still wrong).

        #[cfg(not(target_arch = "wasm32"))]
        let map_err: Result<(), String> = {
            let (sender, mut receiver) = tokio::sync::oneshot::channel();
            buffer_slice.map_async(wgpu::MapMode::Read, move |result| {
                let _ = sender.send(result);
            });

            // Asynchronous non-blocking poll with cooperative yields
            device.poll(wgpu::Maintain::Poll);
            let mut spins = 0usize;
            loop {
                match receiver.try_recv() {
                    Ok(res) => {
                        break res.map_err(|e| format!("Buffer map async error: {:?}", e));
                    }
                    Err(tokio::sync::oneshot::error::TryRecvError::Closed) => {
                        break Err("Buffer map channel dropped unexpectedly".to_string());
                    }
                    Err(tokio::sync::oneshot::error::TryRecvError::Empty) => {
                        spins += 1;
                        if spins > 2000 {
                            device.poll(wgpu::Maintain::Wait);
                            break receiver
                                .await
                                .map_err(|e| format!("Channel error: {}", e))
                                .and_then(|res| {
                                    res.map_err(|e| format!("Buffer map error: {:?}", e))
                                });
                        }
                        if spins.is_multiple_of(10) {
                            tokio::time::sleep(std::time::Duration::from_micros(100)).await;
                        } else {
                            tokio::task::yield_now().await;
                        }
                        device.poll(wgpu::Maintain::Poll);
                    }
                }
            }
        };

        #[cfg(target_arch = "wasm32")]
        let map_err: Result<(), String> = {
            // On WebGPU: the callback fires as a JS microtask → need .await.
            // On WebGL2/ANGLE: the GL backend maps synchronously inside
            // map_async — the callback fires before map_async returns, so
            // futures::channel::oneshot + .await hangs forever because nothing
            // drives the future on the single-threaded WASM main thread.
            //
            // Distinguish at runtime using the backend string stored in GpuContext.
            // This avoids any compile-time cfg chain and correctly handles the
            // case where the same binary runs both paths (e.g. "Force WebGL2" test).

            if !is_gl {
                // WebGPU path: callback is a JS microtask, .await yields to the loop.
                let (sender, receiver) = futures::channel::oneshot::channel();
                buffer_slice.map_async(wgpu::MapMode::Read, move |result| {
                    let _ = sender.send(result);
                });
                device.poll(wgpu::Maintain::Poll);
                receiver
                    .await
                    .map_err(|e| e.to_string())?
                    .map_err(|e| e.to_string())?;
            } else {
                // WebGL2/ANGLE path: callback fires synchronously inside map_async.
                // Mutex flag is Some() immediately — no async needed.
                let flag = std::sync::Arc::new(std::sync::Mutex::new(
                    None::<Result<(), wgpu::BufferAsyncError>>,
                ));
                let flag_cb = flag.clone();
                buffer_slice.map_async(wgpu::MapMode::Read, move |result| {
                    *flag_cb.lock().unwrap() = Some(result);
                });
                device.poll(wgpu::Maintain::Wait);
                flag.lock()
                    .unwrap()
                    .take()
                    .ok_or_else(|| "GL map_async callback was not invoked".to_string())?
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        };

        map_err?;
        let map_wait_us = map_started.elapsed().as_micros() as u64;

        let mapped_range = buffer_slice.get_mapped_range();
        let mut unpadded_rgba = Vec::with_capacity((width * height * bytes_per_pixel) as usize);

        for row in 0..height {
            let start = (row * padded_bytes_per_row) as usize;
            let end = start + unpadded_bytes_per_row as usize;
            unpadded_rgba.extend_from_slice(&mapped_range[start..end]);
        }

        drop(mapped_range);
        output_buffer.unmap();

        Ok((
            unpadded_rgba,
            compose_us,
            readback_started.elapsed().as_micros() as u64,
            map_wait_us,
        ))
    }
}

// multi_track_blend.wgsl — GPU Multi-Track Compositor Shader
// Handles layer transform, crop boundaries, opacity, chroma key (UltraKey), color grading, and 3D LUT sampling.

struct ChromaKeyUniforms {
    key_color: vec3<f32>,       // Target key color in linear sRGB (e.g., [0.0, 1.0, 0.0])
    tolerance: f32,             // Inner core radius [0.0, 1.0]
    smoothness: f32,            // Edge softness / feather width [0.0, 1.0]
    despill_amount: f32,        // Spill suppression strength [0.0, 1.0]
    despill_balance: f32,       // 0.0 (bias Red) to 1.0 (bias Blue), default 0.5
    matte_pedestal: f32,        // Black-point clip [0.0, 0.5]
    matte_highlight: f32,       // White-point clip [0.5, 1.0]
    enabled: u32,               // 0: Disabled, 1: Enabled
    _pad0: f32,
    _pad1: f32, // Rendered quad aspect ratio (width / height) populated by compositor
};

struct ColorGradeUniforms {
    // Basic Adjustments
    exposure: f32,       // EV stops [-3.0, 3.0], default 0.0
    contrast: f32,       // [0.0, 2.0], default 1.0
    saturation: f32,     // [0.0, 2.0], default 1.0
    temperature: f32,    // Kelvin shift [-1.0, 1.0], default 0.0
    tint: f32,           // Green-Magenta shift [-1.0, 1.0], default 0.0

    // Clypra Studio ColorAdjustments controls
    brightness: f32,     // Additive offset [-1.0, 1.0]
    sepia: f32,          // Mix amount [0.0, 1.0]
    grayscale: f32,      // Mix amount [0.0, 1.0]
    hue_rotate: f32,     // Radians
    vignette: f32,       // Edge darkening [0.0, 1.0]
    invert: f32,         // Mix amount [0.0, 1.0]
    grain_intensity: f32,
    grain_size: f32,

    // 3D LUT Parameters
    lut_intensity: f32,  // Blend factor [0.0, 1.0], default 1.0
    lut_size: f32,       // e.g., 33.0
    has_lut: u32,        // 0: Disabled, 1: Enabled
    blur_strength: f32,  // 0: Disabled, 1: Enabled
    blur_radius: f32,    // Radius in source pixels
    pixelate_size: f32,  // Pixel block size as fraction of output width (px_at_1080p / 1920.0)
    scanline_count: f32,
    scanline_intensity: f32,
    rgb_split_x: f32,    // Channel offset in source pixels
    rgb_split_y: f32,
    vibrance_amount: f32,
    vibrance_protected_hue_r: f32,
    vibrance_protected_hue_g: f32,
    vibrance_protected_hue_b: f32,
    lift: f32,
    cross_process_amount: f32,
    // Tonal range luma adjustments [-1.0, 1.0], 0.0 = neutral
    highlights: f32,         // Reduce/boost bright tones
    shadows: f32,            // Reduce/boost dark tones
    whites: f32,             // Hard clip ceiling
    blacks: f32,             // Hard clip floor
    fade: f32,               // Mix towards mid-gray [0.0, 1.0]
    compare_wipe_px: f32,    // Screen-space X threshold (< 0 disables before/after wipe)
    lut_protect_skin_tone: f32, // 0.0 = off, 1.0 = dampen LUT on skin tones (reuses 4-byte align slot)
    channel_mix: vec4<f32>, // RGB weights + enabled flag
    duotone_dark: vec4<f32>, // RGB + enabled flag
    duotone_light: vec4<f32>, // RGB + padding
    shadow_tint: vec4<f32>, // RGB + strength
    highlight_tint: vec4<f32>, // RGB + strength
    split_params: vec4<f32>, // balance + padding
    glow_color_strength: vec4<f32>, // RGB + strength
    glow_params: vec4<f32>, // radius + padding
    flash_color_strength: vec4<f32>, // RGB + strength
    temporal_effects: vec4<f32>, // flicker, strobe frequency/time/strength
    light_leak_color_strength: vec4<f32>, // RGB + strength
    light_leak_params: vec4<f32>, // angle, time + padding
    glitch_params: vec4<f32>, // intensity, time, slice count, color shift
    distortion_params: vec4<f32>, // type, strength, time, frequency
    fire_params: vec4<f32>, // height, particle count, intensity, time
    fire_color_1: vec4<f32>,
    fire_color_2: vec4<f32>,
    fire_color_3: vec4<f32>,
    particle_params: vec4<f32>, // count, size, drift speed, intensity
    particle_color: vec4<f32>, // RGB + mode/fade flag
    particle_time: vec4<f32>, // time + padding
    chromatic_params: vec4<f32>, // amount, angle_degrees, edge_feather, enabled_flag
    // Per-channel HSL (8 color ranges: red/orange/yellow/green/cyan/blue/purple/magenta)
    // Each vec4: [hue_offset_rad, sat_offset (-1..1), bri_offset (-1..1), center_hue_rad]
    // Layout: hsl_channel_count(u32) + 3×f32 pad = 16 bytes, then 8×vec4 = 128 bytes
    hsl_channel_count: u32,
    // Geometric clip mask reusing the 12-byte alignment slot (zero size change):
    // mask_shape: 0=off, 1=rect, 2=circle, 3=split (negative = inverted)
    mask_shape: f32,
    mask_size: f32,
    mask_feather: f32,
    hsl_channels: array<vec4<f32>, 8>,
    // Color Curves LUT: 16 knots (x = i / 15.0), each vec4 = [R, G, B, Master].
    curves_enabled: u32,
    // Skin retouch reusing the 12-byte alignment slot (zero size change).
    retouch_smooth: f32,
    retouch_brighten: f32,
    retouch_warmth: f32,
    curve_lut: array<vec4<f32>, 16>,
};

struct LayerUniforms {
    transform_matrix: mat4x4<f32>,
    crop_margins: vec4<f32>, // [Left, Top, Right, Bottom]
    opacity: f32,
    blend_mode: u32,
    is_premultiplied: u32,
    grain_seed: f32,
    color_grade: ColorGradeUniforms,
    chroma_key: ChromaKeyUniforms,
    body_effect: BodyEffectUniforms,
    /// [displacement_x, displacement_y, sample_count, enabled(0=off, 1=on)]
    /// displacement is in UV-space units (0..1 range maps to texture extents)
    motion_blur: vec4<f32>,
};

struct BodyEffectUniforms {
    color: vec4<f32>, // RGB + padding
    params: vec4<f32>, // renderer type, strength, radius, time
};

@group(0) @binding(0) var<uniform> layer: LayerUniforms;
@group(1) @binding(0) var t_diffuse: texture_2d<f32>;
@group(1) @binding(1) var s_diffuse: sampler;
@group(1) @binding(2) var t_lut_3d: texture_3d<f32>;
@group(1) @binding(3) var s_lut_3d: sampler;
@group(1) @binding(4) var t_mask: texture_2d<f32>;
@group(1) @binding(5) var s_mask: sampler;

struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) uv: vec2<f32>,
};

struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(in: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    out.clip_position = layer.transform_matrix * vec4<f32>(in.position, 0.0, 1.0);
    out.uv = in.uv;
    return out;
}

// Converts standard RGB to ITU-R BT.709 YCbCr space
fn rgb_to_ycbcr(rgb: vec3<f32>) -> vec3<f32> {
    let y  =  0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
    let cb = -0.1146 * rgb.r - 0.3854 * rgb.g + 0.5000 * rgb.b;
    let cr =  0.5000 * rgb.r - 0.4542 * rgb.g - 0.0458 * rgb.b;
    return vec3<f32>(y, cb, cr);
}

// Suppresses green/blue spill on semi-transparent and foreground edge pixels
fn apply_despill(rgb: vec3<f32>, key_color: vec3<f32>, amount: f32, balance: f32) -> vec3<f32> {
    if (amount <= 0.0) {
        return rgb;
    }

    var despilled = rgb;

    // Green Screen Despill
    if (key_color.g > max(key_color.r, key_color.b)) {
        let limit = mix(rgb.r, rgb.b, balance);
        if (rgb.g > limit) {
            let excess = (rgb.g - limit) * amount;
            despilled.g = rgb.g - excess;
        }
    } 
    // Blue Screen Despill
    else if (key_color.b > max(key_color.r, key_color.b)) {
        let limit = mix(rgb.r, rgb.b, balance);
        if (rgb.b > limit) {
            let excess = (rgb.b - limit) * amount;
            despilled.b = rgb.b - excess;
        }
    }

    return clamp(despilled, vec3<f32>(0.0), vec3<f32>(1.0));
}

// Executes the complete UltraKey extraction pipeline
fn process_chroma_key(
    raw_color: vec4<f32>,
    config: ChromaKeyUniforms
) -> vec4<f32> {
    if (config.enabled == 0u || raw_color.a <= 0.0) {
        return raw_color;
    }

    let input_rgb = raw_color.rgb;

    // 1. Convert sample and key target to chrominance coordinates
    let pixel_ycbcr = rgb_to_ycbcr(input_rgb);
    let key_ycbcr   = rgb_to_ycbcr(config.key_color);

    // 2. Measure Euclidean distance in Cb-Cr chromatic plane
    let chroma_dist = distance(pixel_ycbcr.yz, key_ycbcr.yz);

    // 3. Analytical Softness / Feathering (Smoothstep transition)
    let lower_bound = config.tolerance;
    let upper_bound = config.tolerance + max(config.smoothness, 1e-4);
    var raw_alpha = smoothstep(lower_bound, upper_bound, chroma_dist);

    // 4. Matte Cleanup (Levels / Black & White Clips)
    let pedestal  = config.matte_pedestal;
    let highlight = max(config.matte_highlight, pedestal + 1e-4);
    let clean_alpha = clamp((raw_alpha - pedestal) / (highlight - pedestal), 0.0, 1.0);

    let final_alpha = raw_color.a * clean_alpha;

    if (final_alpha <= 0.0001) {
        return vec4<f32>(0.0, 0.0, 0.0, 0.0);
    }

    // 5. Background Color Despill Suppression
    let despilled_rgb = apply_despill(
        input_rgb,
        config.key_color,
        config.despill_amount,
        config.despill_balance
    );

    return vec4<f32>(despilled_rgb, final_alpha);
}

// Applies White Balance (Color Temperature & Tint)
fn apply_white_balance(color: vec3<f32>, temp: f32, tint: f32) -> vec3<f32> {
    // Temperature: Shifts Blue to Orange/Amber
    let temp_shift = vec3<f32>(1.0 + temp * 0.2, 1.0, 1.0 - temp * 0.2);
    // Tint: Shifts Green to Magenta
    let tint_shift = vec3<f32>(1.0 + tint * 0.1, 1.0 - tint * 0.1, 1.0 + tint * 0.1);
    return clamp(color * temp_shift * tint_shift, vec3<f32>(0.0), vec3<f32>(1.0));
}

// Standard ITU-R BT.709 Rec.709 Luma
fn get_luminance(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn hue_rotate_color(color: vec3<f32>, angle: f32) -> vec3<f32> {
    let axis = vec3<f32>(0.57735, 0.57735, 0.57735);
    let c = cos(angle);
    return color * c + cross(axis, color) * sin(angle) + axis * dot(axis, color) * (1.0 - c);
}

fn film_grain(uv: vec2<f32>, size: f32) -> f32 {
    return fract(sin(dot(uv * size, vec2<f32>(12.9898, 78.233))) * 43758.5453);
}

fn rgb_to_hsv(color: vec3<f32>) -> vec3<f32> {
    let k = vec4<f32>(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    let p = mix(vec4<f32>(color.bg, k.wz), vec4<f32>(color.gb, k.xy), step(color.b, color.g));
    let q = mix(vec4<f32>(p.xyw, color.r), vec4<f32>(color.r, p.yzx), step(p.x, color.r));
    let d = q.x - min(q.w, q.y);
    let e = 1.0e-10;
    return vec3<f32>(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

fn hsv_to_rgb(color: vec3<f32>) -> vec3<f32> {
    let k = vec4<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    let p = abs(fract(color.xxx + k.xyz) * 6.0 - k.www);
    return color.z * mix(k.xxx, clamp(p - k.xxx, vec3<f32>(0.0), vec3<f32>(1.0)), color.y);
}

// ---------------------------------------------------------------------------
// Smooth Gaussian blur — two fully-independent 1-D passes averaged together.
//
// Why independent passes?  A true separable blur feeds the H-pass output into
// the V-pass, which requires two render targets.  In a single-pass shader we
// approximate it by running H and V each against the *original* texture and
// averaging the two blurred results.  Averaging eliminates the directional
// streaking that appeared when the V-pass used the H-blurred centre tap mixed
// with raw vertical samples.
//
// Coverage:  each pass uses 17 taps (±8 steps).  Step size = radius / 8 px,
// so the kernel spans ±radius pixels — wide enough to match  blur
// at the preset radii (40 / 80 / 120 / 180 px).
//
// Weights:  Gaussian with σ = 3 (in tap units), pre-normalised so the 17-tap
// sum equals exactly 1.0.
// ---------------------------------------------------------------------------
fn sample_blurred_color(uv: vec2<f32>, radius: f32) -> vec4<f32> {
    let dim = vec2<f32>(textureDimensions(t_diffuse));
    // One step in UV space; 8 steps cover the full requested radius.
    let s = (radius / 8.0) / max(dim, vec2<f32>(1.0));

    // Gaussian weights for taps 0–8 (σ=3 in tap units).
    // w[i] ∝ exp(-0.5*(i/3)²), normalised so sum over ±8 = 1.0.
    let w0 = 0.13298;
    let w1 = 0.12579;
    let w2 = 0.10648;
    let w3 = 0.08056;
    let w4 = 0.05467;
    let w5 = 0.03318;
    let w6 = 0.01808;
    let w7 = 0.00882;
    let w8 = 0.00386;
    // 1-D kernel sum = w0 + 2*(w1+w2+w3+w4+w5+w6+w7+w8) ≈ 1.0

    // --- Horizontal 1-D blur (samples along X only, original texture) ---
    var hb = textureSampleLevel(t_diffuse, s_diffuse, uv, 0.0) * w0;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>( s.x * 1.0, 0.0), 0.0) * w1;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(-s.x * 1.0, 0.0), 0.0) * w1;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>( s.x * 2.0, 0.0), 0.0) * w2;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(-s.x * 2.0, 0.0), 0.0) * w2;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>( s.x * 3.0, 0.0), 0.0) * w3;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(-s.x * 3.0, 0.0), 0.0) * w3;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>( s.x * 4.0, 0.0), 0.0) * w4;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(-s.x * 4.0, 0.0), 0.0) * w4;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>( s.x * 5.0, 0.0), 0.0) * w5;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(-s.x * 5.0, 0.0), 0.0) * w5;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>( s.x * 6.0, 0.0), 0.0) * w6;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(-s.x * 6.0, 0.0), 0.0) * w6;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>( s.x * 7.0, 0.0), 0.0) * w7;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(-s.x * 7.0, 0.0), 0.0) * w7;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>( s.x * 8.0, 0.0), 0.0) * w8;
    hb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(-s.x * 8.0, 0.0), 0.0) * w8;

    // --- Vertical 1-D blur (samples along Y only, same original texture) ---
    var vb = textureSampleLevel(t_diffuse, s_diffuse, uv, 0.0) * w0;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0,  s.y * 1.0), 0.0) * w1;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0, -s.y * 1.0), 0.0) * w1;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0,  s.y * 2.0), 0.0) * w2;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0, -s.y * 2.0), 0.0) * w2;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0,  s.y * 3.0), 0.0) * w3;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0, -s.y * 3.0), 0.0) * w3;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0,  s.y * 4.0), 0.0) * w4;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0, -s.y * 4.0), 0.0) * w4;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0,  s.y * 5.0), 0.0) * w5;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0, -s.y * 5.0), 0.0) * w5;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0,  s.y * 6.0), 0.0) * w6;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0, -s.y * 6.0), 0.0) * w6;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0,  s.y * 7.0), 0.0) * w7;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0, -s.y * 7.0), 0.0) * w7;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0,  s.y * 8.0), 0.0) * w8;
    vb += textureSampleLevel(t_diffuse, s_diffuse, uv + vec2<f32>(0.0, -s.y * 8.0), 0.0) * w8;

    // Average the two independent 1-D blurs.  Each already sums to ~1.0,
    // so the average is correctly normalised without any extra division.
    return (hb + vb) * 0.5;
}

// -----------------------------------------------------------------------------
// Chromatic Aberration: directional RGB channel offset with optical edge feathering
// -----------------------------------------------------------------------------
fn apply_chromatic_aberration(
    uv: vec2<f32>,
    amount: f32,
    angle_degrees: f32,
    edge_feather: f32,
    source_dimensions: vec2<f32>
) -> vec4<f32> {
    let rad = angle_degrees * 0.0174532925; // radians (PI / 180.0)
    let dir = vec2<f32>(cos(rad), sin(rad));
    let dist_from_center = length(uv - vec2<f32>(0.5)) * 2.0;
    let feather_factor = mix(1.0, smoothstep(0.0, 1.0, dist_from_center), clamp(edge_feather, 0.0, 1.0));
    let offset = (dir * amount * feather_factor) / max(source_dimensions, vec2<f32>(1.0));

    let r = textureSampleLevel(t_diffuse, s_diffuse, clamp(uv + offset, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).r;
    let g = textureSampleLevel(t_diffuse, s_diffuse, uv, 0.0).g;
    let b = textureSampleLevel(t_diffuse, s_diffuse, clamp(uv - offset, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).b;
    let a = textureSampleLevel(t_diffuse, s_diffuse, uv, 0.0).a;
    return vec4<f32>(r, g, b, a);
}

fn sample_body_mask(uv: vec2<f32>) -> f32 {
    // textureSampleLevel (explicit LOD=0) is used here instead of textureSample
    // because this function is called from non-uniform control flow
    // (inside a loop gated by cell_index < count). WebGPU's validator requires
    // that textureSample only appears in uniform control flow; the explicit-LOD
    // variant has no such restriction and produces identical output at LOD 0.
    return textureSampleLevel(t_mask, s_mask, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).a;
}

// Bounds-checked mask read for radial glow taps so samples past frame edges
// fade to zero instead of smearing the clamped border pixel inward.
fn sample_body_mask_bounded(uv: vec2<f32>) -> f32 {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        return 0.0;
    }
    return textureSampleLevel(t_mask, s_mask, uv, 0.0).a;
}

// Stable pseudo-random values keep body particles deterministic for a given
// cell/time without uploading a particle buffer from the frontend.
fn hash12(p: vec2<f32>) -> f32 {
    var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
    p3 += vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
    return fract((p3.x + p3.y) * p3.z);
}

fn screen_blend(base: vec3<f32>, overlay: vec3<f32>, amount: f32) -> vec3<f32> {
    let bounded_amount = clamp(amount, 0.0, 1.0);
    let screen = vec3<f32>(1.0) - (vec3<f32>(1.0) - base) * (vec3<f32>(1.0) - overlay);
    return mix(base, screen, bounded_amount);
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    // 1. Branch-Free Crop Margin Clipping
    let crop = layer.crop_margins;
    if (in.uv.x < crop.x || in.uv.x > (1.0 - crop.z) ||
        in.uv.y < crop.y || in.uv.y > (1.0 - crop.w)) {
        discard;
    }

    // 1a. Before/After Compare Wipe (preview-only): pixels left of compare_wipe_px
    // render the raw ungraded/uneffected source frame.
    if (layer.color_grade.compare_wipe_px >= 0.0 && in.clip_position.x < layer.color_grade.compare_wipe_px) {
        let raw_sample = textureSampleLevel(t_diffuse, s_diffuse, in.uv, 0.0);
        if (raw_sample.a <= 0.0001) {
            discard;
        }
        let out_alpha = raw_sample.a * layer.opacity;
        if (out_alpha <= 0.0001) {
            discard;
        }
        return vec4<f32>(raw_sample.rgb, out_alpha);
    }

    var sample_uv = in.uv;
    let source_dimensions = vec2<f32>(textureDimensions(t_diffuse));
    if (layer.color_grade.glitch_params.x > 0.0 && layer.color_grade.glitch_params.z > 0.0) {
        let slice_count = max(1.0, layer.color_grade.glitch_params.z);
        let slice = floor(in.uv.y * slice_count);
        let burst = hash12(vec2<f32>(slice, floor(layer.color_grade.glitch_params.y * 24.0)));
        let offset = (burst - 0.5) * 2.0 * layer.color_grade.glitch_params.x * layer.color_grade.glitch_params.w;
        sample_uv.x = clamp(sample_uv.x + offset / max(source_dimensions.x, 1.0), 0.0, 1.0);
    }
    if (layer.color_grade.distortion_params.x > 0.0 && layer.color_grade.distortion_params.y > 0.0) {
        let distortion_type = layer.color_grade.distortion_params.x;
        let amount = layer.color_grade.distortion_params.y;
        let time = layer.color_grade.distortion_params.z;
        let frequency = layer.color_grade.distortion_params.w;
        let center = vec2<f32>(0.5, 0.5);
        let delta = sample_uv - center;
        let radius = length(delta);
        let safe_direction = delta / max(radius, 0.001);
        if (distortion_type < 1.5) {
            sample_uv.y += sin((sample_uv.x + time * 0.35) * frequency * 6.2831853) * amount * (1.0 - radius);
        } else if (distortion_type < 2.5) {
            sample_uv += safe_direction * sin(radius * frequency * 6.2831853 - time * 4.0) * amount * (1.0 - radius);
        } else if (distortion_type < 3.5) {
            sample_uv = center + delta * (1.0 - amount * (1.0 - radius));
        } else if (distortion_type < 4.5) {
            let angle = amount * (1.0 - radius) * (1.0 - radius);
            let c = cos(angle);
            let s = sin(angle);
            sample_uv = center + vec2<f32>(delta.x * c - delta.y * s, delta.x * s + delta.y * c);
        } else {
            sample_uv = center + delta * (1.0 + amount * radius * radius);
        }
        sample_uv = clamp(sample_uv, vec2<f32>(0.0), vec2<f32>(1.0));
    }
    if (layer.color_grade.pixelate_size > 0.0) {
        let quad_aspect = max(layer.chroma_key._pad1, 0.001);
        let cell_x = layer.color_grade.pixelate_size;
        let cell = vec2<f32>(cell_x, cell_x * quad_aspect);
        sample_uv = floor(in.uv / cell) * cell + cell * 0.5;
    }

    var sample_color = textureSampleLevel(t_diffuse, s_diffuse, sample_uv, 0.0);
    if (layer.color_grade.blur_strength > 0.0 && layer.color_grade.blur_radius > 0.0) {
        sample_color = sample_blurred_color(sample_uv, layer.color_grade.blur_radius);
    }

    // 1b. Cinematic Shutter Motion Blur
    // Accumulates N samples along the velocity displacement vector with
    // trapezoidal shutter weighting (linear ramp in, constant, ramp out).
    if (layer.motion_blur.w > 0.5) {
        let blur_dx = layer.motion_blur.x;
        let blur_dy = layer.motion_blur.y;
        let n_samples = clamp(i32(layer.motion_blur.z), 4, 32);

        var blur_accum = vec4<f32>(0.0);
        var weight_sum = 0.0;

        for (var k = 0; k < n_samples; k = k + 1) {
            let t = (f32(k) + 0.5) / f32(n_samples) - 0.5; // [-0.5, +0.5]
            // Trapezoidal shutter: flat center, tapered ends
            let w = 1.0 - smoothstep(0.35, 0.5, abs(t));
            let offset_uv = vec2<f32>(t * blur_dx, t * blur_dy);
            let s_uv = clamp(sample_uv + offset_uv, vec2<f32>(0.0), vec2<f32>(1.0));
            blur_accum += textureSampleLevel(t_diffuse, s_diffuse, s_uv, 0.0) * w;
            weight_sum += w;
        }

        if (weight_sum > 0.001) {
            sample_color = blur_accum / weight_sum;
        }
    }
    if (layer.color_grade.chromatic_params.w > 0.5 && layer.color_grade.chromatic_params.x > 0.0) {
        sample_color = apply_chromatic_aberration(
            sample_uv,
            layer.color_grade.chromatic_params.x,
            layer.color_grade.chromatic_params.y,
            layer.color_grade.chromatic_params.z,
            source_dimensions
        );
    } else if (layer.color_grade.rgb_split_x > 0.0 || layer.color_grade.rgb_split_y > 0.0) {
        let split_offset = vec2<f32>(layer.color_grade.rgb_split_x, layer.color_grade.rgb_split_y) /
            max(source_dimensions, vec2<f32>(1.0));
        let center = textureSampleLevel(t_diffuse, s_diffuse, sample_uv, 0.0);
        let red = textureSampleLevel(t_diffuse, s_diffuse, sample_uv - split_offset, 0.0).r;
        let blue = textureSampleLevel(t_diffuse, s_diffuse, sample_uv + split_offset, 0.0).b;
        sample_color = vec4<f32>(red, center.g, blue, center.a);
    }
    if (sample_color.a <= 0.0001) {
        discard;
    }

    // 2. Chroma Key & Despill Extraction
    var keyed_color = process_chroma_key(sample_color, layer.chroma_key);
    if (keyed_color.a <= 0.0001) {
        discard;
    }

    var rgb = keyed_color.rgb;

    // Body effects use the segmentation alpha channel as a native texture
    // binding. Type 1 is outline, type 2 is glow, type 3 is particles,
    // and type 4 is body_cutout / subject isolation.
    let body_type = layer.body_effect.params.x;
    if (body_type > 0.0 && layer.body_effect.params.y > 0.0) {
        let body_dimensions = vec2<f32>(textureDimensions(t_mask));
        let body_offset = vec2<f32>(max(layer.body_effect.params.z, 1.0)) /
            max(body_dimensions, vec2<f32>(1.0));
        let center_mask = sample_body_mask(sample_uv);
        var neighbor_max = center_mask;
        neighbor_max = max(neighbor_max, sample_body_mask(sample_uv + vec2<f32>(body_offset.x, 0.0)));
        neighbor_max = max(neighbor_max, sample_body_mask(sample_uv - vec2<f32>(body_offset.x, 0.0)));
        neighbor_max = max(neighbor_max, sample_body_mask(sample_uv + vec2<f32>(0.0, body_offset.y)));
        neighbor_max = max(neighbor_max, sample_body_mask(sample_uv - vec2<f32>(0.0, body_offset.y)));
        if (body_type < 1.5) {
            let edge = max(neighbor_max - center_mask, 0.0) * layer.body_effect.params.y;
            rgb = clamp(rgb + layer.body_effect.color.xyz * edge, vec3<f32>(0.0), vec3<f32>(1.0));
        } else if (body_type < 2.5) {
            // Smooth isotropic 12-direction outer + 6-direction mid halo using
            // bounds-checked reads so the glow never smears edge pixels or
            // creates a boxy 4-tap ghost silhouette.
            let glow_radius = vec2<f32>(clamp(layer.body_effect.params.z, 1.0, 24.0)) /
                max(body_dimensions, vec2<f32>(1.0));
            var outer_sum = 0.0;
            var mid_sum = 0.0;
            for (var gi: i32 = 0; gi < 12; gi = gi + 1) {
                let ang = f32(gi) * 0.5235987756; // 2*pi / 12
                let dir = vec2<f32>(cos(ang), sin(ang));
                outer_sum = outer_sum + sample_body_mask_bounded(sample_uv + dir * glow_radius);
                if ((gi & 1) == 0) {
                    mid_sum = mid_sum + sample_body_mask_bounded(sample_uv + dir * glow_radius * 0.5);
                }
            }
            let soft_halo = (center_mask * 0.35 + (mid_sum / 6.0) * 0.4 + (outer_sum / 12.0) * 0.25)
                * layer.body_effect.params.y;
            let glow_mask = max(soft_halo, (max(center_mask, outer_sum / 12.0) * 0.5) * layer.body_effect.params.y);
            rgb = clamp(rgb + layer.body_effect.color.xyz * glow_mask, vec3<f32>(0.0), vec3<f32>(1.0));
        } else if (body_type < 3.5) {
            // One candidate particle per deterministic grid cell. The native
            // count is bounded to 40 by the frontend, keeping this pass cheap
            // while retaining animated, mask-constrained particles.
            let count = clamp(floor(layer.body_effect.params.z), 1.0, 40.0);
            let grid = max(2.0, ceil(sqrt(count)));
            let cell = floor(in.uv * grid);
            let cell_index = cell.y * grid + cell.x;
            if (cell_index < count) {
                let time = layer.body_effect.params.w;
                let jitter = vec2<f32>(
                    hash12(cell + vec2<f32>(17.0, time * 0.73)),
                    hash12(cell + vec2<f32>(41.0, time * 1.11))
                );
                let particle_uv = (cell + jitter) / grid;
                let particle_radius = 0.055 + hash12(cell + vec2<f32>(73.0, 5.0)) * 0.045;
                let cell_uv = fract(in.uv * grid);
                let distance_to_particle = distance(cell_uv, jitter);
                let particle_shape = 1.0 - smoothstep(0.0, particle_radius, distance_to_particle);
                let particle_mask = sample_body_mask(particle_uv);
                let particles = particle_shape * particle_mask * layer.body_effect.params.y;
                rgb = clamp(rgb + layer.body_effect.color.xyz * particles, vec3<f32>(0.0), vec3<f32>(1.0));
            }
        } else if (body_type >= 8.5) {
            // matte_params_version = 1 (type 9.0): kinetic behind-subject cutout with
            // real spatial morphological choke AND spatial feather in output-width units.
            //   params.y = strength [0..1]
            //   params.z = feather_fraction_of_output_width [0..0.05] (target 10-90% rise width = feather_frac * out_w)
            //   params.w = choke_fraction_of_output_width [-0.02..0.02] (+ erode, - dilate)
            //   color.x  = output_width_px (resolution-independent UV conversion)
            let out_w = max(layer.body_effect.color.x, 1.0);
            let mask_inv_dim = vec2<f32>(1.0) / max(body_dimensions, vec2<f32>(1.0));
            let choke_frac = clamp(layer.body_effect.params.w, -0.02, 0.02);
            let feather_frac = clamp(layer.body_effect.params.z, 0.0, 0.05);
            let feather_px = feather_frac * out_w;

            // Helper evaluates the choked mask value at an arbitrary UV using the
            // exact same 8/16-tap morphological choke kernel.
            var cutout_alpha = center_mask;
            if (feather_px <= 0.25) {
                var m = center_mask;
                if (abs(choke_frac) > 1e-6) {
                    let radius_uv = vec2<f32>(abs(choke_frac) * out_w) * mask_inv_dim;
                    let use_mid_ring = abs(choke_frac) > 0.004;
                    let mid_uv = radius_uv * 0.5;
                    for (var ci: i32 = 0; ci < 8; ci = ci + 1) {
                        let ang = f32(ci) * 0.7853981634; // 2*pi / 8
                        let dir = vec2<f32>(cos(ang), sin(ang));
                        let s_outer = sample_body_mask(sample_uv + dir * radius_uv);
                        if (choke_frac > 0.0) {
                            m = min(m, s_outer);
                            if (use_mid_ring) {
                                m = min(m, sample_body_mask(sample_uv + dir * mid_uv));
                            }
                        } else {
                            m = max(m, s_outer);
                            if (use_mid_ring) {
                                m = max(m, sample_body_mask(sample_uv + dir * mid_uv));
                            }
                        }
                    }
                }
                cutout_alpha = m;
            } else {
                // Spatial Gaussian softening in output pixels:
                // For a hard step edge, 10%-90% cumulative Gaussian rise spans 2 * 1.28155 * sigma = 2.5631 * sigma.
                // Setting sigma = feather_px / 2.5631 ensures isotropic 10-90% rise width == feather_frac * out_w.
                // To keep per-fragment cost bounded at 4K, sample a 9x9 normalized Gaussian grid scaled to ±2.5*sigma.
                let sigma_px = max(0.4, feather_px / 2.5631);
                let step_px = (sigma_px * 2.5) / 4.0;
                let choke_rad_uv = vec2<f32>(abs(choke_frac) * out_w) * mask_inv_dim;
                let has_choke = abs(choke_frac) > 1e-6;
                var accum = 0.0;
                var w_sum = 0.0;
                for (var fy: i32 = -4; fy <= 4; fy = fy + 1) {
                    let dy_px = f32(fy) * step_px;
                    let wy = exp(-(dy_px * dy_px) / (2.0 * sigma_px * sigma_px));
                    for (var fx: i32 = -4; fx <= 4; fx = fx + 1) {
                        let dx_px = f32(fx) * step_px;
                        let w = wy * exp(-(dx_px * dx_px) / (2.0 * sigma_px * sigma_px));
                        let tap_uv = sample_uv + vec2<f32>(dx_px, dy_px) * mask_inv_dim;
                        var m_tap = sample_body_mask(tap_uv);
                        if (has_choke) {
                            for (var ci: i32 = 0; ci < 8; ci = ci + 1) {
                                let ang = f32(ci) * 0.7853981634;
                                let dir = vec2<f32>(cos(ang), sin(ang));
                                let s_o = sample_body_mask(tap_uv + dir * choke_rad_uv);
                                m_tap = select(max(m_tap, s_o), min(m_tap, s_o), choke_frac > 0.0);
                            }
                        }
                        accum = accum + m_tap * w;
                        w_sum = w_sum + w;
                    }
                }
                cutout_alpha = accum / max(w_sum, 1e-5);
            }
            cutout_alpha = clamp(cutout_alpha, 0.0, 1.0) * layer.body_effect.params.y;
            keyed_color.a = keyed_color.a * cutout_alpha;
            if (keyed_color.a <= 0.0001) {
                discard;
            }
        } else {
            // Legacy matte_params_version = 0 (bit-identical to pre-3b):
            // Type 4: body_cutout / subject isolation
            // Type 5..8: body_cutout + real-time silhouette stroke
            //   5.0 = Straight (crisp solid outline)
            //   6.0 = Solid (soft outer-edge outline)
            //   7.0 = Offset (shifted drop-outline silhouette)
            //   8.0 = Dotted (crisp dashed/dotted contour)
            let feather = clamp(layer.body_effect.params.z * 0.05, 0.001, 0.49);
            let cutout_alpha = smoothstep(0.5 - feather, 0.5 + feather, center_mask) * layer.body_effect.params.y;
            let stroke_opacity = clamp(layer.body_effect.color.w, 0.0, 1.0);
            let stroke_px = clamp(layer.body_effect.params.w, 0.0, 48.0);

            if (body_type >= 4.5 && stroke_opacity > 0.001 && stroke_px > 0.01) {
                let mask_inv_dim = vec2<f32>(1.0) / max(body_dimensions, vec2<f32>(1.0));
                let radius_uv = vec2<f32>(stroke_px) * mask_inv_dim;
                let base_uv = select(
                    sample_uv,
                    sample_uv - vec2<f32>(radius_uv.x * 0.75, radius_uv.y * 0.45),
                    body_type > 6.5 && body_type < 7.5
                );

                // 12-direction outer ring + 6-direction mid ring prevents hollow gaps on wide strokes.
                var dilated = sample_body_mask(base_uv);
                let mid_uv = radius_uv * 0.55;
                for (var si: i32 = 0; si < 12; si = si + 1) {
                    let ang = f32(si) * 0.5235987756; // 2*pi / 12
                    let dir = vec2<f32>(cos(ang), sin(ang));
                    dilated = max(dilated, sample_body_mask(base_uv + dir * radius_uv));
                    if ((si & 1) == 0) {
                        dilated = max(dilated, sample_body_mask(base_uv + dir * mid_uv));
                    }
                }

                var stroke_cov = 0.0;
                if (body_type < 5.5) {
                    // 5.0 Straight Stroke: crisp hard-edge outline
                    stroke_cov = smoothstep(0.35, 0.55, dilated);
                } else if (body_type < 6.5) {
                    // 6.0 Solid / Soft Stroke: smooth feathered outer outline
                    stroke_cov = smoothstep(0.15, 0.75, dilated);
                } else if (body_type < 7.5) {
                    // 7.0 Offset Stroke: crisp offset silhouette behind subject
                    stroke_cov = smoothstep(0.35, 0.55, dilated);
                } else {
                    // 8.0 Dotted Stroke: floating dashed contour with a clean air gap
                    // between the subject silhouette and the dashed outer ring.
                    var inner_dilated = center_mask;
                    let inner_gap_uv = radius_uv * 0.42;
                    for (var gi: i32 = 0; gi < 8; gi = gi + 1) {
                        let gang = f32(gi) * 0.7853981634; // 2*pi / 8
                        let gdir = vec2<f32>(cos(gang), sin(gang));
                        inner_dilated = max(inner_dilated, sample_body_mask(base_uv + gdir * inner_gap_uv));
                    }
                    let outer_ring = smoothstep(0.35, 0.55, dilated);
                    let inner_cut = smoothstep(0.35, 0.55, inner_dilated);
                    let ring_cov = clamp(outer_ring - inner_cut, 0.0, 1.0);
                    let px_coord = sample_uv * body_dimensions;
                    let dash_period = max(stroke_px * 1.8, 12.0);
                    let dash_wave = sin((px_coord.x + px_coord.y) * (6.2831853 / dash_period))
                        * sin((px_coord.x - px_coord.y) * (6.2831853 / dash_period));
                    let dot_mask = smoothstep(-0.08, 0.08, dash_wave);
                    stroke_cov = ring_cov * dot_mask;
                }

                // Composite subject cleanly OVER the stroke so the outline sits outside the silhouette.
                let stroke_alpha = stroke_cov * (1.0 - cutout_alpha) * stroke_opacity;
                let out_alpha = clamp(cutout_alpha + stroke_alpha, 0.0, 1.0);
                if (out_alpha <= 0.0001) {
                    discard;
                }
                rgb = (rgb * cutout_alpha + layer.body_effect.color.xyz * stroke_alpha) / max(out_alpha, 0.0001);
                keyed_color.a = keyed_color.a * out_alpha;
            } else {
                keyed_color.a = keyed_color.a * cutout_alpha;
                if (keyed_color.a <= 0.0001) {
                    discard;
                }
            }
        }
    }

    // Procedural light effects are evaluated in the native fragment pass so
    // they do not require a browser canvas overlay or a CPU particle buffer.
    if (layer.color_grade.fire_params.z > 0.0) {
        let fire_height = clamp(layer.color_grade.fire_params.x, 0.001, 1.0);
        let fire_intensity = clamp(layer.color_grade.fire_params.z, 0.0, 1.0);
        let height_from_bottom = 1.0 - in.uv.y;
        let wave = 0.035 * sin(in.uv.x * 50.2655 + layer.color_grade.fire_params.w * 3.0) +
            0.018 * sin(in.uv.x * 18.8496 - layer.color_grade.fire_params.w * 2.0);
        let flame_top = fire_height + wave * (0.35 + 0.65 * height_from_bottom);
        let flame_mask = 1.0 - smoothstep(flame_top - 0.08, flame_top, height_from_bottom);
        let vertical = clamp(height_from_bottom / max(flame_top, 0.001), 0.0, 1.0);
        var fire_color = mix(layer.color_grade.fire_color_1.rgb, layer.color_grade.fire_color_2.rgb, vertical * 2.0);
        if (vertical > 0.5) {
            fire_color = mix(layer.color_grade.fire_color_2.rgb, layer.color_grade.fire_color_3.rgb, (vertical - 0.5) * 2.0);
        }
        rgb = screen_blend(rgb, fire_color, flame_mask * fire_intensity * 0.6);

        let fire_count = clamp(floor(layer.color_grade.fire_params.y), 0.0, 128.0);
        for (var fire_index: u32 = 0u; fire_index < 128u; fire_index = fire_index + 1u) {
            if (f32(fire_index) >= fire_count) { break; }
            let index_f = f32(fire_index);
            let progress = fract(layer.color_grade.fire_params.w * 0.5 + index_f * 0.1);
            let particle_uv = vec2<f32>(
                sin(layer.color_grade.fire_params.w * 2.0 + index_f * 0.5) * 0.5 + 0.5,
                1.0 - progress * fire_height * 1.2
            );
            let particle_radius = max(0.001, (1.0 - progress) * 0.012 * fire_intensity);
            let particle_shape = 1.0 - smoothstep(particle_radius * 0.25, particle_radius, distance(in.uv, particle_uv));
            let particle_color = select(
                select(layer.color_grade.fire_color_3.rgb, layer.color_grade.fire_color_2.rgb, fire_index % 3u == 1u),
                layer.color_grade.fire_color_1.rgb,
                fire_index % 3u == 0u
            );
            rgb = screen_blend(rgb, particle_color, particle_shape * (1.0 - progress) * fire_intensity);
        }
    }

    if (layer.color_grade.particle_params.w > 0.0) {
        let particle_count = clamp(floor(layer.color_grade.particle_params.x), 0.0, 128.0);
        let particle_size = max(layer.color_grade.particle_params.y, 0.001) / 360.0;
        let drift_speed = max(layer.color_grade.particle_params.z, 0.0);
        let particle_intensity = clamp(layer.color_grade.particle_params.w, 0.0, 1.0);
        let particle_mode = floor(layer.color_grade.particle_color.w);
        let fade_edges = fract(layer.color_grade.particle_color.w) > 0.25;
        for (var particle_index: u32 = 0u; particle_index < 128u; particle_index = particle_index + 1u) {
            if (f32(particle_index) >= particle_count) { break; }
            let index_f = f32(particle_index);
            let seed = index_f * 0.1;
            var particle_uv: vec2<f32>;
            var pulse: f32;
            if (particle_mode > 1.5) {
                particle_uv = vec2<f32>(
                    sin(layer.color_grade.particle_time.x * 0.2 + index_f * 0.05) * 0.5 + 0.5,
                    cos(layer.color_grade.particle_time.x * 0.15 + index_f * 0.1) * 0.5 + 0.5
                );
                pulse = sin(layer.color_grade.particle_time.x + seed * 3.0) * 0.2 + 0.8;
            } else {
                let progress = fract(layer.color_grade.particle_time.x * drift_speed * 0.2 + index_f * 0.013);
                particle_uv = vec2<f32>(
                    sin(layer.color_grade.particle_time.x * drift_speed * 0.5 + seed) * 0.5 + 0.5,
                    1.0 - progress
                );
                pulse = sin(layer.color_grade.particle_time.x * 2.0 + seed) * 0.3 + 0.7;
            }
            let radius = particle_size * pulse * particle_intensity;
            var alpha = particle_intensity * 0.8;
            if (particle_mode > 1.5) {
                alpha = particle_intensity * 0.2;
            }
            if (fade_edges) {
                alpha = alpha * smoothstep(0.0, 0.1, particle_uv.y) * (1.0 - smoothstep(0.9, 1.0, particle_uv.y));
            }
            let shape = 1.0 - smoothstep(radius * 0.25, radius, distance(in.uv, particle_uv));
            rgb = screen_blend(rgb, layer.color_grade.particle_color.rgb, shape * alpha);
        }
    }

    // Regular video glow: a bounded blur-plus-add pass. Body glow remains a
    // separate mask-driven path and is intentionally not represented here.
    if (layer.color_grade.glow_color_strength.w > 0.0 && layer.color_grade.glow_params.x > 0.0) {
        let glow_rgb = sample_blurred_color(sample_uv, layer.color_grade.glow_params.x).rgb;
        rgb = clamp(rgb + glow_rgb * layer.color_grade.glow_color_strength.xyz * layer.color_grade.glow_color_strength.w, vec3<f32>(0.0), vec3<f32>(1.0));
    }

    // 3. Clypra Studio ColorAdjustments order: invert, exposure, brightness,
    // contrast, saturation, grayscale, sepia, hue, white balance, grain, vignette.
    if (layer.color_grade.invert > 0.0) {
        rgb = mix(rgb, vec3<f32>(1.0) - rgb, layer.color_grade.invert);
    }

    // Exposure Adjustment (Linear light scaling in EV stops)
    if (layer.color_grade.exposure != 0.0) {
        rgb = rgb * pow(2.0, layer.color_grade.exposure);
    }

    if (layer.color_grade.brightness != 0.0) {
        rgb = rgb + vec3<f32>(layer.color_grade.brightness);
    }

    // Lift shifts the black point; keep it before contrast to match Clypra Studio.
    if (layer.color_grade.lift != 0.0) {
        rgb = rgb + layer.color_grade.lift * (vec3<f32>(1.0) - rgb);
    }

    // Tonal-range luma adjustments (Lightroom-style).
    // Each operates on a luminance-weighted region of the tonal range.
    if (layer.color_grade.highlights != 0.0 || layer.color_grade.shadows != 0.0 ||
        layer.color_grade.whites != 0.0    || layer.color_grade.blacks != 0.0) {
        let tonal_luma = get_luminance(rgb);
        // Highlights: smoothstep zone above 0.5 luma
        if (layer.color_grade.highlights != 0.0) {
            let w = smoothstep(0.4, 1.0, tonal_luma);
            rgb = clamp(rgb + vec3<f32>(layer.color_grade.highlights * w), vec3<f32>(0.0), vec3<f32>(1.0));
        }
        // Shadows: smoothstep zone below 0.5 luma
        if (layer.color_grade.shadows != 0.0) {
            let w = 1.0 - smoothstep(0.0, 0.6, tonal_luma);
            rgb = clamp(rgb + vec3<f32>(layer.color_grade.shadows * w), vec3<f32>(0.0), vec3<f32>(1.0));
        }
        // Whites: hard ceiling — pull the white point down or up
        if (layer.color_grade.whites != 0.0) {
            let w = smoothstep(0.75, 1.0, tonal_luma);
            rgb = clamp(rgb + vec3<f32>(layer.color_grade.whites * w), vec3<f32>(0.0), vec3<f32>(1.0));
        }
        // Blacks: hard floor — push the black point up or down
        if (layer.color_grade.blacks != 0.0) {
            let w = 1.0 - smoothstep(0.0, 0.25, tonal_luma);
            rgb = clamp(rgb + vec3<f32>(layer.color_grade.blacks * w), vec3<f32>(0.0), vec3<f32>(1.0));
        }
    }

    // Fade: mix towards mid-gray (0.5) — cinematic bleach-bypass look.
    if (layer.color_grade.fade > 0.0) {
        rgb = mix(rgb, vec3<f32>(0.5), clamp(layer.color_grade.fade, 0.0, 1.0));
    }

    // Contrast Adjustment around mid-gray (0.5)
    if (layer.color_grade.contrast != 1.0) {
        rgb = clamp((rgb - vec3<f32>(0.5)) * layer.color_grade.contrast + vec3<f32>(0.5), vec3<f32>(0.0), vec3<f32>(1.0));
    }

    if (layer.color_grade.saturation != 1.0) {
        let luma = get_luminance(rgb);
        rgb = mix(vec3<f32>(luma), rgb, layer.color_grade.saturation);
    }

    if (layer.color_grade.channel_mix.w > 0.5) {
        let mono = dot(rgb, layer.color_grade.channel_mix.xyz);
        rgb = vec3<f32>(mono);
    }

    if (layer.color_grade.duotone_dark.w > 0.5) {
        let duo_luma = dot(rgb, vec3<f32>(0.299, 0.587, 0.114));
        rgb = mix(layer.color_grade.duotone_dark.xyz, layer.color_grade.duotone_light.xyz, duo_luma);
    }

    if (layer.color_grade.shadow_tint.w > 0.0 || layer.color_grade.highlight_tint.w > 0.0) {
        let split_luma = dot(rgb, vec3<f32>(0.299, 0.587, 0.114));
        let balance = clamp(layer.color_grade.split_params.x, 0.0, 1.0);
        let shadow_weight = 1.0 - smoothstep(0.0, max(balance, 0.001), split_luma);
        let highlight_weight = smoothstep(min(balance, 0.999), 1.0, split_luma);
        rgb = mix(rgb, rgb * layer.color_grade.shadow_tint.xyz, shadow_weight * layer.color_grade.shadow_tint.w);
        rgb = mix(rgb, rgb * layer.color_grade.highlight_tint.xyz, highlight_weight * layer.color_grade.highlight_tint.w);
    }

    if (layer.color_grade.vibrance_amount != 0.0 && layer.color_grade.channel_mix.w < 0.5 && layer.color_grade.duotone_dark.w < 0.5) {
        let hsv = rgb_to_hsv(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)));
        let protected_hsv = rgb_to_hsv(vec3<f32>(
            layer.color_grade.vibrance_protected_hue_r,
            layer.color_grade.vibrance_protected_hue_g,
            layer.color_grade.vibrance_protected_hue_b
        ));
        var hue_distance = abs(hsv.x - protected_hsv.x);
        hue_distance = min(hue_distance, 1.0 - hue_distance);
        let protection = smoothstep(0.0, 0.15, hue_distance);
        var adjusted_hsv = hsv;
        adjusted_hsv.y = clamp(hsv.y + layer.color_grade.vibrance_amount * protection, 0.0, 1.0);
        rgb = hsv_to_rgb(adjusted_hsv);
    }

    // Cross-process swaps red/blue response curves, matching the Studio shader.
    if (layer.color_grade.cross_process_amount > 0.0) {
        let original_red = rgb.r;
        let original_blue = rgb.b;
        rgb.r = mix(rgb.r, pow(max(original_blue, 0.001), 0.8), layer.color_grade.cross_process_amount);
        rgb.b = mix(rgb.b, pow(max(original_red, 0.001), 1.2), layer.color_grade.cross_process_amount);
    }

    if (layer.color_grade.grayscale > 0.0) {
        let luma = get_luminance(rgb);
        rgb = mix(rgb, vec3<f32>(luma), layer.color_grade.grayscale);
    }

    if (layer.color_grade.sepia > 0.0) {
        let sepia_rgb = vec3<f32>(
            dot(rgb, vec3<f32>(0.393, 0.769, 0.189)),
            dot(rgb, vec3<f32>(0.349, 0.686, 0.168)),
            dot(rgb, vec3<f32>(0.272, 0.534, 0.131))
        );
        rgb = mix(rgb, sepia_rgb, layer.color_grade.sepia);
    }

    if (layer.color_grade.hue_rotate != 0.0) {
        rgb = hue_rotate_color(rgb, layer.color_grade.hue_rotate);
    }

    // Per-channel HSL: each channel targets a specific hue range with a
    // circular Gaussian weight. center_hue defines the hue midpoint;
    // sigma = 0.44 rad (~25°), fading smoothly toward zero by ~65°.
    if (layer.color_grade.hsl_channel_count > 0u) {
        var hsv = rgb_to_hsv(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)));
        let pixel_hue = hsv.x * 6.2831853; // convert [0..1] to radians
        for (var i: u32 = 0u; i < layer.color_grade.hsl_channel_count; i = i + 1u) {
            let ch = layer.color_grade.hsl_channels[i];
            let hue_offset   = ch.x; // radians
            let sat_offset   = ch.y; // -1..1
            let bri_offset   = ch.z; // -1..1
            let center_hue   = ch.w; // radians

            // Hue distance on the circular hue wheel [-π, π]
            var dist = pixel_hue - center_hue;
            dist = dist - round(dist / 6.2831853) * 6.2831853;

            // Gaussian weight: full effect within ~25°, fades to zero by ~65°
            let sigma = 0.44; // radians (~25°)
            let weight = exp(-(dist * dist) / (2.0 * sigma * sigma));

            if (weight > 0.001) {
                // Hue shift
                hsv.x = fract((hsv.x * 6.2831853 + hue_offset * weight) / 6.2831853);
                // Saturation shift (clamped to [0,1])
                hsv.y = clamp(hsv.y + sat_offset * weight, 0.0, 1.0);
                // Brightness (Value) shift
                hsv.z = clamp(hsv.z + bri_offset * weight, 0.0, 1.0);
            }
        }
        rgb = hsv_to_rgb(hsv);
    }

    // Monotone spline Color Curves (16-knot piecewise linear lookup per channel)
    if (layer.color_grade.curves_enabled != 0u) {
        let clamped_rgb = clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0));
        // Master curve applied uniformly to R, G, B
        let mr_pos = clamped_rgb.r * 15.0;
        let mr_i = min(u32(floor(mr_pos)), 14u);
        let mr_val = mix(layer.color_grade.curve_lut[mr_i].w, layer.color_grade.curve_lut[mr_i + 1u].w, fract(mr_pos));
        let mg_pos = clamped_rgb.g * 15.0;
        let mg_i = min(u32(floor(mg_pos)), 14u);
        let mg_val = mix(layer.color_grade.curve_lut[mg_i].w, layer.color_grade.curve_lut[mg_i + 1u].w, fract(mg_pos));
        let mb_pos = clamped_rgb.b * 15.0;
        let mb_i = min(u32(floor(mb_pos)), 14u);
        let mb_val = mix(layer.color_grade.curve_lut[mb_i].w, layer.color_grade.curve_lut[mb_i + 1u].w, fract(mb_pos));

        // Individual R, G, B curves
        let r_pos = clamp(mr_val, 0.0, 1.0) * 15.0;
        let r_i = min(u32(floor(r_pos)), 14u);
        let r_out = mix(layer.color_grade.curve_lut[r_i].x, layer.color_grade.curve_lut[r_i + 1u].x, fract(r_pos));
        let g_pos = clamp(mg_val, 0.0, 1.0) * 15.0;
        let g_i = min(u32(floor(g_pos)), 14u);
        let g_out = mix(layer.color_grade.curve_lut[g_i].y, layer.color_grade.curve_lut[g_i + 1u].y, fract(g_pos));
        let b_pos = clamp(mb_val, 0.0, 1.0) * 15.0;
        let b_i = min(u32(floor(b_pos)), 14u);
        let b_out = mix(layer.color_grade.curve_lut[b_i].z, layer.color_grade.curve_lut[b_i + 1u].z, fract(b_pos));

        rgb = clamp(vec3<f32>(r_out, g_out, b_out), vec3<f32>(0.0), vec3<f32>(1.0));
    }

    // White Balance (Temperature & Tint)
    if (layer.color_grade.temperature != 0.0 || layer.color_grade.tint != 0.0) {
        rgb = apply_white_balance(rgb, layer.color_grade.temperature, layer.color_grade.tint);
    }

    if (layer.color_grade.grain_intensity > 0.0) {
        let grain = film_grain(
            in.uv + vec2<f32>(layer.grain_seed),
            max(layer.color_grade.grain_size, 0.1)
        );
        rgb = rgb + vec3<f32>((grain - 0.5) * layer.color_grade.grain_intensity);
    }

    // 4. 3D LUT Color Transformation
    if (layer.color_grade.has_lut == 1u) {
        let n = layer.color_grade.lut_size;
        let scale = (n - 1.0) / n;
        let offset = 1.0 / (2.0 * n);

        // Map [0.0, 1.0] to texel center volume coords
        let lut_coord = clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * scale + offset;
        let lut_graded = textureSampleLevel(t_lut_3d, s_lut_3d, lut_coord, 0.0).rgb;

        // Blend graded result by lut_intensity slider, dampening on skin tones
        // when protectSkinTone is enabled (YCbCr chrominance mask).
        var lut_weight = layer.color_grade.lut_intensity;
        if (layer.color_grade.lut_protect_skin_tone > 0.5) {
            let cb = 0.5 - 0.168736 * rgb.r - 0.331264 * rgb.g + 0.5 * rgb.b;
            let cr = 0.5 + 0.5 * rgb.r - 0.418688 * rgb.g - 0.081312 * rgb.b;
            let skin_dist = length(vec2<f32>(cb - 0.415, cr - 0.605));
            let skin_mask = 1.0 - smoothstep(0.055, 0.135, skin_dist);
            lut_weight = lut_weight * (1.0 - skin_mask * 0.75);
        }
        rgb = mix(rgb, lut_graded, lut_weight);
    }

    // YCbCr skin-masked Retouch (edge-preserving smooth + brighten + warmth)
    if (
        layer.color_grade.retouch_smooth > 0.001 ||
        layer.color_grade.retouch_brighten > 0.001 ||
        abs(layer.color_grade.retouch_warmth) > 0.001
    ) {
        let cb = 0.5 - 0.168736 * rgb.r - 0.331264 * rgb.g + 0.5 * rgb.b;
        let cr = 0.5 + 0.5 * rgb.r - 0.418688 * rgb.g - 0.081312 * rgb.b;
        let skin_dist = length(vec2<f32>(cb - 0.415, cr - 0.605));
        let skin_mask = 1.0 - smoothstep(0.055, 0.135, skin_dist);
        if (skin_mask > 0.001) {
            if (layer.color_grade.retouch_smooth > 0.001) {
                let dims = vec2<f32>(textureDimensions(t_diffuse));
                let radius = (1.5 + layer.color_grade.retouch_smooth * 3.5) / max(dims, vec2<f32>(1.0));
                let base_sample = clamp(textureSampleLevel(t_diffuse, s_diffuse, in.uv, 0.0).rgb, vec3<f32>(0.0), vec3<f32>(1.0));
                var accum = base_sample;
                var weight_sum = 1.0;
                let offsets = array<vec2<f32>, 8>(
                    vec2<f32>(1.0, 0.0), vec2<f32>(-1.0, 0.0),
                    vec2<f32>(0.0, 1.0), vec2<f32>(0.0, -1.0),
                    vec2<f32>(0.707, 0.707), vec2<f32>(-0.707, 0.707),
                    vec2<f32>(0.707, -0.707), vec2<f32>(-0.707, -0.707)
                );
                for (var oi: i32 = 0; oi < 8; oi = oi + 1) {
                    let s_uv = clamp(in.uv + offsets[oi] * radius, vec2<f32>(0.0), vec2<f32>(1.0));
                    let s_col = clamp(textureSampleLevel(t_diffuse, s_diffuse, s_uv, 0.0).rgb, vec3<f32>(0.0), vec3<f32>(1.0));
                    let diff = length(s_col - base_sample);
                    // Range weight preserves eyes, lips, and edges while smoothing flat skin
                    let w = exp(-(diff * diff) / 0.018);
                    accum = accum + s_col * w;
                    weight_sum = weight_sum + w;
                }
                let smoothed = accum / weight_sum;
                let delta = smoothed - base_sample;
                rgb = clamp(rgb + delta * (skin_mask * layer.color_grade.retouch_smooth * 0.85), vec3<f32>(0.0), vec3<f32>(1.0));
            }
            if (layer.color_grade.retouch_brighten > 0.001) {
                rgb = clamp(rgb + vec3<f32>(0.10 * layer.color_grade.retouch_brighten * skin_mask), vec3<f32>(0.0), vec3<f32>(1.0));
            }
            if (abs(layer.color_grade.retouch_warmth) > 0.001) {
                let w = 0.06 * layer.color_grade.retouch_warmth * skin_mask;
                rgb = clamp(rgb + vec3<f32>(w, w * 0.2, -w), vec3<f32>(0.0), vec3<f32>(1.0));
            }
        }
    }

    if (layer.color_grade.vignette > 0.0) {
        let distance_from_center = length(in.uv - vec2<f32>(0.5));
        let edge = smoothstep(0.45, 1.0, distance_from_center);
        rgb = mix(rgb, vec3<f32>(0.0), edge * layer.color_grade.vignette);
    }

    if (layer.color_grade.scanline_intensity > 0.0 && layer.color_grade.scanline_count > 0.0) {
        let scanline = sin(in.uv.y * layer.color_grade.scanline_count * 3.14159) * 0.5 + 0.5;
        let dark = rgb * (1.0 - layer.color_grade.scanline_intensity * 0.5);
        rgb = mix(dark, rgb, scanline);
    }

    // Time-driven effects use the evaluated effect time from the request.
    // Flash follows the native screen-blend approximation.
    if (layer.color_grade.flash_color_strength.w > 0.0) {
        let flash = layer.color_grade.flash_color_strength.xyz * layer.color_grade.flash_color_strength.w;
        rgb = vec3<f32>(1.0) - (vec3<f32>(1.0) - rgb) * (vec3<f32>(1.0) - flash);
    }
    if (layer.color_grade.temporal_effects.w > 0.0 && layer.color_grade.temporal_effects.y > 0.0) {
        let strobe_on = sin(layer.color_grade.temporal_effects.z * layer.color_grade.temporal_effects.y * 3.14159265) > 0.0;
        if (strobe_on) {
            let flash = vec3<f32>(layer.color_grade.temporal_effects.w);
            rgb = vec3<f32>(1.0) - (vec3<f32>(1.0) - rgb) * (vec3<f32>(1.0) - flash);
        }
    }

    // 5. Layer Opacity & Premultiplied Alpha
    var alpha_multiplier = 1.0;
    if (layer.color_grade.temporal_effects.x > 0.0) {
        let flicker_noise = fract(sin(layer.grain_seed * 12.9898 + 17.0) * 43758.5453);
        alpha_multiplier = 1.0 - flicker_noise * layer.color_grade.temporal_effects.x * 0.5;
    }

    // Geometric Clip Mask (reuses alignment slot: 0=off, 1=rect, 2=circle, 3=split; negative=inverted)
    let raw_mask_shape = layer.color_grade.mask_shape;
    if (abs(raw_mask_shape) > 0.5) {
        let mask_kind = i32(round(abs(raw_mask_shape)));
        let mask_invert = raw_mask_shape < 0.0;
        let mask_size = clamp(layer.color_grade.mask_size, 0.05, 1.0);
        let mask_feather = max(0.001, clamp(layer.color_grade.mask_feather, 0.0, 0.5));
        let centered = in.uv - vec2<f32>(0.5);
        var sdf = 0.0;
        if (mask_kind == 1) {
            let half_ext = vec2<f32>(mask_size * 0.5);
            let q = abs(centered) - half_ext;
            sdf = length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0);
        } else if (mask_kind == 2) {
            sdf = length(centered) - (mask_size * 0.5);
        } else {
            sdf = in.uv.x - mask_size;
        }
        var mask_alpha = 1.0 - smoothstep(-mask_feather, mask_feather, sdf);
        if (mask_invert) {
            mask_alpha = 1.0 - mask_alpha;
        }
        alpha_multiplier = alpha_multiplier * clamp(mask_alpha, 0.0, 1.0);
    }

    // Bounded animated diagonal screen blend. The evaluated effect time is
    // carried in the frame request, so this does not require a JS overlay.
    if (layer.color_grade.light_leak_color_strength.w > 0.0) {
        let angle = layer.color_grade.light_leak_params.x;
        let axis = vec2<f32>(cos(angle), sin(angle));
        let projected = dot(in.uv - vec2<f32>(0.5), axis);
        let drift = sin(layer.color_grade.light_leak_params.y * 0.7) * 0.22;
        let band = 1.0 - smoothstep(0.02, 0.62, abs(projected + drift));
        let leak = layer.color_grade.light_leak_color_strength.xyz *
            layer.color_grade.light_leak_color_strength.w * band;
        rgb = vec3<f32>(1.0) - (vec3<f32>(1.0) - rgb) * (vec3<f32>(1.0) - leak);
    }
    let final_alpha = keyed_color.a * layer.opacity * alpha_multiplier;
    var final_rgb: vec3<f32>;
    if (layer.is_premultiplied == 1u) {
        // Source texture is already premultiplied by source alpha.
        // Scale only by layer opacity and temporal alpha multiplier to prevent double premultiplication.
        final_rgb = rgb * (layer.opacity * alpha_multiplier);
    } else {
        // Source texture has straight alpha. Premultiply by final_alpha.
        final_rgb = rgb * final_alpha;
    }
    if (layer.blend_mode == 8u) {
        // Color Dodge: Scale source color by 1 / (1 - rgb) so that hardware blending
        // (src_factor: Dst, dst_factor: One) produces Dst + Dst * (rgb / (1 - rgb)) = Dst / (1 - rgb).
        let denom = max(vec3<f32>(1.0) - rgb, vec3<f32>(0.0039));
        final_rgb = (rgb / denom) * final_alpha;
    }

    return vec4<f32>(final_rgb, final_alpha);
}

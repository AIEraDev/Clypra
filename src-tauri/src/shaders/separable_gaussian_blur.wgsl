// separable_gaussian_blur.wgsl — True 2-pass separable Gaussian blur (blur_params_version = 1).
// Pass 1: dir = (1.0, 0.0) from source texture -> intermediate texture.
// Pass 2: dir = (0.0, 1.0) from intermediate texture -> output texture.
//
// Shared cross-platform convention (Spec Rev 4):
//   sigma_px = radius_px * (3.0 / 8.0)
//   required_padding_px = ceil(1.25 * max_blur_radius_px)

struct BlurUniforms {
    dir: vec2<f32>,          // (1, 0) for H pass, (0, 1) for V pass
    radius_px: f32,          // Nominal blur radius in texture pixels
    sigma_px: f32,           // Gaussian standard deviation = radius_px * 3/8
    tex_size: vec2<f32>,     // Texture dimensions in pixels
    _pad: vec2<f32>,
};

@group(0) @binding(0) var<uniform> params: BlurUniforms;
@group(0) @binding(1) var t_src: texture_2d<f32>;
@group(0) @binding(2) var s_src: sampler;

struct VertexOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VertexOut {
    // Fullscreen triangle covering clip space [-1, 1] x [-1, 1]
    var positions = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(-1.0,  1.0),
        vec2<f32>( 3.0,  1.0)
    );
    let p = positions[idx];
    var out: VertexOut;
    out.pos = vec4<f32>(p, 0.0, 1.0);
    // Standard top-left UV origin matching wgpu texture coordinates
    out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
    return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
    let sigma = params.sigma_px;
    if (sigma <= 0.05 || params.radius_px <= 0.05) {
        return textureSampleLevel(t_src, s_src, in.uv, 0.0);
    }

    let inv_dim = vec2<f32>(1.0) / max(params.tex_size, vec2<f32>(1.0));
    let step_uv = params.dir * inv_dim;
    let half_taps = clamp(i32(ceil(sigma * 3.0)), 1, 64);
    let inv_two_sigma_sq = 1.0 / (2.0 * sigma * sigma);

    var accum = textureSampleLevel(t_src, s_src, in.uv, 0.0);
    var weight_sum = 1.0;

    for (var i: i32 = 1; i <= half_taps; i = i + 1) {
        let fi = f32(i);
        let w = exp(-(fi * fi) * inv_two_sigma_sq);
        let offset = step_uv * fi;
        let uv_pos = clamp(in.uv + offset, vec2<f32>(0.0), vec2<f32>(1.0));
        let uv_neg = clamp(in.uv - offset, vec2<f32>(0.0), vec2<f32>(1.0));
        accum += textureSampleLevel(t_src, s_src, uv_pos, 0.0) * w;
        accum += textureSampleLevel(t_src, s_src, uv_neg, 0.0) * w;
        weight_sum += 2.0 * w;
    }

    return accum / weight_sum;
}

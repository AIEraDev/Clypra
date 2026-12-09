fn hash21(p: vec2<f32>) -> f32 {
    var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> {
    let intensity = clamp(ctx.params[0].x, 0.0, 1.0);
    if (intensity <= 0.0001) {
        return src;
    }
    let speed = clamp(ctx.params[0].y, 0.0, 1.2);
    let block_px = clamp(ctx.params[0].z, 8.0, 64.0);

    let progress = fract(ctx.time * speed);
    let grid = max(ctx.resolution / block_px, vec2<f32>(1.0));
    let block_id = floor(uv * grid);
    let block_uv = (block_id + 0.5) / grid;

    // Aspect-corrected radial distance: 0 at center, ~1 at corners
    let centered = (block_uv - vec2<f32>(0.5)) * vec2<f32>(ctx.aspect, 1.0);
    let max_r = length(vec2<f32>(0.5 * ctx.aspect, 0.5));
    let r = clamp(length(centered) / max(max_r, 0.001), 0.0, 1.0);

    // Edge-to-center wave with deterministic per-block stagger
    let jitter = (hash21(block_id) - 0.5) * 0.18;
    let dissolve_at = clamp((1.0 - r) + jitter, 0.02, 1.0);
    let mosaic_at = max(0.0, dissolve_at - 0.25);

    if (progress >= dissolve_at) {
        let dissolved = vec4<f32>(0.0, 0.0, 0.0, 1.0);
        return mix(src, dissolved, intensity);
    }
    if (progress >= mosaic_at) {
        let mosaic_col = sample_src(block_uv);
        return mix(src, mosaic_col, intensity);
    }
    return src;
}

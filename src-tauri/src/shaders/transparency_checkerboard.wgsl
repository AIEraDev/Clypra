struct VertexOutput {
    @builtin(position) position: vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vertex_index: u32) -> VertexOutput {
    var positions = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -1.0),
        vec2<f32>(3.0, -1.0),
        vec2<f32>(-1.0, 3.0),
    );

    return VertexOutput(vec4<f32>(positions[vertex_index], 0.0, 1.0));
}

@fragment
fn fs_main(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
    // Match the DOM transparency swatch: 16x16 tiles with 8x8 squares.
    let tile = vec2<i32>(floor(position.xy / 8.0));
    let is_dark = (tile.x + tile.y) % 2 == 0;
    // The native preview target is normally an sRGB swapchain. These are the
    // linear-space equivalents of CSS #12121a and #1a1a24 so the displayed
    // colors match the WebView checkerboard instead of being gamma-brightened.
    let color = select(vec3<f32>(0.006049, 0.006049, 0.010330),
                       vec3<f32>(0.010330, 0.010330, 0.017642),
                       is_dark);
    return vec4<f32>(color, 1.0);
}

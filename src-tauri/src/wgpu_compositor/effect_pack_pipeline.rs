use bytemuck::{Pod, Zeroable};
use naga::front::wgsl;
use naga::valid::{Capabilities, ValidationFlags, Validator};
use naga::{AddressSpace, BinaryOperator, Expression, Handle, Literal, Statement, TypeInner};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll, RawWaker, RawWakerVTable, Waker};

#[cfg(test)]
use naga::proc::Layouter;

pub const MAX_PACK_WGSL_BYTES: usize = 32 * 1024;
pub const MAX_PACK_SAMPLE_CALLS: u32 = 16;
pub const MAX_PACK_LOOP_BOUND: u32 = 16;

fn poll_native_ready<F: Future>(future: F) -> Option<F::Output> {
    // The native wgpu-core backend resolves error-scope futures immediately.
    // Poll once instead of calling Tokio's block_on from a render worker,
    // which would attempt to start a second runtime on that worker thread.
    const VTABLE: RawWakerVTable =
        RawWakerVTable::new(|data| RawWaker::new(data, &VTABLE), |_| {}, |_| {}, |_| {});
    let raw_waker = RawWaker::new(std::ptr::null(), &VTABLE);
    // SAFETY: VTABLE never dereferences its null data pointer and has no-op
    // clone/wake/drop operations. The future is only polled synchronously.
    let waker = unsafe { Waker::from_raw(raw_waker) };
    let mut context = Context::from_waker(&waker);
    let mut future = Box::pin(future);
    match Pin::as_mut(&mut future).poll(&mut context) {
        Poll::Ready(value) => Some(value),
        Poll::Pending => None,
    }
}

/// Fixed 96-byte uniform layout shared by all Effect Packs (preview & export).
#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct EffectPackUniforms {
    /// [time, duration, progress, aspect]
    pub time_duration_progress_aspect: [f32; 4],
    /// [resolution_x, resolution_y, 0.0, 0.0]
    pub resolution_pad: [f32; 4],
    /// 16 generic float parameter slots mapped from manifest.params
    pub params: [[f32; 4]; 4],
}

impl Default for EffectPackUniforms {
    fn default() -> Self {
        Self {
            time_duration_progress_aspect: [0.0, 1.0, 0.0, 16.0 / 9.0],
            resolution_pad: [1920.0, 1080.0, 0.0, 0.0],
            params: [[0.0; 4]; 4],
        }
    }
}

/// Computes lowercase hex SHA-256 of raw bytes.
pub fn compute_sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect()
}

/// Verifies that `bytes` match `expected_hex` (case-insensitive).
pub fn verify_shader_sha256(bytes: &[u8], expected_hex: &str) -> bool {
    let actual = compute_sha256_hex(bytes);
    actual.eq_ignore_ascii_case(expected_hex.trim())
}

fn eval_literal_u32(expr: Handle<Expression>, func: &naga::Function) -> Option<u32> {
    match &func.expressions[expr] {
        Expression::Literal(Literal::U32(v)) => Some(*v),
        Expression::Literal(Literal::I32(v)) if *v >= 0 => Some(*v as u32),
        Expression::Literal(Literal::AbstractInt(v)) if *v >= 0 => Some(*v as u32),
        Expression::As { expr: inner, .. } => eval_literal_u32(*inner, func),
        _ => None,
    }
}

fn extract_literal_loop_bound(
    body: &naga::Block,
    break_if: Option<Handle<Expression>>,
    func: &naga::Function,
) -> Result<u32, String> {
    // Pattern 1: `for (var i = 0; i < N; i++)` lowers to `if !(i < N) { break; }` at start of `body`.
    for stmt in body.iter() {
        if let Statement::If {
            condition,
            accept,
            reject,
        } = stmt
        {
            let breaks_on_reject =
                accept.is_empty() && matches!(reject.iter().next(), Some(Statement::Break));
            let breaks_on_accept =
                reject.is_empty() && matches!(accept.iter().next(), Some(Statement::Break));
            if breaks_on_reject || breaks_on_accept {
                if let Expression::Binary {
                    op: BinaryOperator::Less | BinaryOperator::LessEqual,
                    right,
                    ..
                } = &func.expressions[*condition]
                {
                    if let Some(bound) = eval_literal_u32(*right, func) {
                        if bound > MAX_PACK_LOOP_BOUND {
                            return Err(format!(
                                "Pack WGSL loop bound {} exceeds max {}",
                                bound, MAX_PACK_LOOP_BOUND
                            ));
                        }
                        return Ok(bound);
                    }
                }
            }
        }
    }

    // Pattern 2: `break_if` expression
    if let Some(cond) = break_if {
        if let Expression::Binary {
            op: BinaryOperator::Greater | BinaryOperator::GreaterEqual,
            right,
            ..
        } = &func.expressions[cond]
        {
            if let Some(bound) = eval_literal_u32(*right, func) {
                if bound > MAX_PACK_LOOP_BOUND {
                    return Err(format!(
                        "Pack WGSL loop bound {} exceeds max {}",
                        bound, MAX_PACK_LOOP_BOUND
                    ));
                }
                return Ok(bound);
            }
        }
    }

    Err("Pack WGSL forbids unbounded or non-literal loops".to_string())
}

fn count_effective_samples_in_block(
    block: &naga::Block,
    func: &naga::Function,
    module: &naga::Module,
    multiplier: u32,
    depth: usize,
) -> Result<u32, String> {
    if depth > 8 {
        return Err("Pack WGSL call depth exceeds maximum".to_string());
    }
    let mut total: u32 = 0;
    for stmt in block.iter() {
        match stmt {
            Statement::Block(b) => {
                total = total.saturating_add(count_effective_samples_in_block(
                    b, func, module, multiplier, depth,
                )?);
            }
            Statement::If { accept, reject, .. } => {
                let a = count_effective_samples_in_block(accept, func, module, multiplier, depth)?;
                let r = count_effective_samples_in_block(reject, func, module, multiplier, depth)?;
                total = total.saturating_add(a.max(r));
            }
            Statement::Switch { cases, .. } => {
                let mut max_case = 0u32;
                for c in cases {
                    let s =
                        count_effective_samples_in_block(&c.body, func, module, multiplier, depth)?;
                    max_case = max_case.max(s);
                }
                total = total.saturating_add(max_case);
            }
            Statement::Loop {
                body,
                continuing,
                break_if,
            } => {
                let bound = extract_literal_loop_bound(body, *break_if, func)?;
                let next_mult = multiplier.saturating_mul(bound);
                if next_mult > MAX_PACK_SAMPLE_CALLS {
                    // Check if any sample_src is inside; still cap nested multiplication if it samples
                }
                let b_samples =
                    count_effective_samples_in_block(body, func, module, next_mult, depth)?;
                let c_samples =
                    count_effective_samples_in_block(continuing, func, module, next_mult, depth)?;
                total = total.saturating_add(b_samples).saturating_add(c_samples);
            }
            Statement::Call { function, .. } => {
                let callee = &module.functions[*function];
                if callee.name.as_deref() == Some("sample_src") {
                    total = total.saturating_add(multiplier);
                } else {
                    let sub = count_effective_samples_in_block(
                        &callee.body,
                        callee,
                        module,
                        multiplier,
                        depth + 1,
                    )?;
                    total = total.saturating_add(sub);
                }
            }
            _ => {}
        }
    }
    Ok(total)
}

/// Naga-based static & IR safety validation for pack WGSL.
pub fn validate_pack_wgsl(wgsl_src: &str) -> Result<(), String> {
    if wgsl_src.len() > MAX_PACK_WGSL_BYTES {
        return Err(format!(
            "Pack WGSL exceeds max size ({} > {} bytes)",
            wgsl_src.len(),
            MAX_PACK_WGSL_BYTES
        ));
    }

    let wrapped = wrap_pack_wgsl(wgsl_src);
    let module = wgsl::parse_str(&wrapped)
        .map_err(|e| format!("Pack WGSL parse error: {}", e.emit_to_string(&wrapped)))?;

    let mut validator = Validator::new(ValidationFlags::all(), Capabilities::empty());
    validator
        .validate(&module)
        .map_err(|e| format!("Pack WGSL validation error: {:?}", e))?;

    // 1. Only app-provided globals (`u_tex`, `u_samp`, `u_pack`) are allowed; no storage/workgroup/extra bindings.
    for (_, gv) in module.global_variables.iter() {
        let name = gv.name.as_deref().unwrap_or("");
        if !matches!(name, "u_tex" | "u_samp" | "u_pack") {
            return Err(format!(
                "Pack WGSL declares forbidden global variable: `{}`",
                name
            ));
        }
        if matches!(
            gv.space,
            AddressSpace::Storage { .. } | AddressSpace::WorkGroup
        ) {
            return Err(format!(
                "Pack WGSL uses forbidden address space on `{}`",
                name
            ));
        }
    }

    // 2. Reject atomics anywhere in module types.
    for (_, ty) in module.types.iter() {
        if matches!(ty.inner, TypeInner::Atomic { .. }) {
            return Err("Pack WGSL forbids atomic types".to_string());
        }
    }

    // 3. Only app-provided entry points (`vs_main`, `fs_main`) are allowed.
    for ep in &module.entry_points {
        if !matches!(ep.name.as_str(), "vs_main" | "fs_main") {
            return Err(format!(
                "Pack WGSL declares forbidden entry point: `{}`",
                ep.name
            ));
        }
    }

    // 4. Find `effect` function and validate loops + effective sample_src count <= 16.
    let effect_fn = module
        .functions
        .iter()
        .find(|(_, f)| f.name.as_deref() == Some("effect"))
        .map(|(_, f)| f)
        .ok_or_else(|| "Pack WGSL must define `fn effect(...)`".to_string())?;

    let effective_samples =
        count_effective_samples_in_block(&effect_fn.body, effect_fn, &module, 1, 0)?;
    if effective_samples > MAX_PACK_SAMPLE_CALLS {
        return Err(format!(
            "Pack WGSL effective sample_src calls ({}) exceeds max {}",
            effective_samples, MAX_PACK_SAMPLE_CALLS
        ));
    }

    // Also validate any helper functions for unbounded loops even if not called directly
    for (_, f) in module.functions.iter() {
        if !matches!(f.name.as_deref(), Some("sample_src") | Some("effect")) {
            let _ = count_effective_samples_in_block(&f.body, f, &module, 1, 0)?;
        }
    }

    Ok(())
}

/// Wraps a validated pack WGSL fragment function in the app-owned module.
pub fn wrap_pack_wgsl(user_wgsl: &str) -> String {
    format!(
        r#"
struct EffectPackUniforms {{
    time_duration_progress_aspect: vec4<f32>,
    resolution_pad: vec4<f32>,
    params: array<vec4<f32>, 4>,
}};

struct EffectCtx {{
    time: f32,
    duration: f32,
    progress: f32,
    aspect: f32,
    resolution: vec2<f32>,
    params: array<vec4<f32>, 4>,
}};

@group(0) @binding(0) var u_tex: texture_2d<f32>;
@group(0) @binding(1) var u_samp: sampler;
@group(0) @binding(2) var<uniform> u_pack: EffectPackUniforms;

fn sample_src(uv: vec2<f32>) -> vec4<f32> {{
    return textureSampleLevel(u_tex, u_samp, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
}}

{user_wgsl}

struct VertexOut {{
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
}};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VertexOut {{
    var positions = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(-1.0,  1.0),
        vec2<f32>( 3.0,  1.0)
    );
    var uvs = array<vec2<f32>, 3>(
        vec2<f32>(0.0, 2.0),
        vec2<f32>(0.0, 0.0),
        vec2<f32>(2.0, 0.0)
    );
    var out: VertexOut;
    out.pos = vec4<f32>(positions[idx], 0.0, 1.0);
    out.uv = uvs[idx];
    return out;
}}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {{
    let src = sample_src(in.uv);
    let ctx = EffectCtx(
        u_pack.time_duration_progress_aspect.x,
        u_pack.time_duration_progress_aspect.y,
        u_pack.time_duration_progress_aspect.z,
        u_pack.time_duration_progress_aspect.w,
        u_pack.resolution_pad.xy,
        u_pack.params,
    );
    return effect(in.uv, src, ctx);
}}
"#
    )
}

pub struct EffectPackPipeline {
    bind_group_layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    uniform_buffer: wgpu::Buffer,
    cache: HashMap<String, Option<wgpu::RenderPipeline>>,
    pub compile_count: usize,
}

impl EffectPackPipeline {
    pub fn new(device: &wgpu::Device) -> Self {
        let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("EffectPack BindGroupLayout"),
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
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("EffectPack Sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });

        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("EffectPack UniformBuffer"),
            size: std::mem::size_of::<EffectPackUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        Self {
            bind_group_layout,
            sampler,
            uniform_buffer,
            cache: HashMap::new(),
            compile_count: 0,
        }
    }

    /// Compiles and caches a pack pipeline by `expected_sha256`.
    /// Returns `None` on hash mismatch, static check failure, or WGSL compile error (pass-through fallback).
    pub fn get_or_compile(
        &mut self,
        device: &wgpu::Device,
        format: wgpu::TextureFormat,
        wgsl: &str,
        expected_sha256: &str,
    ) -> Option<&wgpu::RenderPipeline> {
        let cache_key = format!("{}:{:?}", expected_sha256, format);
        if !self.cache.contains_key(&cache_key) {
            self.compile_count += 1;
            let compiled = self.try_compile(device, format, wgsl, expected_sha256);
            self.cache.insert(cache_key.clone(), compiled);
        }
        self.cache.get(&cache_key).and_then(|opt| opt.as_ref())
    }

    fn try_compile(
        &self,
        device: &wgpu::Device,
        format: wgpu::TextureFormat,
        wgsl: &str,
        expected_sha256: &str,
    ) -> Option<wgpu::RenderPipeline> {
        if !verify_shader_sha256(wgsl.as_bytes(), expected_sha256) {
            log::warn!("[EffectPack] SHA-256 mismatch for pack {}", expected_sha256);
            return None;
        }
        if let Err(err) = validate_pack_wgsl(wgsl) {
            log::warn!("[EffectPack] Naga validation failed: {}", err);
            return None;
        }

        let wrapped = wrap_pack_wgsl(wgsl);
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("EffectPack Shader"),
            source: wgpu::ShaderSource::Wgsl(wrapped.into()),
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("EffectPack PipelineLayout"),
            bind_group_layouts: &[&self.bind_group_layout],
            push_constant_ranges: &[],
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("EffectPack RenderPipeline"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                buffers: &[],
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: Default::default(),
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });

        let Some(err) = poll_native_ready(device.pop_error_scope()) else {
            log::warn!(
                "[EffectPack] WGSL compile result was not ready; using pass-through fallback"
            );
            return None;
        };
        if let Some(err) = err {
            log::warn!(
                "[EffectPack] WGSL compile failed (pass-through fallback): {:?}",
                err
            );
            return None;
        }
        Some(pipeline)
    }

    /// Renders the pack onto `dst_tex` from `src_tex`, or copies `src_tex` -> `dst_tex` (pass-through) on failure.
    pub fn render_or_passthrough(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        src_tex: &wgpu::Texture,
        dst_tex: &wgpu::Texture,
        format: wgpu::TextureFormat,
        wgsl: &str,
        expected_sha256: &str,
        uniforms: &EffectPackUniforms,
    ) -> bool {
        queue.write_buffer(&self.uniform_buffer, 0, bytemuck::bytes_of(uniforms));
        let src_view = src_tex.create_view(&wgpu::TextureViewDescriptor::default());
        let dst_view = dst_tex.create_view(&wgpu::TextureViewDescriptor::default());

        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("EffectPack BindGroup"),
            layout: &self.bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&src_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.uniform_buffer.as_entire_binding(),
                },
            ],
        });

        if let Some(pipeline) = self.get_or_compile(device, format, wgsl, expected_sha256) {
            let mut rpass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("EffectPack RenderPass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &dst_view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
            });
            rpass.set_pipeline(pipeline);
            rpass.set_bind_group(0, &bind_group, &[]);
            rpass.draw(0..3, 0..1);
            true
        } else {
            encoder.copy_texture_to_texture(
                src_tex.as_image_copy(),
                dst_tex.as_image_copy(),
                src_tex.size(),
            );
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const VALID_WGSL: &str = r#"
fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> {
    return src;
}
"#;

    #[test]
    fn test_sha256_passes_and_mismatch_rejected() {
        let expected = compute_sha256_hex(VALID_WGSL.as_bytes());
        assert!(verify_shader_sha256(VALID_WGSL.as_bytes(), &expected));
        assert!(!verify_shader_sha256(
            VALID_WGSL.as_bytes(),
            &"0".repeat(64)
        ));
    }

    #[test]
    fn test_static_check_rejects_oversized_shader() {
        let huge = format!(
            "{}\n// {}",
            VALID_WGSL,
            "a".repeat(MAX_PACK_WGSL_BYTES + 10)
        );
        assert!(validate_pack_wgsl(&huge).is_err());
    }

    #[test]
    fn test_rejects_spaced_bindings_and_unbounded_or_nonliteral_loops() {
        let spaced_binding = "@group (1) @ binding(0) var foo: texture_2d<f32>; fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> { return src; }";
        assert!(validate_pack_wgsl(spaced_binding).is_err());

        let for_inf = "fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> { for(;;) { break; } return src; }";
        assert!(validate_pack_wgsl(for_inf).is_err());

        let loop_inf = "fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> { loop { break; } return src; }";
        assert!(validate_pack_wgsl(loop_inf).is_err());

        let while_inf = "fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> { while (true) { break; } return src; }";
        assert!(validate_pack_wgsl(while_inf).is_err());

        let non_literal = "fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> { let n = i32(ctx.time); for (var i = 0; i < n; i++) {} return src; }";
        assert!(validate_pack_wgsl(non_literal).is_err());
    }

    #[test]
    fn test_rejects_effective_sample_src_over_16_via_nested_loops_and_helpers() {
        let nested = r#"
fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> {
    var acc = src;
    for (var i = 0; i < 4; i++) {
        for (var j = 0; j < 5; j++) {
            acc = sample_src(uv);
        }
    }
    return acc;
}
"#;
        assert!(validate_pack_wgsl(nested).is_err());

        let helper_in_loop = r#"
fn helper_tap(uv: vec2<f32>) -> vec4<f32> {
    return sample_src(uv) + sample_src(uv);
}
fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> {
    var acc = src;
    for (var i = 0; i < 9; i++) {
        acc = helper_tap(uv);
    }
    return acc;
}
"#;
        assert!(validate_pack_wgsl(helper_in_loop).is_err());
    }

    #[test]
    fn test_comments_with_forbidden_words_do_not_false_reject() {
        let commented = r#"
// This comment mentions @group(0) @binding(0) storage while loop for(;;)
fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> {
    var acc = src;
    for (var i = 0; i < 4; i++) {
        acc = sample_src(uv);
    }
    return acc;
}
"#;
        assert!(validate_pack_wgsl(commented).is_ok());
    }

    #[test]
    fn test_wgsl_uniform_layout_matches_rust_struct() {
        let wrapped = wrap_pack_wgsl(VALID_WGSL);
        let module = wgsl::parse_str(&wrapped).unwrap();
        let mut layouter = Layouter::default();
        layouter.update(module.to_ctx()).unwrap();
        let (ty_handle, _) = module
            .types
            .iter()
            .find(|(_, t)| t.name.as_deref() == Some("EffectPackUniforms"))
            .expect("EffectPackUniforms must exist in wrapped WGSL");
        let layout = layouter[ty_handle];
        assert_eq!(
            layout.size as usize,
            std::mem::size_of::<EffectPackUniforms>()
        );
        assert_eq!(layout.size, 96);
        if let TypeInner::Struct { members, .. } = &module.types[ty_handle].inner {
            assert_eq!(members[0].offset, 0);
            assert_eq!(members[1].offset, 16);
            assert_eq!(members[2].offset, 32);
        } else {
            panic!("EffectPackUniforms is not a struct");
        }
    }

    #[test]
    fn test_valid_pack_renders_expected_output_and_caches_by_sha() {
        let instance = wgpu::Instance::default();
        let Some(adapter) = tauri::async_runtime::block_on(
            instance.request_adapter(&wgpu::RequestAdapterOptions::default()),
        ) else {
            return;
        };
        let Ok((device, queue)) = tauri::async_runtime::block_on(
            adapter.request_device(&wgpu::DeviceDescriptor::default(), None),
        ) else {
            return;
        };

        let invert_wgsl = r#"
fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> {
    return vec4<f32>(1.0 - src.rgb, src.a);
}
"#;
        let sha = compute_sha256_hex(invert_wgsl.as_bytes());
        let mut pipeline = EffectPackPipeline::new(&device);

        let size = wgpu::Extent3d {
            width: 4,
            height: 4,
            depth_or_array_layers: 1,
        };
        let src_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("src"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let dst_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("dst"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::COPY_DST
                | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });

        let green = vec![0u8, 255, 0, 255].repeat(16);
        queue.write_texture(
            src_tex.as_image_copy(),
            &green,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(16),
                rows_per_image: Some(4),
            },
            size,
        );

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        let ok = pipeline.render_or_passthrough(
            &device,
            &queue,
            &mut encoder,
            &src_tex,
            &dst_tex,
            wgpu::TextureFormat::Rgba8Unorm,
            invert_wgsl,
            &sha,
            &EffectPackUniforms::default(),
        );
        assert!(ok, "valid invert WGSL should compile and render");
        assert_eq!(pipeline.compile_count, 1);

        // Second call with same sha must be a cache hit
        let ok2 = pipeline.render_or_passthrough(
            &device,
            &queue,
            &mut encoder,
            &src_tex,
            &dst_tex,
            wgpu::TextureFormat::Rgba8Unorm,
            invert_wgsl,
            &sha,
            &EffectPackUniforms::default(),
        );
        assert!(ok2);
        assert_eq!(
            pipeline.compile_count, 1,
            "second get_or_compile must hit cache"
        );

        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("readback"),
            size: 1024,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        encoder.copy_texture_to_buffer(
            dst_tex.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &readback,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(256),
                    rows_per_image: Some(4),
                },
            },
            size,
        );
        queue.submit(Some(encoder.finish()));

        let slice = readback.slice(0..4);
        slice.map_async(wgpu::MapMode::Read, |_| {});
        device.poll(wgpu::Maintain::Wait);
        let data = slice.get_mapped_range();
        assert_eq!(
            &*data,
            &[255, 0, 255, 255],
            "invert shader must turn green into magenta"
        );
    }

    #[test]
    fn test_compile_failure_falls_back_to_passthrough() {
        let instance = wgpu::Instance::default();
        let Some(adapter) = tauri::async_runtime::block_on(
            instance.request_adapter(&wgpu::RequestAdapterOptions::default()),
        ) else {
            return;
        };
        let Ok((device, queue)) = tauri::async_runtime::block_on(
            adapter.request_device(&wgpu::DeviceDescriptor::default(), None),
        ) else {
            return;
        };

        let bad_wgsl = "fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32> { return invalid_symbol; }";
        let sha = compute_sha256_hex(bad_wgsl.as_bytes());
        let mut pipeline = EffectPackPipeline::new(&device);

        let size = wgpu::Extent3d {
            width: 4,
            height: 4,
            depth_or_array_layers: 1,
        };
        let src_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("src"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let dst_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("dst"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::COPY_DST
                | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });

        let green = vec![0u8, 255, 0, 255].repeat(16);
        queue.write_texture(
            src_tex.as_image_copy(),
            &green,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(16),
                rows_per_image: Some(4),
            },
            size,
        );

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        let used_shader = pipeline.render_or_passthrough(
            &device,
            &queue,
            &mut encoder,
            &src_tex,
            &dst_tex,
            wgpu::TextureFormat::Rgba8Unorm,
            bad_wgsl,
            &sha,
            &EffectPackUniforms::default(),
        );
        assert!(
            !used_shader,
            "invalid WGSL should fall back to pass-through"
        );

        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("readback"),
            size: 1024,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        encoder.copy_texture_to_buffer(
            dst_tex.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &readback,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(256),
                    rows_per_image: Some(4),
                },
            },
            size,
        );
        queue.submit(Some(encoder.finish()));

        let slice = readback.slice(0..4);
        slice.map_async(wgpu::MapMode::Read, |_| {});
        device.poll(wgpu::Maintain::Wait);
        let data = slice.get_mapped_range();
        assert_eq!(
            &*data,
            &[0, 255, 0, 255],
            "pass-through must preserve input pixel, not output black"
        );
    }
}

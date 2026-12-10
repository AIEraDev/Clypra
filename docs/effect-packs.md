# Effect Packs v1 — Architecture & Design Document

> **Status:** Native preview/export wiring implemented for the v1 pilot.
> **Branch:** `feat/pixel-dissolve-only`.

---

## 1. Audit of Current Compositor & Pipeline

1. **WGSL Branching (`src-tauri/src/shaders/multi_track_blend.wgsl`)**:
   - All per-layer video effects live inside a single monolithic fragment shader (`multi_track_blend.wgsl`), gated by uniform thresholds on `layer.color_grade` (e.g. `pixelate_size > 0.0`, `glitch_params.x > 0.0 && glitch_params.z > 0.0`, `vignette > 0.0`, `grain_intensity > 0.0`).
   - Adding a new primitive requires editing `multi_track_blend.wgsl`, `ColorGradeUniforms` ([multi_track_composer.rs](file:///Users/AIEraDev/Documents/clypra-family/clypra/src-tauri/src/wgpu_compositor/multi_track_composer.rs#L114)), `nativeVideoPreview.ts`, `paramBounds.ts`, and `video-effect-manifest.v1.json`.
2. **Uniform Layout (`ColorGradeUniforms`)**:
   - Currently a 16-byte-aligned `#[repr(C)]` struct with dedicated fields for each built-in effect (`pixelate_size`, `glitch_params: [f32; 4]`, `chromatic_params`, `light_leak_params`, `glow_params`, etc.).
3. **Preview & Export Shared Compositor**:
   - Both native preview (`src-tauri/src/commands/native_preview/mod.rs`) and export (`MultiTrackCompositor` in `src-tauri/src/wgpu_compositor/session.rs`) build `CompositeLayer` and invoke `MultiTrackCompositor`. A generic effect-pack pass inside `MultiTrackCompositor` automatically covers both preview and export by construction.
4. **Transition Pipeline (`transition_pipeline.rs` / `gpu_transitions.wgsl`)**:
   - `TransitionPipeline` uses a dedicated shader (`gpu_transitions.wgsl`) and `TransitionUniforms` (48 bytes) with a `transition_type` selector (`1..=16`).
   - A generic `EffectPackPipeline` can reuse the same bind-group pattern (input texture + sampler + uniform buffer) while compiling one `wgpu::RenderPipeline` per pack `shaderSha256`.

---

## 2. Effect Packs v1 Design

### a) Pack Manifest (JSON Schema v1)
```ts
export interface EffectPackParamSpec {
  id: string;
  labelKey: string; // resolved from manifest.i18n[locale][labelKey]
  type: "float" | "int" | "bool" | "color";
  min?: number;
  max?: number;
  default: number | boolean | string;
  step?: number;
  unit?: string;
}

export interface EffectPackManifestV1 {
  schemaVersion: 1;
  id: string;
  name: string;
  category: "light" | "film" | "optical" | "distortion" | "stylize" | "body";
  kind: "pack";
  published: boolean;
  engineMin: number; // integer API level (e.g. 1)
  features?: string[]; // e.g. ["clip_local_time"]
  shaderRef: string; // R2 key, e.g. "video-effects/stylize/pixel-dissolve/revisions/<sha>/shader.wgsl"
  shaderSha256: string; // hex SHA-256 verified before compile
  durationBehaviour: "loop" | "once" | "clipLength";
  params: EffectPackParamSpec[]; // max 16 float slots
  i18n?: Record<string, Record<string, string>>; // locale -> labelKey -> localized string
  preview?: {
    thumbnail?: string; // R2 key or URL
    video?: string;     // optional preview.mp4 / .webm
  };
}
```

### b) WGSL Contract
The app owns the full WGSL module (vertex stage, `@group/@binding` declarations, `EffectCtx`, and `sample_src(uv)`). A pack supplies **only**:
```wgsl
fn effect(uv: vec2<f32>, src: vec4<f32>, ctx: EffectCtx) -> vec4<f32>
```
plus optional pure helper functions.
- `EffectCtx`:
  - `time: f32` (clip-local seconds)
  - `duration: f32` (clip duration in seconds)
  - `progress: f32` (`0..1`)
  - `resolution: vec2<f32>`
  - `aspect: f32`
  - `params: array<vec4<f32>, 4>` (16 float slots mapped by `manifest.params` index)
- Texture access: `sample_src(uv: vec2<f32>) -> vec4<f32>` is the **only** texture sampling function exposed. No custom bindings or storage buffers.

### c) Generic Pass in Rust (`EffectPackPipeline`)
- Fixed uniform buffer (`EffectPackUniforms`, 96 bytes, `#[repr(C)]`):
  - `time_duration_progress_aspect: [f32; 4]`
  - `resolution_pad: [f32; 4]`
  - `params: [[f32; 4]; 4]`
- Compiled once per unique `shaderSha256` and cached in `HashMap<String, CachedPackPipeline>`.
- Invoked inside `MultiTrackCompositor` for both preview and export, ensuring 1:1 visual parity.

### c.1) Per-media-layer semantics

An active pack is attached to each video or still-image media layer whose
timeline interval overlaps the effect clip. The pass runs on that source
texture before scene composition, so text, stickers, and other overlay/effect
layers are not modified. This is intentionally not an adjustment layer:
“apply this pack to every media layer underneath” remains a known limitation
and a future option.

Filmstrip and project-thumbnail renders intentionally use the source frame
without effect packs. This keeps browsing thumbnails stable and inexpensive;
the preview and export request paths remain pack-aware.

### d) Safety & Verification Gates
1. **Admin-only uploads**: `requireAdmin(c)` on all catalog `/upload`, `/publish`, `/unpublish`.
2. **SHA-256 verification**: App verifies `sha256(wgslBytes) === manifest.shaderSha256` before compilation.
3. **Static & `naga` validation**:
   - `naga::front::wgsl::parse_str` + `naga::valid::Validator` at upload/CI time.
   - Static checks: no unbounded loops (`for`/`while` bounds must be literal `<= 16`), `sample_src` calls `<= 16` per pixel, shader size cap (e.g. `<= 32 KB`), no forbidden keywords (`@group`, `@binding`, `@compute`, `storage`).
4. **Graceful fallback**: Any compile/validation failure logs a structured warning and falls back to pass-through (`src`), never crashing or outputting black frames.
5. **Remote kill switch**: `POST /api/v1/video-effects/unpublish` hides broken packs immediately.
6. **CI Golden Gate**: Renders every pack at extreme param bounds (`min` and `max`) and fails on `NaN`, blank output, or render timeout.

### e) Versioning (`engineMin`)
- App exposes `EFFECT_PACK_ENGINE_LEVEL = 1`.
- Packs with `engineMin > EFFECT_PACK_ENGINE_LEVEL` (or unknown `features`) are silently skipped in `RendererEffectsBrowser` without error toasts.

### f) UI (`TimelineEffectSection.tsx`)
- Renders controls dynamically from `manifest.params` (`float`/`int` -> `SliderTrack` + `NumericControl`, `bool` -> toggle, `color` -> color picker).
- Clamping uses `manifest.params[i].min/max` directly, replacing `VIDEO_EFFECT_PARAM_BOUNDS` for `kind: "pack"`.

### g) Catalog (`clypra-api`)
- Reuse `catalogService` / `catalogRoutes` (`video-effects` kind):
  - Extend `video-effect-manifest.v1.json` with a `kind: "pack"` variant (keeping the 8 hardcoded renderers unchanged as the fast path).
  - Accept `shaderWgsl` (or multipart upload) on `/upload`, store at `revisionsPrefix + shaderSha256 + ".wgsl"`, and verify hash in `validate-manifest`.

### h) Golden Tests & Photosensitivity Gate
- Single parameterized test in `src-tauri/tests/` that iterates over all packs in a catalog directory, renders preview vs real export, and asserts `mean <= 4.0`, `SSIM >= 0.95`, distinctness across packs, and non-blank output.
- **Photosensitivity rule (all packs)**: At each pack's max-speed parameter, the golden harness samples full-frame mean luminance over a **3-second** window and fails any pack whose mean luminance reverses direction more than **3 times per second** (counting reversals only when luminance changes by **>= 10%**, ~25 on `0..255`).

### j) Runtime Fetch, Verification & Offline Path
1. **Download**: App fetches `manifest.json` from the catalog API and downloads the WGSL source from `shaderRef` (R2/CDN).
2. **Verify before compile**: App computes `sha256(wgslBytes)` and verifies it equals `manifest.shaderSha256`. Any mismatch is rejected immediately.
3. **Cache by hash**: Verified shaders are cached on disk keyed by `shaderSha256` (`<cache>/effect-packs/<sha256>.wgsl`) so subsequent sessions skip network fetches.
4. **Offline / error handling**: If offline, missing from cache, or hash verification fails, the app silently skips the pack, logs a structured diagnostic warning, and never crashes or shows an error toast.

### i) Risks
- **Windows / Linux GPU drivers**: Unverified in this environment; runtime WGSL compilation can expose driver-specific `naga` -> HLSL/SPIR-V quirks.
- **First-use shader compile hitch**: Compiling a new pack pipeline on first playback frame may cause a brief frame hitch unless pre-warmed on clip add/project open.
- **VRAM/memory**: Each compiled pipeline holds a small `wgpu::RenderPipeline` (bounded by LRU if catalog grows large).

---

## 3. Pilot Spec: `pixel-dissolve`
- **Category**: `stylize`, `kind: "pack"`, `engineMin: 1`, `durationBehaviour: "loop"`.
- **Params**:
  - `intensity`: `0..1` (default `1.0`, slot 0)
  - `speed`: `0..1.2` cycles/s (default `0.5`, slot 1 — hard-clamped for photosensitivity safety)
  - `blockSize`: `8..64` px (default `24`, slot 2)
- **Behavior**:
  - `progress = fract(ctx.time * speed)` (repeats to clip end).
  - Aspect-corrected radial distance from center (`(uv - 0.5) * vec2(ctx.aspect, 1.0)`), normalized to corner distance.
  - Per-block deterministic hash (`hash21(blockId)`) staggers block dissolve.
  - Outer blocks pixelate (snap UV to block center) and dissolve to black (`vec4(0.0, 0.0, 0.0, 1.0)`) first; the front moves inward, with the center holding sharp longest.

---

## 4. Effort Estimate & Smallest Vertical Slice
- **Smallest Vertical Slice (~1–2 days)**:
  1. Rust `EffectPackPipeline` + `EffectPackUniforms` + `naga` static validator (`src-tauri/src/wgpu_compositor/effect_pack_pipeline.rs`, `multi_track_composer.rs`).
  2. TS `TimelineEffectSection.tsx` dynamic param rendering + `nativeVideoPreview.ts` generic `params` array pass-through.
  3. Local `pixel-dissolve` pilot pack (`manifest.json` + `shader.wgsl`) + golden test.
- **Full Catalog & API Integration (~1 day)**:
  4. `clypra-api` schema + `/upload` WGSL storage + `clypra-generator` pack validation.

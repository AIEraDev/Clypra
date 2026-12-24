# Phase 4 — Motion Graphics Architecture (ADR & UX Specification)

Status: Proposed — **Gate D approval required before implementation**  
Date: 2026-12-25  
Branch: `master`  
Commit inspected: `f12c2ebe`

## Evidence legend

- **VERIFIED IN CODE:** Confirmed directly in this repository (`rg` across `src/types/`, `src/core/evaluation/`, and `src-tauri/src/native_core/` returned zero existing fields for `parentClipId`, `trackMatte`, `motionPath`, `shapeLayer`, `textOnPath`, or `frameByFrame`).
- **PROPOSED:** Architectural decision pending Gate D approval.

## Scope

Covers six motion-graphics capabilities from [00-ui-inventory-and-gate-1.md](00-ui-inventory-and-gate-1.md):

1. **Shapes** (vector rect/ellipse/rounded-rect/polygon/path primitives with fill & stroke)
2. **Parenting** (hierarchical transform inheritance across clips)
3. **Motion Paths** (cubic Bezier spatial curves controlling clip `(x, y)` over time)
4. **Track Mattes** (using an adjacent layer's alpha or luminance to mask another layer)
5. **Text on Path** (glyph placement & rotation along a vector path)
6. **Frame-by-Frame Drawing** (cel/ink stroke overlays keyed by timeline frame index)

---

## 1. Architecture Alternatives & Recommendation

| Option | Summary | Pros | Cons |
|---|---|---|---|
| **A. Hybrid Timeline-Layer Model (Recommended)** | Represent shapes, motion paths, text-on-path, and ink cels as typed properties on existing `Clip` records evaluated by `evaluateTimelineSceneCached()` into `EvaluatedScene`, rendered via existing `NativeRasterBridge` (vector/ink Tier 2 rasterization) and `multi_track_blend.wgsl` (parenting transforms & track mattes in Rust/WGSL). | Preserves **Invariant 2** (`EvaluatedScene`), **Invariant 3** (`useHistoryStore` command pattern), **Invariant 8** (export parity via shared compositor), and zero schema break for existing projects. | Complex nested pre-comps are deferred until needed. |
| **B. Separate Node-Graph Scene Engine** | Build an After-Effects-style DAG engine alongside `timelineStore`. | High theoretical flexibility for procedural motion. | Violates **Invariant 2** (secondary scene authority), doubles preview/export code paths, large migration risk. |
| **C. Canvas-Only Overlay Layer** | Render shapes/paths/drawings solely in the WebView DOM/2D canvas. | Fast UI prototype. | Fails **Invariant 6** (native GPU surface) and **Invariant 8** (export parity). Cannot participate in native track mattes or behind-subject compositing. |

**Recommendation: Option A (Hybrid Timeline-Layer Model).**

- **Tier 1 (React UI):** Inspector controls, canvas Bezier/transform handles, Undo/Redo via `useHistoryStore`.
- **Tier 2 (Web Worker / `NativeRasterBridge`):** Deterministic SVG/Path2D vector rasterization for Shapes, Text on Path, and Frame-by-Frame ink cels into immutable RGBA textures registered with Rust.
- **Tier 3 (Rust + `wgpu` `multi_track_blend.wgsl`):** Hierarchical transform matrix evaluation (Parenting), exact cubic Bezier motion-path sampling, and alpha/luma Track Matte compositing — **shared identically between preview and export**.

---

## 2. Timeline Representation

1. **Shapes (`kind: "shape"` or `Clip.shapeSpec`)**
   - Lives on a standard visual overlay track (same lane semantics as text/stickers).
   - Backed by a versioned `ShapeSpec` (`primitive: "rect" | "ellipse" | "polygon" | "path"`, `fill`, `stroke`, `cornerRadius`, `pathData`).
2. **Parenting (`parentClipId?: string | null`)**
   - Stored directly on visual clips (`video`, `image`, `text`, `sticker`, `shape`).
   - **Cycle guard (mandatory):** `evaluateTimelineSceneCached()` and the `SetParentClipCommand` reject self-parenting or cycles (`A → B → A`) with a deterministic error.
   - Local transform `(x, y, scale, rotation)` is composed against the parent's resolved world matrix at `time`.
   - Timeline badge displays a subtle link glyph (`↳ Parent Name`) on child clips.
3. **Motion Paths (`visualKeyframes.motionPath`)**
   - Spatial Bezier segments (`p0, c1, c2, p1`) paired with existing keyframe timing (`time`, `easing`).
   - Evaluates to `(x, y)` inside `evaluateTimelineSceneCached()` so **all** downstream renderers consume resolved coordinates with zero special cases.
4. **Track Mattes (`trackMatte?: { sourceClipId: string; mode: "alpha" | "alpha-inverted" | "luma" | "luma-inverted" }`)**
   - References a matte source clip on an adjacent track.
   - Reuses the exact Rust/WGSL texture-binding pattern already validated by **A1 (`clymatte` subject cutouts)** — zero separate matte engine.
5. **Text on Path (`textClip.pathSpec`)**
   - Optional Bezier path attached to existing `TextClip`.
   - Tier 2 computes per-glyph `(x, y, angle)` along arc length using the exact same layout metrics used in A3 mixed-style phrases.
6. **Frame-by-Frame Drawing (`drawingCels`)**
   - Keyed by integer `frameIndex` (matching `PlaybackClock` and `FrameRequest` addressing).
   - Stores normalized stroke arrays (`{ color, width, opacity, points[] }`) so strokes scale cleanly across 1080p/4K/9:16 exports.

---

## 3. Inspector Representation

- **Zero new top-level tabs for existing media:**
  - **Parenting & Motion Path:** Live inside the selected clip's existing **Transform / Animation** inspector section (pick-whip / dropdown for `Parent`, toggle for `Motion Path`).
  - **Track Matte:** Lives inside the selected visual clip's compositing/layer section (adjacent to Blend Mode & Opacity, mirroring **A1** Subject Matte semantics).
  - **Shapes:** New **Shape** inspector tab appears **only** when a shape clip is selected (Fill, Stroke, Corner Radius, Geometry).
  - **Text on Path:** Lives inside the selected text clip's existing **Text** tab (enable toggle, curve presets: Arch / Wave / Circle / Custom, offset, flip).
  - **Frame-by-Frame Drawing:** Dedicated **Draw** sub-panel inside a drawing clip (brush size, color, eraser, onion-skin toggle, prev/next frame buttons).
- All user-facing labels must use semantic i18n keys with 100% parity across all 9 locales (`npm run i18n:check`).

---

## 4. Canvas Handles & Interaction States

1. **Shapes:** Standard bounding box + corner-radius drag dots (inside rounded rect) + vertex handles in edit mode.
2. **Parenting:** Faint dashed connector line from child anchor to parent anchor while either clip is selected; live world-space drag updates child's *local* offset cleanly.
3. **Motion Paths:** Dashed spline path overlaid on the program preview when a clip with a motion path is selected; draggable keyframe knots and tangent handles; Shift-drag snaps tangents to 15°.
4. **Track Mattes:** Toggleable matte-source preview outline (never baked into preview/export).
5. **Text on Path:** Baseline path curve with start/end offset handle and flip indicator.
6. **Frame-by-Frame Drawing:** Crosshair cursor sized to brush width, optional semi-transparent onion-skin ghost of `frame - 1` (red tint) and `frame + 1` (cyan tint).
7. **Keyboard accessibility:** Arrow keys nudge selected handles by 1 px (Shift + Arrow = 10 px); `Escape` exits path/draw edit mode without losing committed undo steps.

---

## 5. Smallest Vertical Slice & Migration / Compatibility Plan

### Recommended Implementation Order (One End-to-End Slice at a Time)

1. **D1 — Shapes** *(smallest self-contained vertical slice)*: `ShapeSpec` type → `UpdateClipCommand` / `AddClipCommand` → Tier 2 `NativeRasterBridge` RGBA rasterization → native preview + export parity tests.
2. **D2 — Parenting** *(unlocks rich motion rigs)*: `parentClipId` + cycle guard → pure TS/Rust 2D affine matrix solver → `EvaluatedScene` world transform resolution → preview/export parity tests.
3. **D3 — Motion Paths**: Cubic Bezier sampler in `evaluateTimelineSceneCached()` → preview curve handles → undoable handle drags.
4. **D4 — Track Mattes**: `trackMatte` binding in `FrameRequest` → WGSL alpha/luma matte pass in `multi_track_blend.wgsl` (reusing A1 matte binding path).
5. **D5 — Text on Path**: Arc-length glyph solver shared with A3 mixed-style layout → `NativeRasterBridge` rendering.
6. **D6 — Frame-by-Frame Drawing**: Integer-frame stroke cel store → Tier 2 rasterizer → onion-skin preview overlay.

### Migration & Backward Compatibility

- Every new field (`shapeSpec`, `parentClipId`, `motionPath`, `trackMatte`, `pathSpec`, `drawingCels`) is **strictly optional** with safe defaults (`undefined` / disabled).
- Existing v1.9.x projects load, play, and export identically with zero migration step required.
- All Rust IPC structs use `#[serde(default)]` so older frontend/project snapshots deserialize safely.
- When `VITE_CLYPRA_NATIVE_SURFACE=0` (canvas fallback), every feature degrades cleanly through the exact same `EvaluatedScene` + Tier 2 raster outputs.

---

## Gate D Approval Checklist

- [ ] **Option A (Hybrid Timeline-Layer Model)** is approved as the architecture.
- [ ] Inspector placement (zero clutter on existing tabs; `Shape` tab only for shape clips) is approved.
- [ ] Implementation order (**D1 Shapes → D2 Parenting → D3 Motion Paths → D4 Track Mattes → D5 Text on Path → D6 Drawing**) is approved.
- [ ] Optional-field zero-migration compatibility policy is approved.

No Phase 4 implementation code is authorized until Gate D is approved.

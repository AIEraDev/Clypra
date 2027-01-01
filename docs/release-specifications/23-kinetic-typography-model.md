# 23 — Kinetic Typography Choreography Model Specification (v4 Extension, Revision 5)

> **Status:** Revision 5 (Phase 3c) — DP Break-Scoring English Segmentation, Aspect-Specific Safe Areas, Solver Occlusion Budget (`0.70 / 0.85`), Baseline Validity Audit, Production Wiring Inventory, and Real-`wgpu` Mobile Parity Findings
> **Owner Branch:** `feat/kinetic-text-v1` (isolated worktrees: `clypra-packages-kinetic-v1`, `clypra-kinetic-v1`, `clypra-mobile-compat-v1` @ `a5176b4c`)
> **Note:** Phase 3b-i/ii/iii (`nativeRasterBridge.ts`, `src-tauri/` WGSL) wait for the Step 0 quiet-machine baseline before any Rust build.
> **Renderer Contract:** `TEXT_TEMPLATE_SCHEMA_VERSION = 4`, `TEXT_TEMPLATE_RENDERER_VERSION = "1.7.0"` (legacy `< 1.7.0` revisions verified **270/270 bit-identical** after both F3 and Step 3 renderer wiring).
> **Reference Validation:** `reference-validated: PENDING` (no private reference frames found in `~/Documents/clypra-private-benchmarks/references/kinetic/`).
> **Matte Policy:** `subjectMatteModels` stays **OFF**. Behind-subject uses baked `.clymatte` only on desktop; mobile uses capability-gated fallback/placeholder (see §14).
> **Standing Mobile Parity Rule:** Everything built for desktop must either render identically within stated tolerance on iOS/Android OR be capability-gated (hidden or explicit unsupported placeholder) with lossless data round-trip. Silent degradation is forbidden.
> **Related Docs:** `docs/release-8-cinematic-text-plan.md`, `docs/release-specifications/20-effects-conformance-template.md`, `docs/release-specifications/21-effects-conformance-manifest-v1.json`, `docs/release-specifications/22-catalog-v2-design.md`, `docs/engineering/CROSS_OS_VALIDATION_LEDGER.md`.

---

## 1. Goals, Non-Goals, and Architectural Alignment

Product workflow and Director design are specified in [24 — Kinetic Captions + Kinetic Director](24-kinetic-captions-and-director.md); this document remains the retained typography engine contract.

### Goals
Extend the existing **Text Template v4** schema (`@clypra-studio/engine/src/textTemplates/contract.ts`), `capabilityRegistry`, evaluator (`src/core/evaluation/evaluator.ts`), native raster bridge (`src/core/render/nativeRasterBridge.ts`), and `wgpu` compositor (`src-tauri/src/shaders/multi_track_blend.wgsl`) to express flagship big-YouTuber-style kinetic typography:
- Arbitrary-length sentences deterministically segmented into **beats** (word / phrase / line / sentence).
- Free-screen placement with safe areas and avoid-subject rules using baked `.clymatte` silhouettes.
- Per-word/per-run styling (emphasised key words), real bezier and endpoint-exact spring easing, per-char/word/line stagger, and frame-accurate timing snapped to word timings.
- Resolution-independent effects (`blur-in`/`unblur`, `line-mask reveal`, `highlight swipe`, `glow pulse`, `shake/impact`, `chromatic split`, `tracking-expand`, `underline draw`, `outline-to-fill`).
- Per-beat or per-element **behind-subject** layering with output-width-normalised `feather` and `choke`.
- A 3–6 control `"simple"` surface plus `"advanced"` full-property depth (data model only; UI is Phase 3).
- Static data authored offline (no AI at runtime); OFL-1.1 / Apache-2.0 fonts only, zero remote URLs.

### Non-Goals (This Round)
- Tracked / scene-anchored text, 3D camera, in-editor AI generation, UI polish, publish/upload/API calls.
- Changing `.clymatte` file format or checkpoint schema.
- Moving text rasterization into Rust (decision criterion defined in §14).

### Zero-Breakage Compatibility Proof for Existing v4 Templates
All new fields introduced by this spec are **strictly optional additive properties** on `TextTemplateDocument`, `TemplateTextNode`, `TemplateControl`, and `TemplateNodeAnimation`:
1. `TEXT_TEMPLATE_SCHEMA_VERSION` stays **`4`**. No required field is renamed, removed, or narrowed.
2. When `document.choreography` is absent, the compiler and renderer execute the exact existing v4 node graph path unchanged.
3. No published template ID, revision ID, or content hash changes.
4. **Full 51/51 public published template audit (D1, 2026-12-30, snapshot outside git):**
   - `rendererVersions`: `1.4.0` (46), `1.5.0` (5).
   - `controlTypes`: `text` (134), `color` (83), `number` (6).
   - `spans`: **`0/51`**, `textEffectRef`: **`0/51`**, `fitPolicy`: **`51/51`** (value distribution across 140 text nodes: **`shrink`: 138, `wrap`: 2** — largely a normalizer default from `style.overflow` where 122 nodes are `shrink`, 2 `wrap`, 16 `None`), `blurAnim`: **`1/51`** (`quotes/quote-serif-center`, stays legacy `< 1.7.0`), `splitAnimator`: **`5/51`**, `anyOutAnim`: **`25/51`**, `splitOutAnim`: **`5/51`**, `randomStagger`: **`0/51`**, `springEasing`: **`0/51`**, `delayOrDurationPerUnit`: **`5/51`**.
   - **Legacy-safe gating rule (B3 / Decision 4):** All F3 behaviors (`cc08b2a`) AND Step 3 `fitPolicy`, `spans`, `direction`, and grapheme tracking wiring (`7179629`) apply **only** when `revision.rendererVersion >= "1.7.0"`. Golden-frame diff across all 51 public + 3 local R2 templates (**270 frames**) verified **`270/270` bit-identical** (positive control on `1.7.0` changed `1,424 px`).
5. **Editor compatibility refusal (desktop & mobile):** When opening a template whose `revision.rendererVersion` is strictly greater than the client's supported renderer (or whose `engineMinVersion` / `requiredCapabilities` exceed the client's capability report), the client **must not silently mis-render or fall back to plain text** — it marks the clip `unsupported-renderer-version`, displays an explicit placeholder bounding box, and preserves all clip data & user overrides intact for lossless round-trip save. **First mobile store release MUST ship this placeholder** (see §14.4).

---

## 2. Two-Layer Architecture: Generator (Solver) vs Render

The single most important invariant is strict separation between **solving** and **rendering**:

```mermaid
flowchart LR
    A["Template Artifact (v4 + optional choreography)"] --> S["Deterministic Solver<br/>(apply / re-layout time)"]
    B["Inputs: text, optional CanonicalWordTiming[], duration"] --> S
    C["Optional baked .clymatte<br/>(on-demand bbox, cached)"] --> S
    D["User Delta Overrides<br/>(keyed by stable beatId)"] --> S
    S --> E["Resolved Beat Plan<br/>(stored explicitly in clip data)"]
    E --> R["Pure Render Path<br/>(evaluator + rasterizer + wgpu)"]
    F["Project seed + frame time t"] --> R
```

### Layer A — Generator / Solver (runs ONLY on apply, text edit, duration change, aspect change, or explicit "Re-layout")
- Pure, deterministic function:
  `solveKineticChoreography(template, inputs, subjectBoundsCache, overrides, seed) → ResolvedChoreographyPlan`
- Inputs:
  - `text: string` (arbitrary length, UTF-8)
  - `wordTimings?: CanonicalWordTiming[]` (canonical **1 MHz ticks**, `src/core/text/wordTimingTicks.ts`)
  - `targetDurationTicks: number` (1 MHz ticks)
  - `canvas: { width: number; height: number; fps: number }`
  - `subjectBounds?: NormalizedRect[]` (optional, sampled on demand from baked `.clymatte`, cached; see §10)
  - `overrides?: Record<string, BeatOverrideDelta>` (keyed by stable `beatId`)
  - `seed: number` (stored in project clip data; default `42` from `DEFAULT_STAGGER_SEED`)
- Outputs stored explicitly inside clip data (`clip.resolvedChoreography`):
  - Explicit `beats[]` with stable `beatId`, `text`, `startTicks`, `endTicks`, `phaseDurations`, `anchor`, `position` (normalized `[0..1]`), `layerPlane: "front" | "behind"`, `emphasisWeight`, `spans[]`, `effects[]`, and `solverMeta`.
- **Override preservation across re-solve:** User edits (position nudge, font size tweak, color override, force front/behind, timing shift) are stored as sparse deltas keyed by `beatId`:
  - `beatId` derivation rule: content-addressed hash + ordinal within sequence: `b_${ordinal}_${fnv1a32(normalizedBeatText).toString(36)}`.
  - When text is edited and re-solved:
    1. Exact `beatId` match → preserve all delta fields.
    2. Ordinal + token-overlap ≥ 0.6 fallback match → preserve manual placement, `layerPlane`, and styling overrides while updating `text` and auto-timings.
    3. Removed beat → retain delta in `orphanedOverrides` (max 64) for undo safety; do not render.
- **Placement rules (anchors, safe areas, avoid-subject) execute ONLY in the Solver, NEVER in the Render path.**

### Layer B — Render Path (runs per frame in preview and export)
- Reads **only** explicit data in `clip.resolvedChoreography` (and `TemplateNode` graph for non-choreographed v4 templates).
- Zero randomness (except seeded deterministic evaluation with explicit `seed`), zero layout heuristics, zero `.clymatte` CPU scanning, zero clock-dependent side effects.
- **Guarantee:** Preview, scrub, cold seek, and export at identical frame index `f` and output resolution fraction produce bit-identical transform/opacity/beat-selection decisions.

---

## 3. Exact Additive v4 Schema Diffs

Target file: `packages/clypra-engine/src/textTemplates/contract.ts` (`TEXT_TEMPLATE_SCHEMA_VERSION = 4`, `TEXT_TEMPLATE_RENDERER_VERSION = "1.7.0"`).

### 3.1 `TextTemplateDocument`
```ts
export interface TextTemplateDocument {
  // ...existing v4 fields unchanged...
  /** Optional kinetic choreography program; absent for static/classic v4 templates. */
  choreography?: KineticChoreographySpec;
  /** Minimum engine rendererVersion required to render this template faithfully. */
  engineMinVersion?: string; // e.g. "1.7.0"
  /** Declares whether any beat/element requires a baked subject matte. */
  matteNeed?: "none" | "edge";
}
```

### 3.2 `KineticChoreographySpec`
```ts
export type BeatGranularity = "word" | "phrase" | "line" | "sentence";

export type PlacementPreset =
  | "top-left" | "top-center" | "top-right"
  | "mid-left" | "center" | "mid-right"
  | "lower-left" | "lower-center" | "lower-right"
  | "upper-third" | "rule-of-thirds-left" | "rule-of-thirds-right";

export type StaggerOrderMode =
  | "start-to-end" | "end-to-start" | "center-out" | "edges-in" | "seeded-random";

export type TimingBindingRef =
  | { kind: "absolute"; timeTicks: number }
  | { kind: "word"; wordIndex: number; edge: "start" | "end"; offsetTicks?: number }
  | { kind: "beat"; beatIndex: number; edge: "start" | "end"; offsetTicks?: number }
  | { kind: "previous"; edge: "start" | "end"; offsetTicks?: number };

export interface KineticChoreographySpec {
  segmentation: {
    granularity: BeatGranularity;
    maxWordsPerBeat?: number;     // default 5 for "phrase"
    maxCharsPerLine?: number;     // default 28
    preservePunctuationBreaks: boolean;
  };
  timing: {
    snapToWordTimings: boolean;   // default true when wordTimings present
    minBeatDurationTicks: number; // default 250_000 (250 ms)
    maxBeatDurationTicks?: number;
    defaultInBinding: TimingBindingRef;
    defaultOutBinding: TimingBindingRef;
  };
  placement: {
    presets: PlacementPreset[];   // rotated/assigned across beats deterministically
    safeArea: { top: number; right: number; bottom: number; left: number }; // fractions [0..0.4]
    avoidSubject: boolean;        // solver-only using cached .clymatte bbox
    avoidSubjectPadding: number;  // fraction of output width, default 0.03
    allowBehindSubject: boolean;
    behindSubjectBeatRule?: "none" | "accent-beats" | "first-hero" | "explicit";
  };
  emphasis: {
    enabled: boolean;
    strategy: "longest-content-word" | "tagged" | "last-word" | "explicit";
    scaleMultiplier: number;      // 1.0..1.8, neutral 1.0
    fontWeightDelta: number;      // 0..300, neutral 0
    colorOverride?: string;       // hex
  };
  matte?: {
    feather: number;              // fraction of output width, [0..0.05], default 0.004
    choke: number;                // fraction of output width, [-0.02..0.02], default 0
  };
  defaultSeed: number;            // default 42
}
```

### 3.3 `ResolvedBeat` (stored in clip data, read by Render path)
```ts
export interface ResolvedBeat {
  beatId: string;
  text: string;
  wordRange: [number, number]; // inclusive-exclusive indices into input words
  startTicks: number;          // 1 MHz integer ticks, frame-start rounded
  endTicks: number;            // 1 MHz integer ticks, always > startTicks
  inDurationTicks: number;
  outDurationTicks: number;
  placement: {
    anchorX: number;           // [0..1]
    anchorY: number;           // [0..1]
    x: number;                 // fraction of output width [0..1]
    y: number;                 // fraction of output height [0..1]
    maxWidth: number;          // fraction of output width
    maxHeight: number;         // fraction of output height
    rotationDeg: number;
    scaleX: number;
    scaleY: number;
    skewXDeg: number;
    skewYDeg: number;
  };
  layerPlane: "front" | "behind";
  spans: KineticStyleSpan[];
  effects: KineticEffectInstance[];
  fitPolicy: "shrink" | "wrap" | "clip" | "expand-panel";
  seed: number;
}
```

### 3.4 `TemplateControl` Extension
```ts
export interface TemplateControl {
  // ...existing v4 fields unchanged...
  /** Surface tier; defaults to "simple" for legacy controls without tier. */
  tier?: "simple" | "advanced";
}
```
Existing `TemplateControl.target` and `additionalTargets` support choreography-level virtual property paths:
- `choreography.speed` (scales `inDurationTicks` / `outDurationTicks` / stagger delay inversely)
- `choreography.emphasisIntensity` (maps `[0..1]` → emphasis scale/weight/color blend)
- `choreography.placementMode` (enum selecting preset group or `"auto-avoid-subject"`)
- `choreography.behindSubject` (boolean gating `layerPlane: "behind"` → `"front"` when off)

### 3.5 `TemplateTextNode` Additive Fields
- `layerPlane?: "front" | "behind"` (default `"front"`)
- `skewY?: number` (alongside existing `skewX`)
- `direction?: "auto" | "ltr" | "rtl"` (default `"auto"`)
- `trackingUnit?: "px-1080p" | "em"` (default `"px-1080p"` for legacy compatibility)
- Extended `TextStyleSpan` (`KineticStyleSpan`) supporting `stroke`, `shadow`, `gradient`, and `tracking` (§7).

### 3.6 `TemplateNodeAnimation` Additive Fields
- Spring parameters: `{ stiffness: number; damping: number; mass?: number }` (endpoint-exact per F3 `solveSpring(1) === 1`).
- `stagger.order`: `"start-to-end" | "end-to-start" | "center-out" | "edges-in" | "seeded-random"`.
- `stagger.randomSeed`: integer (default `42`).

### 3.7 Justification for Each New Primitive
| Primitive | Why Existing v4 Cannot Express It Cleanly |
|---|---|
| `KineticChoreographySpec` + `ResolvedBeat` | v4 only holds fixed `TemplateNode[]` positions/times; cannot adapt arbitrary sentences + word timings deterministically while preserving user edits. |
| `matteNeed: "edge"` + normalized `feather`/`choke` | Existing `subjectMatteLayering` is clip-global with alpha-space `feather` only and no `choke`. |
| `layerPlane: "front" \| "behind"` | Existing templates flatten all nodes into one RGBA texture; cannot place one beat behind the subject while others stay in front. |
| `Control.tier` + choreography virtual targets | Existing controls map 1:1 to raw node properties and have no simple vs advanced tier separation. |
| `KineticStyleSpan` (`stroke`/`shadow`/`gradient`/`tracking`) | Existing `TextStyleSpan` type is declared on `TemplateTextNode.spans` but unhonoured in `textTemplateRenderer.ts`. |

---

## 4. Sequence Input & Deterministic Beat Segmentation

Given input `text`, optional `wordTimings[]` (1 MHz ticks), and `targetDurationTicks`:
1. **Normalize line endings & control chars:** `\r\n` / `\r` → `\n`, collapse repeated spaces/tabs (preserving explicit `\n` as hard breaks).
2. **Primary segmentation rules (whitespace & punctuation first):**
   - `"word"`: split on whitespace runs; keep attached trailing punctuation (e.g. `"now!"` stays one word unit).
   - `"phrase"`: group consecutive words up to `maxWordsPerBeat` (default `5`), breaking early at strong punctuation (`.`, `!`, `?`, `;`, `:`, `—`, `…`) or `,` once count ≥ 2, and always breaking at `\n`.
   - `"line"`: split on `\n`, then greedy wrap to `maxCharsPerLine` (default `28` visual graphemes).
   - `"sentence"`: split at sentence terminators (`.`, `!`, `?`, `…`) followed by whitespace or end-of-string, ignoring common abbreviations (`Mr.`, `Dr.`, `e.g.`, `i.e.`, `v1.`).
3. **CJK & grapheme handling:** When a token has zero whitespace and contains CJK Unified Ideographs (`\p{Script=Han}`, `\p{Script=Hiragana}`, `\p{Script=Katakana}`, `\p{Script=Hangul}`), use `Intl.Segmenter(locale, { granularity: "word" })` with grapheme fallback (`granularity: "grapheme"`). Never split inside a Unicode grapheme cluster (ZWJ emoji sequences, skin-tone modifiers, combining marks).
4. **RTL limits (documented):** Mixed LTR/RTL lines rely on the host WebView's Unicode Bidirectional Algorithm (UBA) via `ctx.direction`. Logical-order beat splitting stays exact; per-character stagger across mixed bidi runs is limited to visual-advance ordering provided by `CanvasRenderingContext2D` and can differ subtly across WebKit vs Chromium (tracked in `CROSS_OS_VALIDATION_LEDGER.md`).
5. **No word timings fallback:** Distribute `targetDurationTicks` across beats proportionally to `max(2, graphemeCount(beat))`, clamped to `minBeatDurationTicks` (250 ms) and scaled down proportionally if total exceeds `targetDurationTicks`.

---

## 5. Timeline Binding & Canonical Frame Rounding

- **Canonical time unit:** `1 MHz` integer ticks (`TICKS_PER_SECOND = 1_000_000`), implemented in `src/core/text/wordTimingTicks.ts` (F2).
- **Explicit-unit adapters (no magnitude heuristics):**
  - `Project.transcripts[id].words[]` → `fromTranscriptWords()` (`startMs`/`endMs` × 1,000)
  - `CaptionTrack.cues[]` → `fromCaptionTrackCue()` (`startTicks`/`endTicks` × 1)
  - `TextClip.words[]` → `fromTextClipWords()` (strict property-name dispatch: `startTicks` vs `startMs` vs `start`)
- **Single canonical sampling & frame-rounding rule (shared by preview & export):**
  - Frame index `i` at frame rate `fps` is sampled at **frame start**:
    `tTicks = round((i / fps) * 1_000_000)` (`roundSecondsToFrameStartTicks(seconds, fps)`).
  - Beat/element `in` and `out` boundaries are snapped to frame start during solving so no beat ever lands at a sub-frame boundary differently between 24/30/60 fps preview and export.
- **Relative bindings:**
  - `absolute`: fixed offset from clip start.
  - `word`: anchored to `wordTimings[wordIndex].startTicks` or `.endTicks` + `offsetTicks`.
  - `beat`: anchored to `beats[beatIndex].startTicks` or `.endTicks` + `offsetTicks`.
  - `previous`: anchored to previous sibling beat's `startTicks` or `.endTicks` + `offsetTicks`.
- **Snapping:** When `snapToWordTimings: true`, beat `startTicks` snaps to its first word's `startTicks` and `endTicks` snaps to the next beat's `startTicks` (or last word's `endTicks + tailPadding` clamped to clip end), then rounds via `roundSecondsToFrameStartTicks`.

---

## 6. Animation & Transform Model

### Phases
Every beat/element has three non-overlapping phases covering `[startTicks, endTicks]`:
- **In:** `[0, inDurationTicks]` (`progress ∈ [0, 1]`)
- **Hold:** `(inDurationTicks, duration - outDurationTicks)` (steady or ambient drift/pulse)
- **Out:** `[duration - outDurationTicks, duration]` (`progress ∈ [0, 1]`, direction `"out"` — fixed in F3 commit `167bc00`)
- Short-duration rule: if `inDurationTicks + outDurationTicks > durationTicks`, both scale proportionally so `holdDurationTicks = 0` and phases never overlap.

### Easings & Springs
- Cubic bezier (`cubic-bezier(x1, y1, x2, y2)`) and named presets (including the 9 Release 8a easings cherry-picked in `8f0c205`).
- Damped spring `{ stiffness, damping, mass }` (`solveSpring` in `packages/clypra-engine/src/templates/keyframes.ts`, fixed in F3 `167bc00` to guarantee `solveSpring(0) === 0`, `solveSpring(1) === 1`, and guard non-positive mass/stiffness/damping).

### Stagger
- Units: `character` (via `Intl.Segmenter` grapheme clusters), `word`, `line`.
- Order modes: `start-to-end`, `end-to-start`, `center-out`, `edges-in`, `seeded-random`.
- **Unified default seed:** `DEFAULT_STAGGER_SEED = 42` across engine (`program.ts`, `textSplitter.ts`) and editor (`glyphAnimator.ts`), fixed in F3.
- Timing: `delayPerUnit` and `durationPerUnit` wired against `phaseDuration` (F3 `167bc00`).

### Transforms (Resolution-Independent)
All editable numerically in `"advanced"` mode:
| Property | Unit | Neutral | Notes |
|---|---|---|---|
| `anchorX`, `anchorY` | fraction of element box `[0..1]` | `0.5, 0.5` | Pivot for rotate/scale/skew |
| `x`, `y` | fraction of output width / height | template preset | Authored against 1080p ref, packed once as fraction of output dim |
| `rotationDeg` | degrees | `0` | Clockwise |
| `scaleX`, `scaleY` | multiplier | `1, 1` | Non-negative |
| `skewXDeg`, `skewYDeg` | degrees | `0, 0` | Clamped to `[-60, 60]` |

---

## 7. Per-Run Styling, Typography Shaping, Fit Policy, and Emoji

### Wiring `spans` into `textTemplateRenderer.ts`
Currently `TemplateTextNode.spans` is declared in `contract.ts:249` but ignored by `textTemplateRenderer.ts`. To support mixed-style lines (e.g. a larger bold yellow key word inside a white sentence):
- Measure each span sequentially using its resolved `fontStyle`, `fontWeight`, `fontSize`, `fontFamily`, and grapheme-safe `tracking` (`letterSpacing`).
- Support additive per-run properties:
  - `stroke`: `{ color: string; width: number }` (authored in 1080p ref px, scaled once by `rasterScale`; drawn behind fill via `strokeText` with `lineJoin = "round"`).
  - `shadow`: `{ color: string; blur: number; offsetX: number; offsetY: number }`.
  - `gradient`: `{ kind: "linear"; angleDeg: number; stops: Array<{ offset: number; color: string }> }` (resolved to `ctx.createLinearGradient` spanning the run's bounding box).
  - `tracking`: numeric delta added after each grapheme cluster.
- Line baseline alignment uses the tallest run's ascent (`maxAscent`) so a larger emphasised word shares a clean visual baseline with surrounding words.

### Grapheme-Safe Tracking
Replace character-by-code-unit iteration (`str.split("")`) with `Intl.Segmenter(locale, { granularity: "grapheme" })` so surrogate pairs, accented combining sequences, and ZWJ emoji are never split during tracking or `char`-level stagger.

### `fitPolicy` & Emergency Long-Word Break
Honor `node.fitPolicy ?? style.overflow ?? "wrap"` inside `textTemplateRenderer.ts` (currently unhonoured even on 5/5 audited Release 8f templates):
- `"shrink"`: binary-search `fontSize` down to `minFontSize = max(12 * scale, authoredSize * 0.45)` until all lines fit `(maxWidth, maxHeight)`.
- `"wrap"`: word-wrap on whitespace / CJK boundaries.
- `"clip"`: hard clip to element bounding box (for intentional mask reveals).
- `"expand-panel"`: grow background panel to fit while clamping to safe area.
- **Emergency break:** If a single word exceeds `maxWidth` even after shrinking to `minFontSize`, break at grapheme-cluster boundaries (`Intl.Segmenter`) so it never overflows off-screen.

### Bidi Direction & Emoji Strategy (Measured in WKWebView, C6)
- Set `ctx.direction` explicitly from `node.direction` (`"ltr"` | `"rtl"` | `"auto"` — resolved by first strong Unicode directional character), gated to `rendererVersion >= "1.7.0"` so legacy revisions keep legacy behavior.
- **`@fontsource/noto-emoji` evaluation (measured 2026-12-30, macOS 26.6.2 WKWebView):**
  - Package `v62` (`OFL-1.1`) is **MONOCHROME** vector outlines (`Noto Emoji`, **not** `Noto Color Emoji`). Rendering `😀🔥❤️` with `fillStyle = "#00FF00"` produced `nzPx = 3750, colorfulPx = 0, inheritedGreenPx = 3750, isMonochrome = true`.
  - WOFF2 sizes: `noto-emoji-emoji-400-normal.woff2` = `472 KB` (`461.3 KiB`), 10 unicode-range subsets = `508.3 KiB`, all 11 weight-400 files = `969.4 KiB`, all 5 weights = `4.8 MiB`.
  - **Decision:** Do **NOT** bundle `@fontsource/noto-emoji` (monochrome glyphs would regress emoji appearance vs Apple Color Emoji / Segoe UI Emoji). Keep OS color emoji fallback for Phase 2 (non-blocking) and note Safari/WKWebView lacks `COLRv1`; if cross-OS emoji parity fails later, evaluate an offline `sbix`/`CBDT`/PNG sprite or `Twemoji` SVG layer instead.

---

## 8. Effects Catalogue & Initial Motion Vocabulary

### 8.1 Effects (with Min / Max / Default / Neutral / Perf Class)
Perf classes: **P0** (GPU uniform/quad only, < 0.1 ms), **P1** (single-pass GPU shader or cached texture, 0.1–0.5 ms), **P2** (multi-tap/mask GPU pass or periodic raster, 0.5–1.5 ms), **P3** (per-frame CPU/Canvas rasterization, ≥ 1.5 ms — avoid in playback loops).

| Effect | Unit | Min | Max | Default | Neutral | Perf Class | Implementation Path |
|---|---|---|---|---|---|---|---|
| `blur-in / unblur` | fraction of output width | `0` | `0.025` | `0.008` | `0` | **P1** (GPU) / **P3** (SW) | Prefer GPU `color_grade.blur_radius` (§9); **do NOT rely on `ctx.filter`** (measured no-op on macOS WKWebView in F5!) |
| `line-mask reveal` | progress `[0..1]` + feather frac | `0` | `1` | `0` (in) | `1` (fully visible) | **P0** | Compositor crop/clip rect or GPU alpha mask |
| `highlight swipe` | progress `[0..1]` + color | `0` | `1` | `1` | `0` (hidden) | **P0** | Underlying shape quad animated on `scaleX` |
| `glow pulse` | intensity `[0..2]` + radius frac | `0` | `2` | `0.6` | `0` | **P1** | Pre-blurred glow texture or `sdf_glow.wgsl` |
| `shake / impact` | amplitude frac + freq Hz | `0` | `0.03` | `0.006` | `0` | **P0** | Seeded damped sinusoid on GPU translate/rotate |
| `chromatic split` | offset fraction of output width | `0` | `0.015` | `0.003` | `0` | **P1** | Existing `multi_track_blend.wgsl` `chromatic_params` |
| `tracking-expand` | `em` delta | `-0.1` | `0.6` | `0.15` | `0` | **P3** (or P0 per-glyph quads) | Re-rasterize on change or retained word/glyph quads |
| `underline draw` | progress `[0..1]` + thickness frac | `0` | `1` | `1` | `0` | **P0** | Shape quad animated on `scaleX` / clip |
| `outline-to-fill` | fill opacity `[0..1]` + stroke frac | `0` | `1` | `1` | `1` (filled) | **P0** (dual cached) / **P2** | Two cached rasters (stroke + fill) cross-faded on GPU |

### 8.2 Initial Motion Vocabulary (15 Entries)
> **Reference-validated: PENDING** — no private footage present in `~/Documents/clypra-private-benchmarks/references/kinetic/`.

| # | Name | Key Parameters | Neutral | Primitive vs Composition | Perf Class |
|---|---|---|---|---|---|
| 1 | Word-Pop (spring overshoot) | `stiffness` (260), `damping` (18), `fromScale` (0.7) | `scale = 1` | Composition (spring + scale + opacity) | **P0** (retained) |
| 2 | Char-Stagger Rise | `delayPerUnit` (0.025 s), `offsetY` (0.02 w), `order` | `offsetY = 0` | Existing `splitAnimator` (fixed in F3) | **P3** (flattened) / **P0** (retained) |
| 3 | Line-Mask Reveal | `direction` (up/down/left/right), `feather` (0.002 w) | `reveal = 1` | New primitive (`clipMask` rect on beat) | **P0** |
| 4 | Blur-In / Unblur | `radius` (0.008 w), `easing` (ease-out) | `radius = 0` | GPU `color_grade.blur_radius` (fixed scaling §9) | **P1** |
| 5 | Typewriter | `delayPerUnit` (0.04 s), `cursorBlink` (bool) | full text visible | Existing `splitAnimator` (stepped opacity) | **P0–P3** |
| 6 | Highlight Swipe | `color`, `duration`, `padding` (0.008 w) | `progress = 0` | Composition (shape bar behind span) | **P0** |
| 7 | Key-Word Emphasis | `scaleMultiplier` (1.35), `weightDelta` (+200), `color` | `1.0 / 0 / base` | New primitive (`KineticStyleSpan` + solver) | **P0** (cached) |
| 8 | Shake / Impact | `amplitude` (0.006 w), `decay` (6), `freqHz` (18), `seed` | `amplitude = 0` | Composition (damped seeded transform) | **P0** |
| 9 | Tracking-Expand | `fromEm` (-0.04), `toEm` (0.18), `easing` | `0 em` | New primitive (grapheme-safe tracking) | **P3** (or P0 glyphs) |
| 10 | Behind-Subject Reveal | `layerPlane: "behind"`, `feather`, `choke`, `slideX` | `layerPlane = "front"` | New primitive (retained z-split + matte) | **P1–P2** |
| 11 | Underline Draw | `thickness` (0.003 w), `color`, `offsetY` | `progress = 0` | Composition (shape line + `scaleX`) | **P0** |
| 12 | Outline-to-Fill | `strokeWidth` (0.002 w), `fillDelay` (0.15 s) | `fill = 1, stroke = 0` | Composition (dual stroke/fill cached layers) | **P0** |
| 13 | Glow Pulse | `intensity` (0.6), `periodSec` (1.8), `color` | `intensity = 0` | Composition (`sdf_glow` or cached halo) | **P1** |
| 14 | Parallax Drift | `velX` / `velY` (frac/s), `depthFactor` (0.5–1.5) | `vel = 0` | Composition (linear translate in hold) | **P0** |
| 15 | Rise-Settle | `spring` (`stiffness` 50, `damping` 9, `mass` 1), `riseFraction` (0.028 of output height) | `dy = 0, opacity = 1` | New engine entry primitive (`motion.inStyle: "rise-settle"`); vertical spring settle with ease-out opacity, no scale/blur/horizontal motion | **P0** (retained) |

---

## 9. Layering, Per-Beat Behind-Subject & Compositor Blur Evaluation

### Current Code Reality & Measured Blur Contact Sheet (C2)
1. **Compositor layer blur (`src-tauri/src/shaders/multi_track_blend.wgsl:284-343, 465-466`)** implements `sample_blurred_color` as **17-tap × 2 independent H+V 1D Gaussian passes averaged together**.
   - **Measured thin-glyph comparison (2026-12-30, contact sheet `~/Documents/clypra-private-benchmarks/phase15-artifacts/blur-contact-sheet.html`, SHA-256 `0f1b25c7c5dfdc020452cdd921b7d845d9938897c8d8a6e5824cbf31e9bf24d3`):**

| Case | Padding (`ceil(1.25·r)`) | `maxAlphaDiff` (0–255) | `pxDiff > 20` | Peak Alpha (H+V Avg vs Separable) | Ratio |
|---|---|---|---|---|---|
| 1080p thin 48px, `r = 0.008w` (15.4 px) | 20 px | **`123`** | 2,498 | `219` vs `112` | **`1.96×`** |
| 1080p thin 48px, `r = 0.020w` (38.4 px) | 48 px | **`111`** | 1,960 | `175` vs `76` | **`2.30×`** |
| 4K thin 48px, `r = 0.008w` (30.7 px) | 39 px | **`131`** | 9,897 | `220` vs `109` | **`2.02×`** |
| 4K thin 48px, `r = 0.020w` (76.8 px) | 96 px | **`113`** | 7,821 | `180` vs `77` | **`2.34×`** |

   - **Decision:** H+V averaging produces **2.0–2.3× peak alpha distortion** and unblurred cross-streaks on thin glyphs. **Kinetic `blur-in / unblur` MUST use a true 2-pass separable Gaussian blur** (`H pass → intermediate texture → V pass`) with **raster padding ≥ max blur radius** (recommended `ceil(1.25 * maxBlurRadius)` on each side of the tight beat crop so zero blur tails clip against quad bounds).
   - **Versioned migration for `blur_radius` semantics (C1):** Existing `ColorGradeUniforms.blur_radius` is **texture-pixel** space (`blurParamsVersion: 0`, shared with video blur-background layers). Add `blur_radius_unit: u32` (or `blur_params_version: u32`, default `0` = legacy source-pixel semantics; `1` = fraction of output width). Existing layers keep `0` unchanged; kinetic text sets `1`.
2. **F5 macOS WKWebView `ctx.filter` proof (measured 2026-12-30):** On macOS `26.6.2 (25G83)` / `WebKit/605.1.15`, `typeof ctx.filter === "string"` and reading back `ctx.filter` after assigning `"blur(12px)"` returns `"blur(12px)"`, **yet pixel output is 100% identical** (`maxAbsAlphaDiff: 0`, `changedAlphaPx: 0`) across `HTMLCanvasElement`, main-thread `OffscreenCanvas`, and Worker `OffscreenCanvas`. Therefore, **v4 template blur animation MUST NOT rely on `ctx.filter`.**

### Architecture Comparison: Two-Pass Z-Split vs Retained Per-Beat-Group Assets

| Criterion | Option A: Two-Pass Z-Split (single layout, 2 flattened RGBA targets: `front`, `behind`) | Option B: Retained Per-Node / Per-Beat-Group Raster Assets + GPU Transform/Opacity/Blur |
|---|---|---|
| Per-beat behind-subject (`front > cutout > behind`) | Supported (order preserved within each pass) | Supported natively by z-index on each beat layer |
| Animated transform/opacity per frame | Forces full CPU/Worker re-raster every frame (currently throttled to 10 Hz during playback) | **Zero re-rasterization**: GPU updates uniforms at 60 fps (`P0`) |
| `blur-in / unblur` on macOS WKWebView | Broken with `ctx.filter` (requires slow CPU `softwareBlur.ts` per frame) | **Native GPU shader** via `color_grade.blur_radius` (once normalized to output width) |
| Estimated render cost (25 visible elements) | **Inferred** high CPU/IPC churn (re-raster + RGBA upload on every animated frame); exact ms/frame **pending** quiet-machine perf run | **Inferred** low steady-state cost (text rasterized once on content/style/scale change; GPU composites cached quads); exact ms/frame **pending** quiet-machine perf run |
| Memory footprint | 2 full-canvas RGBA textures per clip | Sum of tight beat-cropped textures (typically smaller than 2 full 4K frames) |
| Implementation complexity | Low (1–2 days); minimal bridge change | Medium (per-beat cache keys + group lifecycle in `nativeRasterBridge.ts`) |
| Tracking / per-char deform support | Handled natively in Canvas | Still needs re-raster only for active `tracking-expand` or per-char `splitAnimator` beats |

### Recommendation
**Adopt Option B (Retained Per-Beat-Group Raster Assets with GPU Transform/Opacity/Blur) as the primary kinetic architecture**, and keep **Option A (Two-Pass Z-Split)** strictly as the **compatibility fallback** for flattened legacy v4 templates containing per-character `splitAnimator` nodes or complex nested containers.
- Note: live ms/frame comparison at 1/5/10/25 × 1080p/4K is **unverified** until the quiet-machine perf gate runs (fixtures already committed in `f0a1f33c`).

---

## 10. Matte Controls (Real Spatial `choke` + Versioned `feather`) & Avoid-Subject Bounding Box

### Real Spatial Choke & Versioned `feather` WGSL Spec (C1)
Current code at `src-tauri/src/shaders/multi_track_blend.wgsl:589-590`:
```wgsl
let feather = clamp(layer.body_effect.params.z * 0.05, 0.001, 0.49);
let cutout_alpha = smoothstep(0.5 - feather, 0.5 + feather, center_mask) * layer.body_effect.params.y;
```
**Fixes vs Revision 1:** Revision 1 defined `choke_uv` but never sampled it — using a threshold shift instead. Revision 2 specifies **real spatial morphological erosion/dilation** in output-width units AND versions `feather` so existing `body_cutout` clips remain untouched:
- **Versioned migration (`matte_params_version: u32`):**
  - `0` (default for all existing `body_cutout` layers): `params.z` keeps exact legacy alpha-space `feather = clamp(params.z * 0.05, 0.001, 0.49)`, zero choke.
  - `1` (kinetic behind-subject v4 templates `>= 1.7.0`): `feather` and `choke` are **fractions of output width**.
    - Packed once on CPU: `radius_uv = vec2<f32>(abs(choke) * output_width) / mask_dimensions` (clamped to `[0, 0.02 * output_width]`).
    - **Algorithm (8-direction radial min/max spatial choke, single fragment pass):**
      - If `choke > 0.0` (**erode/contract**): `m = min(center_mask, min_{k=0..7} sample_body_mask(uv + dir_k * radius_uv))` (+ mid ring at `0.5 * radius_uv` when `|choke| > 0.004w`, 16 taps total).
      - If `choke < 0.0` (**dilate/expand**): `m = max(center_mask, max_{k=0..7} sample_body_mask(uv + dir_k * radius_uv))` (+ mid ring if wide).
      - If `choke == 0.0`: `m = center_mask` (0 extra taps).
    - **Cost:** 0 extra texture fetches when `choke == 0`; **8 taps** for typical `|choke| ≤ 0.004w` (~0.05–0.15 ms @ 1080p on M1); **16 taps** for wide `|choke| > 0.004w` (~0.15–0.3 ms).
    - Soft edge transition: `feather_alpha = clamp(matte.feather * 20.0, 0.001, 0.49); cutout_alpha = smoothstep(0.5 - feather_alpha, 0.5 + feather_alpha, m) * layer.body_effect.params.y;`.
  - **No unused uniforms:** Every packed field (`matte_params_version`, `choke_uv`, `feather_alpha`) is consumed directly in the shader.

### Avoid-Subject Bounding Box (No `.clymatte` Format Change)
- **Zero changes** to `.clymatte` binary layout or checkpoint schema.
- At **Solver** time (only when `placement.avoidSubject === true` and a baked `.clymatte` exists for the underlying video clip):
  1. Decode 1–5 evenly sampled mask frames across the beat's `[startTicks, endTicks]` window (LRU cached keyed by `(mattePath, frameIndex)`).
  2. Scan alpha ≥ `0.5` to compute the union bounding box `[minX, minY, maxX, maxY]` in normalized `[0..1]` coordinates.
  3. Solver selects the candidate `PlacementPreset` with minimum overlap area (after expanding subject bbox by `avoidSubjectPadding`), preferring zero overlap inside `safeArea`.
  4. If no baked `.clymatte` exists, Solver falls back to the preset order and flags `avoidSubjectStatus: "no-matte"`.

---

## 11. Control Surface (`simple` vs `advanced`)

- Every template exposes **3–6 `"simple"` controls** mapped to parameter groups or choreography virtual targets. Example for Phase 2 `"Intro Pop v1"`:
  1. `font` (`tier: "simple"`, type `"font"`)
  2. `accentColor` (`tier: "simple"`, type `"color"`)
  3. `speed` (`tier: "simple"`, type `"number"`, target `choreography.speed`, `[0.5..2.0]`)
  4. `emphasisIntensity` (`tier: "simple"`, type `"number"`, target `choreography.emphasisIntensity`, `[0..1]`)
  5. `placementMode` (`tier: "simple"`, type `"enum"`, target `choreography.placementMode`)
  6. `behindSubject` (`tier: "simple"`, type `"boolean"`, target `choreography.behindSubject`)
- **`"advanced"` mode** (`tier: "advanced"`) exposes full per-beat transforms (`anchor`, `x`, `y`, `rotation`, `scale`, `skew`), bezier/spring parameters (`stiffness`, `damping`, `mass`), stagger unit/order/seed, per-run spans (`stroke`, `shadow`, `gradient`, `tracking`), and matte `feather`/`choke`.
- UI is **out of scope** for Phase 1 & 2 (Phase 3 plan item).

---

## 12. Versioning & `clypra-api` Validator Specification (Specified, Not Implemented)

### Versioning Rules
- Template IDs are **immutable**. Any behavioral change to output pixels or default timings bumps the revision and content hash.
- `document.engineMinVersion` records the minimum `TEXT_TEMPLATE_RENDERER_VERSION` (e.g. `"1.7.0"`).
- **Unavailable-version placeholder:** If `semverGt(template.revision.rendererVersion, ENGINE_RENDERER_VERSION)`, editor renders a neutral labeled placeholder rectangle preserving exact clip timing, safe bounds, and user overrides — never silent partial rendering or crash.

### `clypra-api` Validator Changes (Spec Only — No API Changes Made)
When server-side validation is later updated to accept kinetic v4 templates:
1. Allow `document.choreography`, `document.engineMinVersion`, `document.matteNeed` (`"none" | "edge"`), `control.tier` (`"simple" | "advanced"`), `node.layerPlane` (`"front" | "behind"`), `node.skewY`, `node.direction`, `node.trackingUnit`.
2. Reject **unknown keys** strictly on `choreography`, `matte`, `effects[]`, and `spans[]`.
3. Validate bounds: `safeArea` fractions in `[0, 0.4]`, `feather` in `[0, 0.05]`, `choke` in `[-0.02, 0.02]`, `skew*` in `[-60, 60]`, `stiffness > 0`, `damping >= 0`, `mass > 0`.
4. Reject any `sourceUrl` or asset `uri` with `http://`, `https://`, or `data:` remote font/asset schemes (offline bundled fonts only).
5. Enforce `revision.rendererVersion` matches `>= "1.7.0"` whenever `choreography` or `matteNeed: "edge"` is present.

---

## 13. Failure Modes & Deterministic Handling

| Failure Mode | Expected Deterministic Behavior |
|---|---|
| Empty / whitespace-only text | Solver emits 0 beats; renders transparent frame (no NaN, no crash). |
| One 40+ character word | `fitPolicy: "shrink"` down to `minFontSize`, then emergency grapheme-cluster break inside `maxWidth` and safe area. |
| 60+ words | Segmented deterministically into sequential beats respecting `minBeatDurationTicks`; total duration scales proportionally if needed; zero beats permanently overlapping. |
| Emoji / ZWJ sequences | Preserved intact by `Intl.Segmenter(locale, { granularity: "grapheme" })`; rendered via bundled OFL `@fontsource/noto-emoji` loaded in Worker. |
| Mixed LTR / RTL | Explicit `ctx.direction`; logical beat order intact; cross-OS shaping differences noted in `CROSS_OS_VALIDATION_LEDGER.md`. |
| Missing glyphs | Deterministic font fallback stack ending in sans-serif + bundled `noto-emoji`; never blank crash or remote fetch. |
| Zero or very short duration (< 250 ms) | Scale `in`/`out` proportionally to fit; `hold = 0`; never produce negative timestamps or division by zero (`solveSpring` guarded in F3). |
| Missing word timings | Uniform grapheme-weighted distribution across `targetDurationTicks` snapped via `roundSecondsToFrameStartTicks`. |
| Behind-subject without baked `.clymatte` | Preview warns; **export remains blocked with existing message**. `subjectMatteModels` stays OFF. |

---

## 14. Mobile Parity, Capability Gating & Rust Rasterization Criterion (C3–C5, C7)

### 14.1 Standing Requirement
Everything built for desktop must be **supported on mobile (iOS & Android)**, meaning either:
1. Renders identically within stated tolerance, **OR**
2. Is **capability-gated** (hidden from catalog or rendered as an explicit unsupported placeholder) with **100% lossless project data round-trip**. Silent degradation is forbidden.

### 14.2 Per-Capability Support Matrix (Evidence-Labeled)

| Capability Key (extends `capabilityRegistry.ts`) | Desktop macOS | Desktop Windows | Desktop Linux | iOS (`ios-prototype`) | Android (`android-prototype`) |
|---|---|---|---|---|---|
| `text.retainedLayers` | Planned (Code: `nativeRasterBridge` + `wgpu` supports N `rasterLayers`) | Planned (Unverified DX12) | Planned (Unverified Vulkan) | **Absent** (Code: `EngineBridge.swift` sends 0 `rasterLayers`; export uses `CIImage` + `AVAssetWriter` @ 5–12 fps) | **Absent** (Code: `SceneJsonBuilder.kt` sends 0 `rasterLayers`; export uses Android `Canvas` @ 5–12 fps) |
| `text.gpuBlur` | Partial (Code: `multi_track_blend.wgsl` has H+V avg; separable upgrade planned) | Unverified (DX12) | Unverified (Vulkan) | **Absent** in text path (`CIImage` exists in export only, not wired to templates) | **Absent** in text path (Android `Canvas` / `WebView` unverified) |
| `text.behindSubject.clymatte` | Partial (Code: baked `.clymatte` supported; per-beat z-split planned) | Unverified | Unverified | **Absent** (Code: uses live Apple `Vision` `VNGeneratePersonSegmentationRequest` only; no `.clymatte` loader) | **Absent** (Code: uses live MLKit SelfieSegmenter only; no `.clymatte` loader) |
| `text.springBezier` | **Measured** (Engine `cc08b2a`, gated `>= 1.7.0`) | Unverified | Unverified | **Old** (Code: frozen `studio-text-engine.js` `1.6.0`, SHA-256 `f9188020…`) | **Old** (Code: same frozen `1.6.0` JS bundle) |
| `text.graphemeTracking` | Planned (`Intl.Segmenter`) | Unverified | Unverified | **Absent** in frozen `1.6.0` bundle | **Absent** in frozen `1.6.0` bundle |
| `text.spans` | Planned (`>= 1.7.0` gated) | Unverified | Unverified | **Absent** in frozen `1.6.0` bundle | **Absent** in frozen `1.6.0` bundle |
| `text.ctxFilterBlur` | **Measured NO-OP** (macOS 26.6.2 `WKWebView`: `0` px diff) | Unknown (Chromium WebView2 likely works) | Unknown (WebKitGTK) | Unknown (likely same WebKit no-op; **do not rely on it**) | Unknown (Android System WebView) |
| `text.workerOffscreenCanvas` | **Measured** (macOS WebKit `OffscreenCanvas` works) | Unverified | Unverified | **Absent** (Code: main-thread `WKWebView`, no Worker) | **Absent** (Code: main-thread `WebView`, no Worker) |
| `text.colorEmojiBundled` | **Measured** (`@fontsource/noto-emoji` is **monochrome**; keep OS fallback) | Unverified | Unverified | OS Apple Color Emoji (not bundled) | OS Noto Color Emoji (not bundled) |
| `text.wordTimingsCanonical` | **Measured** (`wordTimingTicks.ts` F2, `288f10e8`) | Unverified | Unverified | **Absent** (Code: no `words[]` field on `ProjectModels.swift`; splits text evenly) | **Absent** (Code: no `words[]` field on `ProjectModels.kt`; splits text evenly) |
| `text.motion.riseSettle` | **Implemented** (Local engine `2.6.0`, `rise-settle` + `riseFraction`; optionalCapability on Word Build plans) | Unverified (same engine/JS path pending `2.6.0` publication) | Unverified | **False** (Code: `KineticChoreographyRuntime.swift` reports `false`; frozen engine bundle fades instead) | **False** (Code: `KineticChoreographyRuntime.kt` reports `false`; frozen engine bundle fades instead) |

### 14.3 Capability Declaration & Client Report (Extends `capabilityRegistry.ts`)
Do **NOT** create a second registry. Extend `src/core/capabilities/capabilityRegistry.ts` with:
- Template declaration (additive optional fields on `TextTemplateDocument`):
  - `requiredCapabilities?: KineticCapabilityKey[]` (clip/template MUST be hidden or placeholder-rendered if missing)
  - `optionalCapabilities?: KineticCapabilityKey[]` (e.g. `["text.behindSubject.clymatte"]` — degrades cleanly **only** with an explicit UI indicator, preserving clip data)
- Client report: `getClientKineticCapabilities(): Record<KineticCapabilityKey, boolean>` exposed identically by desktop, iOS, and Android clients (and optionally sent as a query header to catalog endpoints in a future API revision).
- **Word Build (`text.motion.riseSettle`):** declared in `optionalCapabilities`; desktop renders `rise-settle`, while clients reporting `false` fall back to `fade` until the mobile engine bundle is revendored.
- **`Intro Pop v1` mobile-safe core (C5):** `word-pop` (spring/bezier), `blur-in` (via GPU blur or separable pass), `line-mask reveal`, `key-word emphasis` (`spans`), and free placement. **`behind-subject` (`text.behindSubject.clymatte`) is declared in `optionalCapabilities`**, never blocking the core look on mobile.

### 14.3 Option 1b Shared Evaluation Contract & Parity Findings (Rev 3)
- **Single pure evaluator (`@clypra-studio/engine/src/textTemplates/kineticChoreography.ts`, commit `7179629`):**
  `evaluatePlanAt(plan, tTicks, fps) → Array<{ beatId, rasterKey, phase, phaseProgress, transform, opacity, blurFractionOfOutputWidth, clipRect, layerPlane }>`
  - Desktop applies output as `wgpu` layer uniforms; iOS applies it per frame in `CoreImage`; Android applies it per frame in `Canvas` (`RenderEffect` on API 31+, 4-level pre-blurred cross-fade fallback for `minSdk = 24..30`). No platform evaluates kinetic animation independently.
- **Step 2 Spike Parity & Color-Space Discovery (measured 2026-12-30):**
  - **Initial mismatch diagnosed:** Blurring straight (unpremultiplied) Canvas2D RGBA bled black RGB into edges, AND default linear `CIContext` working space diverged from Canvas2D sRGB (`PSNR = 27.86 dB`).
  - **Fix proven:** Blur **premultiplied** RGBA in **sRGB working space** (`CIContext(options: [.workingColorSpace: NSNull()])`) with Gaussian **`σ = radiusPx * 3 / 8`** (matching the 17-tap `σ = 3`-tap kernel).
  - **Canonical blur & pixel-centre rules (Rev 4):**
    - **Blur radius → Gaussian sigma:** `sigmaPx = blurFractionOfOutputWidth * outputWidthPx * (3 / 8)` (`KINETIC_BLUR_SIGMA_PER_RADIUS = 0.375`).
    - **Raster padding:** `padPx = ceil(maxBlurFractionOfOutputWidth * outputWidthPx * 1.25)` on each edge (`KINETIC_BLUR_PADDING_MULTIPLIER = 1.25`).
    - **Mobile blur cap:** `maxBlurFractionOfWidth = 0.012` (`KINETIC_MOBILE_MAX_BLUR_FRACTION_OF_WIDTH`, exposed on `document.maxBlurFractionOfWidth` and `getClientKineticCapabilities().maxBlurFractionOfWidth`). Templates exceeding `0.012` are capability-gated on mobile.
    - **Pixel-centre / pivot convention:** `geometric-half-extent` — anchor `(0.5, 0.5)` maps to `(width / 2, height / 2)` (exact `CGRect.midX / midY` in CoreImage, `-w/2, -h/2` in Canvas2D, UV `0.5, 0.5` in `wgpu`). Reproducible centroid measurements on `INTRO POP`: **`0.039 px`** unblurred (`extent.midX/midY`), **`1.015 px`** blurred in linear-sRGB default (gamma weighting shifts asymmetric glyph mass), and **`0.029 px`** (`d = -0.029, -0.001 px`) blurred in premultiplied sRGB (`NSNull()`).
  - **Measured parity at 1080p:** iOS CoreImage vs desktop reference: **`PSNR = 56.95 dB`**, `maxCh = 5`, `centroidErr = 0.029 px` (premultiplied sRGB), `med = 3.74 ms / p95 = 18.23 ms` (60 frames, M1 Metal). Android 4-level pre-blurred cross-fade (`[0, 8, 16, 24] px`): **`PSNR = 48.37 dB`**. Both far exceed the `PSNR ≥ 30 dB, pos ≤ 1 px` parity bar.
- **`Intl.Segmenter` availability:** Measured `true` on macOS/iOS WebKit (`["A", "👋🏽", "B"]`). `segmentGraphemes()` falls back cleanly to `Array.from()` (code-point safe) on older Android System WebView builds (`< Chromium 87`).
- **Two-part parity gate:** (a) numeric golden table `evaluate-plan-golden.json`: **integer ticks MUST be exact (`===`)**; **floating-point outputs MUST match within `1e-9` relative tolerance** (or `1e-9` absolute when `|expected| < 1`), because JavaScriptCore (iOS/macOS WebKit) and V8 (Chromium/Node/Android WebView) can differ by ULPs in `Math.exp` / `Math.sin` / `Math.pow`; (b) per-platform pixel parity (`PSNR ≥ 30 dB`, centroid error `≤ 1 px` at 1080p).

### 14.4 First Mobile Store Release Requirement (C7 — Implemented in `a5176b4c`)
The first iOS/Android store release **MUST** include the explicit `unsupported-renderer-version` placeholder before any `1.7.0` template is published:
1. Check `revision.rendererVersion` + `document.requiredCapabilities` in `CatalogModels.swift` / `CatalogModels.kt` (currently **zero** checks exist — frozen `1.6.0` throws and silently falls back to `renderStyledTextBitmap()`).
2. Store unrecognized `choreography`, `resolvedChoreography`, `requiredCapabilities`, and `overrides` verbatim in `Clip` JSON (`Codable` / `kotlinx.serialization` unknown-field preservation) so desktop-to-mobile-to-desktop round-trip never drops data.
3. Render a labeled neutral placeholder card showing `"Update Clypra to preview this template"` with exact clip bounds and timing.

### 14.5 Cross-Renderer Parity & Updated Rust Rasterization Criterion (C4)
Re-evaluate moving text rasterization into a shared Rust crate (**plan only — do not implement**) if **ANY** of the following holds:
1. Line-break count or beat bbox diverges between macOS, Windows, iOS, or Android by **> 2% of output width**, OR
2. Cross-platform pixel SSIM on identical fonts/text drops below **0.95**, OR
3. **Mobile cannot run the WebView raster path reliably in export** (note: today mobile export **already** avoids per-frame WebView execution by pre-baking 5–12 fps PNGs with a `50 ms` bucket!), OR
4. Kinetic templates exceed **50% of frame budget** after Option B retained caching.

#### Read-Only Rust Rasterization Feasibility Snapshot (from repo today)
- **Existing crate:** `crates/clypra-native-core` (`196 KB` source) **already** depends on `fontdue = "0.9"` and `woff2-patched = "0.4"` — currently linked only by `src-tauri/Cargo.toml`, **NOT** by `mobile/crates/clypra-engine/Cargo.toml`.
- **Upgrading to shaped Unicode/bidi/variable-font parity (`cosmic-text` / `harfbuzz` + `swash`):**
  - Estimated extra compiled binary size: **inferred ~2.5–4.5 MB** stripped per architecture (harfbuzz/rustybuzz + unicode tables + swash); comparable to replacing the two `1.2 MB` bundled `text-effect-engine` WebView asset folders + eliminating WebView startup RAM (~40–80 MB on iOS/Android).
  - Color emoji remains separate (requires `sbix`/`CBDT` bitmap decoding or platform bitmap fallback).
  - Biggest cost: migrating the existing Canvas2D text-effect primitives (double sticker strokes, gradients, bevels, drips, neon multi-glow) to Rust/WGSL — **inferred 4–8 engineer-weeks** across desktop + mobile.

---

## 15. Phase 0 & 1.5 Gap List Mapping (`G1`–`G8`)

| Gap ID | Finding | Resolution / Owner |
|---|---|---|
| **G1** | `rasterScale` not forwarded for text/templates/effects/captions in 1080p→4K export | **FIXED** in **F1** (`2a1f085f`, separable for `1.9.6`). **D2 verified in-app Metal 4K readback:** `softPx -79.4%`, `sharpFrac 0.3052 → 0.7552 (2.47×)`, `lapVar 74.3 → 674.2 (9.07×)`; `@napi-rs/canvas` 2× cost: `5.13 MiB` (4×), `3.07 ms` med (4.15×). |
| **G2** | `evaluator.ts` `wStart < 1000` ms/s heuristic | **FIXED** in **F2** (`288f10e8`, `wordTimingTicks.ts`). Bare `start` proven seconds in `wordTimedText.ts:134-143` & `transcriptMigration.ts:86-93`. Mobile lacks `words[]` schema (tracked in §14.2). |
| **G3** | `solveSpring(1) !== 1`, hardcoded `"in"` out-phase direction, unwired `delayPerUnit`/`durationPerUnit`, stagger seeds | **FIXED & GATED** in **F3** (`cc08b2a` engine + `be230e21` editor). `>= 1.7.0` only; golden-frame diff across 51 public + 3 R2 templates = **`270/270` bit-identical** (`+1` positive control changed `2,993 px`). |
| **G4** | Bundled font licenses missing | **FIXED** in **F4** (`1701e703`, 21 OFL-1.1 + Permanent Marker Apache-2.0). |
| **G5** | `ctx.filter` blur no-op on macOS WKWebView; unhonoured `spans`, `fitPolicy`, `blur` | **Verified** (F5 + D1 51/51 audit: `51/51` `fitPolicy`, `1/51` `blurAnim`, `5/51` `splitOutAnim`, `0/51` `spans`/`textEffectRef`). **Fix:** true 2-pass separable GPU blur + `ceil(1.25·r)` pad (§9) + `>= 1.7.0`-gated `spans`/`fitPolicy`/`direction`. |
| **G6** | No deterministic beat solver or override delta map | **Specified** in §2–§5; **gated pending desktop/mobile architecture decision** (see Phase 1.5 report). |
| **G7** | No per-beat behind-subject z-split, no real spatial `choke`, no on-demand bbox | **Specified** in §9–§10 (real 8/16-tap spatial `choke` + `matte_params_version` + `blur_radius_unit`). |
| **G8** | Missing `tier`, `requiredCapabilities`, mobile placeholder, and perf baseline | **Fixtures committed** (`f0a1f33c`), `@fontsource/noto-emoji` measured monochrome (rejected for color), mobile placeholder/runtime committed (`ce7ae5ae`, `4d27b0b1`). Step 0 live playback A/B run (`16/16`, `0` drops) recorded **no text raster/cache/freshness telemetry** inside `events.jsonl` and fixtures held static after `0.6 s`; F1 "no 4× raster cost" claim withdrawn pending raster-stage instrumentation. |

---

## 16. Phase 3c Additions (Revision 5 — Forced Changes Only)

### 16.1 Deterministic Break-Scoring Segmentation (English Language Pack)
- **Data file:** `packages/clypra-engine/src/textTemplates/englishFunctionWords.ts` (`ENGLISH_FUNCTION_WORDS` — articles, determiners, prepositions, conjunctions, auxiliaries, copulas, weak verbs such as `"using"`, and dangling pronouns). Non-English locales fall back to the existing greedy punctuation/length segmenter.
- **DP cost rules (`segmentTextIntoBeats`, English):**
  - Strongly prefers sentence-ending breaks (`-14.0` bonus; `+25.0` penalty for crossing `.!?…` mid-beat) and soft comma breaks (`-3.5`).
  - Hard-penalises ending any non-final beat on a function word / weak verb (`+100.0`).
  - Penalises single-word orphan beats (`+14.0`, or `+3.5` for punctuated/6+-char impact words).
  - Penalises unbalanced beat lengths quadratically around `targetLen` within `maxWordsPerBeat`.
- **Measured before/after on 25-word sample:**
  - Before (greedy): ended beats on `"using"` and `"every"`, left 1-word orphan `"creator"`.
  - After (DP): `"Great video intros" | "grab attention right" | "away using crisp" | "timing subtle motion blur" | "emphasised keywords dynamic placement" | "and clean readable typography" | "built for every creator"` (balanced `3/3/3/4/4/4/4`, zero function-word endings, zero orphans).

### 16.2 Aspect-Specific Safe Areas (Unmeasured Platform-UI Assumptions)
- **Constants (`KINETIC_SAFE_AREAS`):**
  - `16:9`: `{ top: 0.08, right: 0.07, bottom: 0.10, left: 0.07 }` (title-safe margin convention).
  - `9:16`: `{ top: 0.10, right: 0.10, bottom: 0.22, left: 0.06 }` (*UNMEASURED ASSUMPTION*: clears short-form bottom caption/profile bar and right-rail action icons).
  - `1:1`: `{ top: 0.08, right: 0.08, bottom: 0.14, left: 0.08 }` (*UNMEASURED ASSUMPTION*: clears square feed chrome).
- Solver clamps every beat bbox inside the reserved zone unless the caller sets `overrideSafeArea: true`.

### 16.3 Behind-Subject Occlusion Budget (Spec Constants)
- **Constants:**
  - `KINETIC_OCCLUSION_WORD_MIN_VISIBLE = 0.70` (each word `>= 70%` visible).
  - `KINETIC_OCCLUSION_EMPHASIS_MIN_VISIBLE = 0.85` (emphasised word `>= 85%` visible).
- **Resolution order** when `layerPlane === "behind"` and `subjectBounds` are supplied:
  1. Keep current placement if all words pass budget.
  2. Try remaining placement presets inside the safe area (`resolvedBy: "preset-shift"`).
  3. Try scale-down `[0.90, 0.82, 0.75]` (`resolvedBy: "scale-down"`).
  4. Fall back to `layerPlane = "front"` with `solverMeta.fallbackReason = "occlusion-budget-exceeded"` and `resolvedBy = "front-fallback"`.
- Mobile runtimes (`iOS` & `Android` `KineticChoreographyRuntime`) preserve `solverMeta.fallbackReason` and render beats resolved to `"front"` identically.

### 16.4 Baseline Validity & Production Wiring Notes (3c-A / 3c-B)
- **Baseline A/B (`baseline-ab-results.json`) scope:** `mean_render_us` (`engine/telemetry.rs:1023`) and `rust.present_native_frame` (`spanP50`, `native_preview/mod.rs:5014`) measure **native compositor/present only** — they exclude WebView/Worker text rasterisation, bitmap upload, and text freshness. All 16 kinetic fixtures animate only during `0..0.6 s` entrance (and `9.6..10.0 s` exit), so the `8 s` playback window is mostly static hold. The F1 `"no 4× raster cost"` claim is **withdrawn** until raster-stage telemetry is logged inside `events.jsonl` and `>= 5` interleaved runs per arm are executed after `"Machine is quiet"`.
- **Single-run deltas (15–23%):** Withdrawn as noise (`n = 1` per arm).
- **3b Wiring Status:** `kineticBeatLayers.ts`, `SeparableBlurPipeline`, and `BodyEffectUniforms::spatial_cutout_v1` are currently unit/harness-validated modules **not yet invoked by live `native_preview` / `native_export` IPC paths** (explicitly tracked as pending integration).

### 16.5 Real-`wgpu` Mobile Parity Note
- Comparing `phase3b-artifacts` real `wgpu` Metal frames (`960×540`, `540×960`, `540×540`) directly against iOS CoreImage / Android Kovesi yielded `16/18` pass (`PSNR 36.07–99.00 dB`), with `2` flagged centroid outliers (superseded by §17.4 controlled diagnosis and front-forced/width-scaled re-run).

---

## 17. Phase 3d Additions (Revision 6 — Forced Changes Only)

### 17.1 Spatial Feather Fix (`matte_params_version = 1`, `clypra-kinetic-v1@5e1b9e8d`)
- Replaced the quadratic `feather_band = feather_frac * out_w * 0.025` formula with a **9×9 normalized spatial Gaussian softening kernel** in output pixels (`sigma_px = max(0.4, feather_px / 2.5631)`, reusing the 8-tap morphological choke kernel inside taps when `|choke_frac| > 1e-6`). Legacy `body_cutout` (`params.x = 4..8`) is completely untouched.
- **Measured on Apple M1 Metal (`spatial_cutout_v1_units_540p_1080p_4k`):**
  - `540p (960×540)`: `choke=±0.004w` exact `4/4 px`; hard-edge `feather_frac=0.01` expected `9.60 px`, measured `9.85 px` (`err=0.25 px <= 1 px`); soft-ramp monotonic `true`.
  - `1080p (1920×1080)`: `choke=±0.004w` exact `8/8 px`; hard-edge expected `19.20 px`, measured `18.84 px` (`err=0.36 px <= 1 px`); soft-ramp monotonic `true`.
  - `4K (3840×2160)`: `choke=±0.004w` exact `15/15 px`; hard-edge expected `38.40 px`, measured `37.90 px` (`err=0.50 px <= 1 px`); soft-ramp monotonic `true`.
  - Legacy regression (`spatial_cutout_v1_choke_is_monotonic_and_legacy_body_cutout_unchanged`): `erode=3456 < neutral=4200 < dilate=4996`, legacy bit-identical.

### 17.2 Default-`info` Text Telemetry & Sustained Fixtures (`clypra-kinetic-v1@dcb48d5b`)
- Added default-level-3 (`info`) devlog events in `src/core/render/nativeRasterBridge.ts` (behaviour-neutral): `text.raster.job` (`durationMs`, `width`, `height`, `bitmapBytes`, `outcome`), `text.upload` (`uploadBytes`), and throttled `1 s` `text.freshness.window` (`cacheHits`, `cacheMisses`, `uploadJobs`, `uploadBytes`, `distinctPresented`, `distinctPerSec`, `ageMsP50/P95/Max`).
- Added 9 sustained/realistic fixtures registered in `scripts/perf/perf-cycle.mjs`: `project-kinetic-sustained-{1,5,10,25}-{1080p,4k}` and `project-kinetic-intro-pop-25w-1080p`.
- Baseline binary `A'` (`merge-base d063d69b` + telemetry commit ONLY, no 3b/3d-1/wiring) is built separately; `>= 5` interleaved runs await `"Machine is quiet"`.

### 17.3 Solver Additions (`clypra-packages-kinetic-v1@1d49128`)
- **Pause-aware DP break rule:** `KINETIC_PAUSE_BREAK_MIN_MS = 200` (`KINETIC_PAUSE_BREAK_MIN_TICKS = 200_000`) adds a `-8.0` break reward when adjacent word timings have gap `>= 200 ms`.
- **Keep-together phrases:** `ENGLISH_KEEP_TOGETHER_PHRASES` in `englishFunctionWords.ts` (incl. `"right away"`, `"right now"`) adds a `+60.0` penalty against splitting inside the phrase. Verified on synthetic `350 ms` pause input: `['Start right away', 'with crisp motion', 'and clear timing']`.
- **`64×36` alpha-grid occlusion sampling:** `SubjectAlphaGrid` replaces bbox-corner over-estimation inside `evaluateBeatOcclusion()`. Measured on centred oval subject (`16x9_5w_behind` beat 1 `"and watch this"`): `watch` visible fraction improved from **`0.5149` (bbox)** → **`0.7263` (64×36 grid)** (`+21.1%` accuracy; still `< 0.85` emphasis budget, so fallback to `"front"` holds). On off-centre left subject (`x=0.04..0.22`), `layerPlane === "behind"` **SUCCEEDS** (`and: 0.7167`, `watch: 1.0`, `this: 1.0`, `fallbackReason: none`).
- **Golden diff re-run (`WKWebView`, `engine-3d-bundle.js` @ `1d49128` vs `1.6.0`):** `51` public templates × `5` frames = **`255/255` bit-identical (`0` diffs, `0` errors)**; positive control (`1.6.0` vs `1.7.0` `spans`) changed **`6,251 px`**.

### 17.4 Mobile Parity Diagnosis & Canonical Raster-Padding Proposal
- **Controlled half-pixel test (`wgpu` Metal vs CoreImage sRGB `NSNull`):** All 4 cases (`even_int`, `even_frac`, `odd_int`, `odd_frac`, `bw=434/433`, `ty=150/540 | 0.28`) returned **`PSNR = 99.00 dB`, `dx = 0.000 px`, `dy = 0.000 px`**. `wgpu` and CoreImage share the identical pixel-centre convention.
- **Root cause of `1x1_25w slot=01` (`46.59 dB`, `0.733 px` native / `1.467 px @ 2×`):** Exactly **40 pixels at `x = 53`** differ between `wgpu` (`255,255,255`) and CoreImage (`135,140,154`); `x = 54..485` are bit-identical. `beat_1x1_25w_kb_0d9c051c.rgba` had **zero horizontal padding** (opaque pixels directly on column `x = 0`). At `bw = 433, tx = 0.5`, the quad left edge lands at `53.5`; `wgpu` **`ClampToEdge`** repeats opaque white, while CoreImage **`ClampToZero`** blends against transparent black.
- **Proposed canonical rule (awaiting approval; does NOT change `evaluatePlanAt`):** Every retained beat bitmap MUST include **`>= 2 px` transparent border padding** minimum (in addition to `ceil(1.25 * maxBlurRadius)` when blurred). Even-dimension padding alone only hides unrotated `tx=0.5`; `>= 2 px` transparent padding eliminates `ClampToEdge` vs `ClampToZero` divergence for all odd/even widths, fractional offsets, scales, and rotations.
- **Updated 18-case parity matrix (`mobile-vs-real-wgpu-parity-3d.json`, `SHA-256: 4b48dcae…`):** With `16x9_5w_behind` compared against front-forced `wgpu` (no matte, matching mobile gating) and output-width 1080-class scaling (`×2.0` for all three `0.5×` sequences): **`17/18` PASS** (`16x9_5w_behind` & `9x16_1w` **`12/12` pass** at `80.36–99.00 dB`, `<= 0.005 px @ 2×`; only zero-padded `1x1_25w slot=01` remains). Android remains explicitly **`simulation only`** pending device/emulator run.

# 23 — Kinetic Typography Choreography Model Specification (v4 Extension)

> **Status:** Draft Specification (Phase 1) — Not Yet Implemented in Runtime (except F1–F4 prerequisites)
> **Owner Branch:** `feat/kinetic-text-v1` (isolated worktrees: `clypra-packages-kinetic-v1` @ `167bc00`, `clypra-kinetic-v1` @ `f0a1f33c`)
> **Renderer Contract:** `TEXT_TEMPLATE_SCHEMA_VERSION = 4`, `TEXT_TEMPLATE_RENDERER_VERSION = "1.7.0"` (bumped from `"1.6.0"` in `clypra-packages` commit `167bc00`)
> **Reference Validation:** `reference-validated: PENDING` (no private reference frames found in `~/Documents/clypra-private-benchmarks/references/kinetic/`).
> **Matte Policy:** `subjectMatteModels` stays **OFF**. Behind-subject uses baked `.clymatte` only; export without the required baked matte remains blocked with the existing message.
> **Related Docs:** `docs/release-8-cinematic-text-plan.md`, `docs/release-specifications/20-effects-conformance-template.md`, `docs/release-specifications/21-effects-conformance-manifest-v1.json`, `docs/release-specifications/22-catalog-v2-design.md`, `docs/engineering/CROSS_OS_VALIDATION_LEDGER.md`.

---

## 1. Goals, Non-Goals, and Architectural Alignment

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
4. For the 5 local Release 8f templates (`crownOfThorns`, `editorialFocus`, `editorialVerdict`, `interviewPullQuote`, `stackedStory`), 4 gallery template inputs, and 3 local Wrangler R2 v4 templates audited in Phase 1 (F5), **0/12** use `choreography`, `spans`, `textEffectRef`, or blur animation; **`8/12`** specify unhonoured `fitPolicy: "shrink"` / `style.overflow: "shrink"` (`5/5` Release 8f via `fitPolicy`, `3/3` Wrangler R2 via `style.overflow` which `normalize.ts:393` maps to `fitPolicy`), which wiring `fitPolicy` (§7) will honor strictly as intended by those templates. (The remaining 48 of 51 published API templates are **unverified** offline; no API calls were made.)
5. **Editor compatibility refusal:** When opening a template whose `revision.rendererVersion` is strictly greater than the editor's supported `TEXT_TEMPLATE_RENDERER_VERSION` (semver comparison, or whose `engineMinVersion` exceeds runtime), the editor **must not silently mis-render** — it marks the clip `unsupported-renderer-version`, logs a structured warning, and displays an unavailable-version placeholder bounding box preserving clip timing and user overrides intact for round-trip save.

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

### Bidi Direction & Bundled Emoji
- Set `ctx.direction` explicitly from `node.direction` (`"ltr"` | `"rtl"` | `"auto"` — resolved by first strong Unicode directional character).
- Bundle `@fontsource/noto-emoji` (OFL-1.1, offline WOFF2 — verify licence entry in `THIRD_PARTY_LICENSES.md` when added) and load it inside `templateRasterizer.worker.ts` alongside project fonts via `FontFace` so emoji never fall back to missing-glyph tofu across workers or export. Zero remote font URLs.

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

### 8.2 Initial Motion Vocabulary (14 Entries)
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

---

## 9. Layering, Per-Beat Behind-Subject & Compositor Blur Evaluation

### Current Code Reality (Measured in Repo)
1. **Compositor layer blur (`src-tauri/src/shaders/multi_track_blend.wgsl:284-343, 465-466`)** ALREADY supports `layer.color_grade.blur_strength > 0 && layer.color_grade.blur_radius > 0` via `sample_blurred_color` (17-tap × 2 independent H+V 1D Gaussian passes averaged together). `nativeRasterBridge.ts:1470-1472, 1595-1597` already packs `buildBlurBackgroundColorGrade(layer.blur)`!
   - **Resolution-contract gap found:** `sample_blurred_color` currently computes `let dim = vec2<f32>(textureDimensions(t_diffuse)); let s = (radius / 8.0) / max(dim, vec2<f32>(1.0));`. Because `radius` is in **texture pixels**, a 1080p vs 4K raster (`rasterScale` 1× vs 2×) or a tight cropped text quad blurs differently unless `blur_radius` is packed as a **fraction of output width** and converted against the quad's normalized coverage!
   - **Quality caveat:** Averaging independent H+V 1D passes (rather than true 2-pass separable H→V) produces mild cross-shaped ghosting at large radii (`> 0.015 w`). Acceptable for kinetic text `blur-in` (`≤ 0.012 w`); upgrade to a true separable pass only if visual QA flags streaking.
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

## 10. Matte Controls (`feather` / `choke`) & Avoid-Subject Bounding Box

### Normalized `feather` and `choke` WGSL Spec
Current code at `src-tauri/src/shaders/multi_track_blend.wgsl:589-590`:
```wgsl
let feather = clamp(layer.body_effect.params.z * 0.05, 0.001, 0.49);
let cutout_alpha = smoothstep(0.5 - feather, 0.5 + feather, center_mask) * layer.body_effect.params.y;
```
**Defects:**
1. `feather` is in raw mask alpha units, not output-width-normalised units.
2. No `choke` control exists to tighten/expand the silhouette edge against hair/clothing haloing.

**Proposed WGSL Change (output-width-normalised):**
- Pack uniforms in the Rust compositor (scaled once from 1080p ref):
  - `feather_px = max(0.0, matte.feather * output_width)`
  - `choke_uv = matte.choke * (output_width / mask_width)` (positive = contract/erode subject; negative = expand/dilate subject)
- In fragment shader for `body_type >= 3.5` (subject cutout):
  - Sample mask gradient or 4-tap radial neighborhood at `choke_uv` (with `smoothstep` soft transition width derived from `feather_norm = clamp(matte.feather * 20.0, 0.001, 0.49)`):
  ```wgsl
  // Proposed: normalized choke shift + feather edge width
  // Positive choke shifts threshold up (erodes mask edge inward); negative expands.
  let choke_shift = clamp(layer.body_effect.choke_norm, -0.45, 0.45);
  let feather = clamp(layer.body_effect.feather_norm, 0.001, 0.49);
  let threshold = clamp(0.5 + choke_shift, feather, 1.0 - feather);
  let cutout_alpha = smoothstep(threshold - feather, threshold + feather, center_mask)
      * layer.body_effect.params.y;
  ```
  - **Exactness note:** When `choke_norm == 0.0` and `feather_norm == params.z * 0.05`, behavior is bit-identical to the existing `body_cutout` shader. For crisp wide choke (`|choke| > 0.003 w`), a follow-up signed-distance or morphological pass may be added if threshold-shift shows banding on hard binary mattes.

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

## 14. Cross-Renderer Parity Risk & Rust Rasterization Decision Criterion

### Risk Surface
Text is currently rasterized by each platform's OS WebView (`CanvasRenderingContext2D` / `OffscreenCanvas` in WebKit WKWebView on macOS, Chromium WebView2 on Windows, WebKitGTK on Linux), while mobile uses a separate engine:
- **Font hinting & subpixel AA:** CoreText vs DirectWrite vs FreeType produce different glyph advances and stem weights.
- **Line breaking & bidi shaping:** HarfBuzz/ICU versions differ across OS WebViews (`Intl.Segmenter` + UBA edge cases).
- **Color emoji:** Apple Color Emoji vs Segoe UI Emoji vs Noto Color Emoji differ wildly in visual metrics unless bundled `@fontsource/noto-emoji` is explicitly loaded first in the Worker.
- **`ctx.filter` support:** Proven **broken (silent no-op)** on macOS 26.6.2 WKWebView (F5); Chromium WebView2 supports `ctx.filter`.
- **`OffscreenCanvas` & Worker font loading:** `FontFace` availability inside Workers varies across WebView versions.

### Explicit Decision Criterion for Moving Text Rasterization into Rust
Do **NOT** move text rasterization into Rust now. Re-evaluate only **after** real Windows WebView2 parity data exists. Trigger migration to a shared Rust shaping/raster path (e.g., `cosmic-text` / `harfbuzz` + `swash` / `vello` or MSDF atlas) **if ANY of the following holds** on our Phase 2 reliability matrix (16:9, 9:16, 1:1; 1/5/25/60 words; 1080p & 4K):
1. Line-break count or beat bounding-box position diverges between macOS and Windows by **> 2% of output width**, OR
2. Cross-OS pixel SSIM on identical fonts/text drops below **0.95**, OR
3. `OffscreenCanvas` / Worker `FontFace` loading fails on supported Windows WebView2 / Linux WebKitGTK versions, OR
4. Kinetic templates exceed **50% of frame budget** (e.g. > 16 ms @ 1080p30) after Option B retained caching is implemented.

---

## 15. Phase 0 Gap List Mapping (`G1`–`G8`)

| Gap ID | Phase 0 Finding | Resolution / Owner |
|---|---|---|
| **G1** | `rasterScale` not forwarded for text/templates/effects/captions in 1080p→4K export | **FIXED** in **F1** (`2a1f085f`, separable for `1.9.6`) — measured `-79.0%` soft pixels, `6.0×` sharp fraction, `20.6×` Laplacian variance. |
| **G2** | `evaluator.ts` `wStart < 1000` ms/s heuristic misclassified sub-second words | **FIXED** in **F2** (`288f10e8`) — canonical 1 MHz ticks + explicit-unit adapters in `wordTimingTicks.ts`. |
| **G3** | `solveSpring(1) !== 1`, hardcoded `"in"` out-phase direction, unwired `delayPerUnit`/`durationPerUnit`, inconsistent stagger seeds | **FIXED** in **F3** (`167bc00` engine + `be230e21` editor) — `rendererVersion` bumped to `"1.7.0"`. |
| **G4** | Bundled font licenses not recorded in `THIRD_PARTY_LICENSES.md` | **FIXED** in **F4** (`1701e703`) — all 22 fonts (21 OFL-1.1 + Permanent Marker Apache-2.0) recorded with full license texts. |
| **G5** | `ctx.filter` blur animation silent no-op on macOS WKWebView; unhonoured `spans`, `textEffectRef`, `fitPolicy` | **Verified** in **F5** (macOS 26.6.2 WKWebView readback: `0` px diff across all 3 canvas contexts; `8/12` local templates use unhonoured `fitPolicy`/`style.overflow: "shrink"` — `5/5` Release 8f + `3/3` local R2 blobs; `48/51` API templates unverified offline). **Fix scheduled** in §7 & §9 (GPU blur + retained per-beat assets + `spans`/`fitPolicy` wiring) for **Phase 2**. |
| **G6** | No deterministic beat solver, two-layer Generator/Render split, or override delta map | **Specified** in §2–§5; **implement** for Phase 2 `"Intro Pop v1"` vertical slice. |
| **G7** | No per-beat behind-subject z-split, no output-width-normalised `feather`/`choke`, no on-demand avoid-subject bbox | **Specified** in §9–§10; **implement** for Phase 2 `"Intro Pop v1"` vertical slice. |
| **G8** | Missing `tier: "simple" | "advanced"` control metadata, bundled `noto-emoji` in Worker, grapheme-safe `Intl.Segmenter` tracking, and 1/5/10/25 × 1080p/4K perf data | **Fixtures added** (`f0a1f33c`), **specified** in §7 & §11; live perf measurement awaits `"Machine is quiet"` + Low Power Mode off; implementation in **Phase 2**. |

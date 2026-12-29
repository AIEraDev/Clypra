# Catalog v2 Design Specification (Read-Only Proposal)

- **Status:** Design complete — no implementation started, no commits, no API publish/unpublish calls made.
- **Baseline Tag:** `catalog-v1-final` → `21c9f5034de6b3f8774a1cd1c4a0c72c25d1de22` (local only, not pushed).
- **Catalog v1 Snapshot:** [`snapshots/api-catalog-snapshot-2026-12-29.json`](snapshots/api-catalog-snapshot-2026-12-29.json) (`SHA-256: d34266a2e32813403da27028e026fd96973eb9417a7ae78790e58c35d470020c`).
- **Restore / Unpublish Plan:** [`snapshots/catalog-v1-restore-2026-12-29.json`](snapshots/catalog-v1-restore-2026-12-29.json) (`SHA-256: a7aa1194e60639308d588e7c3d01ecda2f9aa980beaa7787c95c8e07d01924a1`).
- **Scope:** Replace the catalog/registry layer for **transitions**, **video effects**, **body effects**, and **filters**. Renderers, compositor (`wgpu_compositor`), and evaluator remain intact. **Only** `subject_cutout` (used by text-behind-subject) and the `.clymatte` pipeline remain outside catalog gating; `body_outline`, `body_glow`, `body_segmentation_glow`, `body_particles`, and `body_cutout` are ordinary catalog-governed effects. The 15 local filter presets stay locally for validation before any remote publishing.

---

## (a) Where Effect, Filter, and Transition Identities Live Today (Verified)

Identities are currently duplicated across **four repositories** with drift in names, parameter keys, and category lists:

### `clypra` (Desktop)
| Layer | File | What is hardcoded / duplicated |
| --- | --- | --- |
| Editor video-effect allowlist | `src/features/video-effects/components/RendererEffectsBrowser.tsx` | `NATIVE_SUPPORTED_EFFECT_RENDERERS` (8 renderers) |
| Parameter bounds & sanitization | `src/features/video-effects/paramBounds.ts` | `VIDEO_EFFECT_PARAM_BOUNDS` (camelCase keys) |
| Local JSON schema | `src/features/video-effects/schema/video-effect-manifest.v1.json` | Enum of 8 renderers + duplicated `x-rendererParamBounds` |
| Built-in shader packs | `src/features/video-effects/builtinPacks.ts` | `BUILTIN_EFFECT_PACKS` (`pixel-dissolve`) |
| Body-effect capabilities | `src/features/body-effects/capabilities.ts` | `LOCAL_ENGINE_CAPABILITIES.supportedPrimitives` |
| Native preview mapping | `src/components/editor/preview/nativeVideoPreview.ts` | `NATIVE_BODY_EFFECT_RENDERERS` + renderer switch/uniform packing |
| Export & mask layering | `src/core/render/subjectMatteLayering.ts`, `src/lib/export/exportPreflight.ts` | `BAKED_BODY_EFFECT_RENDERERS` |
| Local filter presets (15) | `src/core/render/filterIR.ts`, `src/components/editor/sidebar/tabs/FiltersTab.tsx` | `resolveFilterToIR()` switch cases + CSS preview map & icons |
| Transition types | `src/features/transitions/types.ts` | Renderer union & category enums |
| Rust preview / compositor | `src-tauri/src/commands/native_preview/{layer_models.rs,mod.rs}`, `src-tauri/src/native_core/contracts.rs`, `src-tauri/src/wgpu_compositor/{multi_track_composer.rs,transition_pipeline.rs}`, `src-tauri/src/shaders/{multi_track_blend.wgsl,transitions.wgsl}` | Native enums, uniform structs, shader branches |
| Phase 1 conformance manifest | `docs/release-specifications/21-effects-conformance-manifest-v1.json` | Hand-authored case list |

### `clypra-packages` (Shared Engine)
| File | What lives there |
| --- | --- |
| `packages/clypra-engine/src/videoEffects/effectsRegistry.ts` | `EFFECTS_REGISTRY` metadata + `parameterSchema` |
| `packages/clypra-engine/src/effects/video/*.ts` | Per-effect TS metadata/implementations (`pixelate.ts`, `vhs.ts`, `index.ts`) |
| `packages/clypra-engine/src/v2/graph/NodeRegistry.ts` | V2 graph node registrations |

### `clypra-api` (Backend)
| File | What lives there |
| --- | --- |
| `src/shared/schema/video-effect-manifest.v1.json` | Duplicate copy of `video-effect-manifest.v1.json` |
| `src/features/{filters,transitions,video-effects,body-effects}/` | Separate R2/KV routes and category lists |

### `clypra-mobile` (iOS / Android)
| File | What lives there |
| --- | --- |
| `src/features/{video-effects,body-effects,transitions}/`, `src/core/render/filterIR.ts`, `src/components/editor/preview/nativeVideoPreview.ts` | Mirrored copies of desktop registries, filter IR, and capability sets |

### Confirmed Catalog v1 Drift Found in Live Snapshot
1. **Param key casing mismatch:** `cinema-grain` serves `grain_intensity` / `grain_size` while `VIDEO_EFFECT_PARAM_BOUNDS` expects `grainIntensity` / `grainSize`; `prism-rgb-split` serves `rgb_split_x` / `rgb_split_y` while `VIDEO_EFFECT_PARAM_BOUNDS` expects `splitX` / `splitY` — causing `clampVideoEffectParams()` to drop those values silently.
2. **Orphan categories:** `cool-noir` (`mono`), `whip-pan-fast` (`temporal`), `cinema-grain` (`retro`), and `prism-rgb-split` (`glitch`) appear in `/manifest` with categories missing from their `/categories` endpoints.
3. **Misplaced category:** `cross-dissolve-smooth` is filed under `geometric` instead of `dissolve`.
4. **Incomplete restore metadata:** None of the 18 snapshot items carry asset/thumbnail/preview URLs; 9 of 18 items carry no `revisionId`.
5. **Unpublished probe in live manifest:** `test-unpublish-probe-1796809018623` (`published: false`) is present in `/video-effects/manifest`.

---

## (b) Catalog v2 Entry Schema (One Schema per Kind)

One canonical, versioned JSON Schema per kind (`filter`, `transition`, `video-effect`, `body-effect`), sharing a strict base envelope with `additionalProperties: false`:

```ts
export type CatalogKind = "filter" | "transition" | "video-effect" | "body-effect";
export type CatalogStatus = "draft" | "local-validated" | "published";
export type MatteNeed = "none" | "silhouette" | "edge";
export type ParamUnit = "none" | "px" | "deg" | "seconds" | "ratio" | "percent" | "color-hex" | "count";
export type ParamScaling = "none" | "resolution-width" | "resolution-height" | "resolution-min" | "duration";

export interface CatalogParamSpec {
  key: string;                  // canonical camelCase identifier (single spelling)
  type: "number" | "boolean" | "string" | "enum";
  default: number | boolean | string;
  min?: number;                 // required when type === "number"
  max?: number;                 // required when type === "number"
  step?: number;
  pattern?: string;             // optional for type === "string"
  values?: string[];            // required when type === "enum"
  unit: ParamUnit;
  scaling: ParamScaling;        // declares how renderer scales value across 720p/1080p/4K or clip length
  neutralValue?: number | boolean | string | null; // value that produces a no-op frame
}

export interface CatalogDeterminismSpec {
  deterministic: boolean;
  seeded: boolean;
  seedParamKey?: string;
  requiresPreviousFrame: boolean;
}

export interface CatalogConformanceRecord {
  caseId: string;               // matches conformance manifest case
  cardSha256: string | null;    // required non-null when status === "published"
  appCommit: string | null;     // full 40-char SHA that produced the passing card
  validatedAt: string | null;   // ISO-8601 date (YYYY-MM-DD)
}

export interface CatalogEntryV2 {
  schemaVersion: 2;
  id: string;                   // new immutable slug: e.g. "tr-cross-dissolve", "fx-pixelate"
  kind: CatalogKind;
  version: number;              // monotonic integer per entry (starts at 1)
  status: CatalogStatus;        // "draft" | "local-validated" | "published"
  category: string;             // must exist in kind's closed category enum
  displayNameKey: string;       // semantic i18n key (no hardcoded English in clients)
  renderer: {
    id: string;                 // canonical renderer id shared across TS + Rust
    engineMinVersion: string;   // SemVer string checked via versionCompatibility.ts
    /** Optional compatibility gating — out of scope for the initial vertical slice. */
    compatibility?: {
      minAppVersion?: string | Partial<Record<"desktop" | "ios" | "android" | "web", string>>;
      maxAppVersion?: string | Partial<Record<"desktop" | "ios" | "android" | "web", string>>;
      fallback?: "hide" | "lock-with-update" | "degrade" | "block";
    };
  };
  params: CatalogParamSpec[];
  determinism: CatalogDeterminismSpec;
  matteNeed: MatteNeed;         // "none" | "silhouette" | "edge"
  conformance: CatalogConformanceRecord;
}
```

### Kind-Specific Extensions
- **`filter`:** `category` ∈ `{ cinematic, vintage, bw, vivid, warm, cool, moody, portrait }`; `matteNeed` must be `"none"`; `gradingParams` authored exclusively via `params[]`.
- **`transition`:** adds `defaultDurationSeconds`, `easing`, `supportedOverlapModes`; `category` ∈ `{ dissolve, wipe, slide, optical, geometric, motion }`; `matteNeed` defaults to `"none"`.
- **`video-effect`:** `category` ∈ `{ light, film, optical, distortion, stylize, retro, essentials }`; `matteNeed` is `"none"`.
- **`body-effect`:** `matteNeed` ∈ `{ "silhouette", "edge" }`; adds `exportPolicy: "requires-baked-clymatte"` and `previewFallback: "live-worker" | "baked-only"`.

---

## (c) What Is Generated From the Schema (Single Source of Truth)

One codegen command (run in `clypra-packages` and consumed by `clypra`, `clypra-api`, and `clypra-mobile`) emits:

1. **Editor list & category taxonomy** — typed catalog constants + closed category enums (eliminates orphan categories).
2. **Parameter bounds & defaults** — replaces hand-written `VIDEO_EFFECT_PARAM_BOUNDS`, `x-rendererParamBounds`, and duplicate TS defaults; one canonical camelCase key per param.
3. **Native support gate** — generates `NATIVE_SUPPORTED_EFFECT_RENDERERS`, `SUPPORTED_TRANSITION_RENDERERS`, and `BAKED_BODY_EFFECT_RENDERERS` sets directly from entries tagged with native renderer ids.
4. **API publish payload & validator** — JSON Schema + AJV/Zod validator consumed by `clypra-api` (rejecting unknown keys, invalid categories, and unverified `"published"` entries).
5. **Conformance test cases** — emits case stubs into the conformance manifest (`21-effects-conformance-manifest-v1.json` → v2) with neutral params, matte need, and resolution scaling matrix (`720p`, `1080p`, `4K`).

---

## (d) Admission Rule

> **No entry may transition to `status: "published"` without a passing reliability card covering every required section below.**

Required reliability card sections enforced by the validator and publish gate:
1. **Card provenance:** `conformance.caseId` matches `id` + `version`; `cardSha256` is a valid 64-char hex digest of the immutable archived card; `appCommit` is a valid 40-char SHA; `validatedAt` is an ISO date (`YYYY-MM-DD`).
2. **Contract & strict param validation (no silently dropped params):** Every supplied param key must exist in `params[]`. Unknown keys are **rejected** by the validator and **throw in dev builds** (never silently dropped). Default, min, max, step, unit, scaling, and neutral-param no-op checks must all pass.
3. **Seek independence:** Seeking directly to frame `N` matches sequential decode/render up to frame `N` (within stage tolerance).
4. **Resolution & FPS independence:** Tested across **720p**, **1080p**, and **4K** and multiple frame rates (e.g. `24`, `25`, `30`, `60` fps) verifying declared `scaling` rules.
5. **Performance budget & stacked playback gate:** Records per-frame GPU/CPU cost within budget and passes a stacked playback gate with zero dropped frames under reference load.
6. **Golden frames with recorded human approval:** Archived golden frame renders plus explicit reviewer identity, date, and approval flag (automated metrics alone cannot publish).
7. **Transition-specific checks (for `kind: "transition"`):** Endpoint exactness (`t=0` matches outgoing clip; `t=1` matches incoming clip), no-flash midpoint continuity, mismatched aspect ratios, and reverse playback consistency.
8. **Matte & model-gate checks (for `kind: "body-effect"`):** Baked `.clymatte` produces the effect on every exported frame with verified mask edge coordinates; unbaked export blocks cleanly with the bake message; **no remote model/runtime/WASM URLs** are permitted in release builds (`releaseModelGate`).
9. **Compositor & encode tolerances:**
   - **Compositor stage:** `PSNR >= 30 dB`, `p99.9 |err| <= 8/255`, zero constant offset.
   - **Encode stage (when applicable):** `PSNR >= 40 dB`, `|const offset| <= 2/255` (`h264_videotoolbox`, `yuv420p`, `tv`, `bt709`).
10. **Determinism:** Repeated renders with identical inputs and seed are byte-identical (or within declared tolerance).

Local-only entries start as `"draft"`, move to `"local-validated"` after passing local checks, and move to `"published"` only once the full hashed card with human approval is attached.

---

## (e) Sequencing & Cross-Repo Change Plan (Proposed — Not Pushed)

**Sequencing rule: slice first inside `clypra` only; codegen and cross-repo changes happen ONLY after the vertical slice passes.**

1. **Stage 1 (Now — `clypra` only):** Hand-written v2 entries + strict validator + admission checker + reliability cards inside `clypra` for the vertical slice (`tr-cross-dissolve` first, then `fx-pixelate`, `bfx-body-glow`, and local `flt-vivid`). Compatibility gating is **optional and out of the slice**.
2. **Stage 2 (Only after Stage 1 slice passes):** Move JSON Schemas (4 kinds), types, validator, and codegen into `clypra-packages` (`@clypra-studio/engine`) to generate editor lists, param bounds, support gates, API validators, and conformance cases.
3. **Stage 3 (`clypra-api` & `clypra-mobile`):** Replace duplicate schemas in `clypra-api` (enforcing the admission rule on `POST /publish`) and consume generated artifacts in `clypra-mobile`.

---

## (f) ID & Versioning Policy

- **New IDs only. No aliases. No silent remapping.**
- Format: `<kind-prefix>-<slug>` in lowercase kebab-case (e.g., `tr-cross-dissolve`, `fx-pixelate`, `bfx-body-glow`, `flt-vivid`).
- **Projects reference `{ id, version }` (pinned version).**
  - Any observable behavior change (shader math, param semantics, default/range change, easing) increments `version` as a **new entry version** — existing published versions are immutable.
  - **When a pinned `{ id, version }` is unavailable:** the project **never silently swaps** to a different version or drops the item. It opens cleanly with the **"Effect unavailable"** placeholder displaying `{ id, version }`, remains editable and saveable preserving the pinned reference verbatim, skips rendering that effect, and emits a **non-blocking export warning** (unless the user explicitly removes or upgrades it).
- Legacy v1 IDs remain frozen in `catalog-v1-final` and `snapshots/catalog-v1-restore-2026-12-29.json`.

---

## (g) Vertical Slice (First 4 Specs to Validate End-to-End)

| # | New v2 ID | Kind | Renderer | Matte Need | Initial Validation Target |
| --- | --- | --- | --- | --- | --- |
| 1 | `tr-cross-dissolve` | `transition` | `cross-dissolve` | `none` | Local + API publish after card |
| 2 | `fx-pixelate` | `video-effect` | `pixelate` | `none` | Local + API publish after card |
| 3 | `bfx-body-glow` | `body-effect` | `body_glow` | `silhouette` | Baked `.clymatte` export proof + visual sign-off (post-BT.709 re-run clean; see diagnosis below) |
| 4 | `flt-vivid` | `filter` | `filter-vivid` (local preset) | `none` | Validated locally first (`local-validated`); held before publish |

> **Shared resolution-dependent packers (migration note — docs only):** Background blur, text-backdrop blur, and Adjust-tab film grain share the same resolution-dependent uniform packers as catalog video effects. They are **not** migrated as part of the `fx-pixelate` slice and require their own separate versioned migration (`v2` entry bump + visual parity check) so existing non-catalog features cannot silently change look.

---

## `body_glow` Diagnosis Update (2026-12-29 Post-BT.709 Fix)

Re-ran `phase1_body_glow_real_export_with_clymatte_writer` (`cargo test --manifest-path src-tauri/Cargo.toml --lib`) after the BT.709 export matrix fix. **No glow shader edits were made.**
- **Unmasked control:** `maskSource=none`, `glow_delta_px=0`.
- **Compositor stage (`frames 0..4`):** `maskSource=.clymatte`, `compositor_p999=0`, `glow_delta_px=85293 / 84958 / 84958 / 84958 / 84958`.
- **Encode stage (`BODY_GLOW_ENCODE_BT709`, `bitrate=5,555,555 bps`):**
  - `f0`: `PSNR=44.84 dB`, `max_const_offset=1.810175 (0.8707, 0.9998, -1.8102)`, `decoded_glow_px≈85,292`
  - `f1`: `PSNR=46.29 dB`, `offset=0.9981`
  - `f2`: `PSNR=46.41 dB`, `offset=0.9948`
  - `f3`: `PSNR=47.35 dB`, `offset=0.9886`
  - `f4`: `PSNR=47.64 dB`, `offset=0.9882`
- **Interpretation:** Zero compositor error (`p99.9=0`), consistent glow area across all 5 frames (`84,958–85,293 px`), and encode PSNR `44.84–47.64 dB` with `|offset| <= 1.81/255`. Note that `phase1_body_glow_real_export_with_clymatte_writer` invokes FFmpeg directly from the Rust lib test rather than through `start_video_export`; earlier release-app export `+45` green gain was consistent with the pre-fix BT.601→BT.709 matrix mismatch (fixed in `export_video_scale_filter`). Any further shader change remains deferred pending a full release-app export verification.

---

## Standing Items Status (Verified Snapshot)

| Item | Current Verified State |
| --- | --- |
| `body_glow` export mask mapping | Uses the exact same path as text-behind-subject (`isBakedBodyEffectRenderer` → `nativeRasterBridge.ts` → `exportPreflight.ts`). Unbaked blocks with `ExportBlockedError`; baked reads `.clymatte` on 50/50 exported frames. |
| `coldSeek` through app transport | Fixed in `perf_driver.rs` (emits `clypra://perf-driver-transport` `{ action: "seek", timeSeconds }` from `native_seek()`'s `audio_position_ticks`). One more full matrix re-run is pending rebuild under low load/AC. |
| Release model gate (`releaseModelGate.ts`) | Currently called **only** by `releaseModelGate.test.ts` — not yet wired into release CI scripts or runtime offline checks. |
| Zero-copy decoder in parity table | `decoder_frame_selection_parity_table()` in `decoder/mod.rs:4978` covers `scrub`, `playback`, `sequential`, and `legacy`; `decode_frame_metal_macos` shares `canonical_frame_accepted()` (`decoder/mod.rs:1055`) but is **not** explicitly invoked inside that unit test yet. |
| Conformance manifest attachment | `docs/release-specifications/21-effects-conformance-manifest-v1.json` has pinned SHA-256 `d34266a2e32813403da27028e026fd96973eb9417a7ae78790e58c35d470020c`. |
| Commit hash confirmation | `HEAD` = `21c9f5034de6b3f8774a1cd1c4a0c72c25d1de22`, tagged locally as `catalog-v1-final` (not pushed). |
| Split-while-baking Option A/B | **Option A implemented and tested** (`reconcileSubjectMatteOnSplit` wired into `EditingActions.ts`, `CaptionToolbar.tsx`, and `editPlan/compile.ts`). Option B (consumer re-parenting + source-range disk keying) remains available if zero-wasted-progress UX is desired later. |
| Feature flag | `subjectMatteModels.defaultEnabled = false`. |

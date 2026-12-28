# Effects Conformance Template — Phase 0 Inventory

Status: **Phase 0, read-only inventory**
Date: 2026-12-25
Scope: body effects, renderer-based video effects, filters/adjustments, and transitions.
Constraints: no builds, benchmarks, new entities, new singletons, renderer branches, or standalone validator scripts.

## 1. Evidence boundary

This inventory extends the existing registry, evaluator, compositor, export path,
perf-driver scenarios, and developer logs. It does not create a second catalog.

The repository contains complete local declarations for renderer IDs, parameter
bounds, filter presets, and transition renderer mappings. The names and counts of
published body/video/filter/transition *presets* are fetched from the Clypra API;
the full remote catalog is not checked into this repository. Therefore, the tables
below enumerate every locally declared renderer/preset ID and mark remote-only
catalog rows as **not locally enumerable** rather than inventing IDs or counts.

Primary evidence:

| Area | Source evidence |
|---|---|
| Body/video renderer IDs | `src/features/video-effects/types.ts:13-60`; native support gates in `src/components/editor/preview/nativeVideoPreview.ts:217-245`; `src/features/video-effects/components/RendererEffectsBrowser.tsx:17-26` |
| Video parameter bounds | `src/features/video-effects/paramBounds.ts:5-51`; vendored schema `src/features/video-effects/schema/video-effect-manifest.v1.json` |
| Body catalog and requirements | `src/features/video-effects/api/videoEffectsApi.ts:57-77,196-226`; `src/features/body-effects/capabilities.ts:1-73`; body worker and native mask pipeline |
| Filter IDs and IR | `src/core/render/filterIR.ts:1-171`; CSS/FFmpeg compilers `:192-260` |
| Adjustments and grading | `src/core/evaluation/types.ts:133-145`; `src/components/editor/preview/nativeVideoPreview.ts:623-690` |
| Transition data and renderer | `src/features/transitions/types.ts:14-49`; `src/features/transitions/TransitionRenderer.ts`; Rust mapping `src-tauri/src/wgpu_compositor/transition_pipeline.rs:24-45` |
| Scene evaluation | `src/core/evaluation/evaluator.ts:245-273,959-1030,1298-1376` |
| Native preview | `src/components/editor/preview/nativeVideoPreview.ts`; native raster bridge `src/core/render/nativeRasterBridge.ts` |
| Export | `src-tauri/src/commands/native_export/`, `src-tauri/src/commands/export/`, and `src/core/evaluation/evaluator.ts` |
| Existing tests | Listed per row below; representative parity tests include `src/components/editor/preview/__tests__/nativeVideoPreview.test.ts`, `nativeEffectPlaybackProof.test.ts`, `effectPackNativeContract.test.ts`, `src/core/render/__tests__/filterIR.test.ts`, and `src/core/evaluation/__tests__/transitions.test.ts` |

### Render-path legend

- **Preview-N**: native evaluated-scene preview / `nativeVideoPreview.ts` / native raster bridge.
- **Preview-W**: Web/canvas or worker fallback.
- **Export-N**: native export/compositor path.
- **Eval**: resolved by `evaluateTimelineSceneCached()` and consumed by renderers.
- **Unknown**: the repository does not prove that preview and export share the same implementation.

“Previous frame?” means the effect is stateful or temporal. A time-varying effect
that can be recomputed from `(frame, localTime, seed)` is marked **no**; the seed or
time must still be part of its deterministic input contract.

### 1.1 Phase 0 corrections from source inspection

The matte columns are hypotheses about future quality requirements, not claims
about current routing. The current source makes a sharper distinction:

| Renderer | Mask read today | Exact evidence | Matte-need hypothesis |
|---|---|---|---|
| `subject_cutout`, `body_cutout` | Authoritative `.clymatte` R8 frame when a usable artifact is present; the program pipeline calls `readClymatteFrame()` at the requested timestamp. | `src/components/editor/preview/programBodyMaskPipeline.ts:47-71,99-151,553-580`; native effect selection `src/components/editor/preview/nativeVideoPreview.ts:1840-1871` | edge-hungry |
| `body_outline`, `body_glow`, `body_segmentation_glow`, `body_particles` | Live Web Worker segmentation result is used when there is no baked artifact; the current `bakedMatteParameters()` guard only recognizes `body_cutout` and `subject_cutout`, so these renderers do not read `.clymatte` through this pipeline today. | `programBodyMaskPipeline.ts:47-80,553-588`; renderer set `programBodyMaskPipeline.ts:33-40`; native body snapshot `nativeVideoPreview.ts:1840-1868,1895-1933` | hypothesis: `body_outline` edge-hungry; glow/segmentation-glow/particles silhouette-tolerant until a conformance case proves otherwise |
| `body_outline`, `body_glow`, `body_segmentation_glow`, `body_particles` when the live worker is configured | The worker accepts runtime `mediapipe`, `onnx`, or `heuristic`; default configuration is MediaPipe Tasks Vision with a remote TFLite model and CDN WASM/runtime. ONNX uses ONNX Runtime Web WASM. | `src/features/body-effects/segmentation/types.ts:1-22`; `segmentationConfig.ts:6-14,37-72`; `bodySegmentation.worker.ts:32-65,67-129` | same hypotheses; this is not the baked text-behind path |

Shared native branches are recorded explicitly: `vhs` and `crt` share the
branch at `nativeVideoPreview.ts:1168-1178`; `glow` and `vignette` share the
native effect accumulation/output path at `nativeVideoPreview.ts:1088-1109`
and `1358-1365`; `pixelate` and `scanlines` are distinct parameter branches at
`nativeVideoPreview.ts:980-1011`, but share the native effect parameter packing
and output assembly at `1552-1655`. These are shared branches, not separate
implementations to count twice.

## 2. Renderer inventory

### 2.1 Body effects

The local body renderer set is `body_outline`, `body_glow`,
`body_segmentation_glow`, `body_particles`, `body_cutout`, and `subject_cutout`.
The API may expose multiple preset IDs for these renderers; those remote preset
IDs require a manifest export before they can be individually inventoried.

| ID / renderer | Category | Implementing file | Params/ranges currently evidenced | Resolution-dependent | Previous frame? | Model dependency | Preview/export evidence | Tests |
|---|---|---|---|---|---|---|---|---|
| `body_outline` | body | `nativeVideoPreview.ts:1841-1848,1895-1933`; mask acquisition in `programBodyMaskPipeline.ts:33-40,553-588` | intensity; stroke style/width/color; exact catalog bounds not local | stroke width in pixels | no | live worker mask today; `.clymatte` is not selected by the current guard | preview proven; export parity unknown | `nativeVideoPreview.test.ts:795-856`, body-effects tests |
| `body_glow` | body | `nativeVideoPreview.ts:1841-1848,1895-1933`; `programBodyMaskPipeline.ts:553-588` | intensity, glow radius/color; exact catalog bounds not local | glow radius | no | live worker mask today; matteNeed is a silhouette-tolerant hypothesis | preview proven; export parity unknown | `nativeVideoPreview.test.ts:795-856` |
| `body_segmentation_glow` | body | `nativeVideoPreview.ts:1841-1848,1895-1933`; `programBodyMaskPipeline.ts:553-588` | intensity, glow params; exact catalog bounds not local | glow radius | no | live worker mask today; matteNeed is a silhouette-tolerant hypothesis | preview proven; export parity unknown | body-effects segmentation tests |
| `body_particles` | body | `nativeVideoPreview.ts:1841-1848,1895-1933`; `programBodyMaskPipeline.ts:553-588` | intensity, particle count/size/color/drift; exact bounds not local | particle size/radius | no, if seeded; seed contract not documented | live worker mask today; matteNeed is a silhouette-tolerant hypothesis | preview proven; export parity unknown | `nativeVideoPreview.test.ts:795-856` |
| `body_cutout` | body | `programBodyMaskPipeline.ts:47-71,99-151,553-580`; `nativeVideoPreview.ts:1840-1871` | intensity, stroke enabled/style/color/width/offset; matte source and feather | feather/stroke width | no | authoritative baked person matte; no-person fallback must be visible | preview and artifact path proven; export adapter parity requires conformance run | matte artifact/clymatte tests |
| `subject_cutout` | body | `programBodyMaskPipeline.ts:47-71,99-151,553-580`; `nativeVideoPreview.ts:1840-1871` | same cutout parameters; exact catalog bounds not local | feather/stroke width | no | authoritative baked person matte; text-behind uses artifact only | preview artifact path proven; export parity not proven here | matte artifact, native raster, subject matte tests |

**Known body gap:** `body_segmentation_glow` and live worker effects can use a
remote worker/runtime path while text-behind-subject is artifact-only. The
fallback, model identity, and export parity must be recorded per effect rather
than inferred from the renderer name.

### 2.2 Renderer-based video effects

These are all locally declared in `EffectRenderer`; the native preview branches
are in `nativeVideoPreview.ts:845-1285`. Exact preset IDs and names remain API
data unless present in a checked-in manifest.

| ID / renderer | Category | Implementing file | Params/ranges currently evidenced | Resolution-dependent | Previous frame? | Model dependency | Preview/export evidence | Tests |
|---|---|---|---|---|---|---|---|---|
| `blur` | visual | `nativeVideoPreview.ts:845-885` | blur amount; bound not local | radius in pixels | no | none | preview native; export parity unknown | native preview tests |
| `motion_blur` | visual/time | `nativeVideoPreview.ts:845-885` shared blur family | blur amount, direction; bound not local | radius | no, but depends on motion/time semantics | none | preview native; export parity unknown | native preview tests |
| `radial_blur` | visual | `nativeVideoPreview.ts:845-885` shared blur family | blur amount/center; bound not local | radius/center | no | none | preview native; export parity unknown | native preview tests |
| `zoom_blur` | visual | `nativeVideoPreview.ts:845-885` shared blur family | blur amount/scale; bound not local | radius | no | none | preview native; export parity unknown | native preview tests |
| `vhs` | retro | `nativeVideoPreview.ts:1168-1195` | scanline count, color offset, noise; bounds not local | scanline spacing | no if seeded; seed not documented | none | preview native branch; export parity unknown | native preview tests |
| `glitch` | glitch | `nativeVideoPreview.ts:951-980` | glitch intensity/slices/color shift; schema: intensity 0–1, glitch intensity 0–60, slices 1–64, color shift 0–2 | slice geometry | no if seeded; seed contract not documented | none | preview native branch; export parity unknown | native preview tests |
| `rgb_split` | optical | `nativeVideoPreview.ts:1036-1062` | split distance/offset; schema splitX/Y 0–40 | pixel offset | no | none | preview native; export parity unknown | chromatic/native preview tests |
| `chromatic_aberration` | optical | `nativeVideoPreview.ts:1012-1035` | amount 0–40, angle 0–360, feather 0–1, intensity 0–1 | amount in pixels | no | none | preview native; export parity unknown | `chromaticAberrationParity.test.ts` |
| `film_grain` | film | `nativeVideoPreview.ts:1064-1087` | intensity 0–1, grain size 0.1–8, grain intensity 0–1 | grain size | no if seeded; seed contract not documented | none | preview native; export parity unknown | native preview/effect tests |
| `scanlines` | retro | `nativeVideoPreview.ts:993-1011` | `scanlineCount`: no declared bound in `VIDEO_EFFECT_PARAM_BOUNDS` (`paramBounds.ts:5-51`); native branch uses its coded fallback/default, so the exact allowed range is **not established** | line spacing | no | none | preview native; export parity unknown | native preview tests |
| `crt` | retro | `nativeVideoPreview.ts:1168-1195` | scanline count, color/noise; exact local bound not evidenced | line spacing | no if seeded | none | preview native; export parity unknown | native preview tests |
| `pixelate` | stylize | `nativeVideoPreview.ts:980-1011`; bounds `paramBounds.ts:41-44` | `intensity 0..1`; `pixelateSize 1..64` | pixel block size | no | none | preview native; export parity unknown | native preview tests |
| `wave` | distortion | `nativeVideoPreview.ts:912-950` | amplitude/frequency/phase; exact bounds not local | amplitude in pixels | no | none | preview native; export parity unknown | native preview tests |
| `ripple` | distortion | `nativeVideoPreview.ts:912-950` shared distortion family | amplitude/frequency/phase; exact bounds not local | amplitude in pixels | no | none | preview native; export parity unknown | native preview tests |
| `bulge` | distortion | `nativeVideoPreview.ts:912-950` shared distortion family | amount/radius/center; exact bounds not local | radius | no | none | preview native; export parity unknown | native preview tests |
| `twist` | distortion | `nativeVideoPreview.ts:912-950` shared distortion family | amount/radius/center; exact bounds not local | radius | no | none | preview native; export parity unknown | native preview tests |
| `fisheye` | distortion | `nativeVideoPreview.ts:912-950` shared distortion family | amount/center; exact bounds not local | radius | no | none | preview native; export parity unknown | native preview tests |
| `flash` | light/time | `nativeVideoPreview.ts:1110-1123` | color, intensity 0–1; exact flash timing not local | none | no | none | preview native; export parity unknown | native preview tests |
| `flicker` | light/time | `nativeVideoPreview.ts:1124-1128` | flicker amount; exact bound not local | none | no if deterministic from local time | none | preview native; export parity unknown | native preview tests |
| `vignette` | light | `nativeVideoPreview.ts:1088-1109` | intensity/vignette 0–1 | radius normalized | no | none | preview native; export parity unknown | schema/native tests |
| `glow` | light | `nativeVideoPreview.ts:1090-1109` | glow amount 0–64, intensity 0–1, color | radius in pixels | no | none | preview native; export parity unknown | schema/native tests |
| `light_leak` | light | `nativeVideoPreview.ts:1145-1167` | intensity/leak intensity 0–1, angle 0–360, color hex | none | no if deterministic | none | preview native; export parity unknown | native preview tests |
| `light_leak_2` | light | `nativeVideoPreview.ts:1145-1167` shared light-leak branch | same as light leak with alternate color default | none | no if deterministic | none | preview native; export parity unknown | native preview tests |
| `fire` | light/particle | `nativeVideoPreview.ts:1195-1234` | height, particle count, three colors; exact bounds not local | particle size/count | no if seeded; seed contract not documented | none | preview native; export parity unknown | native preview tests |
| `particles` | particle | `nativeVideoPreview.ts:1235-1285` | count, size, drift, fade, color; exact bounds not local | size/count | no if seeded; seed contract not documented | none | preview native; export parity unknown | native preview tests |
| `dust_particles` | particle | `nativeVideoPreview.ts:1235-1285` shared particle branch | count, size, drift, fade, color; exact bounds not local | size/count | no if seeded | none | preview native; export parity unknown | native preview tests |
| `speed_ramp` | time | `src-tauri/src/wgpu_compositor/speed_ramp.rs` and evaluator time mapping | start/end speed and easing; bounds in speed-ramp module | no | no previous frame; changes source-time mapping | none | evaluator/native path; export parity requires proof | speed-ramp tests |
| `freeze_frame` | time | declared in type system; implementation file not established by this inventory | freeze time; bounds not established | no | stateful if cached frame, contract not established | none | unknown | no direct conformance test located |
| `echo` | time | declared in type system; implementation branch not established by this inventory | count/decay; bounds not established | likely frame history | yes | none | unknown | no direct conformance test located |
| `strobe` | time/light | `nativeVideoPreview.ts:1129-1144` | frequency/flash intensity; bounds not local | none | no if derived from local time | none | preview native; export parity unknown | native preview tests |
| `pixel-dissolve` pack | pack | `packs/pixel-dissolve/manifest.json`, WGSL, `effectPack.ts` | manifest-declared params; clamp to manifest min/max | shader-defined | no; `clip_local_time` feature | none | native pack route is tested; export parity unknown | `effectPack.test.ts`, `effectPackNativeContract.test.ts` |

**Catalog gap:** the vendored schema only enumerates eight browser-approved
renderer IDs (`vignette`, `film_grain`, `chromatic_aberration`, `rgb_split`,
`glitch`, `light_leak`, `pixelate`, `glow`). The broader native preview set above
is not equivalent to the published API catalog. Conformance must distinguish
“declared renderer”, “published preset”, and “native-supported renderer”.

### 2.2a Matte-consumer columns

The following two columns extend every inventory row above and below. They are
declared here as a normalized cross-catalog view because the remote preset IDs
are not present in this checkout. `Matte consumer` means whether the current
implementation consumes a subject matte, not whether a future version could be
made to do so. `Matte need` describes the quality required if the effect is
enabled as a matte consumer.

| Inventory rows | Mask source today | Matte consumer | Matte need | Reason |
|---|---|---|---|---|
| `subject_cutout`, `body_cutout`, text-behind-subject | `.clymatte` artifact when usable and range-covered; no live-worker substitution for the artifact-only text path | yes | edge-hungry | The subject boundary is the visible occlusion boundary; halo, holes, and hair loss are directly visible in the text reveal. |
| `body_outline`, `body_glow`, `body_segmentation_glow`, `body_particles` | live worker mask today; `.clymatte` is not selected by the current `bakedMatteParameters()` guard | could-be | hypothesis: outline edge-hungry; others silhouette-tolerant | These effects are decorative today, but outline may expose the boundary enough to require edge-quality evidence. |
| `blur`, `motion_blur`, `radial_blur`, `zoom_blur`, `vhs`, `glitch`, `rgb_split`, `chromatic_aberration`, `film_grain`, `scanlines`, `crt`, `pixelate`, `wave`, `ripple`, `bulge`, `twist`, `fisheye`, `flash`, `flicker`, `vignette`, `glow`, `light_leak`, `light_leak_2`, `fire`, `particles`, `dust_particles`, `speed_ramp`, `freeze_frame`, `echo`, `strobe`, `pixel-dissolve` | none | no | silhouette-tolerant | These current renderers operate on the full image or time mapping and do not consume a subject matte. |
| All current local filter presets (`filter-*`) and unmasked adjustments | none | no | silhouette-tolerant | They grade the whole image; no subject boundary is currently used. |
| LUT, HSL/color look, wheels, curves, retouch | none today | could-be | edge-hungry | A masked-grade variant would need a clean boundary to avoid a visible colour seam; the current unmasked path does not consume a matte. |
| All mapped transitions (`cross-dissolve`, wipes, iris, zoom, slide/push) | none | no | silhouette-tolerant | Current transitions blend or transform two full inputs. A subject-aware transition would need a separately declared matte-aware case. |

These classifications are inventory metadata, not routing behavior. The next
phase may add `matteConsumer` (`yes`/`no`/`could-be`) and `matteNeed`
(`edge-hungry`/`silhouette-tolerant`) to the existing case data, but Phase 0
does not change the registry, evaluator, compositor, or model router.

### 2.3 Filters and LUTs

#### Filter presets

`resolveFilterToIR()` locally defines these fifteen filter IDs. All use one
normalized intensity parameter clamped to `[0,1]`; the neutral state is intensity
`0`.

| ID | IR mapping | Resolution-dependent | Model | Preview/export evidence | Tests |
|---|---|---|---|---|---|
| `filter-sepia` | sepia `0..1` | no | none | preview uses GPU grading; FFmpeg compiler exists, parity not proven | filterIR tests |
| `filter-retro` | sepia, saturate, contrast | no | none | same as above | filterIR tests |
| `filter-aged` | sepia, desaturate, contrast, hue | no | none | same as above | filterIR tests |
| `filter-crisp` | saturate, contrast | no | none | same as above | filterIR tests |
| `filter-vivid` | saturate, contrast | no | none | same as above | filterIR tests |
| `filter-cool` | hue, saturation | no | none | same as above | filterIR tests |
| `filter-cinematic-teal` | contrast, saturation, hue | no | none | same as above | filterIR tests |
| `filter-bleach` | saturation, contrast | no | none | same as above | filterIR tests |
| `filter-moody` | saturation, contrast, hue | no | none | same as above | filterIR tests |
| `filter-bw-classic` | grayscale `0..1` | no | none | same as above | filterIR tests |
| `filter-high-contrast` | grayscale, contrast | no | none | same as above | filterIR tests |
| `filter-soft-bw` | grayscale, contrast | no | none | same as above | filterIR tests |
| `filter-warm` | sepia, saturation, hue | no | none | same as above | filterIR tests |
| `filter-cool-blue` | hue, saturation, contrast | no | none | same as above | filterIR tests |
| `filter-purple-haze` | hue, saturation, contrast | no | none | same as above | filterIR tests |

Remote filter assets may additionally supply `gradingParams`, `effectStack`,
or a LUT URL. Those exact rows and LUT files are not locally enumerable in
Phase 0. LUT loading and colour-space behavior must be included as a separate
manifest case, not assumed equivalent to the preset IR path.
The filter rows marked “same as above” refer to the local IR resolver and
compiler evidence in `src/core/render/filterIR.ts:1-171,192-260`; they are not
separate preview implementations.

#### Adjustments / grading

The evaluated scene carries `adjustments` and `gradingParams`. The local native
preview path recognizes brightness/exposure, contrast, saturation, temperature,
tint, lift, cross-process, LUT, HSL channels, color-look intensity, wheels,
curves, and retouch. The canonical parameter ranges are not declared beside the
evaluated-scene type; this is a conformance gap.

| Surface | Parameters/ranges | Resolution-dependent | Previous frame? | Preview/export evidence |
|---|---|---|---|---|
| Color adjustments | exposure/brightness, contrast, saturation, temperature, tint, lift, cross-process; exact ranges must be read from the Studio engine contract | no | no | preview native grading path; export parity unknown |
| LUT | LUT identity plus intensity; LUT file format/colour space not established here | no, but output resolution must not alter colour | no | preview has LUT texture path; export parity unknown |
| HSL / color look / wheels / curves | schema owned by Studio engine; exact ranges not local | no | no | preview native path; export parity unknown |
| Retouch | smooth/brighten/warmth normalized to `0..1` or `-1..1` as coded in `nativeVideoPreview.ts` | no | no | preview native; export parity unknown |

### 2.4 Transitions

Transition preset data is remote API data. The local renderer mapping proves these
renderer families, not the complete published preset catalog:

| Renderer / family | Implementing file | Params/ranges | Resolution/aspect dependency | Previous frame? | Preview/export evidence | Tests |
|---|---|---|---|---|---|---|
| `cross-dissolve` / `dissolve` / `fade` | `transition_pipeline.rs:24-45`, `gpu_transitions.wgsl`, `TransitionRenderer` | progress `0..1`, feather/intensity; preset duration min/max remote | aspect affects sampling | no | preview and native compositor paths exist; parity requires proof | transition edge cases/evaluation tests |
| `wipe-left`, `wipe-right`, `wipe-up`, `wipe-down` | `transition_pipeline.rs:24-45` shared transition mapping | progress, feather, direction; exact preset ranges remote | aspect ratio affects direction | no | preview/native compositor mapping shared; parity unknown | transition tests; GPU transition tests |
| `wipe-diagonal` | `transition_pipeline.rs:24-45` shared transition mapping | progress/feather | aspect ratio | no | preview/native compositor mapping shared; parity unknown | transition tests |
| `iris-wipe` / `circle-wipe` / `iris` | `transition_pipeline.rs:24-45` shared transition mapping | progress/feather/center; exact ranges remote | radius/aspect | no | preview/native compositor mapping shared; parity unknown | transition tests |
| `zoom-blur` / `zoom` | `transition_pipeline.rs:24-45` shared transition mapping | progress/intensity/blur; exact ranges remote | scale depends on output resolution | no | preview/native compositor mapping shared; parity unknown | transition tests |
| `slide-push` / `push` / `slide` | same | progress/direction; exact ranges remote | aspect ratio | no | same | transition tests |
| Other remote renderer strings | `TransitionRenderer` / API data | unknown until manifest is pinned | unknown | unknown | **unknown**; Rust legacy mapping falls back to cross-dissolve | no local per-ID evidence |

Required transition cases are `t=0` outgoing, `t=1` incoming, no flash frame,
mismatched resolution/aspect, and reverse direction. Current tests cover
evaluation edge behavior but do not establish all compositor/export pixel parity.
Any remaining `same` cell in this transition table refers to the shared mapping
in `src-tauri/src/wgpu_compositor/transition_pipeline.rs:24-45`, not a second
implementation.

## 3. Known gaps and model-needing effects

### 3.1 Known gaps

1. The remote catalog is not pinned locally; “every catalog item” cannot be
   reproduced from this checkout alone.
2. Several renderer IDs are declared in TypeScript but have no direct native
   implementation or direct conformance test (`freeze_frame`, `echo`, and some
   aliases). `freeze_frame` and `echo` are **unsupported in this inventory**:
   they are present in the TypeScript union at
   `src/features/video-effects/types.ts:48-52`, but no implementation branch or
   local picker/catalog exposure was found; the native effects browser allowlist
   at `src/features/video-effects/components/RendererEffectsBrowser.tsx:17-26`
   does not include them. They must not be presented as
   conformant effects until a manifest row and renderer evidence exist.
3. Native preview contains more renderer branches than the vendored published
   video-effect schema. Native support does not prove catalog availability.
4. Filter IR has both CSS and FFmpeg compilers, while the current native preview
   uses GPU grading. The repository does not prove equivalent preview/export
   output for all filters, grading stacks, or LUTs.
5. Transition code has a legacy pipeline and a multi-track GPU compositor. The
   source comments explicitly describe fallback behavior for renderers outside
   the legacy enum; this is a preview/export parity risk.
6. Particle, grain, flicker, strobe, VHS, and glitch effects need an explicit
   deterministic seed/time contract. A visual result that changes between seek
   and sequential playback is not conformant until that contract is recorded.
7. Exact model checkpoint licences, shipped-file hashes, file sizes, and runtime
   CPU measurements are not established by this Phase 0 source inventory. No
   licence or performance claim is made below without a pinned artifact record.
8. The remote body-effect worker is not a shipped native model path. The local
   worker is a Web Worker (`bodySegmentationWorkerClient.ts:103-108`) configured
   by `/body-effects/segmentation-config` with a MediaPipe Tasks Vision default
   (`segmentationConfig.ts:6-14,37-72`); it loads the MediaPipe TFLite selfie
   segmenter from the Google Storage URL and the Tasks Vision runtime/WASM from
   jsDelivr, or a remote-configured ONNX URL through ONNX Runtime Web WASM.
   Because the remote response is not pinned in this checkout, its exact model,
   runtime version, and licence are **unknown**. It cannot be used as evidence
   for a release model. Release-native subject matte selection is limited by
   `subjectMatteModels.ts:30-59`: MediaPipe and MODNet are supported; RVM
   (`GPL-3.0`) and SAM 2 are `supportedNow: false`. The release build must
   additionally reject remote worker URLs and unreviewed/GPL model artifacts;
   this Phase 0 inventory records that as a release gate, not as a claimed
   proof of the current build.

### 3.2 Model-needing effects

| Effect group | Candidate model | Exact shipped file/licence | Size | Expected CPU ms/frame | Non-model adequate? | Phase 0 conclusion |
|---|---|---|---|---|---|---|
| `subject_cutout`, `body_cutout`, text-behind-subject | MODNet for quality bake; MediaPipe Selfie Segmentation for draft | Exact ONNX SHA/licence record must be linked from the existing Gate 0 decision record and `THIRD_PARTY_LICENSES.md`; not re-inferred here | Existing decision record has local model sizes; exact shipped artifact must be pinned in the conformance manifest | Use production dev-log measurements only; no estimate is accepted | no for accurate person edges | model-driven vertical slice |
| `body_outline`, `body_glow`, `body_particles`, `body_segmentation_glow` | same person matte or worker silhouette provider | same verification requirement; worker remote file is not the native shipped file | remote worker size not pinned | use dev logs per runtime | no for person isolation; simple decorative effect can be non-model only if no subject isolation is requested | declare fallback visibly |
| pose-dependent body effects, if remote catalog exposes them | pose model/provider from `captureType`/worker configuration | exact checkpoint and licence not identified in local tree | unknown | unknown | no for skeletal anchors | currently a capability gap, not a passing candidate |
| face/hair/depth/flow effects | no installed native model identified in this inventory | N/A | N/A | N/A | only if effect is redesigned as a non-model effect | mark unavailable; do not ship a placeholder as conformant |

The model card must contain the exact checkpoint hash, original author, governing
licence text, runtime/provider, preprocessing, input shape, quality profile, and
the measured 1080p CPU distribution from dev logs. A remote worker URL is not
equivalent to a shipped checkpoint.

### 3.3 Matte consumers that could be added but do not exist today

These are opportunities, not current catalog capabilities. Each row names the
existing extension points that a later implementation would have to reuse.

| Candidate consumer | Matte need | Current state | Existing code to extend |
|---|---|---|---|
| Background blur | silhouette-tolerant for the broad effect; edge-hungry at the subject boundary | No subject-matte consumer in the current blur renderer | `programBodyMaskPipeline.ts`, `nativeVideoPreview.ts` blur branch, native export/compositor adapter |
| Background replace | edge-hungry | No background replacement consumer | `evaluateTimelineSceneCached()` scene inputs, `nativeRasterBridge.ts`, clymatte frame lookup, native export compositor |
| Colour pop / desaturate background | edge-hungry | No masked colour-grade path | `src/core/render/filterIR.ts`, native grading in `nativeVideoPreview.ts`, export filter/compiler adapter |
| Masked grading | edge-hungry | Current LUT/HSL/wheels/curves are unmasked | native grading path, `src-tauri/src/wgpu_compositor/lut_texture.rs` and grading pipeline, export grading adapter |
| Subject-aware transitions | edge-hungry | Current transition families consume full-frame inputs only | `src/core/evaluation/evaluator.ts` transition evaluation, `src-tauri/src/wgpu_compositor/multi_track_composer.rs`, `TransitionRenderer` |
| Subject-bbox reframing | silhouette-tolerant for a loose crop; edge-hungry when the crop follows the contour | Auto-reframe is separate and does not read the subject matte today | existing auto-reframe/transform evaluation, body-mask pipeline, and artifact coverage metadata |

The last row remains separate from text-behind-subject: auto-reframe changes the
camera transform, while a matte changes layer occlusion. Sharing the artifact
lookup is a possible extension; sharing the renderer branch is not assumed.

### 3.4 Measurement-first tolerances and deterministic seed proposal

No pixel tolerance is frozen from intuition. Phase 1 first measures the natural
preview/export variance for each effect on pinned frames, then freezes a limit
at approximately `2x` the observed variance while enforcing these hard ceilings:

- PSNR must be at least **30 dB** for a parity pass.
- The p99.9 per-channel absolute error must be at most **8/255**.
- A constant colour offset between preview and export is a parity failure even
  when PSNR passes.
- Matte-edge consumers additionally require an edge-band metric; full-frame
  PSNR alone cannot certify an occlusion boundary.

For particles, grain, glitch, VHS, flicker, and strobe, the proposed seed is
`hash(clipId, effectId, frameIndex)`, where `frameIndex` is the **project-timeline
frame index**, not a decoder-local or source-relative index. The scrub-versus-sequential conformance
case must prove that this seed produces the same frame-independent result. Until
that proof exists, the effects remain flagged as potentially seek-sensitive.

### 3.5 Remote catalog snapshot status

No dated remote body/video/filter/transition catalog export or hash is present
in this checkout. The local published schema is only
`src/features/video-effects/schema/video-effect-manifest.v1.json`, while the
remote preset IDs are fetched by the API. A reproducible Phase 1 input must
export the API response on a stated date, normalize it with the existing
manifest canonicalization, record the SHA-256 of the snapshot, and list the
referenced preset IDs in the one manifest. Until that export is supplied, this
document deliberately records remote-only rows as **not locally enumerable**;
it does not invent a snapshot hash or preset IDs.

## 4. Proposed one-manifest case schema

This is a proposal for the existing in-app perf-driver scenario/manifest system;
it is not an implementation and does not introduce a new runtime entity.

```json
{
  "schemaVersion": 1,
  "effectId": "subject_cutout",
  "category": "body-effect",
  "renderer": "subject_cutout",
  "fixture": { "id": "synthetic-bars-1080p", "private": false, "frames": [0, 15, 30] },
  "params": { "intensity": 1, "feather": 0 },
  "expected": {
    "modelDependency": "matte",
    "matteConsumer": "yes",
    "matteNeed": "edge-hungry",
    "requiresPreviousFrame": false,
    "neutralParams": null,
    "goldenFrames": ["fixture-hash/frame-0000.png"]
  },
  "performance": { "resolution": [1920, 1080], "stack": ["subject_cutout"] },
  "transition": null
}
```

The runner should extend existing perf-driver scenarios and dev-log records. It
must not create a second runner or a standalone `.mjs` validator. Every run
records the manifest hash, app commit, renderer/effect ID, parameters after
clamping, fixture hash, resolution, fps, presenter/export path, model identity,
and a redacted failure reason.

### Reliability card report

Each effect gets a card with these sections:

1. **Contract:** defaults, parameter min/max, finite-value rejection, no NaN,
   black, or empty output, determinism, and save/load round-trip.
2. **Preview/export parity:** three pinned frames at equivalent resolution,
   with pixel/colour tolerance and explicit `yes`, `no`, or `unknown`.
3. **Seek independence:** scrubbed frame versus sequential frame at the same
   timestamp; stateful effects must declare the required history or seed.
4. **Resolution/fps independence:** 720p/1080p/1440p and at least 24/30/60 fps
   where the effect has time semantics.
5. **Performance:** per-frame ms at 1080p from dev logs, p50/p95/p99, and a
   stacked-effects playback gate using the existing perf-driver.
6. **Model dependency:** declared model, installed/missing model, missing bake,
   no-person result, and visible fallback status.
7. **Golden frames:** human-approved once, then used as a regression guard with
   the approval hash and tolerance recorded.
8. **Failure classification:** unsupported/placeholder, invalid params,
   missing asset/model, stale artifact, runtime failure, parity failure, or
   performance failure.

Additional assertions:

- Transitions: `t=0` equals outgoing, `t=1` equals incoming, no flash frame,
  mismatched resolution/aspect, and reverse direction.
- Filters: identity at neutral parameters, range clamp, and colour consistency
  between preview and export.
- Body effects: empty/no-person and stale/missing matte behavior must be
  visible, not silently replaced by an unreported heuristic.

## 5. Fixture plan

### CI-safe synthetic fixtures

Use deterministic generated frames already compatible with the project’s test
fixtures: color bars, checkerboards, gradients, sharp edges, alpha cutouts,
solid fills, moving geometric shapes, and two clips with mismatched resolution
and aspect ratio. The fixture generator must use fixed seeds and write hashes;
CI uses only these fixtures. No private media, masks, face footage, or downloaded
models belong in git or CI. For matte consumers, generate a geometric R8 matte
(for example, a moving rectangle and circle with a feathered edge) and write it
through the shipped `ClymatteWriter::create()` / `append_frame()` /
`finish()` path at `src-tauri/src/clymatte/mod.rs:137-190,228-324`. This tests
the real artifact consumer and registration path without invoking a model; model
quality remains exclusively in the private keyed benchmark.

### Private local fixtures

Use the existing private real clips locally only: keyed person clips for matte
effects, non-green person clips for text-behind-subject, no-person backgrounds,
and any existing transition/filter footage. The manifest stores hashes and
roles; local paths remain outside the repository. A human-approved golden frame
may be stored in private fixture storage with its hash, never as an unreviewed
model output.

## 6. Proposed vertical slice and exits

One effect per category, with text-behind-subject as the model-driven slice:

| Slice | Representative | Matte consumer / need | Why | Exit criterion |
|---|---|---|---|---|
| Body effect | `subject_cutout` / text-behind-subject | yes / edge-hungry | Exercises baked matte identity, no-person, range coverage, preview/export, and model fallback. The text occlusion boundary makes edge quality decisive. | Three pinned frames match preview/export; scrub/sequential match; stale/missing/no-person states are visible; production round-trip score and dev-log timings are recorded |
| Body effect | `body_glow` | could-be / silhouette-tolerant | Tests a matte consumer where a soft silhouette is acceptable and verifies that routing does not assume edge-hungry quality for every body effect. | Declared matte need is carried into the case; missing/no-person status is visible; three-frame parity and 1080p timing card pass |
| Filter/adjustment | `filter-vivid` plus neutral adjustment (unmasked baseline) | no / silhouette-tolerant | Tests the existing filter IR and prevents the baseline filter from being misclassified as a matte consumer. | Neutral is identity; non-neutral three-frame colour tolerance passes in preview/export |
| Filter/adjustment negative case | masked-grade filter | could-be / edge-hungry | Explicitly unsupported today: the existing filter IR and native grading path are unmasked. This case protects the inventory from silently treating a future masked-grade design as already implemented. | Must report `unsupported` until a real mask-aware preview/export path exists; no routing or implementation is proposed in Phase 0 |
| Video effect control | `pixelate` | no / silhouette-tolerant | Stateless, resolution-dependent parameter, native renderer, no model; provides a non-matte control card. | Param clamp, deterministic seek, three-frame parity, and 1080p timing card pass |
| Transition control | `cross-dissolve` | no / silhouette-tolerant | Simplest two-input boundary contract; confirms ordinary transitions are not incorrectly routed through matte selection. | Exact outgoing/incoming endpoints, no flash, reverse and mismatched-aspect cases pass |

Phase exits:

- **Phase 0:** this inventory is reviewed; no implementation or performance
  claims are made from it.
- **Phase 1:** one manifest schema is accepted and one case per category is
  represented by existing perf-driver scenario data. **First item: feasibility
  spike.** Read one pinned synthetic project frame back through the existing
  preview path and through the real export path, record the cost and failure
  modes in dev logs, and define the comparison as a pixel/colour comparison
  using the Phase 1 measured tolerance (PSNR floor 30 dB, p99.9 absolute error
  ceiling 8/255, constant colour offset is failure, plus edge-band error for
  matte cases). The runner is not built until this answer is written down.
- **Phase 2:** the vertical slice cards pass contract, parity, seek, and golden
  frame checks on synthetic fixtures.
- **Phase 3:** private real clips add model/no-person and difficult-media cases;
  model licence/provenance and dev-log performance evidence are attached.
- **Phase 4:** stacked-effects playback gate and export coverage pass without
  changing the existing feature flag or renderer architecture.

## 7. Phase 1.1 feasibility spike — readback path and cost

This is the first Phase 1 item and is deliberately a spike, not a runner. The
comparison must use one pinned synthetic `EvaluatedScene` frame and the same
RGBA bytes at the boundary:

| Path | Existing entry point | Evidence | Current result |
|---|---|---|---|
| Native preview readback | `capture_preview_frame_bytes()` in `src-tauri/src/commands/debug.rs:90-144`, delegating to `render_frame_request_rgba()` | Debug-only IPC route; it returns an uncompressed RGBA frame | Path exists; measured cost is not yet recorded in a dev-log event |
| Real export frame | `render_and_write_export_frame()` / `render_and_write_export_frames_batch()` in `src-tauri/src/commands/export/mod.rs:576-733`, delegating to `render_frame_request_rgba_with_session()` | Export owns a dedicated offscreen session and writes the returned frame | Path exists; measured cost is not yet recorded in a dev-log event |

The spike comparison is therefore: render the same synthetic scene at one pinned
frame through both existing entry points, hash the RGBA bytes, then compute mean
absolute error, PSNR, p99.9 absolute channel error, and (for matte consumers)
edge-band error. It must also record resolution, presenter/session identity,
render duration, and any failure reason. A constant colour offset is a failure,
even if PSNR passes. The accepted thresholds remain PSNR >= 30 dB and p99.9
absolute error <= 8/255, with the tolerance frozen only after the first
measurement.

The source audit does not prove that native export currently renders
`body_outline`, `body_glow`, `body_segmentation_glow`, or `body_particles`.
Their current mask acquisition is the live worker branch in
`src/components/editor/preview/programBodyMaskPipeline.ts:553-588`, while the
artifact guard currently covers the cutout renderers. Their export status is
therefore **unknown**, not “parity passed”; the first spike must emit one
structured result per renderer with `rendered`, `maskSource` (`.clymatte`, live
worker, none), or `unsupported`.

Failure modes to record, rather than collapse into a blank comparison, are:

- preview presenter unavailable or readback timeout;
- export session creation/render/write failure;
- missing or out-of-range matte;
- unsupported body renderer in export; and
- non-finite, empty, black, or dimension-mismatched RGBA output.

**Spike status:** the existing paths and comparison method are identified, but
the measured cost and renderer-specific export evidence have not yet been
collected. No conformance runner is being built until that readback evidence is
written to the dev log.

## 8. Review decisions requested

1. Confirm that the remote API catalog will be pinned/exported for the next
   phase so “every catalog item” means a reproducible manifest snapshot.
2. Confirm the first vertical slice: `subject_cutout`, `pixelate`,
   `filter-vivid`, and `cross-dissolve`.
3. Confirm the accepted preview/export pixel and colour tolerances.
4. Provide or approve the exact shipped model licence/provenance records before
   any model-dependent conformance run.

No effect implementation or conformance runner was performed. The Phase 1
feasibility spike is documented above and remains the next executable item.

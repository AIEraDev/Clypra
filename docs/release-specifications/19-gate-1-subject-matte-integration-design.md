# Gate 1 — Subject Matte Integration Design (Read-Only)

Status: **Read-only integration design with T1–T4 evidence; T5 remains unaccepted**
Date: 2026-12-25  
Branch: `master`  
Depends on: [`00-ui-inventory-and-gate-1.md`](./00-ui-inventory-and-gate-1.md), [`01-A1-text-behind-subject.md`](./01-A1-text-behind-subject.md), and Gate 0 decision record.

## 1. Purpose and scope

This document traces how the already implemented subject-matte capability should integrate with the live editor after Gate 0. It does not add a new top-level concept, UI tab, renderer, timeline entity, or model-selection workflow. It is an architecture review and read-only integration boundary.

The feature is people-first and text-layer-first: a selected text clip opts into a subject matte supplied by an eligible video source. The baked `.clymatte` artifact is authoritative for native preview, canvas fallback, pause, seek, scrub, playback, thumbnail, and export.

## 2. Existing-surface placement

| Concern | Existing surface | Gate 1 integration rule |
|---|---|---|
| Text authoring | Selected text inspector, Text tab | Keep text content/style here. Do not move matte controls into text finishing or motion controls. |
| Subject matte | Selected text inspector, Subject tab/section | Keep source, model status, bake/rebuild, feather, preview status, and stale state together. |
| Animation | Selected text inspector, Animation tab | Consume the same evaluated text layer; do not own matte baking. |
| Preview | Existing native GPU presenter with canvas fallback | Both presenters request the same nearest baked matte frame by timestamp/generation. |
| Export | Existing EvaluatedScene/export path | Read the same artifact and layer ordering as preview; export never mutates editor state. |
| Thumbnail/filmstrip | Existing evaluated-scene thumbnail path | Use the same artifact revision and invalidate on project save/source change. |
| Model preference | Existing Settings → Subject | Settings chooses the installed engine policy; the text inspector shows job/artifact state, not a second model catalog. |
| Diagnostics | Existing developer logs/Preview Diagnostics | Log bake lifecycle, cache generation, frame request, presenter, and export parity events. |

No new sidebar tab is proposed. No new top-level “Cinematic”, “Text Motion”, or “Sound Hits” surface is required for this integration.

## 3. Data flow and ownership

```text
Settings / model router
        │ selected engine policy and pinned checkpoint
        ▼
Subject bake coordinator
        │ cancellable native job; immutable request snapshot
        ▼
.clymatte artifact + manifest metadata + generation
        │ authoritative frame lookup by (artifact, timestamp, generation)
        ├── native preview presenter
        ├── canvas fallback through one Tauri IPC frame request
        ├── thumbnail / filmstrip
        └── export / EvaluatedScene compositor
```

The UI owns intent and status. Rust owns decoding, segmentation, artifact I/O, and frame lookup. The renderer consumes `EvaluatedScene`; it does not read timeline arrays directly. The export pipeline receives a snapshot and never writes to the project or timeline stores.

## 4. Bake lifecycle and race rules

The integration must preserve this state machine:

```text
idle
  → requested (immutable source/model/settings snapshot)
  → preflight
  → baking (progress + cancel)
  → ready (artifact committed atomically)
  → applying (generation becomes active)
  → active
```

Failure or cancellation returns to the last valid artifact state. Rebuild first invalidates the active generation for preview and export, so text temporarily renders in front; it never displays stale matte data while a new bake is pending. A completed job applies automatically only if its request snapshot still matches the current source, model, and matte parameters.

Edits to text content, position, animation, or playback must not cancel or prevent a valid matte job from committing. A bake result is attached to the source/artifact generation, not to a transient selection or currently playing frame. If the source or matte parameters change, the old generation is stale and cannot win the commit race.

## 5. Preview, scrub, and export parity contract

For a requested timestamp `t`, every preview path asks for the nearest frame from the same artifact generation. The WebView cache key is `(artifactHash, generation, frameIndex/timestamp)` and is invalidated on generation, source, project close, and project-save view reset. Live worker segmentation remains a labeled fallback only for non-text body effects; text-behind-subject is artifact-only.

The contract is:

1. paused preview at `t`, scrubbing at `t`, playback at `t`, thumbnail at `t`, and export at `t` resolve the same matte frame;
2. a cache miss is a request for that exact frame, not a new segmentation pass;
3. an out-of-order response is discarded when its generation is stale;
4. a missing, invalid, failed, or no-person artifact leaves text in front and records a diagnostic reason;
5. export uses the artifact, never the preview bitmap or WebView cache.

For text-behind-subject, the evaluated cutout is marked `requiresBakedMatte`. The canvas
pipeline returns no mask while that artifact is pending or invalid; it does not invoke
the live worker or heuristic path. Live segmentation remains available to other body
effects that do not carry this marker.

## 6. Model routing boundary

The model router is a settings/native policy concern, not a second editor surface. Its provisional Gate 0 policy is:

- `Auto` remains unchanged until the authoritative gates pass;
- MODNet is the provisional quality-bake candidate;
- MediaPipe is the provisional fast-draft candidate;
- provisional evidence, human preference, and a keyed/human disagreement cannot switch Auto;
- every baked artifact records the model/checkpoint/runtime/preprocessing that produced it.

The router may later select based on an authoritative keyed/hand-made result plus a valid machine performance profile. It must not silently substitute a model at preview time for an artifact produced by another model.

## 7. Current production integration audit (read-only evidence)

Section 7 is the audit result, not a future work list. The following is what the current tree does today.

### 7.1 Models and runtimes in production paths

| Production path | Current model/runtime | Checkpoint location | Same as Gate 0 harness? |
|---|---|---|---|
| Rust `.clymatte` bake | MediaPipe Selfie Segmenter or MODNet through ONNX Runtime CPU. The bake validates `mediapipe`/`modnet`, downloads on demand, creates the segmenter, and runs it frame-by-frame. Evidence: `src-tauri/src/commands/native_clymatte/bake.rs:1982-2145`, `:2203-2325`; adapters: `src-tauri/src/ai/selfie_segmenter.rs:1-73`, `src-tauri/src/ai/modnet_segmenter.rs:1-72`. | `<app_data_dir>/models/mediapipe/selfie-segmenter.onnx` and `<app_data_dir>/models/subject-matte/modnet-photographic.onnx`; `src-tauri/src/ai/model_manager.rs:148-181`. | Yes for the two native candidates and their ONNX checkpoints; the benchmark uses the same model identities but is a separate developer runner. |
| Live worker fallback | Remote-configured MediaPipe Tasks Vision/TFLite by default, or onnxruntime-web WASM when config says `onnx`; failure silently produces a heuristic mask marked `runtimeUsed: "fallback"`. Evidence: `src/features/body-effects/segmentation/segmentationConfig.ts:6-14,37-75`; `src/features/body-effects/segmentation/bodySegmentation.worker.ts:32-65,67-130,283-335`. | Remote `modelUrl`/runtime script/WASM URLs from config, not the native app-data checkpoint. | No. It is a different runtime, model delivery path, preprocessing, and fallback behavior. |
| Body-effects segmentation | The preview body-mask pipeline first reads an authoritative baked matte when available and otherwise calls `segmentBodyMask`; the worker queue/cache is the live fallback. Evidence: `src/components/editor/preview/programBodyMaskPipeline.ts:1-18,493-535,759-805`; `src/features/body-effects/segmentation/bodySegmentationWorkerClient.ts:196-263`. | Native `.clymatte` for a ready baked effect; otherwise the worker’s remote/runtime model. | Only when the baked path is active. Live body effects are not guaranteed to use the native MODNet/MediaPipe artifact. |

### 7.2 Settings → Subject / Auto routing

Settings persists `subjectMatteEngine` (`auto`, `mediapipe`, `modnet`, `rvm`, `sam2`) and quality in `src/store/settingsTypes.ts:23-24,53-55` and defaults to `auto`/`balanced` in `src/store/settingsStore.ts:35-44`; setters are `:132-137`. `SubjectMatteSettings.tsx:29-45` binds those values, checks local model availability, and `:124-172` runs the quick local benchmark.

The actual native selection is `resolveSubjectMatteEngine()` in `src/features/body-effects/bake/clymatteClient.ts:483-509`, which passes availability and local benchmark records to `selectSubjectMatteEngine()` in `src/features/body-effects/bake/subjectMatteModels.ts:146-201`. A keyed/hand-made analysis can override Auto only when a stored recommendation has `status: "winner"`; the importer rejects all other tiers and clears the recommendation on `humanPreferenceDisagreement` (`src/features/body-effects/bake/subjectMatteBenchmark.ts:235-267`). Gate 0’s provisional analysis therefore changes nothing today.

Concretely, routing to MODNet or MediaPipe changes the native bake’s ONNX checkpoint, fixed input adapter, inference cost, and the `model_signature` written into the artifact. It does not currently change the live worker’s remote model, auto-reframe detector, or a previously committed artifact. That is the current contract gap, not an implied behavior.

### 7.3 Distribution and offline behavior

Native models are on-demand downloads written through a temporary file and rename after integrity verification; the model manager owns the app-data paths and pinned hashes (`src-tauri/src/ai/model_manager.rs:55-88,102-128,187-190`). The exact installed sizes in the Gate 0 manifest are 25,944,071 bytes for MODNet and 454,109 bytes for MediaPipe. The worker’s default MediaPipe runtime, script, WASM, and model are remote URLs (`segmentationConfig.ts:6-14`), so it is not an offline-equivalent path.

If a project opens without a model but already has a valid `.clymatte`, persisted matte restoration can register and use the artifact (`src/features/body-effects/bake/clymatteClient.ts:604-650`). If the artifact is absent or invalid, a new native bake tries the model download and reports a model failure on download/initialization failure (`bake.rs:2010-2145`); there is no explicit offline model-install dialog in this path. Worker failure falls back to the heuristic mask (`bodySegmentation.worker.ts:45-63`), which is visibly a fallback only in diagnostics today.

### 7.4 `.clymatte` metadata, cache key, and invalidation

The binary header stores magic, schema version, codec, dimensions, frame count, FPS, a 32-byte model signature, and a 32-byte source-clip hash (`src-tauri/src/clymatte/mod.rs:21-38,40-88`). T1/T2 now define that signature as SHA-256 of the canonical identity record. The TypeScript artifact stores the same signature plus the readable model identity, time range, FPS, dimensions, and status (`src/features/body-effects/bake/matteArtifact.ts:61-178`). Pre-identity project artifacts load as `legacy`; they are not registered or forced to rebuild, and the existing rebuild affordance remains available.

The current logical clip hash is derived from asset identity/size/duration/dimensions, trim, duration, model signature, time range, and dimensions (`matteArtifact.ts:61-99`). WebView frame cache keys include clip id, clip hash, timestamp, and tolerance, with generation tracked separately and invalidated on generation changes (`src/features/body-effects/bake/clymatteClient.ts:43-115,182-264`). Rust’s prefetch cache is keyed by selected artifact timestamp and holds up to 96 decoded frames (`src-tauri/src/clymatte/mod.rs:479-565`). Rebuild invalidation exists, but the artifact schema cannot prove that two files used the same checkpoint/runtime/preprocessing.

The readable identity now includes `model_id`, checkpoint SHA-256, runtime/provider, preprocessing, post-process version, quality profile, source hash, trim/time range, and artifact schema version. The binary header remains backward-compatible: T2 computes/validates the signature at the command boundary and treats old artifacts as legacy rather than overloading reserved bytes.

### 7.5 Post-processing

There is no shared post-process stage. Native MediaPipe converts its output directly to R8 after fixed 256px sampling (`selfie_segmenter.rs:76-150`); native MODNet uses its own 512px adapter and normalization (`modnet_segmenter.rs:75-139`). The worker uses RGB `/255` input and a confidence smoothstep (`bodySegmentation.worker.ts:283-335`), while MediaPipe worker output and ONNX worker output take separate paths (`:100-130`). Temporal smoothing, edge refinement, and matte feathering are therefore not one shared contract. The first implementation should place a versioned post-process contract at the model-output-to-artifact boundary and use the same declared policy for live fallback, but no code is changed by this document.

### 7.6 Bake concurrency, battery, and playback

Native bake is a background Tauri task registered in a per-clip `ACTIVE_BAKE_TASKS` registry with cancellation tokens (`src-tauri/src/commands/native_clymatte/bake.rs:36-68`). It acquires a preview decoder lease, runs CPU ONNX inference in `spawn_blocking`, checks cancellation per frame, and yields cooperatively (`bake.rs:2172-2201,2203-2325`). Store completion/progress is guarded by job id, clip hash, and cancellation state (`src/features/body-effects/bake/clymatteStore.ts:148-205`).

There is no bake-side battery, thermal, priority, or playback-budget policy in the current path. The only measured power/idle preflight is the separate developer performance launcher. Playback can therefore compete with a bake for CPU/decoder resources; the current protection is cooperative yielding and decoder leasing, not a scheduling guarantee.

### 7.7 Consumers beyond text-behind-subject

Text-behind-subject is synthesized as a `body_cutout` media layer only when the artifact is ready (`src/core/evaluation/evaluator.ts:1036-1108`), and the preview pipeline reads the baked frame before live segmentation (`programBodyMaskPipeline.ts:493-535,759-805`). Native preview and thumbnail rendering recognize body/subject cutouts; the thumbnail service requires an active native raster bridge for an active cutout (`src/core/thumbnails/ProjectThumbnailService.ts:138-166`). The creator-thumbnail helper still calls `segmentBodyMask()` directly (`src/features/creator-thumbnails/thumbnailExport.ts:108-123`), so it is not universally artifact-backed.

Auto-reframe does not read `.clymatte`. It samples native video-only frames, verifies the separate face-detector model, and invokes `run_face_tracking` (`src/features/social-shorts/subjectDetection.ts:1-18,81-99,110-184`); Rust then smooths the detections into keyframes (`src-tauri/src/commands/auto_reframe.rs:61-160`, called by `VideoCinematicZoomSection.tsx:182-225`). Body/video effects can share a baked artifact only where the evaluated `body_cutout` pipeline carries `matteArtifact`; other thumbnail/live paths remain separate.

### 7.8 Current failure behavior

| Failure | Current behavior/evidence | User-visible contract gap |
|---|---|---|
| Missing native model | Download is attempted on bake; download/timeout/initialization emits a failure stage (`bake.rs:2010-2145`). | The user receives a failed bake state, but there is no unified offline/install explanation. |
| Failed bake | Temporary artifact is guarded and removed; store accepts progress/completion only for the active job and hash (`bake.rs:40-64`; `clymatteStore.ts:148-205`). | The last valid artifact can remain conceptually separate, but the UI contract for retaining/returning to it is not documented as a state machine. |
| Stale/invalid artifact | Evaluator requires `status === "ready"`; missing/invalid matte resolves to in-front fallback (`subjectMatteLayering.ts:87-126`). Rebuild invalidates frame cache before replacing the artifact. | Diagnostic reason is logged, but the user-facing stale reason and recovery affordance are not unified across consumers. |
| No person found | Native bake records frame coverage and marks an all-empty result `no-person`; the text inspector keeps the text in front. `src-tauri/src/commands/native_clymatte/bake.rs`; `src/features/body-effects/bake/clymatteStore.ts`; `SubjectMatteSection.tsx`. | Partial empty frames are recorded in coverage; a future quality gate can decide how to handle them without treating them as a successful all-background bake. |
| Worker runtime failure | Worker falls back to heuristic and returns `runtimeUsed: "fallback"` (`bodySegmentation.worker.ts:45-63`). | The fallback is diagnostic-visible but not a consistent user-facing state across all body-effect consumers. |

### 7.9 Contract gaps, race-test plan, and first implementation boundary

| Contract gap | Regression scenario to add before implementation | First implementation files (exact boundary) |
|---|---|---|
| Artifact identity omits checkpoint/runtime/preprocess/post-process | Bake two artifacts with same source but different checkpoint/runtime metadata; stale one must not register or render | `src/features/body-effects/bake/matteArtifact.ts`; `src-tauri/src/clymatte/mod.rs`; `src-tauri/src/commands/native_clymatte/types.rs`; `src-tauri/src/commands/native_clymatte/bake.rs` |
| Live worker is not native-parity | Force worker fallback and compare declared preprocessing/post-process/runtime metadata; never label it native parity | `src/features/body-effects/segmentation/segmentationConfig.ts`; `bodySegmentation.worker.ts`; `bodySegmentationWorkerClient.ts`; segmentation tests |
| Completion racing with text edits/playback/source changes | Start bake, mutate text/playback/source, finish old job; only matching immutable request applies and playback remains responsive | `src/components/editor/properties/text/sections/SubjectMatteSection.tsx`; `src/features/body-effects/bake/clymatteStore.ts`; `src/features/body-effects/bake/clymatteClient.ts` |
| Preview/export/thumbnail consumers disagree | Request same timestamp/generation through native preview, canvas, thumbnail, and export; compare selected artifact frame and layer order | `src/components/editor/preview/programBodyMaskPipeline.ts`; `src/components/editor/preview/nativeVideoPreview.ts`; `src/core/evaluation/evaluator.ts`; `src/core/thumbnails/ProjectThumbnailService.ts`; export bridge tests |
| Rebuild/cache invalidation race | Rebuild while paused, scrubbing, and playing; old frame response must be discarded and text must return in front until ready | `src/features/body-effects/bake/clymatteClient.ts`; native clymatte session; preview state-reset contract suite |
| No-person and worker-fallback semantics are implicit | Feed empty masks, no detection, missing model, and worker runtime errors; assert distinct status and user recovery | `src-tauri/src/ai/selfie_segmenter.rs`; `modnet_segmenter.rs`; `bodySegmentation.worker.ts`; settings/Subject UI tests |
| Auto-reframe remains a separate detector consumer | A project with a ready `.clymatte` must not silently make auto-reframe use it until an explicit contract exists | `src/features/social-shorts/subjectDetection.ts`; `src-tauri/src/commands/auto_reframe.rs`; `VideoCinematicZoomSection.tsx` |

The first implementation task must touch only the files in the rightmost column(s) relevant to its chosen gap, plus their existing tests and the artifact migration/ADR. No new top-level UI concept is justified by this audit.

## 8. Explicit non-decisions

Gate 1 does not decide:

- a new matte model or checkpoint;
- live per-frame segmentation during playback;
- multi-person selection, manual roto, or 3D depth ordering;
- a new top-level sidebar tab or compositing workspace;
- automatic promotion of the provisional MODNet leader to Auto;
- export raster parity until a production-runtime test demonstrates it.

## 9. T1/T2 implementation evidence

T1 is implemented in the existing manifest launcher through its `productionRoundTrip` option. For each keyed clip/model, the native candidate output is written with the shipped `ClymatteWriter`, reopened with the shipped `ClymatteReader`, and scored beside the direct native harness output. The run is recorded privately at `/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/gate1-t1-run/`; its second pass was cache-equivalent. The report labels this evidence as a `.clymatte` writer/reader round-trip, not as a full project bake. No valid `clymatte:bake-complete` event with duration was present in the inspected dev logs, so bake time per video minute remains unverified.

T2 is implemented in `matteArtifact.ts`, `types.rs`, `paths.rs`, `session.rs`, `bake.rs`, and their existing tests. Different checkpoint, runtime, or preprocessing identities produce different signatures; status and active registration reject mismatches; old artifacts are legacy and rebuildable.

T3 is implemented without changing the top-level UI architecture:

- `SubjectMatteCoverageStats` is emitted with the native `complete` event and persisted on the project artifact. It records frame count, empty/non-empty frame counts, foreground-ratio bounds/mean, and `noPersonFound`.
- The project-level bake commit applies `ready` only when coverage finds a person; an all-empty bake applies `no-person`. Failed native events apply `failed` only to the still-matching target.
- Completion commits require the text clip to still have `behindSubject` enabled, the same source clip, and the same artifact hash/model signature. Rebuilds replace the job entry, so an older completion cannot apply.
- Text-behind evaluation remains in front until the artifact is ready. The preview source contract is explicitly `awaiting-baked-matte`, `baked-clymatte`, or `live-segmentation-fallback`; the last value is unavailable to the text-behind path.
- `Auto` in the text Subject inspector uses the existing `selectSubjectMatteEngine` routing logic. MediaPipe is not forced by the inspector; it is only used when that selector chooses it or when the user explicitly selects MediaPipe. Explicit MODNet selection remains available; quality-tier routing is deferred to T6.
- The benchmark calibration contract measures person and person-free foreground-area distributions at confident alpha >=128, excludes marked enter/leave frames, and defines `no-person` as at least 95% empty frames. The current production bake still uses the pre-calibration conservative threshold/coverage implementation until private no-person fixtures produce a recorded threshold; the late-entry regression remains in `bake.rs`.
- Regression coverage: `clymatteStore.test.ts` covers success, no-person, failed bake, rebuild replacement, and disabling behind-subject during a bake; `release8Remaining.test.ts` covers no-person readiness, the preview source contract, and legacy artifact renderability.

Verification completed for T3:

- `npx tsc --noEmit --pretty false` — passed.
- Targeted Vitest — 20 tests passed across the bake store, subject layering, and synthesized behind-subject suites.
- `npm run i18n:check` — passed with 100% parity across all nine catalogs.
- `cargo check --manifest-path src-tauri/Cargo.toml` — passed.

## 10. T4 implementation evidence — accepted

T4 was implemented at the native model-output boundary in
`src-tauri/src/ai/subject_matte_postprocess.rs` and applied to native bake,
accuracy, performance, and `.clymatte` round-trip paths in
`src-tauri/src/commands/native_clymatte/bake.rs`. The stage is versioned as
`native-r8-v2-temporal-v3` and is included in the canonical model identity and
cache key. It performs a conservative one-frame blend only for small changes
that are upward noise in confident background pixels; foreground and
threshold-adjacent pixels remain unchanged. Feathering remains a render-time
concern. Cache hits restore the temporal sequence state without reprocessing
the cached frame.

The synthetic Rust post-process suite passed (6 tests), including first-frame
identity, static-frame identity, same-side noise, transition preservation,
cache-state restoration, and empty-frame rejection. TypeScript typechecking,
`cargo check`, the targeted matte/store/render Vitest suite (18 tests), and all
benchmark tests (41 tests) also passed.

## 11. Bake pipeline architecture

This is the architecture boundary for the next performance work. It extends the
existing bake coordinator, decoder lease, native adapters, post-process stage,
writer, and generation swap; it does not introduce a new singleton, artifact
format, or renderer branch.

### 11.1 Principles

- **Budget-driven:** a bake has a declared source resolution/fps and a target
  real-time factor. Fixed startup, steady-state stages, and playback wait are
  reported separately so a short clip cannot hide the real bottleneck.
- **Bottleneck-driven:** optimize the largest measured stage first. No provider,
  queue, decoder, or thread change is accepted from a wall-clock impression
  alone.
- **Quality-gated:** every speed change is compared through the production
  writer/reader round trip on the same keyed frames. Keyed IoU may not drop by
  more than 0.002 and 48-frame flicker may not worsen.

### 11.2 Staged pipeline

```text
immutable bake request
  → preflight + model/session metadata
  → isolated decoder lease
  → bounded decode/readback/convert queue
  → playback-aware inference permit
  → native adapter inference
  → versioned Rust temporal post-process
  → atomic .clymatte writer
  → generation-checked swap and prefetch registration
```

Queues are bounded at the existing coordinator/permit boundary. Playback can
pause admission to inference, but it cannot invalidate the immutable request or
prevent a matching completed artifact from committing. Decode telemetry must
distinguish sequential decode from per-frame seeking and must identify hardware
readback and color conversion rather than attributing all of that work to a
generic “decode” bucket.

### 11.3 Levers and acceptance rules

The levers are intentionally ordered so each measurement narrows the next one:

1. **Decoder path and visibility.** Record demux, decoder core, readback, and
   conversion sub-stages; remove an obvious per-frame seek or redundant
   conversion if the evidence proves one. Accept only with the quality gate,
   unchanged artifact identity semantics, and a release-UI before/after on the
   same clip.
2. **ORT session configuration.** Make provider, intra/inter-op threads, graph
   optimization, execution mode, input shape, and quality explicit; reconcile
   the native adapter with the harness on the same saved frames. Accept only if
   the quality gate passes and the measured inference bottleneck improves.
3. **CoreML provider evaluation.** Evaluate only if MODNet remains above the
   agreed 60 ms/frame threshold after Lever 2. It requires keyed accuracy parity
   and a release-UI measurement; no provider is selected from speed alone.
4. **Bounded scheduling and playback gate.** Tune queue depth, permit
   admission, and cooperative yielding. Accept only after five consecutive
   playback-under-bake runs plus the longer run show no unacceptable missed
   frames/audio drift and the bake still completes.
5. **Post-process.** Change only the versioned Rust model-output boundary.
   Accept only when production flicker improves without the keyed IoU limit
   being exceeded.
6. **Writer and generation swap.** Optimize compression/commit/prefetch only
   if writer or promotion is the measured bottleneck. Accept only with atomic
   artifact validity, stale-generation rejection, and preview/export parity.

### 11.4 Priority change: resumable bake watermark

Resumable bake is implemented ahead of T6. It does not require a new `.clymatte`
binary format: incomplete work remains an unregistered temporary artifact, and
the resume state is an atomic sidecar journal next to that temporary file. The
journal records the source hash, model signature, post-process version, matte
dimensions, frame rate, next frame index, last committed timestamp, and the
current project generation. A frame is eligible for the watermark only after
its compressed payload has been flushed; the journal is then atomically
replaced. On restart, the coordinator validates the journal against the
immutable bake request, reopens the temporary payload, resumes from the next
frame, and discards mismatched or corrupt state. Only `finish()` publishes the
normal `.clymatte` artifact and triggers the existing generation-checked swap.

Cancel, crash, power loss, and model changes therefore preserve completed work
without exposing a partial matte to preview or export. The acceptance tests are
resume-after-cancel, resume-after-process-termination, stale-generation
rejection, corrupt-journal recovery, and final artifact byte/index validity.

The implementation is covered by native regression tests for resume after
cancel/process loss, stale-generation rejection, corrupt-journal recovery, and
final artifact byte/index validity in
`src-tauri/src/commands/native_clymatte/bake.rs`. Only Lever 1 is being measured
now. Lever 2 and later levers require the previous lever's release-UI evidence
and review; T6 remains outside this acceptance sequence.

The required production comparison was run through the existing native
launcher on the pinned keyed manifest at
`/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/gate1-t4-run/`.
The first pass had 66 cache misses; the second had 66 cache hits, and
`cache-verification.json` reports identical measured output.

Relative to the T1 production round-trip:

| Engine | T1 median IoU | T4 median IoU | Delta | Result |
|---|---:|---:|---:|---|
| MODNet | 0.9775478708 | 0.9776146284 | +0.0000667576 | IoU preserved/improved |
| MediaPipe | 0.7927541581 | 0.7928276673 | +0.0000735093 | IoU preserved/improved |

The production 48-frame results show matte-flicker reduction in the majority
of model/clip windows, with the largest improvements in the MODNet text-edge
windows. The acceptance rule is satisfied: production flicker improved and
neither engine's production IoU decreased.

The first v3 pass had 66 cache misses. An independent second native request
against the same manifest produced 66 cache hits, and
`comparableReport(first) === comparableReport(second)` was true. The cache-hit
report is retained at
`/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/gate1-t4-run-v3-cache-pass/report-cache-hit.json`.

T4 is accepted. T5 remains unaccepted pending the required repeated playback-under-bake and full-bake timing evidence. T6 remains blocked.

### T4 flicker comparison by clip window

The following values are the 48-frame production artifact windows from the
T1 run before post-process and the T4 run after post-process. Lower is better.
The holdout (`provisional-6`) is shown separately rather than combined with
development clips.

| Clip window | Engine | T1 matte / text-edge | T4 matte / text-edge | Result |
|---|---|---:|---:|---|
| provisional-2 | MediaPipe | 0.009731 / 0.152244 | 0.009150 / 0.146540 | improved |
| provisional-2 | MODNet | 0.008574 / 0.244880 | 0.007867 / 0.230891 | improved |
| provisional-3 | MediaPipe | 0.005725 / 0.258987 | 0.005326 / 0.254232 | improved |
| provisional-3 | MODNet | 0.005686 / 0.265970 | 0.005371 / 0.256955 | improved |
| provisional-4 | MediaPipe | 0.000150 / 0.002822 | 0.000973 / 0.010798 | worse |
| provisional-4 | MODNet | 0.000013 / 0.000948 | 0.000250 / 0.010355 | worse |
| provisional-5 | MediaPipe | 0.001536 / 0.020940 | 0.001315 / 0.019128 | improved |
| provisional-5 | MODNet | 0.000460 / 0.031972 | 0.000429 / 0.025185 | improved |

Holdout `provisional-6`: MediaPipe improved from `0.000059 / 0.000850` to
`0.000052 / 0.000838`; MODNet improved from `0.000001 / 0.000072` to
`0.000001 / 0.000080` for matte/text-edge flicker respectively (the rounded
matte values are effectively unchanged, while text-edge flicker is slightly
worse). The only worsened development window is `provisional-4`, for both
engines; it is one of the reference-limited clips and remains excluded from
absolute metrics.

The post-process constants were not tuned on any keyed clip or holdout. They
were fixed from the synthetic post-process regression suite; all five keyed
clips, including the holdout, were evaluation-only evidence.

## 11.1 Gate 1 review boundary

This document is now the read-only Gate 1 evidence package plus the T1–T4
implementation record. T4 is accepted by the production IoU/flicker and cache
checks above. T5 is explicitly not accepted: the prior single repeat run does
not satisfy the requested five consecutive runs per engine, longer run, wait-vs-
run timing, or completion-under-frequent-playback evidence. T6 remains blocked.

## 12. T5 implementation evidence — not accepted

The T6 pre-acceptance playback-only rerun was completed with all 12 attempts
counted (MediaPipe 5 + long, MODNet@320 5 + long) and is retained at
`/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/t6-playback-matrix-modnet320-mediapipe.json`.
It is invalid rather than silently usable: every attempt reported
`transport-start-failed`, and the captured conditions were Battery, Low Power
Mode enabled, and load above the threshold. No T5 conclusion is drawn from it.

T5 adds a bounded native bake scheduler in `src-tauri/src/commands/native_clymatte/bake.rs`:

- Native matte inference has one shared permit, so concurrent bake jobs cannot
  saturate the compute path.
- The permit is held across background decode and inference. A bake therefore
  waits before starting decoder work when playback is active, rather than
  yielding only after decoding has already competed with the preview.
- Playback is checked cooperatively before each bake frame and rechecked after
  permit acquisition. Cancellation interrupts the wait.
- Bake decoding uses an isolated decoder stream and never mutates the preview
  clock or presenter.
- Scheduling start/completion and playback wait totals are written to the
  structured developer log. `perf_driver` records whether each presented frame
  occurred while a bake was active, plus dropped frames and audio/video sync.

The current diagnostic fixture is
`scripts/perf/fixtures/subject-matte-playback-gate.json`. It starts a native
MediaPipe bake and then plays the same project. The release binary was rebuilt
with `perf-driver,custom-protocol,devlog`; targeted Rust, TypeScript, and
scenario-driver tests passed before the gate run.

The first post-change run recorded three missed frames (133/136 presented),
with 100% bake-active coverage and audio sync status `ok`; it was treated as
warm-up variance and not as acceptance evidence. A repeat run recorded zero
drops, but it is also insufficient for acceptance:

| Evidence | Result |
|---|---|
| Structured log | `/tmp/clypra-t5-gate-rerun-TFT6DR/session-1798232670142/events.jsonl` |
| Bake-active coverage | 100% (135/135 presented frames) |
| Dropped frames | 0; missed frames `[]` |
| Longest / p99 presentation gap | 36.114 ms / 35.806 ms |
| Audio/video delta | −4.672 ms; status `ok`; tolerance 100 ms |
| Playback gate | One repeat passed with bake active; T5 remains unaccepted |

The bake itself intentionally remains active when the short gate closes, so
this evidence validates playback responsiveness under an active bake, not full
artifact completion time. The required matrix is still missing: five consecutive
counted runs for MediaPipe, five for MODNet, one longer run, bake wait time versus
active run time, and a completion observation while playback is frequent. The
Subject inspector now exposes `Bake paused while playback is active` while a
bake is waiting behind active playback. Acceptance runs permit battery power as
the normal user condition, require Low Power Mode off, and record power source,
battery level, load, thermal state, and memory pressure per run. Strict AC/idle
remains an optional reference mode. Bake-duration-per-video-minute remains a
separate production-bake measurement and is not inferred from this gate.

## 13. Remaining R5–R8 evidence boundary

The following measurements were not present in the inspected evidence at the
time of this revision and are intentionally not inferred:

- R5: the repeated playback-under-bake matrix and completion timing;
- R6: complete production-bake time per video minute at 720p and 1440p for both
  engines under a valid plugged-in, Low Power Mode off, idle preflight;
- R7: **not run**. Production-adapter composite accuracy over varied real
  backgrounds cannot be scored from the current manifest because it contains
  no pinned varied-real-background fixtures. The existing 66 SVG renders and
  `.clymatte` writer/reader round-trip are not this measurement.

The existing `quality` setting controls the maximum matte bake dimension and
therefore the model input/output resolution and artifact size: `fast` uses
384 px, `balanced` uses 512 px, and `high` uses 1024 px (`matteArtifact.ts`,
`matteMaxDimensionForQuality`). It is included in the model identity/cache
signature. It does not select a model, change the live worker, control temporal
post-processing, or change render-time feathering. The benchmark manifest
pinned 512×288 evaluation frames while model inputs remained MediaPipe 256×256
and MODNet 512×512. No production-scored IoU or complete-bake timing exists
for the non-pinned 384px or 1024px profiles.

## 14. Decoder acceptance and current Lever 2 evidence

The sequential decoder acceptance test compares the new reader with the saved
pinned slap-green frames by timestamp. The clip's stream is 25 fps even though
the manifest's nominal evaluation rate is 30 fps, so the test derives the
expected frame index from the saved timestamp and the actual stream rate. It
does not compare the nominal `5 s × 30` index with a 25-fps decoder. The test
passes for the pinned 1 s, 3 s, 5 s, 7 s, and 9 s frames with zero seeks after
cold start. The acceptance threshold is mean absolute RGBA error <= 8/255,
which accounts for the decoder's YUV-to-RGBA conversion; it is intentionally
not a pixel-hash claim.

The existing production round-trip run at
`/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/gate1-t1-run/`
wrote candidate masks with the native adapters, reopened them through the
shipped `ClymatteReader`, and scored the decoded `.clymatte` frames against the
pinned keyed references:

| Engine | Production median IoU | Boundary F-score |
|---|---:|---:|
| MODNet | 0.9775478708 | 0.9606484298 |
| MediaPipe | 0.7927541581 | 0.3537364268 |

The 48-frame production matte and text-edge flicker values remain recorded per
clip/window in Section 11. The T4 post-process comparison remains within the
acceptance gate: MODNet changed from `0.9775478708` to `0.9776146284` and
MediaPipe from `0.7927541581` to `0.7928276673`; neither IoU decreased by more
than 0.002.

### 14.1 Range-scoped baking

Text subject baking now uses the existing artifact `startUs`/`endUs` fields.
The needed range is the union of all active text-behind-subject consumer spans
for the selected source clip, converted to source-local time and clamped to
the source trim. The baked range is that needed range plus the existing
half-second margin, merged with the prior artifact range so moving or
lengthening a text clip extends coverage without shrinking already baked
frames. The bake request and `clymatte:bake-start`/`clymatte:bake-complete`
events record both `needed_range` and `baked_range`.

When a subject timestamp is outside `baked_range`, the authoritative preview
and native raster paths log `clymatte:not-baked-here`, do not invoke live
segmentation for text-behind-subject, and leave the text in front. Existing
artifacts without a range retain their legacy full-coverage behavior.
Regression coverage includes source-local union and margin math, moved
consumer ranges, incremental extension, and the focused matte artifact/render
suites.

### 14.2 Input-size and thread experiments

The MODNet input-size sweep used three non-reference-limited keyed clips and
18 pinned frames. It was an uncontrolled local measurement, not a production
default:

| Input | Median IoU | Boundary F | Edge alpha error | Mean IoU flicker | Median ms/frame |
|---:|---:|---:|---:|---:|---:|
| 320 | 0.97956 | 0.98490 | 0.11881 | 0.02392 | 58.36 |
| 384 | 0.97484 | 0.96918 | 0.14457 | 0.02330 | 112.61 |
| 448 | 0.97380 | 0.96314 | 0.15256 | 0.02332 | 122.27 |
| 512 | 0.97465 | 0.96036 | 0.14909 | 0.03021 | 222.62 |

320 px is the knee in this sample: fastest and strongest aggregate quality
metrics. This does not remap quality tiers; reference-limited clips remain
excluded from the absolute sweep summary.

The Rust adapter thread sweep used the same saved frames, five interleaved
repeats per arm, and CPU execution provider. The machine was not an idle
performance session:

| Intra-op threads | Median ms/frame | P90 ms/frame |
|---:|---:|---:|
| 2 | 147.71 | 173.51 |
| 4 | 143.28 | 161.11 |
| 6 | 140.93 | 155.85 |
| 8 | 153.84 | 167.59 |

Six threads had the best median and four the best P90; no production default
is changed from this uncontrolled result.

The one properly configured CoreML control used static `[1,3,512,512]`
inputs, `MLProgram`, and all compute units. It produced exact output parity in
the control, but was slower than CPU (median `178.53` vs `160.90 ms/frame`),
and ONNX Runtime exposed no non-empty CoreML provider-options snapshot. It is
closed as not clearly faster; no CoreML production change is made.

## 15. Temporal-stride design — not implemented

Temporal stride is a future optimization, not part of the current bake path.
The proposed method is keyframe inference plus bounded alpha propagation:

1. Run the selected native model on a full-inference keyframe.
2. Propagate that alpha to intermediate frames with a motion field from the
   existing decoder/compositor boundary, preserving the alpha as a soft mask.
3. Compute confidence from image gradients, motion magnitude,
   occlusion/disocclusion, and propagated-edge disagreement.
4. Force an inference keyframe when confidence falls below the threshold,
   motion exceeds the bound, a subject enters/leaves, or a seek/resume occurs.
5. Apply the existing versioned Rust temporal post-process at the model-output
   boundary; feathering remains render-time. The writer, artifact format,
   generation swap, and preview consumers do not change.

The keyed validation plan is a contiguous 48-frame window for each existing
keyed clip, including hair, hands, blur, and the holdout. Compare stride output
with the full-inference production baseline at every frame using IoU,
thresholded IoU, boundary F-score, edge-band alpha error, false foreground and
background, matte flicker, and text-edge flicker. The acceptance rule is IoU
drop <= 0.002, no worse 48-frame matte or text-edge flicker, and no unflagged
confidence-triggered frame. A stride candidate remains provisional until the
full keyed window table and production writer/reader round trip pass. No
temporal-stride code has been added.

## 16. Accepted follow-up evidence and proposals

### 16.1 Decoder equivalence

The sequential decoder was compared with the pinned decoded-frame fixtures for
the saved `provisional-5` frames at source-frame indices 13, 125, 175, and 225.
Each comparison produced mean absolute RGBA error `0.000` (8-bit scale) and
PSNR `inf`; the decoded bytes were an exact match for all four frames. The
acceptance threshold remains mean absolute RGBA error <= `8/255` and PSNR >=
`30 dB` when byte equality is not available. Frame indices are derived from the
saved timestamp and the stream's actual frame rate, so the 25-to-30 fps
tolerance does not shift the selected frame.

### 16.2 Size, edge, and temporal evidence

IoU alone cannot judge the edge quality required by text-behind-subject. The
boundary F-score and edge-band alpha error above are reported only for the
three keyed clips whose references pass edge validation. They are `N/A` for
silhouette-only or reference-limited clips, rather than being imputed.

The contiguous 48-frame matte flicker measurement is mean frame-to-frame alpha
delta for the existing keyed windows:

| MODNet input | provisional-2 | provisional-3 | provisional-4 | provisional-5 | provisional-6 | Median |
|---:|---:|---:|---:|---:|---:|---:|
| 320 | 0.00753254 | 0.00577675 | 0.00237522 | 0.00038991 | 0.00000262 | 0.00237522 |
| 384 | 0.00765647 | 0.00576913 | 0.00238606 | 0.00040051 | 0.00000238 | 0.00238606 |
| 448 | 0.00771869 | 0.00578216 | 0.00238688 | 0.00040156 | 0.00000208 | 0.00238688 |
| 512 | 0.00785884 | 0.00582138 | 0.00239390 | 0.00041480 | 0.00000205 | 0.00239390 |

### 16.3 Blind text-behind review

A private three-way blind review was prepared at
`/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/blind-ab-3way/`.
It contains 54 rendered text-behind comparisons over 18 pinned frames, with
the arms MediaPipe, MODNet@320, and MODNet@512. The reviewer seed is
`1425704724`; left/right placement is randomized and the answer key is separate
from the review page. Model names are absent from the page, and the reviewer
allows left, right, tie, and neither-is-good.

The completed export contains 54/54 choices: 25 right, 20 left, and 9 ties;
there were no `neither` choices. After mapping choices through the separate
answer key, the pairwise results are:

| Comparison | Result |
|---|---|
| MediaPipe vs MODNet@320 | MODNet@320 18, MediaPipe 0 |
| MediaPipe vs MODNet@512 | MODNet@512 18, MediaPipe 0 |
| MODNet@320 vs MODNet@512 | MODNet@512 6, MODNet@320 3, tie 9 |

The six MODNet@512 wins in that head-to-head were:

| Clip | Timestamp | Review item |
|---|---:|---|
| provisional-6 | 0.5 s | ab-15 |
| provisional-6 | 1.0 s | ab-2 |
| provisional-6 | 4.0 s | ab-7 |
| provisional-6 | 4.5 s | ab-6 |
| provisional-3 | 1.0 s | ab-11 |
| provisional-5 | 7.0 s | ab-21 |

This is human-preference evidence only. It can block a keyed recommendation if
it disagrees, but it cannot select or change Auto, so the T6 implementation
remains behind its flag and the acceptance conditions remain open.

The `provisional-4` post-process regression is shared by both engines: matte
flicker increased from `0.000150` to `0.000973` for MediaPipe and from
`0.000013` to `0.000250` for MODNet, while text-edge flicker increased in both
cases. Because the direction is the same across engines and the post-process
constants were tuned only on synthetic fixtures, the evidence points to the
shared temporal stage adding small changes in this unusually stable,
reference-limited window; it does not prove a model-specific failure. The
window remains excluded from absolute metrics, but the regression stays
recorded.

### 16.4 Export coverage gate

Before export, every text-behind-subject layer is grouped by its matte source
clip and its needed source-local range is compared with the artifact's baked
range. Missing artifacts and uncovered ranges block export with a clear
per-layer reason; the exporter does not silently substitute the live worker or
heuristic mask. Preview uses the same artifact/range contract and leaves text
in front outside the baked range with `not baked here` status. The regression
test `blocks a partially baked text-behind-subject range before export` covers
the partially baked project case.

### 16.5 Quality mapping proposal

This is a proposal, not an implemented tier-to-engine mapping:

| Existing quality intent | Proposed MediaPipe input | Proposed MODNet input |
|---|---:|---:|
| Fast | 256 | 320 |
| Balanced | 256 | 320 (current knee candidate) |
| Best | 256 | 512 |

MODNet 1024 is not proposed because the measured sweep does not justify its
cost. Existing projects retain their readable `quality` value. A legacy
artifact remains renderable and is offered for rebuild; an artifact whose
identity no longer matches the selected input/profile is stale and must be
rebuilt before it can cover a new range. No old project is silently rewritten
or forced to a new engine.
If an older project stores a numeric `1024` quality value, the compatibility
mapping is `Best` (`high`) and the next bake uses MODNet@512; the old artifact
is not deleted and is rebuilt only after the identity/range check marks it
stale.

### 16.6 T6 defaults — implemented behind `subjectMatteModels`, default off

| Tier | Maintainer-confirmed default | Evidence | Open conditions |
|---|---|---|---|
| Fast | MediaPipe Draft / MODNet@320 Auto | [size sweep](#142-input-size-and-thread-experiments), production bake evidence | T5 matrix, full UI bake timing, real-clip check, three clean runs |
| Balanced | MediaPipe Draft / MODNet@320 Auto | [size sweep](#142-input-size-and-thread-experiments), [round-trip evidence](#14-decoder-acceptance-and-current-lever-2-evidence) | T5 matrix, full UI bake timing, real-clip check, three clean runs |
| Best | MediaPipe Draft / MODNet@512 Auto | [blind review](#163-blind-text-behind-review), [keyed edge metrics](#162-size-edge-and-temporal-evidence) | T5 matrix, full UI bake timing, real-clip check, three clean runs |

When the flag is enabled, Auto chooses MODNet when installed and falls back to
MediaPipe Draft when MODNet is unavailable or the estimated needed-range bake
exceeds **5x the needed range duration**. Explicit MediaPipe remains Draft;
explicit MODNet remains MODNet. The analyzer winner override and
`selectSubjectMatteEngine` structure are unchanged. The real-background
composite gap remains untested. The flag is not enabled by default and no
release routing is flipped until the open conditions are recorded.


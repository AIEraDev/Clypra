# 24 — Kinetic Captions + Kinetic Director

> **Revision:** 1  
> **Status:** DRAFT  
> **Scope:** Product and architecture specification only. No implementation or benchmark is included.  
> **Related engine contract:** [23 — Kinetic Typography Choreography Model](23-kinetic-typography-model.md)

## A. Evidence-based audit

Audit sources are the checked-out source at the paths and lines below. User-visible defect claims are not inferred from source code. `UNKNOWN` means the requested evidence was absent from the accessible current diagnostic session.

### A1. Captions and styles today

- Canonical caption data is `CaptionTrack` containing `cues[]`; each `CaptionCue` carries `id`, `startTicks`, `endTicks`, `text`, optional `styleOverride`, and style/effect versions. Transcript words are stored separately as `Transcript.words[]` with source-relative millisecond timing (`src/types/captions.ts:6-24,62-81`).
- Track style is `defaultStyle`; individual cues can override it, so the data model can represent cue-specific style values. A cue does not currently contain its own named preset ID or kinetic resolved plan (`src/types/captions.ts:62-81`).
- The editor also has text clips: `CreateTextClipOptions` supports role `caption`, timed words and a caption preset (`src/lib/text/textClip.ts:81-94`). The evaluator resolves active caption words and a preset on a text clip (`src/core/evaluation/evaluator.ts:611-631`). The captions workflow bridges cues to caption-role text clips (`src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:584-632,1018-1052`).
- Current style application includes a track-level style command (`src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:37`), as well as cue update commands (`:25-30`). User-visible behavior for all split, merge and retime combinations was not executed in this documentation-only task; the exact re-render invalidation matrix is **UNKNOWN**.
- The style picker contains the legacy caption template grid and a separate “Kinetic Captions” pack (`src/components/editor/sidebar/tabs/captions/CaptionStylePicker.tsx:117-155,157-195`). Current kinetic picker text is hard-coded in this component; future implementation must route all application-owned text through canonical i18n catalogs.

### A2. Existing kinetic paths and overlap

- The retained engine contract lives in the Text Template v4 choreography extension; the existing design doc describes `resolvedChoreography` as stored plan data and render-time `evaluatePlanAt` evaluation (doc 23, §§2–5, especially lines 47–83 and 511).
- `kineticBeatLayers.ts` calls the shared `evaluatePlanAt` and caches per-beat raster output; only transform/opacity/blur/clip state changes over time (`src/core/render/kineticBeatLayers.ts:6-16,108-137`). Missing matte changes requested behind-plane beats to front (`:184-189`).
- `instantiateTemplate.ts` solves at template instantiation and stores `resolvedChoreography` and `kineticOverrides` on a `kind: "text-template"` clip (`src/features/text-templates/instantiateTemplate.ts:215-241,269-333`). `reSolveKineticClip` re-solves and merges beat-ID keyed overrides (`src/features/text-templates/kineticV1DevFlag.ts:93-171`).
- Current kinetic caption styles are a separately presented pack in the caption picker, while retained choreography is instantiated as a text-template clip. Their exact runtime intersection is **UNKNOWN** from source audit: the latest accessible session does not contain kinetic dispatches, and no run matching the reported failure was provided. The architecture decision in this spec therefore recommends one caption renderer mode that reuses the engine, subject to a slice-1 proof that there is no hidden second renderer dependency.
- The root cause of two simultaneous text layers, the no-animation symptom, and any duplicate legacy flat/caption output is **UNKNOWN**. Do not infer it from the existence of both paths.
- Source does establish one duration helper: `computeDefaultKineticDurationSec` uses 1.6 s per beat, clamped to 2–12 s (`src/features/text-templates/kineticV1DevFlag.ts:13-30`). The template instantiator invokes it for a preliminary kinetic plan (`src/features/text-templates/instantiateTemplate.ts:215-241`), but this does not establish which UI creation route was used for the reported 79 s clip.

### A3. Caption generation

- The Captions tab selects a media clip and calls the Tauri `generate_auto_captions` command (`src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:140-148,922`). The native command decodes audio in-process and runs local speech recognition; its source documents model lookup, decoded samples, optional DTW, and result generation (`src-tauri/src/commands/captions.rs:582-720,857`). The UI prompts for a local model download when needed (`src/components/editor/sidebar/tabs/captions/CaptionGeneratePanel.tsx:98-109`).
- This is local generation after model availability; network may be used to obtain a model or remote caption catalog styles. Offline generation therefore depends on the model already being downloaded. Exact user-facing failure coverage is not exhaustively inspected here. No per-generation monetary cost is indicated by the local command path; model download and compute costs are local storage/time costs. Remote service billing is **UNKNOWN** and is not required by this design.
- Existing word timing is available in desktop transcript and generated segment structures (`src/types/captions.ts:6-24,122-138`). The existence, timing precision and usability of mobile caption/transcript generation are **UNKNOWN** in this checkout. The mobile gating direction is a requirement, not a verified claim about deployed mobile capabilities.

### A4. Audio energy

- This audit did not establish a reusable per-clip RMS/loudness envelope cache or measure its cost. Availability of a suitable existing cache is **UNKNOWN**; 10-minute clip cost is **UNMEASURED**. Director v0 must not make loudness a required signal until a cache contract and measurement exist.

### A5. Subject matte

- The retained layer adapter takes `hasBakedMatte` as input and visibly falls back to front-plane rendering when false (`src/core/render/kineticBeatLayers.ts:61-70,184-189`). The exact authoritative per-media `.clymatte` discovery API and freshness/ownership rules are **UNKNOWN** in this audit. Director may propose behind-subject only after a verified capability query says an applicable baked matte exists; it must never invoke a model. `subjectMatteModels` remains OFF.

### A6. Timeline semantics

- Caption cues live in caption tracks, while rendered caption text may be represented as text clips (`src/types/captions.ts:62-81`; `src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:130-138`). The source shows batched add/update history commands for caption operations (`useCaptionsTab.ts:25-37,653,1136`) and clip history commands for generated text (`:32-36`).
- The exact timeline display, selection semantics for multi-select cue restyle, caption clip split/move propagation, and beat-tick representation are not established by this scoped source evidence. These are specified below as product behavior; current behavior is **UNKNOWN** where stated.
- Existing retained choreography uses stable `beatId` and sparse overrides in the engine contract (doc 23, §2). No separate per-beat timeline objects are proposed for v1; beat ticks are a visual sublane over one caption segment item.

### A7. Reported live defects and latest dev log

The OS `dev_logs/latest` pointer resolved to session `session-1798712771666`. That session contains preview and presenter events but no `kinetic.*`, template-create, clip-duration, layer-source, or `build.identity` event. Consequently:

| Requested fact | Audit result |
|---|---|
| (a) 79 s duration and whether Template grid `+` or `computeDefaultKineticDurationSec` set it | **UNKNOWN** |
| (b) every visible layer at 0.2 s, 0.5 s, 31 s and source kind | **UNKNOWN** |
| (c) `build.identity` of the binary used for the reported reproduction | **UNKNOWN** |
| (d) why animation is absent at 31 s and 35 s | **UNKNOWN** |

An older, non-latest session `session-1798705512693` has `build.identity` for git SHA `ce9f36b2cb97`, `dirty:false`, `kineticFlag:true` (event seq 2), and repeated `kinetic.retained.dispatch` events with `beatsVisible:1` (seq 38 onward). It is not evidence for the user’s current reproduction or its layer source at the specified times. No timing-aligned layer snapshots were captured there. The reported defects remain acceptance failures but are not claimed as reproduced by this audit.

### A8. Persistence and compatibility

- Timeline state includes `captionTracks` (`src/store/timelineStore.ts:104`) and project save/load plumbs caption tracks through project payloads (`src/store/projectStore.ts:321-345,1144-1145`). Existing tests cover caption-track serialization and migration (`src/store/__tests__/captionModelPersistence.test.ts:133-182`).
- `TextClip`/template clip data includes snapshots and resolved choreography at creation (`src/features/text-templates/instantiateTemplate.ts:296-333`). The current project adapter’s behavior for arbitrary unknown nested fields in older app versions is **UNKNOWN**. Existing test evidence does not establish unknown-field lossless round-trip.
- Lossless unknown-field retention across old desktop/mobile clients is a required new compatibility contract and a release blocker; it must be verified by serialization fixtures before rollout. Renderer `1.7.0` gates all new kinetic caption behavior; older renderer behavior stays on its legacy path as specified in doc 23.

## B. Design specification

### B1. Goals, non-goals, and finished experience

**Goal.** A creator starts from speech-derived captions, styles only the lines that need emphasis, and exports the same readable, timed result seen in preview. Kinetic typography is a caption style category and a render mode over caption segments. It is not a whole-track template layer and is not a runtime AI feature.

**Non-goals.** Runtime AI; auto-publishing; changing `.clymatte`; replacing Text Template v4; making every caption kinetic; requiring audio energy; supporting mobile generation or Director before mobile capability evidence; a separate beat clip per word; matching CapCut’s workflow.

**60-second talking head walkthrough.** Select the 60 s video. Generate local word-timed captions (or use the existing transcript), choose **Kinetic** in Caption Styles, and apply a continuous-safe pack. Caption segments remain individual timeline items with their speech start/end times. Select the first 4 s hook segments and set their style to Hero; the rest remain plain. Each styled segment’s clip span is its first beat start through final beat end, bounded by cue timing; it never inherits the 60 s project duration. Preview and export sample the same stored beat plan.

**3-minute Director Balanced walkthrough.** Choose a pack (hero preset, continuous preset, plain style) and Balanced. Director makes a deterministic proposal list with explicit reasons. Example shape only (scores and placements below are illustrative and NOT measured):

| Time | Reason code | Score | Preset |
|---|---|---:|---|
| 00:04–00:08 | `HOOK_ZONE`, `IMPERATIVE` | 0.82* | hero |
| 00:41–00:44 | `QUESTION`, `PAUSE_BEFORE` | 0.71* | continuous |
| 01:36–01:40 | `NUMBER`, `CONTRAST_WORD` | 0.76* | hero |
| 02:31–02:34 | `SHORT_PUNCHY` | 0.64* | continuous |

`*` illustrative values only; all Director thresholds and weights remain guesses pending labeled user references. Suggestions appear as markers. Accept all or accept/reject individually. Each accepted decision is one transaction; user can switch kinetic/plain, resize, retime, change preset or lock it. Re-run changes only untouched and unlocked decisions.

**Typed hook.** In Text, enter a hook and choose the same Kinetic style. `timingSource:"typed"` spaces beats at the selected default pace, initially 1.6 s per beat (GUESS), and the object remains the same data/render type as a speech caption segment.

**Edit and lifecycle walkthroughs.** Correcting caption text re-solves that segment while preserving matching beat overrides and remapping timing to the corrected transcript. Split creates two stable segment IDs and partitions word timings; merge creates one segment and deterministically combines timings, with undo restoring both original IDs and plans. Move/trim retimes segment-relative beat ticks without changing speech-relative word alignment beyond the new bounds. Preset swap re-solves the selected segment only. Save/reload preserves decisions, overrides, locks and renderer metadata. Undo/redo treats accept-all as one undoable transaction and individual accepts as one step each. Mobile opens supported continuous styles for playback and light edits; unavailable hero/matte behavior is an explicit placeholder with all data retained. Export uses the same stored plan at output frame times.

### B2. Information architecture

- **Captions panel:** caption generation/transcript list, then style picker categories `Plain`, `Kinetic`, and existing style groups. Kinetic picker selects pack and applies to selected cues/segments only; “apply to all” remains explicit.
- **Text tab:** typed text entry and timing source toggle (`Speech` when linked to transcript, `Typed` for authored text). Typed text uses the same style pack controls.
- **Timeline:** one caption segment rectangle per cue; beat ticks are a non-selectable sublane; Director proposals are dashed, colored markers until accepted; accepted decisions become ordinary segment styling with a small provenance badge. Plain and kinetic segments can coexist on the same caption track.
- **Details panel:** Simple (style pack, intensity, size, position, motion amount); Layout (anchor, safe-area, max width, line wrapping, front/behind when matte capability is present); Advanced (per-beat overrides, timing source, renderer/preset versions, reduced motion).
- **Canvas:** one block-level gizmo transforms the whole segment. Per-beat override is entered by double-clicking a visible beat; it shows a beat outline and scoped gizmo. Reset layout restores solved segment placement and clears only placement deltas after confirmation if those deltas exist.

ASCII sketch:

```text
CAPTIONS                         DETAILS · Simple
[Transcript / Generate]          Style pack   [Creator Pack v1 ▾]
[Plain] [Kinetic] [All]          Intensity    [Subtle | Balanced | Heavy]
Kinetic styles                   Size         [------●----]
[Hero Pop] [Word Punch]          Position     [Lower third ▾]
Director [Balanced ▾] [Suggest]

TIMELINE
Caption  ──[plain cue]──[KINETIC cue | • • • beat ticks]──[plain cue]──
Director          ···◇ hook···       ···◇ question···

PREVIEW
            [segment-wide transform box]
            double-click a beat → [beat override box]
```

**Open UI decisions:** (1) director proposals in a dedicated lane vs overlay markers on captions — recommend a dedicated lane for clear accept/reject and density visibility; cost is vertical space. (2) per-beat editing by double-click vs an explicit beat list in Details — recommend double-click plus an accessible keyboard-operable beat list; cost is added inspector complexity. (3) intensity budget denominator: whole sequence runtime vs runtime with speech — recommend whole sequence runtime so gaps and quiet sections do not inflate allocation; cost is lower kinetic density in sparse edits.

### B3. Data model and compatibility

Spec sketches only; not source code.

```ts
type KineticTimingSource = "speech" | "typed";
type CaptionVisualStyle =
  | { kind: "plain"; presetId: string }
  | { kind: "kinetic"; presetId: string; packId: string; rendererVersion: "1.7.0" };

interface KineticCaptionSegment {
  id: string; cueId?: string; text: string;
  startTicks: number; endTicks: number; // segment interval, never project interval
  words?: Array<{ id: string; text: string; startTicks: number; endTicks: number }>;
  timingSource: KineticTimingSource;
  style: CaptionVisualStyle;
  resolvedChoreography?: ResolvedChoreographyPlan; // stored explicit render plan
  kineticOverrides?: Record<string, BeatOverrideDelta>; // stable beatId keys
  directorDecision?: DirectorDecision;
  unknownFields?: Record<string, unknown>; // compatibility envelope; preserve raw values
}
interface DirectorDecision {
  id: string; source: "user" | "director"; locked: boolean;
  score?: number; reasonCodes: string[]; directorVersion: string;
  presetId: string; packId: string;
}
```

- Style attaches to a segment. Selection and restyle operations update only selected segments. `resolvedChoreography` stores the solve result; renderers never re-run the solver. Overrides are keyed by stable `beatId` and retained as orphaned data when a beat is removed if undo needs them.
- Speech timing maps canonical transcript word ticks to segment ticks. Typed timing uses an explicit pace setting; segment duration is derived from beat boundaries and min/max beat constraints, never project duration. Both timing sources share the object, plan shape, evaluator and render mode.
- Director record stores source/provenance, lock, score, reasons, version and selected style identifiers. User changes convert provenance to `user` and protect that record from reruns.
- Renderer `<1.7.0` must take the existing legacy renderer path bit-identically. Renderer `>=1.7.0` reads stored plans. Unknown fields and unsupported kinetic payloads must survive load/save byte-for-byte where serialization permits; older clients show an explicit placeholder and do not flatten/drop fields.
- Migration is additive: old cue/track styles remain plain/legacy; no retroactive kinetic plan generation. When migrated by a capable app, a cue’s existing word timings may be used to generate a plan only after the user applies Kinetic. New fields are optional.
- Mobile read/write must preserve the complete segment payload and opaque nested plan. Mobile may edit text, segment bounds and supported continuous style controls; if it cannot maintain a plan after an edit, it must retain old data and offer an explicit unsupported placeholder rather than silently rewrite it.

### B4. Rendering architecture

Recommendation: make retained choreography a render mode of caption styles, not a second caption/template kind. Reuse the Text Template v4 artifact/preset contract, `capabilityRegistry`, `solveKineticChoreography`, `resolvedChoreography`, engine `evaluatePlanAt`, evaluator, native raster bridge, compositor and preview/export frame sampling. Attach style/plan data to a caption segment and emit one evaluated text layer for that segment. The segment renderer chooses plain or kinetic mode from stored style metadata; it does not add per-effect branches.

Retire the separate kinetic caption pack’s independent timing/layer creation path after migration parity is proven. Existing text-template clips that are not captions remain valid and bit-identical. No secondary clock, per-frame IPC or per-frame layout solve. Matte is consulted only when the stored beat requests behind-plane and a valid baked matte is available; otherwise use explicit front fallback and report capability state. Renderer `1.7.0` gates the new path. Preview/export must consume the same EvaluatedScene and plan, with decisions identical at the same frame index; pixel tolerance is **TBD by measured platform comparison**, not claimed here.

### B5. Kinetic Director v0

**Inputs:** selected video’s transcript/cues, word timing confidence if present, clip-relative speech timing, punctuation/text, sequence duration, user-selected style pack/intensity, existing matte capability. No raw audio required for v0. Never upload or call AI. Run once on explicit user request and persist its proposal/accepted decisions.

**Signals and initial scorer:** normalized segment-level additive score with deterministic integer-milli arithmetic and stable tie-break by timeline start then stable segment ID. Candidate features: first 12 seconds (`HOOK_ZONE`), pause before/after, words slower/faster than that speaker’s own median, relative loudness only when a measured cached envelope is available, number, question, imperative, short punchy phrase, and contrast marker. Use sentence punctuation and text patterns for English-only signal flags. No inference from missing signals.

| Parameter | Initial value | Status | Replace with |
|---|---:|---|---|
| Hook zone | first 12 s | GUESS | labeled user-picked moments by video genre/length |
| Subtle budget | 8% of sequence runtime | GUESS | precision/recall and creator preference study |
| Balanced budget | 16% | GUESS | same |
| Heavy budget | 28% | GUESS | same |
| Candidate min duration | 1.2 s | GUESS | labeled boundary review |
| Candidate max duration | 5.0 s | GUESS | readability review |
| Minimum gap | 4.0 s | GUESS | adjacent-moment preference study |
| Hero threshold | score ≥ 0.75 | GUESS | precision target on reference set |
| Continuous threshold | score ≥ 0.55 | GUESS | recall target on reference set |
| Typed beat pace | 1.6 s | GUESS | usability sessions and clip acceptance data |
| Signal weights | hook .20; pause .15; pace .15; number .10; question .10; imperative .10; punchy .10; contrast .10 | GUESS | labeled feature ablation and calibration |

A Director proposal is a window over caption segments, not a new clip. Hero (full-frame/behind-subject) may be proposed only above the hero threshold and only if its needed capability exists; continuous-safe presets can fill lower-scoring eligible moments. Respect budget, minimum length and gap. If required timing or capability is absent, omit the suggestion and show a reason, not a degraded plan.

**Reason codes:** `HOOK_ZONE`, `PAUSE_BEFORE`, `PAUSE_AFTER`, `PACE_SLOWER_THAN_BASELINE`, `PACE_FASTER_THAN_BASELINE`, `LOUDER_THAN_BASELINE`, `NUMBER`, `QUESTION`, `IMPERATIVE`, `SHORT_PUNCHY`, `CONTRAST_WORD`, `MATTE_AVAILABLE`, `BUDGET_LIMIT`, `GAP_LIMIT`, `TIMING_UNAVAILABLE`, `MATTE_UNAVAILABLE`, `LOW_SCORE`. Explanation copy names the cue (e.g. “Question after a pause”) and never claims an emotional/semantic certainty.

**Determinism/versioning:** pin `directorVersion` and scorer constants; sort all inputs and ties by stable IDs; use no randomness, current time or network. Re-running computes proposals from current source cues, preserves any user-touched or locked record by stable decision/segment ID, and replaces only untouched director-owned records. Accept all executes one undo transaction. Editing any decision field changes source to `user`; lock is independent and survives rerun. User can explicitly unlock and reset to director ownership.

**Language:** v1 English only. English-specific elements are imperative lexicon, contrast cue lexicon, question/punctuation tokenization and sentence boundaries. Pause duration, within-speaker relative pace, number detection and hook time zone are language-neutral. No claims that English-only keyword rules generalize to other languages.

### B6. Evaluation plan

Store reference videos, extracted transcripts and labels only in `~/Documents/clypra-private-benchmarks/kinetic-director/`; never put media, masks, transcripts or model weights in git. The user has not supplied reference videos or labeled moments. Until they do, calibration, reference precision/recall, threshold qualification, genre coverage and real-audio signal availability are blocked. Do not present example rows as evaluation results.

Label format: JSONL per video with opaque `fixtureId`, duration, language, transcript segment IDs/ticks, human-selected intervals, moment class (`hero`/`continuous`/`plain`), optional reason tags, annotator ID alias and adjudication state. Keep identity and original media outside the repository.

Metrics: moment precision/recall using interval IoU ≥ 0.5; time-weighted kinetic budget error; min-gap violation rate; deterministic hash equality across repeated runs and input order permutations; hero capability violations; per-language scope. Proposed preregistered gates (GUESS pending reference set): precision ≥ .75, recall ≥ .60, budget deviation ≤ 2 percentage points, zero min-gap/capability violations, 100% deterministic plan hash. These are acceptance proposals, not observed performance.

Add manifest kind `kinetic-director` to the existing `scripts/perf/run-catalog-conformance.mjs` fixture manifest/runner and add matching in-app perf-driver scenarios. No new standalone validator. Private fixture paths are injected locally and absent from committed manifests. Release gate stays blocked until the user supplies references and labels.

### B7. Mobile capability matrix

| Feature | iOS/Android v1 | Required behavior |
|---|---|---|
| Play stored plain captions | Supported | Identical segment timing/style where capability exists |
| Play stored continuous kinetic plan | Supported only after parity test | Otherwise explicit renderer placeholder; retain raw data |
| Play hero full-frame plan | Gated until parity proven | Placeholder; no silent downgrade |
| Behind-subject / `.clymatte` | Gated unless baked matte read/render path verified | Explicit placeholder; never regenerate matte |
| Generate speech transcript | Gated | Desktop only until word timing and offline model capability verified |
| Run Director | Gated | Desktop only in v1 |
| Edit text, move/trim, plain/continuous choice | Supported only for renderable segments | Lossless plan/override preservation; invalidate/re-solve only when capability exists |
| Edit per-beat overrides | Placeholder/gated until parity verified | Keep opaque fields unchanged |
| Save project with unknown renderer/preset | Supported | Lossless round-trip required |

Parity tolerance is **TBD**; set it from desktop/mobile same-frame image comparisons for agreed dimensions and devices. Until a feature passes that test, it is capability-gated. The source evidence in this checkout does not verify mobile transcript or `.clymatte` support.

### B8. Performance and telemetry

No performance numbers are asserted. Existing retained-path dispatch telemetry reports visible beat counts and raster/cache counts (`src/core/render/nativeRasterBridge.ts`, `kinetic.retained.dispatch` event; devlog source path and line 1492 were observed in session evidence). Add privacy-safe structured events: `kinetic.director.run` (version, input segment count, proposal count, accepted count, budget bucket, score bucket histogram, reason-code counts, duration); `caption.kinetic.apply` (segment count, source, preset/pack/version); `caption.kinetic.resolve` (beat count, resolve duration, remapped/orphaned override counts); `caption.kinetic.capability` (renderer/capability result). Do not log transcript text, raw audio, local paths, user IDs or exact words.

Add perf-driver cases for 1/10/100 kinetic segments, long transcripts, repeated seek/scrub, cold/warm raster cache, missing matte, text correction/re-solve, export at 1080p/4K and mixed plain/kinetic track. Set numeric budgets only after representative sustained fixture measurements on declared hardware; record frame pacing, interaction latency, memory and raster work. Telemetry must avoid treating remote and local clocks as aligned.

### B9. Security, privacy and licensing

Use bundled open-license fonts only (OFL-1.1/Apache-2.0 with recorded licenses). Presets and choreography are original designs. Runtime Director is deterministic local code; no transcript/audio uploads. Generator workflows do not upload or publish artifacts. Do not publish kinetic catalog items until the placeholder is live in the field and the API filters by `rendererVersion`. Keep private fixtures, footage, masks, transcripts and model weights outside git. Retain existing `.clymatte` format and `subjectMatteModels` OFF. Sanitize serialized numeric ranges and opaque payload sizes at the project boundary; unsupported fields remain opaque, not executed.

### B10. Phased build plan

1. **Kinetic caption item, manual per-segment style, beat-derived duration, double-layer fix.** Touch caption types/commands, Captions panel and picker, clip creation, evaluator/layer routing, retained raster bridge, project serialization and undo. Prove one visible text layer; segment duration equals beat span; `0.2 s`, `0.5 s`, `31 s`, `35 s` timelines pass after A7 baseline becomes reproducible. Add user-flow acceptance tests before proceeding.
2. **Typed path on same object.** Touch Text-tab entry and shared timing/solve adapter. Speech and typed segments share style, plan and renderer; typed 1.6 s/beat remains a GUESS until user testing.
3. **Director v0.** Add deterministic rule scorer, proposal markers/reasons, accept/reject/lock/rerun semantics, undo transaction and `kinetic-director` manifest kind. No runtime AI/audio analysis dependency.
4. **Tune on real references.** Blocked until user supplies private videos and labeled moments; tune score, thresholds, budgets, gaps and duration bounds using preregistered metrics.
5. **Mobile parity pass.** Audit actual iOS/Android capabilities, implement explicit placeholders and lossless round-trip, compare supported render paths and certify device-specific parity tolerance.

### B11. Risks, unknowns and open decisions

- **A7 reproduction is missing:** current latest log lacks kinetic/build identity data. Recommendation: capture a fresh diagnostic session from the exact failing binary with build identity, clip creation source, frame-time layer-source snapshot and runtime presenter. Until then the double-layer root cause remains unverified.
- **Cue vs text-clip canonical ownership:** two data paths exist today. Recommendation: keep caption cue as speech source and make the renderable segment a canonical caption item with stable `cueId`; avoid parallel copies that can drift. Prove undo/save semantics in slice 1.
- **Unknown-field round trip:** old-client behavior is unverified. Recommendation: ship a fixture-driven compatibility envelope and fail release if any unknown field is dropped.
- **Mobile capabilities:** unverified in this checkout. Recommendation: gate transcript generation, Director and matte-dependent hero rendering until code and device tests establish support.
- **Director scorer:** all initial numeric constants are guesses. Recommendation: no public presets or claim of useful recommendations before user references and labels.
- **Energy envelope:** unmeasured. Recommendation: exclude loudness from mandatory v0 scoring and enable it only behind cache availability.
- **One proposal interval to one segment(s):** recommendation is one decision ID per proposal, linked to a stable ordered set of segment IDs; UI displays it as a range but segment style stays per segment. **OPEN DECISION:** user must choose whether accepting a range is one undo step or one step per segment; recommend one transaction.
- **Proposal presentation and budget denominator:** see B2 open decisions; recommendations there are default spec direction, pending user confirmation.
- **Export behavior for unsupported renderer:** recommendation: fail with an explicit unsupported-feature message before export; never silently export a different caption result.

## C. Acceptance flows

| ID | Preconditions | Steps | Expected result | Automation | User run needed? |
|---|---|---|---|---|---|
| AC-01 | 60 s clip, word-timed transcript | Generate/use transcript; apply continuous kinetic to one cue | Only selected cue changes; duration is beat-derived and bounded to cue; rest remains plain | UI + unit | No |
| AC-02 | Same as AC-01 | Apply kinetic; inspect at 0.2 s, 0.5 s, 31 s, 35 s | Exactly one expected caption layer per time; correct text and animation phase; no 79 s project-span item | UI + preview contract | **Yes, exact failing baseline needed** |
| AC-03 | Current failing Intro Pop repro project and exact binary | Capture `build.identity`; inspect template-grid `+` and duration helper path | Repro identifies which creation path set duration; all layers at requested times classified by source | Manual diagnostic + UI | **Yes** |
| AC-04 | Transcript with multiple cues | Restyle a non-adjacent selection | Selected segments change only; one undo restores all; redo reapplies | UI | No |
| AC-05 | Speech segment with timed words | Correct text, split, merge, retime, trim and move | Stable IDs and valid word intervals; plan re-solves once; preview/export agree; undo restores prior data | Unit + UI | No |
| AC-06 | Typed hook text | Create typed kinetic segment over b-roll | Same object/schema and renderer; duration from typed beat pace, not project length | Unit + UI | No |
| AC-07 | Stored Director plan with one user-edited and one locked moment | Rerun Director | User-touched/locked records unchanged; untouched proposals replaced deterministically | Unit | No |
| AC-08 | Proposal set | Accept all; undo once; redo | Entire accept-all transaction toggles in one history step | UI | No |
| AC-09 | Baked matte missing/present | Apply hero behind-subject preset | Propose behind only when verified matte capability exists; no silent wrong-plane render | Unit + desktop UI | Yes, on supported matte environment |
| AC-10 | Saveable project with kinetic fields | Save/reopen in current app; round-trip unknown fields through older-version fixture | Current app reproduces same plan; older fixture preserves unknown fields byte-equivalently or explicitly fails compatibility gate | Serialization integration | No |
| AC-11 | Desktop project containing Director decision and hero plan | Open/edit/save on iOS and Android | Supported pieces render within declared tolerance; gated pieces show placeholder; all unknown plan/decision/override data survives | Native on-device | **Yes, both platforms** |
| AC-12 | Same project and renderer | Compare preview frame and exported frame at same frame index | Same segment/beat selection and transform/opacity decisions; pixel diff within measured tolerance | Perf-driver + media harness | No |
| AC-13 | Director private reference fixtures supplied | Run repeated scorer with reordered inputs | Stable plan hashes, budget adherence and preregistered precision/recall gates | Manifest runner | **Yes, user must supply references/labels** |
| AC-14 | Captions generated with model present/absent and network disabled | Generate online/offline; cancel during run; retry | Local generation works with cached model; missing-model and cancellation states are explicit; no transcript upload | UI + desktop | Yes, offline device validation |

**Failing flows carried forward:** AC-02 is the reported double-layer/full-timeline/no-animation failure and is not yet reproduced from the latest diagnostic session. AC-03 is required to identify the creation path and binary. Both must pass before slice 2. Do not call them fixed based on spec or source inspection.

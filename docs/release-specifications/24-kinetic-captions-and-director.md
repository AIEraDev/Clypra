# 24 — Kinetic Captions + Kinetic Director

> **Revision:** 2.2
> **Status:** DRAFT  
> **Scope:** Product and architecture specification only. No implementation or benchmark is included.  
> **Related engine contract:** [23 — Kinetic Typography Choreography Model](23-kinetic-typography-model.md)<br>
> **UX stories and interaction flows:** [25 — Kinetic Captions UX and User Stories](25-kinetic-captions-ux-and-stories.md)

### Rev 2.1 patch changelog

- Verified the Rust rename serializer drops `caption_tracks` and `transcripts` using a temporary probe over the real `Project` model; proposed a separate master-based fix branch.
- Recomputed the v0 score example without loudness, specified cue-window enumeration, overlap resolution, sparsity reporting, and percentile-floor alternative.
- Defined mobile per-clip extras mapping and the then-proposed limited mobile v2 scope; superseded by Rev 2.2.
- Declared beat-ID derivation an engine change with solver-version, golden, mobile-bundle, and synchronous-hash requirements.
- Split slice 1 into 1a/1b/1c with exit criteria and retargeted AC-02/AC-03 to the caption path.
- Marked prior UI decisions as recommendations awaiting user confirmation; A7 remains open for the legacy Template-tab repro.

### Rev 2.2 amendment

- Mobile v2 is in the kinetic-captions product track on both platforms: create typed and segment-transcribed kinetic captions; support continuous and hero presets; read/render valid baked `.clymatte` artifacts when a hero preset requires them. Mobile does not generate mattes or run Director. A missing or invalid required matte is explicitly unavailable; no silent renderer/plane fallback.
- S12 extends the mobile-to-desktop LocalSend manifest with the versioned caption group/plan payload: cue IDs/ticks/timing source, group membership/order, preset and renderer versions, resolved plan, overrides, and opaque decision metadata. Desktop reconstructs editable groups/plans.
- The source-backed cross-platform UX flows, stories, states, accessibility, copy, and validation script are in [25 — Kinetic Captions UX and User Stories](25-kinetic-captions-ux-and-stories.md).
- Rev 2.1 remains the historical baseline; its narrower mobile scope recommendation is superseded by this amendment.

## A. Evidence-based audit

Audit sources are the checked-out source at the paths and lines below. User-visible defect claims are not inferred from source code. `UNKNOWN` means the requested evidence was absent from the accessible current diagnostic session.

### A1. Captions and styles today

- Canonical caption data is `CaptionTrack` containing `cues[]`; each `CaptionCue` carries `id`, `startTicks`, `endTicks`, `text`, optional `styleOverride`, and style/effect versions. Transcript words are stored separately as `Transcript.words[]` with source-relative millisecond timing (`src/types/captions.ts:6-24,62-81`).
- Track style is `defaultStyle`; individual cues can override it, so the data model can represent cue-specific style values. A cue does not currently contain its own named preset ID or kinetic resolved plan (`src/types/captions.ts:62-81`).
- The editor also has text clips: `CreateTextClipOptions` supports role `caption`, timed words and a caption preset (`src/lib/text/textClip.ts:81-94`). The evaluator resolves active caption words and a preset on a text clip (`src/core/evaluation/evaluator.ts:611-631`). The captions workflow bridges cues to caption-role text clips (`src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:584-632,1018-1052`).
- Current style application includes a track-level style command (`src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:37`), as well as cue update commands (`:25-30`). User-visible behavior for all split, merge and retime combinations was not executed in this documentation-only task; the exact re-render invalidation matrix is **UNKNOWN**.
- The style picker contains the legacy caption template grid and a separate “Kinetic Captions” pack (`src/components/editor/sidebar/tabs/captions/CaptionStylePicker.tsx:117-155,157-195`). Current kinetic picker text is hard-coded in this component; future implementation must route all application-owned text through canonical i18n catalogs.

### A2. Existing kinetic paths and overlap

- Click path: `CaptionStylePicker` calls `handleApplyKinetic(style)` for each pack button (`src/components/editor/sidebar/tabs/captions/CaptionStylePicker.tsx:174-182`). It reads every timeline text clip with `textRole === "caption"`, then writes the chosen style’s `fontFamily` and `wordTiming` config via an `UpdateClipCommand` (`:35-60`). The ID (`style.id`) is only held in picker-local state (`:33,38`); the clip receives `effective.wordTiming`, whose `presetId` is e.g. `kinetic-spring-pop` (`src/features/subtitles/kineticCaptions.ts:59-76`), not a kinetic choreography template ID.
- The evaluator builds `captionCue`, computes `activeWordIndex`, and resolves a canonical caption preset from `textClip.captionPreset ?? textClip.presetId` (`src/core/evaluation/evaluator.ts:610-632`); it also passes `wordTiming` and conditionally passes `resolvedChoreography` on that same evaluated text layer (`:735-737,801-803`). The legacy kinetic pack is consumed by word-timed caption rasterization (`src/core/render/templateRasterizerWorkerClient.ts:504-538`; fallback calls `renderCaptionToCanvas`, `src/components/editor/preview/nativeTextPreview.ts:2074-2093`).
- Retained rendering is a separate route on the same evaluated text layer: when the dev flag is on and it has a `resolvedChoreography`, `NativeRasterBridge.rasterizeText` routes it through retained beat rasterization (`src/core/render/nativeRasterBridge.ts:1380-1404,1410-1422`) and excludes it from the regular flattened layer list. The native webview preview separately identifies plan-bearing layers and invokes `resolveKineticBeatLayersAt` (`src/components/editor/preview/nativeTextPreview.ts:359-408`). The overlap is shared `TextClip`/`EvaluatedTextLayer` identity and caption fields plus optional retained plan; legacy active-word rasterization and retained beat rasterization are alternative consumers of one layer in the native bridge, not evidence of two source clips. The picker currently applies to all caption-role text clips, not selected cues.
- `kineticBeatLayers.ts` calls the shared `evaluatePlanAt` and caches per-beat raster output; only transform/opacity/blur/clip state changes over time (`src/core/render/kineticBeatLayers.ts:6-16,108-137`). Missing matte changes requested behind-plane beats to front (`:184-189`).
- `instantiateTemplate.ts` solves at template instantiation and stores `resolvedChoreography` and `kineticOverrides` on a `kind: "text-template"` clip (`src/features/text-templates/instantiateTemplate.ts:215-241,269-333`). `reSolveKineticClip` re-solves and merges beat-ID keyed overrides (`src/features/text-templates/kineticV1DevFlag.ts:93-171`).
- Current kinetic caption styles and retained choreography overlap at the same `TextClip`/`EvaluatedTextLayer`: the kinetic picker writes legacy `wordTiming`; evaluator also attaches optional `resolvedChoreography`; native raster bridge routes plan-bearing layers to retained beat rasterization and otherwise uses legacy caption rendering (`CaptionStylePicker.tsx:35-60`; `evaluator.ts:610-632,735-737,801-803`; `nativeRasterBridge.ts:1380-1404,1410-1422`; `templateRasterizerWorkerClient.ts:504-538`). This is a source-traced alternative renderer path on one evaluated layer. The exact dispatch and layer count in the reported reproduction remain **UNKNOWN** because the latest accessible session has no kinetic dispatches and no matching repro was provided.
- The root cause of two simultaneous text layers, the no-animation symptom, and any duplicate legacy flat/caption output is **UNKNOWN**. Do not infer it from the existence of both paths.
- Source does establish one duration helper: `computeDefaultKineticDurationSec` uses 1.6 s per beat, clamped to 2–12 s (`src/features/text-templates/kineticV1DevFlag.ts:13-30`). The template instantiator invokes it for a preliminary kinetic plan (`src/features/text-templates/instantiateTemplate.ts:215-241`), but this does not establish which UI creation route was used for the reported 79 s clip.

### A3. Caption generation

- The Captions tab selects a media clip and calls the Tauri `generate_auto_captions` command (`src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:140-148,922`). The native command decodes audio in-process and runs local speech recognition; its source documents model lookup, decoded samples, optional DTW, and result generation (`src-tauri/src/commands/captions.rs:582-720,857`). The UI prompts for a local model download when needed (`src/components/editor/sidebar/tabs/captions/CaptionGeneratePanel.tsx:98-109`).
- This is local generation after model availability; network may be used to obtain a model or remote caption catalog styles. Offline generation therefore depends on the model already being downloaded. Exact user-facing failure coverage is not exhaustively inspected here. No per-generation monetary cost is indicated by the local command path; model download and compute costs are local storage/time costs. Remote catalog billing is outside this local Director design.
- Existing word timing is available in desktop transcript and generated segment structures (`src/types/captions.ts:6-24,122-138`). Mobile has SRT/VTT/script cue tools and an on-device Whisper code path. The inspected Rust transcription output is segment-level (`start_sec`, `end_sec`, `text`), not word-level, and mobile `SubtitleCue` has no word array (`mobile/crates/clypra-engine/src/transcribe.rs:225-245`; `mobile/ios-prototype/Sources/SubtitleTools.swift:3-11`). Submitted 1.0 binary identity remains **UNKNOWN** (mobile audit in B7).

### A4. Audio energy

- Waveform peak/RMS exists for display: `useWaveformData` builds source cache keys as `waveform-v1:${resolvedPath}:${mediaDuration}:source:2048`, plus viewport keys with trim and sample count (`src/components/editor/timeline/useWaveformData.ts:30-32,81-83`). It obtains native waveform data with path/bucket/time range (`:101-112,143-151`) and browser fallback (`:169-179`). The service stores completed buckets and in-flight requests in module maps, registers `waveform-lod` with `CacheCoordinator`, and bounds completed entries to 50 (`src/core/audio/waveformService.ts:6-45,63-83,156-177`). The worker model has peak and RMS arrays at multiple LOD levels (`src/workers/mediaAnalysis.worker.ts:36-51`). This proves waveform RMS exists; it does not establish that this waveform cache exposes a suitable, stable, per-speaker Director analysis API. Cost remains unmeasured.

### A5. Subject matte

- Frontend `checkClymatteStatus(clipId, clipHash?, modelSignature?)` invokes `clymatte_check_status` (`src/features/body-effects/bake/clymatteClient.ts:593-613`). Rust resolves the cache path from the sanitized clip ID or supplied clip hash (`src-tauri/src/commands/native_clymatte/paths.rs:25-65`), checks existence/open validity, and compares model signature only when an expected signature was supplied (`src-tauri/src/commands/native_clymatte/session.rs:11-79`; `paths.rs:145-152`). Registering an active matte repeats model-signature validation (`session.rs:82-106`). `clymatte_check_status` does **not** compare the requested clip hash with the file header in this path; a model-signature check can be omitted and then matches true. Bake-side resume and completion reject changed clip hashes (`src-tauri/src/commands/native_clymatte/bake.rs:574-578`; `src/features/body-effects/bake/clymatteStore.ts:610-629`). So current status discovery is per clip ID/hash path with file validity and optional model freshness, but the viewed status API does not prove source-hash freshness unless caller supplies/other path enforces it. A Director capability query must include a verified artifact clip hash and model signature and cannot rely only on UI `bakedClips` state. `subjectMatteModels` remains OFF.

### A6. Timeline semantics

- `CaptionCue` is track data, but caption workflow also creates one caption-role `TextClip` per cue (`src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:584-632,1007-1059`). The timeline renders `TextClip` with caption-specific style and normal clip pointer selection, drag, keyboard nudge and trim handles (`src/components/editor/timeline/Clip.tsx:989-1015,1022-1048,298-359,1071-1080`). Multi-select toggles clip IDs with shift/meta/control (`Clip.tsx:347-356`); the style picker ignores those selected IDs and iterates all caption text clips (`CaptionStylePicker.tsx:39-60`).
- Split and trim commands operate on timeline clips. `SplitClipCommand.apply` validates/snaps split time, creates two new clip IDs and replaces the source clip, without a caption-track cue/group update (`src/core/history/commands/SplitClipCommand.ts:49-70,99-106`); trim updates clip timeline duration/trim fields (`src/store/timelineStore.ts:1662-1691`). Cue text synchronization is a separate fuzzy start-time match with a 100 ms threshold and transaction (`useCaptionsTab.ts:1196-1223`). Thus present-day cue/clip split and trim synchronization is **not established as coherent**; source evidence shows separate copies. Move commands act on selected timeline clips (`Clip.tsx:298-315`); no corresponding caption cue time update appears in that path. Multi-select toggles clip IDs (`Clip.tsx:347-356`), while the kinetic picker iterates all caption clips rather than selected IDs (`CaptionStylePicker.tsx:39-60`).
- Caption text edit path is `handleCueTextChange` → start-time fuzzy lookup → `UpdateCaptionCueCommand` plus `UpdateClipCommand` in one history transaction when a projection matches (`useCaptionsTab.ts:1196-1223`). `updateCaptionTrack` increments the timeline epoch (`timelineStore.ts:640-652`); evaluator cache invalidation is epoch-based and clears the interval tree (`src/core/evaluation/evaluator.ts:1783-1788`). The exact text-raster/worker cache invalidation triggered by this edit is **UNKNOWN** from this path alone; the two updates target different stores and the matching clip can be absent.
- Existing retained choreography uses stable `beatId` and sparse overrides in the engine contract (doc 23, §2). Current timeline beat ticks do not exist; v2 specifies non-selectable ticks inside one group bar.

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
- `TextClip`/template clip data includes snapshots and resolved choreography at creation (`src/features/text-templates/instantiateTemplate.ts:296-333`). A scratch Vitest round-trip outside `src` passed: a caption track/cue carrying unknown nested fields plus `groupId`, `timingSource`, and synthetic word ticks passed through `validateAndMigrateProjectPayload` and `toRustProject(...captionTracks)` with equality preserved (`src/types/serialization.ts:373-402,700-745`). A second temporary Rust probe imported the actual `src-tauri/src/models/mod.rs::Project`, deserialized a Rust wire payload containing `caption_tracks` and `transcripts`, changed `name`/`modified_at` as `rename_project` does, and serialized it; both fields were absent. This reproduces the parse→mutate→serialize portion of `rename_project` (`src-tauri/src/commands/project.rs:433-442`) but does not invoke the Tauri command or filesystem. Scratch files were removed.
- Ordinary desktop `save_project` parses for validation but writes the input JSON string unchanged; `load_project` returns the file text (`src-tauri/src/commands/project.rs:208-254,272-276`), so unknown fields survive that direct save/load path. The rename path parses to Rust `Project` and reserializes it (`project.rs:433-442`), while Rust `Project` has no `caption_tracks` field (`src-tauri/src/models/mod.rs:42-79`); this code path can drop caption-track fields. The scratch run confirms the field loss for the same typed parse→mutate→serialize operations used by the command.
- No current desktop-to-mobile project path was found. Mobile per-clip extras preserve unknown clip fields, but cannot represent desktop track-level groups until the proposed mapping in B7 is implemented. Treat this as a future-direction compatibility gate, not a current loss path. Renderer `1.7.0` gates all new kinetic caption behavior; older renderer behavior stays on its legacy path as specified in doc 23.

## B. Design specification

### B1. Goals, non-goals, and finished experience

**Goal.** A creator starts from speech-derived captions, styles only the lines that need emphasis, and exports the same readable, timed result seen in preview. Kinetic typography is a caption style category and a render mode over caption segments. It is not a whole-track template layer and is not a runtime AI feature.

**Non-goals.** Runtime AI; auto-publishing; changing `.clymatte`; replacing Text Template v4; making every caption kinetic; requiring audio energy; supporting mobile generation or Director before mobile capability evidence; a separate beat clip per word; matching CapCut’s workflow.

**60-second talking head walkthrough.** Select the 60 s video. Generate local word-timed captions (or use the existing transcript), choose **Kinetic** in Caption Styles, and apply a continuous-safe pack. A kinetic group contains one contiguous run of cues and is solved once into one plan; selecting one cue to restyle creates a singleton group. Plain captions remain outside groups. Each projected timeline bar spans the first cue start through last cue end in its group, never the 60 s project duration. Preview and export sample the same stored plan.

**3-minute Director Balanced walkthrough.** Choose a pack (hero preset, continuous preset, plain style) and Balanced. Director makes a deterministic proposal list with explicit reasons, where every proposal is exactly one group. The computed scoring example is specified in B5; values are arithmetic examples from the stated guessed weights, not measured quality.

| Time | Reason code | Score | Preset |
|---|---|---:|---|
| 00:00.5–00:04.5 | `HOOK_DECAY`, `PAUSE_BEFORE`, `PACE_SLOWER_THAN_BASELINE`, `IMPERATIVE`, `SHORT_PUNCHY`, `CONTRAST_WORD` | 0.772 | hero |
| 00:40–00:44 | `PAUSE_BEFORE`, `PACE_SLOWER_THAN_BASELINE`, `NUMBER`, `QUESTION`, `CONTRAST_WORD` | 0.589 | continuous |

These are generated from B5’s v0 table with loudness disabled, selected range 0–60 s, and Balanced’s guessed 9.6 s budget. They are not recommendations observed from real footage. Suggestions appear in the dedicated Director lane. Accept all or accept/reject individually. Accepting a range is one undo transaction; user can switch kinetic/plain, resize, retime, change preset or lock it. Re-run changes only untouched and unlocked decisions.

**Typed hook.** In Captions, choose **Add typed cue**, enter a hook and set `timingSource:"typed"`. The cue remains canonical on the caption track; the track stores explicit synthetic word ticks keyed by cue ID, and the cue’s kinetic group consumes them when present. It appears as a caption bar with a `Typed` badge and generated beat ticks, while the Captions panel shows its source as Typed and lets the creator edit the synthetic pacing. The selected default starts at 1.6 s per beat (GUESS).

**Edit and lifecycle walkthroughs.** Correcting cue text updates the canonical cue, remaps beat identities and re-solves its group once. Split/merge/retime/trim semantics are in B3. Group-boundary edits split or join cue runs, creating/removing a group-level decision as specified. Preset swap re-solves exactly one group. Save/reload preserves decisions, overrides, locks and renderer metadata. Undo/redo treats accept-all as one undoable transaction and individual accepts as one step each. Proposed mobile v2 creates and edits continuous and hero styles; baked matte read/render is required for behind-subject hero presets. If a clip has no valid baked matte, the required effect is explicitly unavailable and never silently changes plane. Export uses the same stored plan at output frame times.

### B2. Information architecture

- **Captions panel:** transcript/cue list, then style picker categories `Plain` and `Kinetic`. Kinetic picker applies to selected cue IDs only; selection spanning a run forms one group. A single cue restyle creates a singleton group. “Apply to all” is explicit.
- **Typed path:** lives in the Captions panel as **Add typed cue**, not Text. The canonical cue stores its text/bounds; the caption track stores explicit synthetic word ticks keyed by cue ID, and a kinetic group references that cue. It displays in the same timeline track and list with a `Typed` badge.
- **Timeline:** one caption bar for a plain cue or kinetic group; its member cues are visible as separators and beat ticks as a non-selectable sublane. Director proposals occupy the dedicated Director lane as dashed markers. Accepting a proposal creates one group bar and one group-level decision badge. Plain and kinetic items coexist on one caption track.
- **Details panel:** Simple (style pack, **Director budget intensity** Subtle/Balanced/Heavy, size, position); Layout (anchor, safe-area, max width, line wrapping, front/behind when matte capability is present); Advanced (**Preset motion amount**, per-beat overrides, timing source, renderer/preset versions, reduced motion). Director budget intensity controls selected-range runtime allocation; preset motion amount controls movement amplitude/speed. They are separate controls and never share the label “intensity.”
- **Canvas and access:** one block-level gizmo transforms the whole group. Per-beat override is entered by double-clicking a visible beat or choosing it from a keyboard-operable beat list; focus and selection expose the beat ID/label and current override scope to assistive technology. Reset layout restores solved group placement and clears only placement deltas after confirmation if those deltas exist. New labels, tooltips, dialogs and accessibility names use canonical i18n keys with locale parity; panels and lists remain usable at narrow/resized desktop widths.

ASCII sketch:

```text
CAPTIONS                         DETAILS · Simple
[Transcript / Generate]          Style pack   [Creator Pack v1 ▾]
[Plain] [Kinetic] [All]          Director budget [Subtle | Balanced | Heavy]
Kinetic styles                   Size         [------●----]
[Hero Pop] [Word Punch]          Position     [Lower third ▾]
Director [Balanced ▾] [Suggest]

TIMELINE
Captions ──[plain cue]──[Group G1 · cue A | cue B · • • beat ticks]──
Director          ···◇ proposed group: hook···

PREVIEW
            [segment-wide transform box]
            double-click a beat → [beat override box]
```

**UI recommendations awaiting user confirmation:** dedicated Director lane; per-beat editing by double-click plus keyboard-operable beat list; accept-range as one undo transaction; and selected clip-range runtime (including gaps) as the budget denominator. Proposal windows remain constrained to caption coverage.

### B3. Data model and compatibility

Spec sketches only; not source code. `CaptionCue` remains the only source for caption text, bounds and speech word association. Existing cue fields remain unchanged; the only additive cue fields are optional `groupId` and `timingSource`. Synthetic word timing for typed content is stored on the caption track keyed by cue ID, not duplicated in a projected `TextClip`.

```ts
type TimingSource = "speech" | "typed";
interface CaptionCue { // existing fields plus these optional fields only
  id: string; startTicks: number; endTicks: number; text: string;
  groupId?: string; timingSource?: TimingSource;
  // Existing optional speaker/style fields remain as-is.
}
interface KineticGroup {
  id: string;
  cueIds: string[]; // contiguous order in owning CaptionTrack.cues
  packId: string; presetId: string; rendererVersion: "1.7.0";
  resolvedChoreography: ResolvedChoreographyPlan; // one solve, one stored plan
  kineticOverrides: Record<string, BeatOverrideDelta>; // one group namespace
}
interface DirectorDecision {
  id: string; source: "user" | "director"; locked: boolean;
  score: number; reasonCodes: string[]; directorVersion: string;
  presetId: string; packId: string; groupId: string; cueIds: string[];
}
interface CaptionTrack {
  // existing track fields
  cues: CaptionCue[];
  kineticGroups?: KineticGroup[];
  directorDecisions?: DirectorDecision[];
  // Typed cue word timings are canonical track data even before a kinetic group exists.
  syntheticWordTicksByCueId?: Record<string, Array<{
    id: string; cueId: string; text: string; startTicks: number; endTicks: number;
  }>>;
}
```

- A group is a contiguous ordered run of cues on one track, references those cue IDs in track order, and owns exactly one solve, plan and override map. A group cannot contain an unreferenced cue, duplicate cue ID, skipped cue between its first/last members, or cue from another track; temporal silence between consecutive cues is allowed. Every member cue’s `groupId` equals its group ID. One user restyle of one cue creates a one-cue group. Groups and Director decisions are separate track-owned collections. Each decision references exactly one group and exactly that group’s ordered `cueIds`; a proposal is one decision and one group. Decisions are not stored on cues or projected text clips.
- Speech groups source their word ticks from canonical transcript words, sliced/normalized to the member cue boundaries. Typed cue creation stores explicit word ticks on the caption track immediately, whether its rendering is plain or kinetic. IDs are stable `tw_<cueId>_<ordinal>`. Applying kinetic styling to an ungrouped typed cue creates a singleton group that consumes those existing ticks; no tick data is copied into the projected `TextClip`.
- The caption-role `TextClip` is a derived projection only: `cueId`/group ID references, projected text/bounds/style, and render plan reference may be materialized for rendering, but projection writes never mutate the canonical cue/group and project serialization never treats a text clip as caption truth. The projection may not own an independent text, word timing, or cue-boundary payload. Projection refresh is deterministic from the track. If projection and track disagree, discard/rebuild projection from track.
- **Cue edits inside a group:** (a) split within one cue creates two cue IDs at the split tick, partitions the source words or synthetic ticks without overlap, keeps both adjacent cues in the same group, and solves once; split at an existing cue boundary leaves one group unless the user explicitly chooses “Break group here.” (b) merge adjacent cues in one group creates one cue with concatenated text and unioned word ticks, removes old cue IDs and solves once. (c) retime shifts cue and its speech/synthetic ticks by the same delta, then clamps/interpolates at group bounds; duration remains positive and solve runs once. (d) trim a cue’s left/right edge clips its word ticks to the new interval; word timing outside the retained cue is removed from this group, not stretched. In each case IDs for unaffected cues remain stable.
- **Group boundary edits:** splitting a group between cues preserves its group ID only on the side containing the original first cue; the other side receives a new group ID and a fresh solve. The existing decision remains on the original-ID side with `cueIds` updated to that side; the new side gets no copied decision and waits for a new Director proposal. Joining adjacent groups is explicit. It creates a new group ID, re-solves once, and combines neither decision automatically; if both are Director-originated, the join is one user action with a new `source:"user"` decision and the old decisions remain in undo history.
- Restyling one cue that belonged to a larger group extracts that cue into a singleton user group. The remaining before/after contiguous runs become independent groups with new IDs and one solve each. Any existing decision remains only on the group retaining the original ID, with `cueIds` updated and `source:"user"` when the edit changes that choice; no Director decision is copied to multiple groups. This makes “one Director decision = one group” invariant structural.

**Beat ID rule and remapping (shared engine change).** This replaces the shipped rule `b_${ordinal}_${fnv1a32(normalizedBeatText).toString(36)}`: ordinal within the sequence plus 32-bit FNV-1a of normalized beat text (doc 23 §2, line 76). Normalize text with Unicode NFKC, lowercase, collapse whitespace, and retain punctuation tokens. New `beatId = "b_" + base32(syncSha256(groupId + "|" + normalizedTokenSequence + "|" + stableWordIdSequence)).slice(0,16)`, with a deterministic 0-based duplicate rank for otherwise identical contributors. `syncSha256` must be a synchronous pure-JavaScript implementation; do not use asynchronous WebCrypto in solve or edit paths. Ship this only with a `KINETIC_SOLVER_VERSION` bump (current persisted solver version is `1.2.0`; proposed next version `1.3.0`), regenerated solver and `evaluatePlanAt` goldens, and a rebuilt mobile shared-engine bundle. Implement matching and remap in the shared engine package, not separate frontend/mobile copies. Old stored IDs retain their exact old form until a v2 re-solve; the migration pass maps old beats to new beats by contributor word-ID overlap, then the documented token-Jaccard/ordinal fallback, copying matched sparse deltas and orphaning unmatched overrides. No silent in-place ID rewrite without remap.

On resolve after text/timing edits: keep exact beat ID matches; otherwise map old to new beats by (1) greatest overlap of stable contributor word IDs, requiring overlap ratio ≥ 0.5; (2) if no stable IDs, greatest normalized token Jaccard overlap ≥ 0.6 and same/adjacent ordinal; ties choose lower new ordinal then lexicographic beat ID. Copy sparse override deltas only for matched beats; unmatched old overrides move to bounded `orphanedOverrides` for undo and never render; unmatched new beats get defaults. Insert/delete affects only beats whose contributor sets/segmentation changed. Text edit preserving word IDs keeps IDs when beat tokenization remains unchanged; changing token text can still map overrides by contributor IDs. Split/merge of cues preserves contributor IDs on surviving words and uses the same remap rules. No renderer performs this remap.

| Remap case | Input operation | Expected assertion |
|---|---|---|
| RM-01 | Change punctuation in a beat, same word IDs | Same `beatId`; override preserved |
| RM-02 | Insert a word before an unaffected later beat | Later beat IDs/overrides unchanged; changed phrase remaps only by word IDs |
| RM-03 | Delete a word that was the only contributor to one beat | Removed beat override becomes orphaned; no rendered beat |
| RM-04 | Split one cue into adjacent cues inside group | Surviving word IDs and matching overrides preserved; one new plan, no duplicate words |
| RM-05 | Split group at cue boundary | Two groups, disjoint cue IDs, no cloned Director decision |
| RM-06 | Merge adjacent cues | One cue, one plan; contributor timing sorted and non-overlapping |
| RM-07 | Duplicate identical typed word text | Distinct synthetic IDs by cue/ordinal, stable beat IDs |
| RM-08 | Ambiguous token-only migration without word IDs | Jaccard/ordinal tie-break is deterministic; unmatched override is orphaned |

- Renderer `<1.7.0` stays bit-identical. New renderer reads stored group plans only. Unknown fields on cues, tracks and groups must survive desktop project load/save; the current mobile models do not yet provide opaque track/project preservation (B7).

### B4. Rendering architecture

Recommendation: make retained choreography a render mode of caption styles, not a second caption/template kind. Reuse the Text Template v4 artifact/preset contract, `capabilityRegistry`, `solveKineticChoreography`, `resolvedChoreography`, engine `evaluatePlanAt`, evaluator, native raster bridge, compositor and preview/export frame sampling. Attach style/plan data to a caption segment and emit one evaluated text layer for that segment. The segment renderer chooses plain or kinetic mode from stored style metadata; it does not add per-effect branches.

Retire the separate kinetic caption pack’s independent timing/layer creation path after migration parity is proven. Existing text-template clips that are not captions remain valid and bit-identical. No secondary clock, per-frame IPC or per-frame layout solve. Matte is consulted only when the stored beat requests behind-plane and a valid baked matte is available; otherwise use explicit front fallback and report capability state. Renderer `1.7.0` gates the new path. Preview/export must consume the same EvaluatedScene and plan, with decisions identical at the same frame index; pixel tolerance is **TBD by measured platform comparison**, not claimed here.

### B5. Kinetic Director v0

**Inputs:** selected video’s transcript/cues, word timing confidence if present, clip-relative speech timing, punctuation/text, sequence duration, user-selected style pack/intensity, existing matte capability. No raw audio required for v0. Never upload or call AI. Run once on explicit user request and persist its proposal/accepted decisions.

**Candidate generation (v0):** sort canonical cues by `(startTicks, endTicks, cueId)`. Treat each cue as an indivisible atom; sentence-ending punctuation at a cue’s end is a preferred endpoint, and do not split cue text to manufacture candidates. For every cue as a start, enumerate each contiguous cue run by extending the end one cue at a time. Keep a run only when total wall-clock duration from first cue start to last cue end is 1.2–5.0 s, every cue has usable timing, and each inter-cue silence is at most 600 ms (GUESS). Stop extending when duration exceeds 5.0 s or a larger silence is encountered. Deduplicate identical ordered `cueIds`; sentence boundaries do not prevent merging adjacent short cues when the duration bound permits it. A cue longer than 5.0 s is ineligible in v0 rather than silently split.

Score each candidate independently. Resolve overlaps by sorting all candidates by score descending, then start tick ascending, then end tick ascending, then lexicographic ordered `cueIds`; greedily accept only candidates that do not overlap an accepted candidate and are with interval distance at least the configured minimum gap. This also resolves identical-score ties deterministically. Each accepted run becomes exactly one group whose `cueIds` are the run’s ordered IDs; derive a stable group ID from track ID, ordered cue IDs, candidate bounds, and `directorVersion`. The decision references that single group and the same ordered `cueIds`. Accept performs the group creation, one solve, one plan write, and one decision write in the same undo transaction.

**Signals and initial scorer:** candidate-local features are deterministic values in `[0,1]`; absent optional signals are excluded and remaining weights renormalized. In v0 there is no audio-envelope input, so loudness is disabled. Flags are 0/1. `hook(t)=max(0, 1-t/4)` where `t` is candidate start relative to selected-range start; the 4-second strong zone is a **GUESS**. Score is `round(1000 * weightedMean(observed enabled features)) / 1000`.

| Feature | Weight | Value rule |
|---|---:|---|
| Hook decay | .20 | `max(0, 1 - relativeStartSeconds / 4)` |
| Pause | .14 | 1 if a pause ≥ 400 ms directly precedes or follows candidate; else 0 |
| Pace | .14 | 1 if median word duration is ≥ 1.25× speaker median; else 0 |
| Relative loudness | .10 | **Disabled in v0**; optional future input only when a verified envelope exists |
| Number | .09 | 1 when cue text has a numeric token; else 0 |
| Question | .09 | 1 when cue ends with question punctuation; else 0 |
| Imperative | .09 | 1 when English imperative rule matches; else 0 |
| Short punchy | .08 | 1 when 1–5 words and duration ≤ 2.5 s; else 0 |
| Contrast | .07 | 1 when an approved English contrast marker matches; else 0 |

| Parameter | Initial value | Status | Replace with |
|---|---:|---|---|
| Hook strong zone | 4 s from selected range start | GUESS | labeled user-picked moments |
| Score floor | 0.50 | GUESS; likely sparse | labeled precision/recall calibration |
| Subtle budget intensity | 8% of selected clip range runtime | GUESS | creator preference study |
| Balanced budget intensity | 16% | GUESS | same |
| Heavy budget intensity | 28% | GUESS | same |
| Candidate min/max duration | 1.2 s / 5.0 s | GUESS | boundary/readability review |
| Maximum inter-cue silence | 600 ms | GUESS | reference review |
| Minimum gap | 4.0 s | GUESS | adjacent-moment preference study |
| Hero top-k | 1 per selected range minute (minimum 1) | GUESS | reference labels |
| Typed synthetic word pace | 1.6 s per word | GUESS | usability sessions |
| Feature weights | table above | GUESS | feature ablation and calibration |

**Worked example.** Selected clip range is 0–60 s; Balanced budget is `60 × .16 = 9.6 s`. Since loudness is disabled, available weights sum to `.90`. Candidate A starts at 0.5 s and has pause/slow pace/imperative/punchy/contrast flags: raw `.20×.875 + .14 + .14 + .09 + .08 + .07 = .695`, normalized `.695/.90 = .772`. Candidate B starts at 20 s and has only pause and question: `.23/.90 = .256`, below the floor. Candidate C starts at 40 s and has pause/slow pace/number/question/contrast: `.53/.90 = .589`. A and C rank above floor, are 35.5 s apart, and consume 8 s within the 9.6 s budget. With one hero slot, A is hero and C continuous. These are arithmetic examples, not measured recommendations.

```text
# Pure arithmetic proof; v0 observed-weight denominator is .90 (no loudness)
A = (.20*.875 + .14 + .14 + .09 + .08 + .07) / .90 = .772222... -> .772
B = (.14 + .09) / .90 = .255555... -> .256
C = (.14 + .14 + .09 + .09 + .07) / .90 = .588888... -> .589
budget = (60 - 0) * .16 = 9.6 s; selected = 4 + 4 = 8 s
rank = A > C > B; floor=.50; heroTopK=1 => A hero, C continuous
```

**Sparsity and calibration:** the absolute `.50` floor requires roughly half of the available weighted evidence and may yield few or no proposals on ordinary clips. The harness must report eligible candidate count, above-floor count, selected proposal count, selected seconds, budget seconds, and budget utilization on every fixture. Keep `.50` as a GUESS for v0; evaluate a percentile alternative such as `max(0.35, Q60(scores of eligible candidates))` on private labeled fixtures, with the same rank/overlap/budget constraints. Do not silently lower a floor to fill budget.

**Reason codes:** `HOOK_DECAY`, `PAUSE_BEFORE`, `PAUSE_AFTER`, `PACE_SLOWER_THAN_BASELINE`, `PACE_FASTER_THAN_BASELINE`, `NUMBER`, `QUESTION`, `IMPERATIVE`, `SHORT_PUNCHY`, `CONTRAST_WORD`, `MATTE_AVAILABLE`, `BUDGET_LIMIT`, `GAP_LIMIT`, `TIMING_UNAVAILABLE`, `MATTE_UNAVAILABLE`, `SCORE_FLOOR`. Explanation copy names the cue (e.g. “Question after a pause”) and never claims an emotional/semantic certainty.

**Determinism/versioning:** pin `directorVersion` and scorer constants; sort all inputs and ties by stable IDs; use no randomness, current time or network. Re-running computes proposals from current source cues, preserves any user-touched or locked record by stable decision/group ID, and replaces only untouched director-owned records. Accept all executes one undo transaction. Editing any decision field changes source to `user`; lock is independent and survives rerun. User can explicitly unlock and reset to director ownership.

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
| Play stored continuous kinetic plan | Required in mobile v2 via shared `evaluatePlanAt`; parity test required | If runtime is unavailable, explicit renderer placeholder; retain raw data |
| Play hero plan | Required in mobile v2 via shared `evaluatePlanAt`; parity test required | Explicit unsupported-renderer state; no silent downgrade |
| Behind-subject / `.clymatte` | Required in mobile v2 when a baked artifact is valid | Explicit unavailable state when absent/invalid; never regenerate or silently use another plane |
| Generate speech transcript | Existing mobile on-device Whisper path; kinetic Director use gated | Mobile has shared Rust transcription code (`mobile/crates/clypra-engine/src/transcribe.rs:1-3,190,253`) and caption UI; availability/model timing parity for submitted 1.0 binaries is not established |
| Run Director | Gated | Desktop only in v1 |
| Edit text, move/trim, plain/continuous/hero choice | Required for renderable segments in mobile v2 | Lossless plan/override preservation; invalidate/re-solve only when capability exists |
| Edit per-beat overrides | Placeholder/gated until parity verified | Keep opaque fields unchanged |
| Save project with unknown renderer/preset | No project-level caption tracks today | iOS `Project: Codable` has no caption-track collection (`mobile/ios-prototype/Sources/ProjectModels.swift:517-532`); Android project encoder/decoder handles known fields (`mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/persistence/ProjectPersistence.kt:179-235`). Both have per-clip extras for unknown fields. |

Mobile audit worktree is `clypra-mobile-kinetic-m1`, branch `feat/mobile-kinetic-m1`; no `mobile-1.0` branch/tag was present in this checkout. Both apps model timed caption clips (`mobile/ios-prototype/Sources/ProjectModels.swift:111-181`; Android `mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/model/ProjectModels.kt:65-110`) and provide SRT/VTT import/export and script splitting (`mobile/ios-prototype/Sources/SubtitleTools.swift:3-11,244-275,282-343`). iOS Captions Studio enumerates and edits caption clips (`mobile/ios-prototype/Sources/Editor/Sheets/CaptionsStudioSheetView.swift:52-57,869-879`); preview rendering accepts an active word index (`mobile/ios-prototype/Sources/Editor/PreviewCanvasView.swift:958-965`). On-device Whisper exists in shared Rust and returns timed segments (`mobile/crates/clypra-engine/src/transcribe.rs:225-245`), surfaced by iOS and Android model managers (`mobile/ios-prototype/Sources/Engine/WhisperModelManager.swift:151-185`; Android `mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/engine/WhisperModelManager.kt:171-194`). The current models do not establish canonical word-level timings: mobile `SubtitleCue` stores only ID/start/end/text, and Android reports `text.wordTimingsCanonical=false`. Submitted 1.0 binary parity remains UNKNOWN because no submitted build/tag was identified.

The mobile project models do not have desktop `CaptionTrack`, kinetic group, or Director decision collections. iOS project Codable ignores unknown top-level keys, and Android explicitly decodes/encodes known project fields; arbitrary clip extras are separately preserved, but track/project unknown fields are not (`ProjectModels.swift:517-532`; Android `ProjectPersistence.kt:179-235,451-476`). No desktop-to-mobile project path was found, so this does not cause data loss in the current one-way mobile-to-desktop handoff. Treat lossless desktop→mobile mapping as a gate if that direction is added. Exact submitted 1.0 binary confirmation remains blocked by the missing release ref.

Project movement today is a one-way, user-triggered LocalSend v2 LAN handoff from mobile to desktop, not live sync: iOS collects media plus a lightweight `clypra-mobile-handoff` manifest (`mobile/ios-prototype/Sources/Engine/LocalSendClient.swift:388-449`); Android does so at `mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/engine/LocalSendClient.kt:355-406`; desktop exposes an inbound receiver (`src/components/ui/TransferPanel.tsx:14`, `src-tauri/src/transfer/device.rs:15`). The handoff manifest serializes clip basics, not caption track/group/decision fields. The LocalSend handoff path is source-verified; no desktop-to-mobile project sync path was found. This is a source search result, not a claim about external file-sharing workflows.


**Mobile v2 mapping:** mobile has caption clips but no `CaptionTrack`; iOS `Clip.extraFieldsJson` captures unknown clip keys (`mobile/ios-prototype/Sources/ProjectModels.swift:179-181,312-324,363-369`) and Android `extraFieldsJson` captures/merges them (`mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/persistence/ProjectPersistence.kt:451-476`, clip encode at `:293-320`). Store a namespaced `clypraKineticCaption` object in each participating caption clip’s extras: schema version, canonical cue ID/text/bounds/timing source, group ID and cue order/list, preset/pack/renderer version, full resolved plan, beat overrides, and opaque Director decision metadata when imported. Duplicate the complete group payload on each member clip so any surviving member can reconstruct it; on save/export deduplicate by group ID and require identical payload hashes. Update all member extras atomically for a group edit. Keep Director execution desktop-only; mobile preserves imported decision data without interpreting it.

Mobile v2 creates kinetic captions from typed text and segment-timed Whisper output, and supports continuous and hero presets. Mobile Director stays desktop-only. Whisper produces segment start/end/text, not word times. Tokenize each segment into N words and evenly divide its existing interval into N explicit synthetic word ticks; set cue `timingSource:"typed"` because the word boundaries are estimates, and keep `origin:"whisper-segment"` in the extras envelope. A hero preset that requires behind-subject compositing is available only when this clip has a valid baked `.clymatte`; otherwise show an explicit unavailable state and offer another style or cancel. Never silently change plane or renderer. Mobile reads/renders baked mattes and does not generate them. This does not imply a current desktop→mobile project sync path.

Mobile kinetic evaluation uses the existing shared `evaluatePlanAt` / `solveAndEvaluateBatch` implementation in `mobile/shared/text-effect-engine/studio-text-engine-1.7.0.js` (bundle export at line 2); iOS consumes the shared batch envelope (`mobile/ios-prototype/Sources/Engine/KineticChoreographyRuntime.swift:231-260`), and Android builds batch requests for that same runtime (`mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/engine/KineticChoreographyRuntime.kt:104-133`). Android explicitly reports `text.behindSubject.clymatte=false` and `text.wordTimingsCanonical=false` (`mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/engine/KineticChoreographyRuntime.kt:27-37`). Mobile Whisper supplies segment boundaries, not canonical word timings. Parity tolerance remains **TBD** pending same-frame comparisons on declared devices. `.clymatte` decode/render support is not established in this audit and is a required mobile v2 capability; the user-visible state remains explicitly unavailable until verified.

### B8. Performance and telemetry

No performance numbers are asserted. Existing retained-path dispatch telemetry reports visible beat counts and raster/cache counts (`src/core/render/nativeRasterBridge.ts`, `kinetic.retained.dispatch` event; devlog source path and line 1492 were observed in session evidence). Add privacy-safe structured events: `kinetic.director.run` (version, input segment count, proposal count, accepted count, budget bucket, score bucket histogram, reason-code counts, duration); `caption.kinetic.apply` (segment count, source, preset/pack/version); `caption.kinetic.resolve` (beat count, resolve duration, remapped/orphaned override counts); `caption.kinetic.capability` (renderer/capability result). Do not log transcript text, raw audio, local paths, user IDs or exact words.

Add perf-driver cases for 1/10/100 kinetic segments, long transcripts, repeated seek/scrub, cold/warm raster cache, missing matte, text correction/re-solve, export at 1080p/4K and mixed plain/kinetic track. Set numeric budgets only after representative sustained fixture measurements on declared hardware; record frame pacing, interaction latency, memory and raster work. Telemetry must avoid treating remote and local clocks as aligned.

### B9. Security, privacy and licensing

Use bundled open-license fonts only (OFL-1.1/Apache-2.0 with recorded licenses). Presets and choreography are original designs. Runtime Director is deterministic local code; no transcript/audio uploads. Generator workflows do not upload or publish artifacts. Do not publish kinetic catalog items until the placeholder is live in the field and the API filters by `rendererVersion`. Keep private fixtures, footage, masks, transcripts and model weights outside git. Retain existing `.clymatte` format and `subjectMatteModels` OFF. Sanitize serialized numeric ranges and opaque payload sizes at the project boundary; unsupported fields remain opaque, not executed.

### B10. Phased build plan

1. **1a — Plain-caption write-through.** Make caption timeline bars write through to canonical `CaptionCue` data for split, trim, move, and text edit; preserve cue identity with explicit cue references, not a fuzzy start-time match. Plain captions only. This repairs the existing cue/clip drift before kinetic state exists.
   - **Exit:** each operation updates cue and derived bar bounds/text together; speech/typed ticks clip or shift with the cue; one undo restores both sides; no stale projection after save/reopen.
   - **User-flow tests:** split one cue at a snapped frame; trim both edges; move by drag and keyboard nudge; edit text; undo/redo each operation; verify a non-selected cue remains unchanged.
2. **1b — Kinetic groups and selected restyle.** Add track-owned groups and decisions, deterministic cue-to-projection mapping, beat IDs/remap in the shared engine, and restyle only the current selection. A selected contiguous run becomes one group; separate runs become separate groups. This fixes the picker applying to all caption clips.
   - **Exit:** selection scope is exact; one selected cue becomes one group; group edits/remaps pass RM-01–08; group plan/override/decision data survives save/reopen and mobile extras mapping fixtures; accepted selection is one undo transaction.
   - **User-flow tests:** selected-only restyle with unrelated captions present; noncontiguous selection; split/merge/retime/trim inside a group; break/join boundaries; override survival; save/reopen.
3. **1c — Retained render route and duration.** Route group projections through retained rendering, derive duration from beat ticks, and fix any duplicate caption layer in the new caption path.
   - **Exit:** one visible layer; projection never becomes text/timing truth; preview/export agree at sampled frames; durations match beat span and remain cue-bounded; unsupported export offers explicit user-confirmed plain projection.
   - **User-flow tests:** apply continuous preset from Captions; inspect at 0.2 s, 0.5 s, 31 s, and 35 s; export and compare same frames; decline/confirm plain fallback.
4. **2 — Director v0.** Add deterministic candidate generation/scoring, proposal markers/reasons, accept/reject/lock/rerun, and one-transaction range acceptance. No runtime AI or audio dependency.
5. **3 — Tune on references.** Blocked until the user supplies private videos and labels; report proposal count versus budget and evaluate absolute versus percentile floor.
6. **4 — Mobile v2 parity.** Ship kinetic creation and playback for continuous and hero presets using the existing shared `evaluatePlanAt` runtime; add baked `.clymatte` read/render and validity checks; preserve group/plan payloads in per-clip extras and the LocalSend manifest; certify supported device parity. Do not generate mattes. Director remains desktop-only.

### B11. Risks, unknowns and open decisions

**Remaining UNKNOWN register (source audit, no product builds):**

| Unknown | What blocks closure | Who can unblock |
|---|---|---|
| A7 double-layer/no-animation/full-span reproduction and exact render-layer source | Latest diagnostic session has no `build.identity`, clip-creation source, or per-time layer-source snapshot; old session is not the reported repro | User supplies exact repro project/binary log with `build.identity`, clip-creation source, and layer-source snapshot at requested times |
| Submitted mobile 1.0 behavior | No submitted iOS/Android commit/tag/build identity in inspected mobile worktree; source is `feat/mobile-kinetic-m1` | Release owner supplies submitted commit/tag/build identities |
| Mobile rendering parity for kinetic plans; iOS/Android device coverage | Shared evaluator/runtime code exists; same-frame/device measurements were not run | Mobile engineering supplies supported device/build matrix and runs parity suite |
| Preview/export pixel tolerance | No same-frame comparison has established a numeric tolerance | Preview/render owners measure representative output pairs and set a platform-aware acceptance threshold |
| Mobile `.clymatte` behavior | Android declares capability false; iOS/source bake discovery and freshness integration were not proven for this feature | Mobile/native owner traces iOS matte loading and verifies signed/hash-bound baked artifacts on device |
| Desktop `.clymatte` source freshness in the status query | `clymatte_check_status` checks artifact path/file and optional model signature but this path does not compare the requested clip hash to file header | Matte owner validates status callers always provide verified clip hash/model signature or tightens the status contract |
| Whether desktop waveform peak/RMS cache can support per-speaker Director signal and its cost | Display cache API is present; no per-speaker analysis contract or measurement was requested/performed | Audio/performance owner defines stable API and later measures it |
| Full caption edit → raster cache invalidation path | Store epoch invalidation is traced, but text raster/worker cache behavior across unmatched projection edits was not executed | Preview/render owner traces cache keys and adds behavior tests during implementation |
| Actual timeline interactions for caption split/move/trim/select on current app | Source shows independent cue and clip state and no matched updates for some actions; this doc-only pass did not run UI | Timeline owner runs targeted UI cases against supplied repro/project |
| Submitted builds older than the verified tag range | Source confirms the loss on the `v1.7.2`–`v1.9.5` tags; older release tags were not checked | Release owner decides whether to extend the tag audit |


- **A7 reproduction is missing:** current latest log lacks kinetic/build identity data. Recommendation: capture a fresh diagnostic session from the exact failing binary with build identity, clip creation source, frame-time layer-source snapshot and runtime presenter. Until then the double-layer root cause remains unverified.
- **Caption projection implementation:** current bridge creates text clips from cues. Recommendation: retain only a derived render projection with cue/group references; caption track remains canonical for text, timing and decisions. No slice 1 work starts as part of this revision.
- **Rename data loss (verified):** the scratch typed-model round-trip drops both `caption_tracks` and `transcripts`; every checked release tag from `v1.7.2` through `v1.9.5` contains the affected rename implementation. Propose a separate branch `fix/preserve-project-fields-on-rename` from `master`: add a serde-flattened `extra_fields: HashMap<String, serde_json::Value>` to Rust `Project` and a rename regression fixture asserting `caption_tracks`, `transcripts`, and an arbitrary nested key survive. Do not apply the fix in this spec worktree.
- **Mobile release identity:** source audit is from `feat/mobile-kinetic-m1`; no named mobile 1.0 ref was available. Recommendation: identify submitted builds. No current desktop→mobile path exists, so unknown top-level-field loss is a future-direction gate, not a present handoff defect.
- **Director scorer:** all initial numeric constants are guesses. Recommendation: no public presets or claim of useful recommendations before user references and labels.
- **Energy envelope:** waveform peak/RMS cache exists, but per-speaker Director suitability and cost are unmeasured. Recommendation: keep relative loudness optional and renormalize observed feature weights only when a stable cached envelope is available.
- **Matte status hardening:** current status query has the source-hash limitation described in A5. Recommendation: low-priority follow-up to require and verify clip hash plus model signature at the status API; Director must not trust an unverified status result.
- **UI decisions:** dedicated Director lane, double-click plus beat list, accept-range as one undo transaction, and clip-range budget denominator are recommendations awaiting user confirmation; prior Rev 2 text incorrectly marked them user-confirmed.
- **Scorer calibration and language coverage:** all numerical values and English-only cue rules remain open pending private labeled references. Recommendation: keep v0 deterministic and local, hold public usefulness claims and tuning until B6 gates are evaluated.
- **Unsupported renderer/preset on export:** explain which caption groups/presets cannot render and why. Offer a user-confirmed “Export these segments as plain” option listing affected segments. Confirmation creates an export-only plain projection; it does not alter project groups, plans, or preset choices. Cancel returns to edit. Never silently flatten or fail without this choice.

## C. Acceptance flows

| ID | Preconditions | Steps | Expected result | Automation | User run needed? |
|---|---|---|---|---|---|
| AC-01 | 60 s clip, word-timed transcript | Generate/use transcript; apply continuous kinetic to one cue | Only selected cue changes; duration is beat-derived and bounded to cue; rest remains plain | UI + unit | No |
| AC-02 | Plain caption cue on a selected clip range | From Captions, apply a continuous preset to one cue/group; inspect at 0.2 s, 0.5 s, 31 s, 35 s | Exactly one expected caption layer at each time; correct text and animation phase; duration follows beat span and not project span | UI + preview contract | No; use the new-path fixture |
| AC-03 | New caption-path fixture; legacy Intro Pop repro only if cheap | Apply from Captions and classify every layer source; optionally inspect Template-tab `+` only if the existing repro is immediately available | New path creates one caption group/projection and one visible layer; any optional legacy-path result is separately labeled and does not gate new-path acceptance | UI + manual diagnostic | No for caption path; optional legacy trace |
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

**Legacy A7 remains open:** the screenshots’ producing binary and original Template-tab path are not identified. The new caption path is validated independently by AC-02/AC-03; inspect the legacy Intro Pop route only if the exact project/binary is cheap to obtain. A7 no longer blocks the new caption-path slices.

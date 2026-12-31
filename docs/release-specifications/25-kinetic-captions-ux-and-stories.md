# 25 — Kinetic Captions UX and User Stories

> **Revision:** 1.0 DRAFT
> **Scope:** Product experience and frontend interaction specification for desktop, iOS, and Android. No product implementation or builds are included.
> **Architecture/scorer contract:** [24 — Kinetic Captions + Kinetic Director](24-kinetic-captions-and-director.md), Rev 2.2. This document makes the interaction flow concrete and does not reopen its candidate/scorer/beat-ID/slice decisions.

## 1. Product direction

Make the first useful kinetic caption fast: choose the media range, get readable captions, preview one sensible style, and keep moving. Editing an individual hook should take one selection and one style choice. Director review belongs on desktop; mobile creates, edits, and previews captions and hero presets, and reads/renders a valid baked `.clymatte` when the selected preset requires it. Mobile does not generate mattes or run Director.

A caption track is canonical. A kinetic group is an ordered contiguous cue run solved together; a Director proposal is exactly one group. Caption-role timeline clips are derived projections of caption cues, not a second text/timing store. On mobile, the equivalent group and plan payload travels in the versioned `clypraKineticCaption` extras envelope on member caption clips; the handoff manifest carries that envelope so desktop reconstructs editable groups and plans.

### People and jobs

- **Phone-first creator:** makes a 9:16, 15–60 second social clip, often away from a desk. Wants a clean first result, a strong hook, and no surprise cloud dependency.
- **Desktop YouTuber:** edits an 8–15 minute video and wants a quick readable baseline, selective emphasis, and reviewable Director suggestions.
- **First timer:** has not used caption timing or animation controls before. Needs visible defaults, understandable labels, and a safe undo path.

### Quality bars

- Caption creation, editing, preview, and export work offline after the selected speech model has been downloaded. Model download itself needs a connection. Style application and rendering do not require an account or a remote catalog response.
- First useful result is reachable in at most three deliberate actions after the project and media are open. Transcription latency is shown as progress, not counted as a gesture failure.
- Keyboard access on desktop; VoiceOver and TalkBack names, focus order, and actions on mobile; reduced-motion mode changes animation safely and visibly.
- All application-owned copy uses semantic i18n keys and is translated for supported locales. Layout supports long strings, long words, and RTL reading order.
- Safe-area guides are an explicit, toggleable overlay. Insets and preset-specific safe-area geometry are **UNMEASURED**; do not present illustrative bounds as certified export-safe limits.
- Responsive latency, frame pacing, and device parity are **to be measured** on the declared matrix before setting numeric promises.

## 2. Source audit and current-to-proposed boundary

This audit describes checked-out source behavior, not an executed UI test. Existing controls and limitations are identified separately from the proposed v2 flow.

### Desktop

- The editor exposes a Captions tab and panel (`src/components/editor/sidebar/Sidebar.tsx:78-80,235-236`). Caption generation currently requires a downloaded model, selected media, and selected template; the UI exposes download state, generation progress, and cancel (`src/components/editor/sidebar/tabs/captions/CaptionGeneratePanel.tsx:68-75,92-113,173-207`). The v2 path should make “Auto” and its default style one compact action after model readiness.
- The legacy Kinetic Captions picker calls `handleApplyKinetic` from each pack button (`src/components/editor/sidebar/tabs/captions/CaptionStylePicker.tsx:157-195`). Its handler finds every caption-role text clip, then writes font and word-timing settings to each (`:35-60`); it is not selected-cue restyle and does not itself store a group plan. The recommended v2 interaction applies to the selected kinetic group, with a separately labeled “Apply to track” action.
- Cue list click seeks and selects a cue; text edits and deletion are inline/list actions (`src/components/editor/sidebar/tabs/captions/CaptionCueList.tsx:56-90`). Desktop timeline clip selection, move, and trim are currently clip operations (`src/components/editor/timeline/Clip.tsx:298-359,989-1048`). The new caption group controls must preserve the canonical track and use command-backed undo.
- Word timing and motion options exist in text details (`src/components/editor/properties/text/sections/TextWordTimingSection.tsx:77-105,137-195`); apply-to-all exists in text styling (`src/components/editor/properties/text/sections/TextStyleSection.tsx:248-293`). New details labels must call Director score controls **Director strength** and preset controls **Motion amount**.

### iOS and Android

- iOS editor routes `.captions` to `CaptionsSheetView` (`mobile/ios-prototype/Sources/Editor/EditorView.swift:287-300`); the Home/Edit Studio Captions card opens the same sheet (`mobile/ios-prototype/Sources/Home/EditStudioHomeView.swift:200-214`). Android routes the home card and editor toolbar to `CaptionsSheet` (`mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/ui/home/EditStudioHomeScreen.kt:590`; `.../ui/editor/EditorScreen.kt:277`; `.../ui/editor/EditorBottomToolbar.kt:324-327,525`).
- Both studios have Styles, Import, and Cues areas. iOS shows an always-visible live preview (`mobile/ios-prototype/Sources/Editor/Sheets/CaptionsStudioSheetView.swift:114-143`), creates a typed cue at the playhead (`:308-325,345-349`), and provides cue seek/select, split, merge, and delete (`:869-910`). Android lists caption clips and tracks style/selection state (`mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/ui/editor/sheets/CaptionsStudioSheet.kt:77-109`); its import tab has local transcription progress/cancel and error handling (`:640-690`).
- iOS preview has a caption transform gizmo with select, edit, delete, duplicate, and commit-transform callbacks (`mobile/ios-prototype/Sources/Editor/PreviewCanvasView.swift:437-455`), and passes active-word index to caption rendering (`:958-965`). The timeline supports tap, drag, trim, and pinch zoom; tap selects one clip and drag selects it while moving (`mobile/ios-prototype/Sources/Editor/TimelineAreaView.swift:341-372,493-505`). Android likewise has single-clip timeline selection; no multi-select gesture is specified by current source.
- Mobile transcription returns segment boundaries, not canonical word timings. The proposed kinetic path divides a segment into explicit synthetic word ticks and marks their source as typed/estimated; it must not label them as recognized word alignment. iOS/Android use the existing shared `evaluatePlanAt` runtime through platform wrappers (see doc 24 B7 for exact source references).
- Current Android runtime advertises `text.behindSubject.clymatte=false` and `text.wordTimingsCanonical=false` (`mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/engine/KineticChoreographyRuntime.kt:27-37`). That is a current gap to close for the requested mobile v2 hero/matte capability, not a proposed user-visible fallback. A hero preset requiring a matte must display an unavailable state when this clip has no valid baked matte. It must never silently change to front-plane behavior.
- LocalSend currently moves mobile media plus a basic manifest to desktop, not live sync. iOS serializes project and basic clip fields (`mobile/ios-prototype/Sources/Engine/LocalSendClient.swift:388-449`); Android does likewise (`mobile/android-prototype/app/src/main/java/com/clypra/mobile/prototype/engine/LocalSendClient.kt:355-406`). S12 extends the manifest to include the groups/plans envelope and schema version.

## 3. Stories and acceptance behavior

Each story is a user-visible commitment. The interface should expose a single primary action and keep advanced choices nearby but quiet.

### S1 — First useful result, at most three actions

**Given** a project with a selected clip range and a ready local model, **when** a creator opens Captions, chooses Auto, and accepts the suggested readable default, **then** a transcript-backed caption group appears with preview and a visible progress/result state. A transcript failure leaves existing captions untouched and offers Retry or manual entry. With no model, the primary state says what download is needed and provides Download; it does not imply offline transcription is available before download.

### S2 — Continuous-safe default, hero for an explicit selection

**Given** an unselected caption range, **when** a preset is applied, **then** it uses a continuous-safe preset over the whole selected clip range. **When** a creator selects a cue/group as a hook, **then** hero presets become available for that selection only. A preset requiring behind-subject matte is selectable only when this clip has a valid baked matte; otherwise show “Behind subject unavailable for this clip” with “Choose another style” and “Cancel.” Never substitute a different renderer silently.

### S3 — Restyle only the selected hook

**Given** multiple caption groups, **when** a creator selects one group and chooses a hero preset, **then** only that group changes; neighboring groups and their timing remain unchanged. Desktop supports click and range selection; mobile uses tap to select and a clear “Apply to selected group” action. Mobile hero is in scope; baked matte read/render is required when the chosen hero needs it.

### S4 — Review Director on desktop

**Given** a transcript and chosen range, **when** Director proposes groups, **then** a dedicated Director lane places one marker per proposal and its review card gives a plain-language reason, score/rank, and estimated budget use. Accept one, accept selected range as one undo transaction, reject, and lock are explicit. Rerun preserves accepted/locked edits and overrides; rejected proposals do not return unless the user clears their rejection. Mobile shows no Director action; imported decision metadata is preserved opaquely.

### S5 — Edit text and keep the visual work

**Given** a styled group, **when** the creator corrects text, **then** timing and style overrides are retained where cue identity survives; affected beats are remapped according to doc 24. If an override cannot be mapped, show a concise “Some beat adjustments need review” notice and offer Undo/Review. Do not reset the group silently.

### S6 — Emphasize one word

**Given** a cue with stored word ticks, **when** the creator chooses a word in the beat list or double-clicks/taps the rendered word, **then** the word emphasis toggle edits one beat override with one undo step. With estimated synthetic ticks, the UI labels timing “Estimated” and lets the user adjust beat boundaries. A word that wraps visually still maps to one indexed word, not two accidental toggles.

### S7 — Direct placement and advanced controls

**Given** a selected caption group, **when** the creator drags its preview gizmo, **then** the group placement updates and is undoable. A Safe Area toggle draws an overlay clearly marked “Guide only — bounds unmeasured.” Advanced per-beat controls remain collapsed until opened. Reset restores the selected group’s placement/overrides in one undo step.

### S8 — Remember brand choices

**Given** a chosen font, accent color, and motion amount, **when** the creator marks them as defaults, **then** future caption groups use those choices on that platform and the project stores the style values needed for portability. Font availability and fallback are shown before export; no remote font is fetched during editing.

### S9 — Type a hook at the playhead

**Given** the playhead is over a clip with an available beat list, **when** the creator chooses Add typed caption, enters text, and commits, **then** one group is created at the playhead using explicit synthetic word ticks and beat-derived duration clamped to the available clip range. If there are no beats, use the documented neutral default duration and label it as estimated; do not create zero-length timing.

### S10 — Undo, plain, reset

**Given** a caption operation, **when** the creator presses Undo or chooses Plain/Reset, **then** exactly the most recent logical edit is reverted, or a one-step plain/reset transaction is applied. Reset that removes custom placement or beat overrides requires a short confirm prompt. Undo/redo labels mention the affected group where space permits.

### S11 — Preview/export parity and explicit fallback

**Given** an unsupported renderer or preset at export, **when** export is requested, **then** explain which segments cannot render and offer “Export these segments as plain” as an explicit user-confirmed option. Cancel returns to editing. No silent conversion or silent preset substitution. A supported preset exports from the same stored plan sampled at output frame times.

### S12 — Mobile to desktop editable handoff

**Given** a mobile project with caption groups and plans, **when** the creator sends it to desktop through LocalSend, **then** media plus a versioned manifest carry caption cue IDs/ticks, group membership/order, timing source, preset/renderer versions, resolved plans, overrides, and opaque decisions. Desktop reconstructs editable groups and reports unsupported renderer/matte states without dropping fields. Handoff failure leaves the mobile project unchanged and offers Retry.

## 4. Platform flows

| Story | Desktop flow | iOS/Android flow |
|---|---|---|
| S1 | 1) Captions tab. 2) Select range/clip. 3) Auto; preview result. Existing transcript skips model work. | 1) Captions toolbar/card. 2) Import. 3) Auto-transcribe (or type); Styles preview stays visible across tabs. |
| S2/S3 | 1) Select one group in lane/list. 2) Choose style; default is continuous. Hero is explicit; check matte availability first. | 1) Open Captions. 2) Tap cue in Cues. 3) Tap style in Styles. 4) Apply to selected. Matte-required styles show per-clip availability. |
| S4 | Director lane → select marker → inspect reason → Accept / Reject / Lock; range acceptance is one undo. Rerun is a secondary action with preservation summary. | Director is unavailable with explanation “Review Director suggestions on desktop.” No mobile proposal generation. |
| S5/S6 | Edit text in cue list; click word in beat list or double-click preview word. | Tap cue then edit text; choose word in beat list or double-tap preview word. Double-tap does not conflict with a single tap that selects/moves. |
| S7/S8 | Drag canvas gizmo; Safe Area toggle; expand Advanced for per-beat. Brand defaults live in a compact Defaults section. | Drag the caption gizmo; Safe Area toggle; Advanced controls in a collapsed drawer. Brand defaults in a short “Use for new captions” section. |
| S9/S10 | Add typed caption at playhead → enter text → commit. Undo, Plain, Reset are adjacent to selected-group controls. | Add at playhead from caption sheet; enter text → Add. Undo in editor toolbar; Plain/Reset in selected style menu. |
| S11 | Export → blocked segment summary → confirm plain for named segments or cancel. | Export → same explicit list/confirmation. If local renderer is unavailable, no silent fallback. |
| S12 | Receive LocalSend package → validate manifest and media → show imported editable groups plus any unsupported markers. | Share → LocalSend → choose desktop → send. Progress and Retry; confirmation says captions/plans are included. |

## 5. Screen inventory and state matrix

| Surface | Default / ready | Empty | Loading | Error / offline | Unsupported / long content |
|---|---|---|---|---|---|
| Desktop Captions panel | Transcript summary, Auto, one readable default, cue list | No transcript/cues: “Add captions” with Type and Import; no blank style grid as the primary view | Model/transcribe progress, Cancel, existing captions remain visible | Offline without model: explain download requirement; failure: Retry/manual entry | Long transcript virtualized; 9:16, 16:9, and 1:1 retain the same cue times; search/range selection stay available |
| Mobile Captions Studio | Live preview, one primary next action, Styles/Import/Cues tabs | No transcript/cues: Import or type entry; sample preview is clearly not a real cue | Model download/transcribe progress and cancel; retain current edits | Offline with no model: disclose requirement and keep manual typing available; failed/cancelled work leaves edits intact | Long cue list scrolls with sticky current selection; 9:16, 16:9, and 1:1 keep cue timing; long words wrap without changing beat identity |
| Timeline and preview | Caption lane is legible and selectable; group boundary indicated | No caption lane items; add action at playhead | No blocking timeline freeze during model work | Missing media keeps caption state visible | Long video zoom/scroll does not change cue times; labels may truncate but accessibility name stays complete |
| Details | Selected group: preset, Director strength (desktop only), motion amount, placement | “Select a caption group” | Preset preview loading only, controls remain cancellable | Explain unavailable renderer/matte | Advanced controls collapsed; long labels wrap; RTL controls mirrored logically |
| Director lane (desktop) | One proposal marker per group, rank and budget preview | “Run Director on a selected range” | Candidate progress, Cancel | Explain missing transcript/range; preserve prior accepted state | Dense markers cluster with count and accessible list; no overlap-only access |
| Export confirmation | Supported renderers listed | No captions: normal export | Existing export progress | Explain failure with Retry/Cancel | Unsupported segment list; explicit “Export these segments as plain” consent; no silent fallback; RTL layout keeps actions in logical order |
| LocalSend handoff | Manifest version and media count shown | Empty project has disabled send | Per-file progress and cancel | Retry without mutating project | Large media supports resumable transfer if existing transport permits; group payload remains in manifest |

### Selection, gestures, shortcuts, undo

- Desktop: click selects one cue/group; Shift-click selects a contiguous range; Ctrl/Cmd-click toggles a noncontiguous group only where the current timeline selection model supports it. Proposed kinetic group commands operate on contiguous ranges only. Arrow keys move cue focus; Shift+Arrow extends contiguous selection. Enter edits; Escape cancels; Delete removes after selection; Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z undo/redo.
- Mobile: tap selects a cue; drag the cue body moves it; trim handles resize it; pinch zooms the timeline. Multi-select uses an explicit “Select range” mode with start/end taps, not ambiguous long-press. Double-tap a preview word toggles emphasis; a beat list provides the accessible equivalent.
- One user-intended operation is one undo step: apply preset to group, one text edit plus remap, transform gesture, one beat toggle, accept selected Director range, Plain, Reset, or typed-group creation. Model download/transcription itself is not an undoable edit; imported cues are one undoable insertion.
- Reduced motion replaces spatial/scale motion with restrained opacity or static emphasis while preserving word identity and timing. The preview labels when reduced motion changes a preset.

## 6. Proposed copy deck (semantic i18n keys)

These are product copy proposals, not implementation strings. Add each semantic key to the canonical catalogs with parity across supported locales.

| Key | English source copy |
|---|---|
| `captions.kinetic.auto` | Auto captions |
| `captions.kinetic.defaultStyle` | Readable default |
| `captions.kinetic.applySelected` | Apply to selected group |
| `captions.kinetic.applyTrack` | Apply to track |
| `captions.kinetic.hero` | Hero |
| `captions.kinetic.directorStrength` | Director strength |
| `captions.kinetic.motionAmount` | Motion amount |
| `captions.kinetic.estimatedTiming` | Estimated timing |
| `captions.kinetic.adjustBeats` | Adjust word timing |
| `captions.kinetic.safeAreaGuide` | Safe Area guide |
| `captions.kinetic.safeAreaUnmeasured` | Guide only — bounds unmeasured |
| `captions.kinetic.matteUnavailable` | Behind subject unavailable for this clip |
| `captions.kinetic.chooseAnotherStyle` | Choose another style |
| `captions.kinetic.preserveEdits` | Rerun while keeping accepted edits |
| `captions.kinetic.reviewRemap` | Some beat adjustments need review |
| `captions.kinetic.plainFallbackTitle` | Some caption styles cannot be exported |
| `captions.kinetic.plainFallbackBody` | Export the listed segments as plain captions? |
| `captions.kinetic.plainFallbackConfirm` | Export these segments as plain |
| `captions.kinetic.directorDesktopOnly` | Review Director suggestions on desktop |
| `captions.kinetic.handoffIncluded` | Captions and editable plans are included |
| `captions.kinetic.handoffRetry` | Transfer failed. Retry sending the project. |

## 7. Frontend architecture implications

The UX should bind to one caption-track store and its group/decision records. Desktop and mobile panels are adapters over the same cue/group semantics; mobile per-clip extras and the LocalSend manifest are projections/transport envelopes, not alternate text sources. The caption-role text clip remains a derived timeline/render projection. Interactions dispatch one command/transaction per user operation. Both mobile clients call the existing shared `evaluatePlanAt` runtime through platform adapters; the capability matrix should name that runtime and list matte read/render as a required v2 extension. Keep Director candidate generation/review desktop-only. UI availability must be resolved from the selected clip’s renderer and baked-matte validity before style application or export.

## 8. Measurement and creator validation

### Privacy-safe product metrics

Record event type, app/platform version, schema/renderer version, preset category, coarse duration bucket, cue/group counts, action outcome, and latency bucket only. Do not record caption text, transcript/audio, media path/name, identity, device identifier, or free-form reason text. Proposed events: `caption.create.started/completed/cancelled/failed`, `caption.group.selected`, `caption.preset.applied`, `caption.beat.toggled`, `caption.remap.reviewed`, `director.proposal.reviewed`, `caption.export.fallback.confirmed/cancelled`, `caption.handoff.completed/failed`. Keep diagnostics local unless a separately approved telemetry policy allows otherwise.

### Moderated script for 3–5 creators

Use one prepared 9:16 30-second clip and one 10-minute desktop edit; do not collect personal footage. Ask each participant to: (1) create captions and identify the primary action; (2) restyle one selected hook and verify neighbors; (3) correct a word, emphasize another, and undo; (4) place a caption and find the safe-area guide; (5) on desktop, review/lock/accept one Director proposal then rerun; (6) try a matte-required hero with a valid matte and with no valid matte; (7) export with one unsupported renderer and decide plain/cancel; (8) send a mobile project to desktop and verify groups/plans remain editable. Record task completion, taps/clicks, backtracks, time by task, errors, accessibility barriers, and participant wording. Do not set a pass threshold until a baseline round is observed.

## 9. Open user decisions and recommendations

| Decision | Current direction | Recommendation |
|---|---|---|
| Director lane | Recommendation awaiting confirmation | Use one marker per proposal/group; keep the proposal list as an accessible companion. |
| Word emphasis entry | Recommendation awaiting confirmation | Use double-click/tap plus beat list; the list is the reliable touch/accessibility route. |
| Accept range undo | Recommendation awaiting confirmation | Make one accepted range one undo transaction. |
| Budget denominator | Recommendation awaiting confirmation | Use selected clip-range runtime, including gaps. |
| Hook selection gesture | Not settled | Desktop Shift-click contiguous range; mobile explicit Select range mode with two taps. |
| Safe-area geometry | UNMEASURED | Ship guide overlay as a visual guide only; measure device/ratio bounds before claiming export-safe margins. |
| Missing matte UI | Not settled | Disable matte-required hero with a per-clip explanation and Choose another style/Cancel; no fallback. |
| Handoff envelope versioning | Not settled | Add `captionPayloadVersion`, group IDs/order, cue ticks/source, plan, overrides, preset/renderer version, matte reference/freshness metadata, and opaque decision payload to each clip envelope and manifest; reject conflicts visibly. |
| Default scope after transcription | Not settled | Apply the readable continuous preset to the selected range; reserve hero for explicit selected groups. |
| Accessibility parity | Not measured | Verify VoiceOver/TalkBack focus/announcements, keyboard path, reduced motion, RTL, and long words in the 3–5 creator round plus accessibility review. |

## 10. Known source limits and blockers

- Mobile v2 matte read/render and hero parity are required but not present in the checked-out runtime; mobile engineering must add/verify baked matte discovery, freshness validation, and rendering before enabling matte-dependent hero presets. Until then, the UX state is unavailable and does not fall back.
- Current LocalSend manifests omit caption groups/plans (`LocalSendClient.swift` files cited above); mobile and desktop transfer owners must agree the versioned manifest envelope and conflict handling.
- Mobile release identity for submitted 1.0 apps remains unknown because the audited checkout did not expose a named submitted release ref; release engineering can unblock by providing the exact build/tag. This spec does not claim current 1.0 opaque-field survival.
- Safe-area limits and platform frame pacing are unmeasured. Design/product validation and declared-device measurements unblock any numeric guarantees.
- Matte validity policy and whether invalid/stale artifacts are repairable in the same UI are unresolved; the matte owner should specify the authoritative freshness contract, while UX keeps the action unavailable until it passes.

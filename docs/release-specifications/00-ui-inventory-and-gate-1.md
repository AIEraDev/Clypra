# Clypra Release Specifications — Phase 0 UI Inventory and Gate 1

Status: Proposed — Gate 1 approval required  
Date: 2026-12-23  
Branch inspected: `master`  
Commit inspected: `4a1d9830d3e78ae0e25fb24418f5bb045e771534`  
Scope: UI inventory and placement proposals only. No implementation is authorized by this document.

## Evidence legend

- **VERIFIED IN CODE** — supported by the cited repository path and line range.
- **RESEARCH REQUIRED** — professional-editor workflow or platform rule that must be sourced in the detailed feature specification. No unsourced product claim is treated as fact here.
- **ASSUMPTION** — a planning choice that needs owner approval or later validation.

## 1. Decision requested at Gate 1

Approve the existing-surface placements below and the phase order. Approval does not approve implementation. After approval, the next deliverable is one detailed specification per feature, followed by the Group D architecture decision record and the cross-cutting summary at Gate 2.

The plan deliberately extends existing surfaces. No new top-level sidebar tab, renderer, timeline entity, catalog, or global store is proposed at Gate 1.

## 2. Delivery phases

### Phase 0 — UI inventory and placement map — current phase

Purpose: establish where every feature belongs before writing behavior specifications.

Deliverable: this document.

Gate: owner approves or changes placements.

### Phase 1 — Text, motion, and focus

Sections:

1. Text behind subject — body-effects matte plus text-layer compositing.
2. Ten text animations — existing Text tab animation surface and shared animation catalog.
3. Mixed-style phrases and word timing — existing text inspector and caption/template systems.
4. Readable placement and backdrop treatment — existing text inspector plus preview overlays.

UI rule: text authoring remains in the Text tab and selected-text Properties inspector. The program preview remains the only canvas for the result.

### Phase 2 — Reframing, delivery, and analysis

Sections:

1. Auto-reframe — existing preview aspect selector, selected video inspector, and position keyframes.
2. Platform export presets and safe zones — existing Export dialog and preview safe overlay.
3. Transcript editing — existing Captions tab, transcript panel, and timeline command path.
4. Motion tracking — existing selected-target Tracking section, replacing the current placeholder behavior.
5. Proxy validation — existing settings/proxy registry and timeline status indicators.

UI rule: delivery choices live in Export; editing choices live beside the selected clip or transcript; analysis progress is shown where the action starts.

### Phase 3 — Colour and sound

Sections:

1. Colour grading — existing selected video Adjust tab.
2. LUTs — existing Adjust tab LUT section and LUT store.
3. Scopes — existing Video Scopes modal opened from preview controls.
4. Voice cleanup — existing selected audio/video Audio inspector section.
5. Shot matching — existing Adjust tab, alongside colour controls.

UI rule: colour controls do not move into Filters, and voice cleanup does not move into the Audio media-library tab.

### Phase 4 — Motion graphics architecture

Before feature specifications, produce an ADR and UX specification for shapes, parenting, motion paths, track mattes, text on path, and frame-by-frame drawing.

Sections:

1. Architecture alternatives and recommendation.
2. Timeline representation.
3. Inspector representation.
4. Canvas handles and interaction states.
5. Smallest vertical slice and migration/compatibility plan.

Gate: Group D architecture decision must be approved before implementation.

### Phase 5 — Cross-cutting review and Gate 2

Deliverables:

- UI-placement conflict table.
- New-concept and justification table.
- Dependency/order table.
- Dev-log measurement plan.
- Validation matrix.
- Owner decisions and recommendations.

Gate: detailed feature specifications and the Group D ADR are approved.

### Phase 6 — Implementation and release qualification

Implementation proceeds one vertical slice at a time, starting with the approved highest-priority slice. Each slice gets its own task boundary, regression test, preview/export parity check, and manual tester checklist. No catalog item is uploaded or published before generator validation and human approval.

## 3. Verified current UI inventory

### 3.1 Sidebar and content browser

**VERIFIED IN CODE:** `Sidebar.tsx` defines the current top-level tabs as Media, Audio, Text, Stickers, optional Clips, Effects, Filters, Transitions, and Captions (`src/components/editor/sidebar/Sidebar.tsx:29-82`). Tab content is routed in the same component (`src/components/editor/sidebar/Sidebar.tsx:203-235`).

**VERIFIED IN CODE:** the Text tab already has Effects, Templates, AI, and Yours sub-tabs and delegates catalog rendering to `TextEffectGrid` and `TemplateGrid` (`src/components/editor/sidebar/tabs/TextTab.tsx:23-25`, `src/components/editor/sidebar/tabs/TextTab.tsx:12-18`). Text preview/download/apply already has separate effect and template paths (`src/components/editor/sidebar/tabs/TextTab.tsx:46-117`, `src/components/editor/sidebar/tabs/TextTab.tsx:125-240`).

**Placement consequence:** text effects, text animations, captions, and text templates must be added as categories/subsections inside Text, not as new top-level tabs.

### 3.2 Properties inspector

**VERIFIED IN CODE:** the inspector resolves the selected clip from the UI selection and timeline stores and distinguishes text, video, image, audio, sticker, filter, video-effect, body-effect, and adjustment clips (`src/components/editor/properties/core/PropertiesPanel.tsx:43-150`).

**VERIFIED IN CODE:** the inspector has existing Text tabs for text, animation, tracking, TTS, and AI avatars, and video tabs for video, audio, speed, animation, and adjust (`src/components/editor/properties/types.ts:1-17`).

**VERIFIED IN CODE:** the body routes existing sections including Transform, MotionPresetSection, TextTrackingSection, Audio sections, Effects/Filters, Adjustments, Speed, and Chroma Key (`src/components/editor/properties/core/PropertyPanelBody.tsx:10-30`, `src/components/editor/properties/core/PropertyPanelBody.tsx:181-203`).

**VERIFIED IN CODE:** the video Adjust tab already exposes Basic, HSL, Curves, Color Wheel, and Mask sub-tabs, although some are currently locked (`src/components/editor/properties/video/tabs/VideoAdjustTab.tsx:18-18`, `src/components/editor/properties/video/tabs/VideoAdjustTab.tsx:66-117`). It already contains LUT and shot-match controls (`src/components/editor/properties/video/tabs/VideoAdjustTab.tsx:123-165`).

**VERIFIED IN CODE:** the Text Tracking section currently creates synthetic, evenly spaced position keyframes and includes object/face/direction controls (`src/components/editor/properties/text/sections/TextTrackingSection.tsx:18-52`, `src/components/editor/properties/text/sections/TextTrackingSection.tsx:87-160`). The detailed tracking specification must explicitly replace, constrain, or hide this behavior.

### 3.3 Preview monitor

**VERIFIED IN CODE:** `PreviewPanel` mounts either SourcePreview or ProgramPreview (`src/components/editor/preview/PreviewPanel.tsx:11-22`). `PreviewMonitorWorkspace` supports single and dual source/program layouts (`src/components/editor/preview/PreviewMonitorWorkspace.tsx:14-59`).

**VERIFIED IN CODE:** the program preview already contains aspect-ratio selection, zoom, compare wipe, and safe-zone overlay integration (`src/components/editor/preview/AspectSelector.tsx:43-128`, `src/components/editor/preview/NativeProgramPreviewStage.tsx:282-306`, `src/components/editor/preview/ConnectedProgramTransport.tsx:95-130`).

**VERIFIED IN CODE:** Video Scopes is an existing modal that evaluates the current scene and polls native or worker scope data (`src/components/editor/scopes/VideoScopesModal.tsx:21-164`).

**Placement consequence:** safe zones and reframe guides extend preview overlays; scopes extend the existing modal; no new permanent preview monitor is proposed.

### 3.4 Timeline and transport

**VERIFIED IN CODE:** `TimelineToolbar` owns undo/redo, edit tools, adjustment-layer creation, beat detection, markers, snap/ripple controls, and timeline zoom (`src/components/editor/timeline/TimelineToolbar.tsx:72-179`).

**VERIFIED IN CODE:** voiceover recording is already represented in the timeline and has a dedicated toolbar control (`src/components/editor/timeline/VoiceoverRecorderButton.tsx:48-77`; `src/components/editor/timeline/Timeline.tsx:1123-1129`).

**Placement consequence:** transcript cuts, proxy status, and generated keyframes should use existing timeline clips/tracks/markers and command history. They should not introduce a second editing timeline.

### 3.5 Export and settings

**VERIFIED IN CODE:** Export is opened from the top bar and implemented by `src/components/ui/modals/ExportDialog.tsx` (`src/components/editor/TopBar.tsx:37-39`, `src/components/editor/TopBar.tsx:303-414`). The dialog owns export preset, output path, progress, cancellation, errors, and export history (`src/components/ui/modals/ExportDialog.tsx:156-228`).

**VERIFIED IN CODE:** proxy editing settings already exist in `settingsStore` with enabled, resolution, and policy fields (`src/store/settingsStore.ts:40-42`, `src/store/settingsTypes.ts:56-58`).

**Placement consequence:** platform presets and export validation extend ExportDialog; proxy defaults remain in Settings, while per-project proxy state/status is shown on the asset/clip or timeline rather than duplicating global settings.

## 4. Gate 1 placement proposals

The table is a placement decision, not a detailed behavior specification. “Existing surface” means no new top-level UI is proposed. “New UI within existing surface” means a new section, modal state, overlay, or sub-tab may still be required.

| Feature | Existing system extended | Primary UI location | New UI required? | Purpose of that UI | Placement alternative rejected at Gate 1 |
|---|---|---|---|---|---|
| A1 Text behind subject | Body-effects segmentation and baked `.clymatte`; text-template/text-layer compositing | Selected text clip → Text/Animation or a compositing section; preview overlay shows matte quality | Small inspector section and preview status | Choose subject matte, enable behind-subject order, feather/quality/fallback | A new “Compositing” top-level tab would fragment text workflow |
| A2 Ten text animations | Text animation catalog, glyph animator, shared visual keyframes | Text tab → Text Effects/Animations category; selected text clip → Animation tab | Catalog category and existing animation controls only | Browse/apply presets, set duration/easing/stagger, inspect timing | A separate Cinematic tab would duplicate the Text tab |
| A3 Mixed-style phrases | Text runs and shared text rasterizer | Selected text clip → Text tab in Properties; rich-text run editor | Existing text editor needs run controls | Edit font, size, weight, italic, colour, baseline per run | Template-only controls would prevent manual text/caption reuse |
| A4 Word-timed text | Captions/transcript timing and shared glyph animator | Captions tab for transcript timing; selected text/caption clip → Animation | Existing caption timing controls plus word-state section | Coming/active/past states and key-word emphasis | A standalone transcript editor is not justified before caption workflow inventory |
| A5 Readable placement/backdrop | Text inspector, preview safe overlay, backdrop fields | Selected text clip → Text/Placement; preview shows safe margins and face avoidance | Existing placement section may need controls | Dim/blur backdrop, safe margins, face avoidance | Global preview settings would make per-text intent unclear |
| B1 Auto-reframe | Existing Rust reframe engine, position/scale keyframes, aspect selector | Preview aspect selector for target format; selected video clip → Transform/Reframe | Existing Transform section gains Analyze/Reframe state | Choose format, run analysis, edit focus keyframes, override bad tracking | Export-only reframe hides the result during editing |
| B2 Platform export presets/safe zones | ExportDialog, AspectSelector, SafeOverlay | ExportDialog preset picker; preview safe overlay toggle | Preset groups and overlay labels | Select platform target and keep text inside verified zones | A new delivery tab would duplicate ExportDialog |
| B3 Transcript editing | Captions tab, transcript timing, history commands, ripple edit | Captions tab transcript panel with “cut from transcript” action; timeline shows resulting cuts | Transcript editing mode and progress/error state | Delete words, ripple cut, undo, filler/silence actions | Text Properties is the wrong place for source transcript edits |
| B4 Motion tracking | Existing tracking section, position keyframes, native/worker analysis boundary | Selected text/sticker clip → Tracking tab; target box in program preview | Real target overlay, progress, loss/retry state | Place target, track forward/backward, accept/reject generated keyframes | Current synthetic tracker must not remain as a false success path |
| B5 Proxy validation | Proxy settings, proxy registry/cache, timeline status | Settings for defaults; Media/clip status and timeline indicator for active proxy | Status popover and recovery/error states | Show generating/ready/missing/corrupt/off/original state | Timeline toolbar toggle was already rejected by existing test intent |
| C1 Colour grading | Video Adjust tab and curve editor | Selected video/adjustment clip → Adjust → Basic/HSL/Curves/Color Wheel | Unlock/complete existing sections as needed | Tonal and colour correction without leaving clip context | Filters tab is for looks, not corrective grading |
| C2 LUTs | Existing LUTSection and `lutStore` | Adjust → Basic → LUT | Existing section extension only | Import, preview, intensity, persistence, remove | Media library would confuse assets with applied looks |
| C3 Scopes | Existing VideoScopesModal and worker/native scope paths | Preview toolbar → Video Scopes modal | Existing modal may gain dock/refresh/target controls | Waveform, vectorscope, histogram updates from evaluated frame | Permanent preview overlay would crowd the canvas |
| C4 Voice cleanup | Existing audio inspector/audio FX chain | Selected audio/video clip → Audio tab | Audio cleanup subsection | Denoise, de-ess, EQ with non-destructive controls | Audio media-library tab is for finding assets, not processing clips |
| C5 Shot matching | Existing shot-matching helpers and Adjust tab | Adjust → Basic near colour controls | Existing copy/match controls already present; refine only if needed | Copy a colour look to selected target clips | Separate “Match” top-level tool would duplicate Adjust |
| D1 Shapes | Existing template node schema, keyframes, compound/timeline semantics | Text/template inspector and template timeline representation | Architecture-dependent inspector/canvas handles | Add one reusable shape node without a new renderer branch | Separate shape clip is deferred until ADR proves template nodes cannot fit |
| D2 Parenting | Template nodes/compound hierarchy and keyframes | Selected node/template inspector | Parent selector or link affordance | Make one node follow another | Global timeline-only link UI would be hard to discover and serialize |
| D3 Motion paths | Existing position keyframes and curve editor | Preview canvas handles plus Transform/Animation inspector | Canvas path overlay | Edit a position path while preserving keyframes | A second curve editor is unnecessary |
| D4 Track mattes | Existing layer ordering and body matte model | Selected layer inspector plus timeline layer relationship | Matte-source selector and mode | Use another layer as alpha/luma matte | New matte track type is deferred pending ADR |
| D5 Text on path | Template node schema and path representation | Text inspector within template editing | Path reference and canvas path handles | Attach text layout to an existing path | Standalone text-on-path editor is premature |
| D6 Frame-by-frame | Existing draw tool and timeline | Draw tool and timeline frame strip | Onion-skin/frame strip state | Hand-draw frames with predictable timeline ownership | New animation workspace would duplicate the draw workflow |

## 5. Proposed specification file set after Gate 1

If Gate 1 is approved, create these documents under `docs/release-specifications/`. Each file will repeat the evidence legend and inspected commit, and will use the ten-section feature template from the supplied task.

1. `01-A1-text-behind-subject.md`
2. `02-A2-text-animations.md`
3. `03-A3-mixed-style-phrases.md`
4. `04-A4-word-timed-text.md`
5. `05-A5-readable-placement.md`
6. `06-B1-auto-reframe.md`
7. `07-B2-platform-export-and-safe-zones.md`
8. `08-B3-transcript-editing.md`
9. `09-B4-motion-tracking.md`
10. `10-B5-proxy-validation.md`
11. `11-C1-colour-grading.md`
12. `12-C2-luts.md`
13. `13-C3-scopes.md`
14. `14-C4-voice-cleanup.md`
15. `15-C5-shot-matching.md`
16. `16-D-motion-graphics-adr-and-ux.md`
17. `17-cross-cutting-summary.md`

The existing `docs/release-8-cinematic-text-plan.md` remains the Release 8 architecture baseline. These files refine it; they do not create a competing release plan.

## 6. Explicit Gate 1 non-decisions

The following are intentionally not decided until the detailed specifications:

- Which ten animation presets ship first.
- Whether text-behind-subject uses a text-clip control or a video-clip compositing control as the primary affordance; the proposal is text-clip-first because the user intent is attached to text.
- Exact platform export presets and safe-zone numbers.
- Whether auto-reframe analysis runs in Rust synchronously, as a cancellable job, or through an existing worker/native job boundary.
- Whether tracking should be repaired, hidden behind a capability flag, or replaced by a real tracker.
- The shape architecture recommendation in Group D.
- Any new persisted schema field or module.

## 7. Gate 1 approval request

Please approve one of these outcomes:

1. **Approve placements** — continue to Phase 1 detailed specifications.
2. **Approve with changes** — list feature IDs and the desired surface changes.
3. **Reject the proposed structure** — identify the workflows that should be regrouped before detailed specifications begin.

No implementation should start from this document alone.

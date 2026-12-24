# Phase 1 / A4 — Word-Timed Text

Status: Proposed — feature-spec approval required  
Date: 2026-12-23  
Branch: `master`  
Commit inspected: `4a1d9830d3e78ae0e25fb24418f5bb045e771534`

## Evidence legend

- **VERIFIED IN CODE:** current repository behavior, with file references.
- **RESEARCHED:** professional workflow reference, linked below.
- **ASSUMPTION:** product choice pending approval or measurement.

## 1. User goal and UI

Make text follow speech: upcoming words are subdued or blurred, the active word is emphasized, and previous words settle into a readable past state. The primary surface is the existing Captions tab for transcript timing, with a selected caption/text clip Animation section for visual state style.

Alternative: put timing controls only in the Text inspector. Rejected because transcript timing originates in Captions and must remain reusable for caption generation and text-based editing.

## 2. Professional workflow

**RESEARCHED:** Premiere's text-based editing uses transcript words aligned to timecodes and updates the sequence from transcript edits ([Adobe Text-Based Editing](https://helpx.adobe.com/premiere/desktop/edit-projects/edit-video-using-text-based-editing/overview-of-text-based-editing.html)). CapCut exposes caption text, timing, appearance, and animation from the caption/text workflow ([CapCut captions](https://www.capcut.com/help/how-to-recognise-subtitles)). The essential model is word timing plus a readable active state; automatic key-word selection is optional.

## 3. Interaction flow

1. Generate or import a transcript in Captions.
2. Select a caption/text style with coming, active, and past states.
3. Preview at the current playhead; show a timing confidence/coverage status when word timings are incomplete.
4. Allow manual correction of word boundaries in the existing transcript timing UI.
5. Provide a reduce-motion option that changes movement to a readable colour/weight state.
6. On missing transcript timing, fall back to line-level timing and state that fallback explicitly.
7. On offline projects, preserve timing and style snapshots; do not require a network catalog request to play an already-applied style.

## 4. Output and persistence

Persist word timing and style-state configuration on the caption/text artifact. Preview and export evaluate the same word states from the same timeline time. Older projects remain line-level/static. If transcript text changes, remap by stable word IDs where available; otherwise mark the affected style for review rather than guessing silently.

## 5. Existing architecture and new concepts

**VERIFIED IN CODE:** Captions has its own tab and transcription workflow (`src/components/editor/sidebar/Sidebar.tsx:78-80`; `src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts`), while the shared glyph animator already supports staggered word/line behavior. The text animation catalog has optional stagger metadata (`src/features/text-animations/animationCatalog.ts:25-33`).

New concept: a word-state timing field may be needed if existing caption timing lacks stable IDs and state styling. It must be reusable by captions, manual text, and AI-generated text; no caption-only renderer is permitted.

## 6. Needed / not needed

Needed: word boundaries, coming/active/past states, manual timing correction, key-word emphasis controls, reduce motion, line fallback, preview/export parity.

Not needed: full transcript-based editing in this slice, semantic AI key-word selection, speaker diarization, or automatic translation.

## 7. Performance and validation

Measure a 60-second clip with word-timed text at 30fps, three animated layers, frame drops, raster cache hit rate, timing error in frames, and export parity. Test missing timing, overlapping words, rapid scrubbing, pause/resume, project reopen, reduce motion, and fixed preview/export frames.

## 8. Risks

Risks are inaccurate word timings, stale asynchronous transcript updates, and excessive per-word raster work. The single `PlaybackClock` remains the time authority; no caption-specific clock is allowed.


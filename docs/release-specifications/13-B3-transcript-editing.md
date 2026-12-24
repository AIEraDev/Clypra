# Phase 2 / B3 — Transcript Editing

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `557395f2`

## 1. User goal and UI placement

Allow users to edit the timeline from the transcript inside the existing **Captions** tab (`CaptionToolbar.tsx`, `CaptionCueList.tsx`, `useCaptionsTab.ts`) by deleting words or filler words (`um`, `uh`, `er`, `ah`, `you know`) with full undo/redo.

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src/features/social-shorts/transcriptEditing.ts:36-62` implements `findFillerWordIndices` and `buildCutRangesFromDeletedWords`.
- `src/components/editor/sidebar/tabs/captions/useCaptionsTab.ts:958-979` stores canonical `Transcript` records in `useTranscriptStore`.
- `src/components/editor/sidebar/tabs/captions/CaptionToolbar.tsx:4` imports `findFillerWordIndices`.

## 3. Gaps & proposed end-to-end scope

1. Wire `buildCutRangesFromDeletedWords` to execute atomic, undoable timeline ripple-cut transactions via `useHistoryStore` (`beginTransaction` / `commitTransaction`).
2. Keep caption word timestamps, linked audio/video clips, and `EvaluatedScene` strictly synchronized after cuts.
3. Preserve preview/export parity — cuts removed from the transcript must never appear in export.
4. Localize all filler-removal and cut confirmation strings across all 9 locales.

## 4. Verification & measurements

- Unit/integration tests verifying word deletion and filler removal produce merged cut ranges and restore cleanly on Undo.
- Confirm AV sync and caption alignment remain intact after multi-range cuts.

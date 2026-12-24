# Phase 2 / B4 — Motion Tracking

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `557395f2`

## 1. User goal and UI placement

Track a face or object across a clip and lock a text/graphic layer onto it via real smoothed `Clip.visualKeyframes` (`x`, `y`). Controls remain in the existing selected-target **Tracking** section (`TextTrackingSection.tsx`).

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src-tauri/src/commands/ai.rs:24-124` already defines `TrackingTasks`, `TrackingResult`, and cancellation-token tracking commands in Rust.
- `src/features/social-shorts/motionTracking.ts:34` implements `buildMotionTrackKeyframes(clip, samples, options)` with exponential smoothing and offset support.
- `src/components/editor/properties/text/sections/TextTrackingSection.tsx:25-47` currently **does not call Rust** — it fabricates a static dummy sample array at `(baseCx, baseCy)` and marks tracking done synchronously.

## 3. Gaps & proposed end-to-end scope

1. Replace the static dummy loop in `TextTrackingSection.tsx` with the real Rust tracking IPC in `src-tauri/src/commands/ai.rs`.
2. Support forward/backward/both direction, real-time progress display, and in-place cancellation via `CancellationToken`.
3. Handle missing underlying video clip or tracking failure with an actionable localized error message (never silently apply static keyframes).
4. Commit the resulting smoothed trajectory through one undoable `UpdateClipCommand`.

## 4. Verification & measurements

- Unit tests covering smoothing, offset, cancellation cleanup, missing-video guard, and undo/redo.
- Rust test coverage for tracker cancellation and empty/invalid input handling.
- End-to-end verification that exported frames match live preview position.

# Phase 2 / B1 — Auto-Reframe

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `557395f2`

## 1. User goal and UI placement

Reframe a 16:9 clip to 9:16, 1:1, or 4:5 while following the primary speaker/subject, outputting standard `Clip.visualKeyframes` (`x`, `y`, `width`, `height`) so preview and export match. Controls remain in the preview aspect selector and the selected video inspector (`VideoCinematicZoomSection.tsx`).

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src/features/social-shorts/autoReframe.ts:51` implements `buildAutoReframeKeyframes(clip, options)` with cover-scaling, clamping, and manual `(manualOffsetX, manualOffsetY)` override.
- `src-tauri/src/commands/auto_reframe.rs:65` implements `compute_auto_reframe_trajectory` with Rust unit tests.
- `src/components/editor/properties/video/sections/VideoCinematicZoomSection.tsx:120` calls `buildAutoReframeKeyframes` without passing real subject/face detections, so it always falls back to static `{ time: 0, centerX: 0.5, centerY: 0.42 }`.

## 3. Gaps & proposed end-to-end scope

1. Connect the selected video clip's detection pass (via Rust `auto_reframe.rs`) to feed real `SubjectDetectionSample[]` into `buildAutoReframeKeyframes`.
2. Show inline progress and cancellation right inside `VideoCinematicZoomSection.tsx`.
3. Wrap the resulting `visualKeyframes` update in a single undoable `UpdateClipCommand`.
4. Ensure 100% 9-locale parity for any new status/error/cancel labels.

## 4. Verification & measurements

- Unit tests for cover-scale clamping, empty-detection fallback, manual pan override, and undo/redo restoration.
- Rust unit tests for `compute_auto_reframe_trajectory`.
- Verify preview and export produce identical reframed framing on a 16:9 → 9:16 clip.

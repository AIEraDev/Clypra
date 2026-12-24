# Release 8 Phase 2 — Reframing, Delivery, and Analysis Specification Index

Status: Proposed — Gate 2 review required before implementation  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `557395f2`

## Scope

Phase 2 covers the five reframing, delivery, and analysis capabilities defined in [00-ui-inventory-and-gate-1.md](00-ui-inventory-and-gate-1.md):

1. [B4 — Motion Tracking](14-B4-motion-tracking.md) *(highest correctness gap: `TextTrackingSection.tsx` currently writes static `(baseCx, baseCy)` samples instead of calling Rust's `ai.rs` tracker)*
2. [B1 — Auto-Reframe](11-B1-auto-reframe.md) *(existing TS + Rust trajectory engines; `VideoCinematicZoomSection.tsx` currently passes no face detections)*
3. [B2 — Platform Export Presets & Safe Zones](12-B2-platform-export-presets-and-safe-zones.md) *(unify `SOCIAL_PLATFORM_PRESETS` with `ExportDialog` `PRESET_CONFIGS` and `SafeOverlay`)*
4. [B3 — Transcript Editing](13-B3-transcript-editing.md) *(wire `buildCutRangesFromDeletedWords` to undoable timeline ripple cuts with preview/export parity)*
5. [B5 — Proxy Validation](15-B5-proxy-validation.md) *(validate on-disk proxy health, fallback to source on corruption, surface timeline status)*

## UI placement rule (from Gate 1)

- Delivery choices live in **Export** (`ExportDialog.tsx`).
- Editing choices live beside the selected clip or transcript.
- Analysis progress is shown where the action starts (no detached global popup).

## Recommended implementation order after approval

1. **B4 — Motion tracking** — replace the static dummy loop in `TextTrackingSection.tsx` with the real Rust tracker IPC + cancellation + undoable `UpdateClipCommand`.
2. **B1 — Auto-reframe** — wire Rust `compute_auto_reframe` / face-detection samples into `VideoCinematicZoomSection.tsx` with manual offset override and atomic undo.
3. **B2 — Platform export presets & safe zones** — expose `SOCIAL_PLATFORM_PRESETS` inside `ExportDialog.tsx` and render platform safe-zone insets in `SafeOverlay.tsx`.
4. **B3 — Transcript editing** — connect filler/word deletion to atomic undoable timeline cut commands.
5. **B5 — Proxy validation** — harden proxy integrity check, missing/corrupt fallback, and timeline status badge.

## Gate 2 approval checklist

- [ ] B4 Rust tracker IPC + target box selection + cancellation approved.
- [ ] B1 auto-reframe detection source and canvas aspect behavior approved.
- [ ] B2 unified `SOCIAL_PLATFORM_PRESETS` in Export + `SafeOverlay` approved.
- [ ] B3 word/filler ripple-cut command semantics approved.
- [ ] B5 proxy validation & fallback policy approved.
- [ ] Implementation order approved (or adjusted).

No code changes are authorized until reviewed and approved.

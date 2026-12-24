# Phase 1 / A5 — Readable Placement and Backdrop

Status: Proposed — feature-spec approval required  
Date: 2026-12-23  
Branch: `master`  
Commit inspected: `4a1d9830d3e78ae0e25fb24418f5bb045e771534`

## Evidence legend

- **VERIFIED IN CODE:** current repository behavior, with file references.
- **RESEARCHED:** professional workflow reference, linked below.
- **ASSUMPTION:** product choice pending approval or measurement.

## 1. User goal and UI

Keep text readable without manually fighting the subject or background. The control belongs in the selected text clip's existing Text inspector under Placement/Backdrop; safe margins and face avoidance are visualized in Program Preview.

```text
Properties / Text
  Readable placement
    Safe margins: [on]
    Avoid subject face: [on / unavailable]
    Video dim: [0–100%]
    Video blur: [0–64px]
    Placement: [manual | suggested]
Program Preview: safe-zone and face/placement guides
```

Alternative: make readability a global project setting. Rejected because different text layers need different treatment and the user must see which layer owns the result.

## 2. Professional workflow

**RESEARCHED:** professional title workflows use safe placement, contrast/backplates, and subject-aware compositing; Premiere's Object Mask tutorial demonstrates keeping text legible while respecting a subject layer ([Adobe text behind subject](https://www.adobe.com/learn/premiere-pro/web/text-behind-subject-object-mask)). CapCut exposes text style, animation, and layout in the Text workflow ([CapCut editor overview](https://www.capcut.com/resource/how-to-use-capcut)). Exact safe-zone values remain a platform-delivery decision for Phase 2 and are not assumed here.

## 3. Interaction flow

1. Select text and open Readable placement.
2. Enable safe margins; the preview overlay is non-exporting.
3. Enable video dim/blur and adjust intensity; values update the evaluated scene without mutating the source media.
4. Use suggested placement only when a supported face/subject signal exists; otherwise keep the control unavailable with an explanation.
5. If a suggestion would overlap the safe zone or move the text outside its authored constraints, clamp and show the result.
6. On a timeline without video, backdrop controls are disabled; text remains fully editable.

## 4. Output and persistence

Persist backdrop and placement values on the existing text clip/template node. Safe guides remain preview-only. Preview, native fallback, thumbnail, and export consume the same dim/blur/placement evaluation. Older projects retain existing text position and no backdrop. Source changes do not erase user-authored placement; automatic suggestions must be explicitly reapplied.

## 5. Existing architecture and new concepts

**VERIFIED IN CODE:** evaluated text layers already carry optional backdrop `dim` and `blur` values and clamp them (`src/core/evaluation/evaluator.ts:649-655`); the preview already has SafeOverlay integration (`src/components/editor/preview/NativeProgramPreviewStage.tsx:282-306`); selected text has Transform and animation controls through the existing Properties panel.

New concept: none if placement remains manual plus existing backdrop fields. Automatic face-aware placement may require a reusable suggestion result from existing detection infrastructure; it must not become a renderer branch or a second clock.

## 6. Needed / not needed

Needed: dim, blur, safe overlay, manual placement, optional suggestion, clamps, undo, persistence, and preview/export parity.

Not needed: full smart layout for every object, social-platform safe-zone numbers, OCR, or automatic repositioning without user confirmation.

## 7. Performance and validation

Measure backdrop render cost, text raster cost, and frame pacing with three text layers and 0/16/32px blur. Test light/dark footage, no-video timeline, face unavailable, safe-zone conflict, scrubbing, pause, reopen, fallback preview, and fixed preview/export frames.

## 8. Risks

Blur can be expensive and may create preview/export differences if applied in different layers. Placement suggestions can be surprising, so they must be opt-in and undoable. All controls need localized semantic keys when implemented.


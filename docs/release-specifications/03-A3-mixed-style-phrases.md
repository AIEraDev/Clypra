# Phase 1 / A3 — Mixed-Style Phrases

Status: Proposed — feature-spec approval required  
Date: 2026-12-23  
Branch: `master`  
Commit inspected: `4a1d9830d3e78ae0e25fb24418f5bb045e771534`

## Evidence legend

- **VERIFIED IN CODE:** current repository behavior, with file references.
- **RESEARCHED:** professional workflow reference, linked below.
- **ASSUMPTION:** product choice pending approval or measurement.

## 1. User goal and UI

Style individual words in one phrase—for example a larger bold key word in a different colour—without splitting the phrase into separate timeline clips. The control belongs in the selected text clip's existing Text inspector, inside the text editing area, with a compact run list and on-canvas selection.

```text
Properties / Text
  Text editor
    [full phrase input]
    Runs: [word 1] [word 2] [word 3]
      Font / size / weight / italic / colour / baseline
  Animation
```

Alternative: require a separate clip per word. Rejected because it destroys phrase-level timing, complicates undo, and conflicts with the Release 8 requirement for shared text rendering.

## 2. Professional workflow

**RESEARCHED:** Premiere Essential Graphics supports editable text and typography in reusable motion graphics templates ([Adobe Essential Graphics](https://helpx.adobe.com/premiere-pro/how-to/essential-graphics-panel.html)). Resolve Text+ exposes typography, tracking, line spacing, and emphasis controls in one text tool ([DaVinci Resolve New Features Guide](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_19_New_Features_Guide.pdf)). The relevant mental model is one text object with styled runs, not many unrelated clips.

## 3. Interaction flow

1. Select a phrase in the text editor or preview.
2. Create a run from the selection; the selected text becomes an editable run row.
3. Change typography or colour; update preview immediately through the canonical scene.
4. Merge adjacent runs or clear styling to return to the clip base style.
5. If a font is unavailable, show fallback status and preserve the requested font name for relink.
6. Empty text and overflow use the existing fit/wrap policy; no unrelated node moves silently.

## 4. Output and persistence

Persist `textRuns` or the existing rich-text field on the text clip/template node with normalized ranges and style values. Preview, canvas fallback, native preview, thumbnail, and export consume the same run model. Older projects with no runs use the current single-style path. Source transcript changes must preserve runs by stable word/range identity where possible and mark ambiguous mappings for review.

## 5. Existing architecture and new concepts

**VERIFIED IN CODE:** text template types already model text nodes and style information (`src/features/text-templates/types.ts`); evaluated text layers already forward `textRuns` when present (`src/core/evaluation/evaluator.ts:687` and nearby text-layer construction). The shared text rasterizer and template renderer are the correct owners.

New concept: none if the existing `textRuns` contract is sufficient. If it lacks stable range identity or baseline alignment, add the smallest reusable field and a migration test; do not create a rich-text store.

## 6. Needed / not needed

Needed: range selection, run editing, baseline alignment, font/size/weight/italic/colour, wrapping, persistence, undo, and preview/export parity.

Not needed: 3D per-character layout, arbitrary vector paths, or a separate timeline layer for each word.

## 7. Performance and validation

Measure raster time for 1, 8, and 32 runs at 1080p/30fps and verify cache invalidation when any run changes. Test short/long phrases, mixed scripts, missing fonts, wrapping, undo/redo, project reopen, preview/export fixed frames, and canvas fallback.

## 8. Risks

Risks are font metrics, line wrapping, baseline alignment, and preserving style across glyph animation. The style model must be applied before animation so animation cannot erase stroke, shadow, background, or wrapping.


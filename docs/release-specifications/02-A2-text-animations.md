# Phase 1 / A2 — Ten Shared Text Animations

Status: Proposed — feature-spec approval required  
Date: 2026-12-23  
Branch: `master`  
Commit inspected: `4a1d9830d3e78ae0e25fb24418f5bb045e771534`

## Evidence legend

- **VERIFIED IN CODE:** current repository behavior, with file references.
- **RESEARCHED:** professional workflow reference, linked below.
- **ASSUMPTION:** product choice pending approval or measurement.

## 1. User goal and UI

Users want short, distinct motion presets for selected text without manually keyframing every entrance or exit. The primary surface is the existing Text tab's animation category; applied settings are edited in the selected text clip's existing Animation tab.

**VERIFIED IN CODE:** the catalog supports `in`, `out`, and `loop` phases and tracks such as opacity, transforms, tracking, and blur (`src/features/text-animations/animationCatalog.ts:7-33`). The compiler and glyph animator are shared (`src/core/animation/motionPresets.ts`, `src/core/animation/glyphAnimator.ts`).

## 2. Catalog rule

Static blur/styling belongs in Text Effects. Blur that changes over time belongs here as `Blur In` or `Blur Out`. A template may compose these animations, but no template-specific renderer branch is allowed.

**VERIFIED IN CODE:** non-stagger clip compilation now maps blur into the existing visual-keyframe contract; staggered presets use glyph rendering. The current skill contract requires blur/tracking/skew to use the glyph path when non-stagger clip compilation cannot represent them.

## 3. Ten initial presets

All values are proposed catalog data and must be validated by the animation generator before publication. Each preset has a unique signature and one focused regression test.

| ID / phase | Viewer behavior | Duration | Stagger | Properties | Unique proof |
|---|---|---:|---|---|---|
| `soft-fade-in` / in | Whole phrase eases from transparent to settled without movement | 0.3–0.8s | none | opacity | Midpoint opacity is between endpoints; no position delta |
| `rise-word-in` / in | Words rise gently and settle one after another | 0.4–0.9s | word, left-to-right | opacity, translateY | Word 2 starts after word 1 and final bounds equal authored bounds |
| `slide-left-in` / in | Phrase enters from left and decelerates into its authored position | 0.3–0.7s | none | opacity, translateX | First frame is offset left; final x equals base x |
| `blur-in` / in | Words begin soft and sharpen while appearing | 0.35–0.8s | word, left-to-right | opacity, blur, translateY | Blur decreases monotonically per word and export matches preview |
| `spring-pop-in` / in | Characters arrive with restrained scale overshoot | 0.35–0.8s | character | opacity, scale | Overshoot stays below 15%; no final-size drift |
| `soft-fade-out` / out | Phrase fades out in place | 0.2–0.6s | none | opacity | End-anchored opacity reaches zero without position change |
| `blur-out` / out | Words soften and disappear from left to right | 0.25–0.7s | word, left-to-right | opacity, blur | Exit begins at neutral state and blur increases toward the end |
| `drop-line-out` / out | Lines leave downward in sequence | 0.3–0.7s | line, top-to-bottom | opacity, translateY | Each line has a distinct start time and no cross-line reorder |
| `tracking-breathe` / loop | Letter spacing gently expands and contracts around neutral | 0.8–2.0s | none | tracking | Progress 0 and 1 match; loop has no seam |
| `float-word` / loop | Words drift a few pixels vertically with a quiet phase offset | 1.0–2.4s | word, alternating | translateY, opacity | Loop endpoints match and amplitude remains within bounds |

**ASSUMPTION:** “ten” means ten catalog entries, not ten UI buttons. In/out/loop can be grouped by phase in the existing catalog.

## 4. Interaction and states

1. User opens Text → Animations and filters by phase/category.
2. Selecting a card previews it on the current text sample; applying creates or updates the selected clip's motion configuration through history.
3. Duration and easing controls remain in the selected clip's Animation inspector. Defaults come from catalog data.
4. Loading shows catalog skeleton; offline uses cached validated entries; a missing preset cannot be applied.
5. Applying a new preset cancels stale preview requests and invalidates raster keys.
6. Reset restores the clip's prior motion configuration through undo, not direct store mutation.

## 5. Output and persistence

Preview, thumbnail, and export consume the same evaluated motion data. Persist preset ID, pinned revision/content hash, phase, duration, easing override, and stagger configuration on the clip's existing motion fields. Older projects with unknown presets keep stored keyframes or neutral motion; they must not fail to open.

## 6. Existing architecture

**VERIFIED IN CODE:** `TextTab` already separates effects/templates and downloads full definitions (`src/components/editor/sidebar/tabs/TextTab.tsx:23-117`). `compileClipMotionKeyframes` stores shared visual keyframes and `glyphAnimator` owns per-glyph animation. No new animation store or renderer is needed.

New concept: none for the ten entries. If a catalog entry requires an unsupported property or path, emit an extension report rather than add a one-off preset branch.

## 7. Needed / not needed

Needed: ten validated data entries, phase/category filtering, preview, duration/easing controls, pinned revision, parity tests, and accessible loading/error states.

Not needed: a new animation editor, custom per-preset code, 3D text, or publication from the app.

## 8. Performance budget

Measure 1080p/30fps playback with three animated text layers, cache hit rate, raster time, dropped frames, and preview/export frame cost. Add structured events for preset resolution, animation path (clip/glyph), render invalidation, and stale request drops.

## 9. Validation

Each preset is tested independently: add, scrub at 0%, 50%, 100%, play, export fixed frames, compare preview/export, reopen, change duration, undo/redo, and test a short and long string. Automated tests assert endpoint, phase, stagger order, property bounds, and parity.

## 10. Research and risks

**RESEARCHED:** Premiere's Essential Graphics workflow treats reusable motion graphics as editable templates with text controls ([Adobe Essential Graphics](https://helpx.adobe.com/premiere-pro/how-to/essential-graphics-panel.html)); CapCut presents text presets, effects, templates, and animation as one Text workflow ([CapCut editor overview](https://www.capcut.com/resource/how-to-use-capcut)). These support the proposed UI placement, not copied designs.

Risks: glyph/clip path divergence, blur cost, stale catalog revisions, and long-string stagger duration. The first implementation slice should be the shared compiler/catalog contract, followed by one preset and its parity test.


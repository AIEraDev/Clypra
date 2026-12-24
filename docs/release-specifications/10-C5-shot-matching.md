# Phase 3 / C5 — Shot Matching

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `16973fa3`

## 1. User goal and UI placement

Allow editors to copy a clip's colour look (basic adjustments, HSL, colour wheels, and active 3D LUT) and apply it to another clip with one click (and optional blend strength) inside **Properties → Adjust → Basic** (`VideoAdjustTab.tsx`), without touching clip geometry, timing, or audio.

## 2. Verified current architecture & bugs

**VERIFIED IN CODE:**
- `src/features/polish/shotMatching.ts:9-66` defines `ColorLookSnapshot`, `extractColorLook()`, and `buildShotMatchPatch(look, strength)`.
- `src/components/editor/properties/video/tabs/VideoAdjustTab.tsx:14, 123-147` wires `"Copy Colour Look"` and `"Match Shot"`.

**Verified defects in current code:**
1. **Drops active 3D LUT:** `extractColorLook()` reads `sourceClip.lut`, whereas `LUTSection.tsx:46-66` stores the active LUT on `clip.colorGrade.{lutId, hasLut, lutIntensity, lutSize}`. Matching a graded shot with a `.cube` LUT silently drops the LUT.
2. **Non-reactive module-level clipboard:** `let copiedColorLook: ColorLookSnapshot | null = null;` gives zero UI feedback, leaves **Match Shot** enabled when nothing is copied, and doesn't re-render when copied.
3. **Non-atomic undo:** `VideoAdjustTab.tsx:138-140` calls `handleUpdate(k, v)` in a loop, creating multiple separate undo entries instead of a single atomic update.
4. **Hardcoded UI strings:** `"Copy Colour Look"` and `"Match Shot"` violate Invariant 12.

## 3. Proposed scope

1. **Fix `extractColorLook()` / `buildShotMatchPatch()`** to preserve `colorGrade` LUT fields (`lutId`, `hasLut`, `lutIntensity`, `lutSize`, scaling `lutIntensity` by `strength` when present) alongside `adjustments`, `colorWheels`, `hsl`, and legacy `lut` compat.
2. **Reactive clipboard state:** Store the copied look in React/Zustand state (not a bare module variable) so **Match Shot** is properly disabled when empty and clearly indicates when a look is ready.
3. **Single atomic update:** Use `handleUpdateMultiple` (or a single `UpdateClipCommand` transaction) so Undo reverts the entire shot match in one step.
4. **Optional strength slider (`0–100%`):** Default `100%` so matching is exact, with adjustable blend down to `0%`.
5. **Localization (Invariant 12):** Add semantic `properties.adjust.shotMatch.*` keys across all 9 locales.

## 4. Non-goals

- Automatic AI frame-histogram matching in this slice (manual copy/apply look first).

## 5. Verification & measurements

- Unit tests in `shotMatching` / `VideoAdjustTab`:
  - Copying a clip with `colorGrade.lutId` preserves the LUT on target clip and scales `lutIntensity` by `strength`.
  - Geometry (`x, y, width, height, rotation`), timing (`startTime, duration`), and audio fields are untouched.
  - **Match Shot** is disabled when no look is copied.
  - Applying fires **1** atomic update (single undo step).
- Verify `npm run i18n:check` (all 9 locales) and `npx tsc --noEmit`.

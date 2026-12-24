# Phase 2 / B2 — Platform Export Presets & Safe Zones

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `557395f2`

## 1. User goal and UI placement

Let creators pick social delivery presets (TikTok, Instagram Reels, YouTube Shorts, Instagram Feed 4:5, Square Feed 1:1) inside **Export** (`ExportDialog.tsx`) and preview platform UI safe zones in `SafeOverlay.tsx` so captions and overlays are not covered by platform chrome.

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src/features/social-shorts/platformPresets.ts:33` defines `SOCIAL_PLATFORM_PRESETS` and `computePlatformSafeRect(preset)` with top/bottom/left/right safe-zone insets.
- `src/lib/export/exportPresets.ts` (`PRESET_CONFIGS`) powers `ExportDialog.tsx` without exposing `SOCIAL_PLATFORM_PRESETS`.
- `src/components/editor/viewport/SafeOverlay.tsx:25` uses `computeSafeMarginBounds(displayWidth, displayHeight)` from `readablePlacement.ts` without platform-specific overlays.

## 3. Gaps & proposed end-to-end scope

1. Surface `SOCIAL_PLATFORM_PRESETS` inside `ExportDialog.tsx` as delivery targets (setting width, height, frameRate, and duration warnings cleanly).
2. Add an optional platform safe-zone overlay mode to `SafeOverlay.tsx` powered by `computePlatformSafeRect`.
3. Reuse the same preset metadata for both preview overlay and export settings (single source of truth).
4. Localize preset descriptions and duration warnings across all 9 locales.

## 4. Verification & measurements

- Unit tests verifying `ExportDialog` maps each social preset to exact dimensions/fps and warns when timeline duration exceeds `maxDurationSeconds`.
- Verify `SafeOverlay` renders matching inset proportions at 16:9, 9:16, 4:5, and 1:1.
- Verify `npm run i18n:check` and `npx tsc --noEmit`.

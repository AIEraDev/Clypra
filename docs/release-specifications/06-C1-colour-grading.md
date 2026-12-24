# Phase 3 / C1 — Colour Grading

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `16973fa3`

## Evidence legend

- **VERIFIED IN CODE:** current repository behavior with file paths and lines.
- **ASSUMPTION:** product decision pending review.

## 1. User goal and UI placement

Provide fast, predictable colour grading on the selected video/image clip inside **Properties → Adjust** (`Basic`, `HSL`, and gated `Curves`, `Color Wheel`, `Mask` sub-tabs). Do **not** move colour grading into the Filters sidebar tab.

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src/components/editor/properties/video/tabs/VideoAdjustTab.tsx` exposes `basic`, `hsl`, `curves`, `color-wheel`, and `mask` sub-tabs.
- `curves`, `color-wheel`, and `mask` are currently locked with `disabled={isLocked}` and `common.comingSoon`.
- `src/components/editor/properties/video/sections/HSLSection.tsx` exposes `"all"` plus 8 color chips (`red`–`magenta`):
  - `"all"` writes `adjustments.{hue,saturation,brightness}` (processed by GPU).
  - Named channels persist `adjustments.hslChannels[channel].{hue,saturation,brightness}`, **wired end-to-end** through `nativeVideoPreview.ts` (degrees → radians, −100..100 → −1..1), `contracts.rs`, `native_preview/mod.rs`, `multi_track_composer.rs`, and the circular Gaussian hue-wheel shader pass (`sigma = 0.44 rad`) in `multi_track_blend.wgsl`.

## 3. Gaps & proposed scope

1. **Honest per-channel HSL UX:** While per-channel GPU shader support is not wired, clearly indicate that per-channel HSL is pending/unavailable **or** wire the shader pass before presenting those sliders as live edits.
2. **Keep locked tabs honest:** Keep `Curves`, `Color Wheel`, and `Mask` visibly locked (`common.comingSoon`) until each has a verified native GPU + export shader parity test.
3. **Preview/export parity:** Ensure `Basic` adjustments and global `HSL` produce identical output on native preview, canvas fallback, and FFmpeg/wgpu export.

## 4. Non-goals

- Implementing full Bezier RGB curves, 3-way colour wheels, or polygon power windows in the initial C1 slice.
- Moving grading controls into Filters.

## 5. Verification & measurements

- Verify native preview vs export frame delta for `Basic` sliders and global `HSL`.
- Confirm zero dead/misleading sliders that silently do nothing in preview.
- Measure frame pacing delta on 1080p 30 fps playback with active grading (must stay < 1 ms GPU overhead on Metal).
- Check `npm run i18n:check` (all 9 locales) and `npx tsc --noEmit`.

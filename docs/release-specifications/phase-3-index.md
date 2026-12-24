# Release 8 Phase 3 — Colour and Sound Specification Index

Status: Proposed — Gate 2 approval required before implementation  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `16973fa3`

## Scope

Phase 3 covers the five colour and sound capabilities defined in [00-ui-inventory-and-gate-1.md](00-ui-inventory-and-gate-1.md):

1. [C5 — Shot Matching](10-C5-shot-matching.md) *(recommended first — fixes real LUT loss bug + hardcoded UI + non-atomic undo)*
2. [C4 — Voice Cleanup](09-C4-voice-cleanup.md) *(existing presets & filter graph; needs active state, de-esser gap closure, and i18n)*
3. [C2 — LUTs & Colour Preset Packs](07-C2-luts.md) *(existing `.cube` pipeline + built-in Cinematic/Film/Moody/Editorial colour look packs, i18n, and error/missing-LUT fallback)*
4. [C3 — Scopes](08-C3-scopes.md) *(existing native + worker scopes; needs throttling verification, clipping readout, and i18n)*
5. [C1 — Colour Grading](06-C1-colour-grading.md) *(highest GPU shader scope: per-channel HSL parity and unlocking Curves / Color Wheel later)*

## UI placement rule (from Gate 1)

- Colour controls stay inside the selected video **Adjust** tab (do **not** move into Filters).
- Voice cleanup stays inside the selected audio/video **Audio** inspector section (do **not** move into the Audio media-library tab).
- Scopes stay inside the **Video Scopes** modal opened from preview controls.

## Recommended implementation order after approval

1. **C5 — Shot matching** — smallest self-contained vertical slice with a verified correctness bug (`extractColorLook()` misses `clip.colorGrade` where `LUTSection` stores active LUTs).
2. **C4 — Voice cleanup** — localizes `AudioFXSection`, wires active preset indication, and verifies preview/export parity for `buildVoiceCleanupFilterGraph()`.
3. **C2 — LUTs** — localizes import dialog/states and hardens missing-file recovery.
4. **C3 — Scopes** — verifies frame-throttled live updates and localizes scope controls.
5. **C1 — Colour grading** — keeps Basic + global HSL accurate today; gates per-channel HSL, Curves, and Color Wheel behind GPU parity tests.

## Gate 2 approval checklist

- [ ] C5 `colorGrade` copy/match behavior, strength control, and atomic undo are approved.
- [ ] C4 active-preset detection, de-esser scope, and `AudioFXSection` i18n are approved.
- [ ] C2 session-vs-project LUT persistence policy and missing-LUT fallback are approved.
- [ ] C3 scope update throttling and native/worker parity criteria are approved.
- [ ] C1 decision on keeping Curves/Color Wheel/Mask locked until GPU parity lands.
- [ ] Implementation order is approved (or updated).

No code changes, catalog uploads, or schema migrations are authorized until reviewed and approved.

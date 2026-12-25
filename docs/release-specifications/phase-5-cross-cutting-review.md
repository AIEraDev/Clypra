# Phase 5 — Cross-Cutting Review & Validation Matrix

Status: Completed — Empirical verification run on `master` (`a605d5a7`)  
Date: 2026-12-25  
Branch: `master`

## 1. Automated Verification Results (Run on `a605d5a7`)

| Gate | Command | Result |
|---|---|---|
| Architecture Invariants | `npm run verify:architecture` | **PASSED** (8/8 invariants; preview baseline **215 >= 166**; zero direct timeline mutators; Invariant 16 main-thread dispatch verified) |
| 9-Locale i18n Parity | `npm run i18n:check` | **PASSED** (1291 canonical keys, 100% parity & placeholder match across all 9 locales) |
| Documentation Links | `npm run docs:check` | **PASSED** (125 Markdown files validated) |
| Behavioral Contract: Text Edit Cycle | `textEditPreviewCycle.test.ts` | **26/26 PASSED** |
| Behavioral Contract: Composite Media | `compositeMediaBehavioralContract.test.ts` | **6/6 PASSED** |
| Behavioral Contract: Replay | `replayBehavioralContract.test.ts` | **40/40 PASSED** |
| Behavioral Contract: Preview Reset | `previewStateResetContract.test.ts` | **29/29 PASSED** |
| Behavioral Contract: Audio Sync | `audioPreviewSyncContract.test.ts` | **27/27 PASSED** |

Total across the 5 mandatory contract suites: **128/128 passed**.

## 2. Phase-by-Phase Status & UI-Placement Audit

| Phase | Items | Placement Rule | Status |
|---|---|---|---|
| **Phase 1 — Text, Motion & Focus** | A1–A5 | Text tab & selected-text Properties inspector | Committed & verified |
| **Phase 2 — Reframing, Delivery & Analysis** | B1 Auto-Reframe, B2 Platform Export & Safe Zones, B3 Transcript Editing (with linked ripple-cut), B4 Motion Tracking (Face + Object Rust trackers), B5 Proxy Validation | Export targets in `ExportDialog`; tracking in **Tracking** tab next to Text/Animation/Subject; auto-reframe in video inspector | Committed & verified (`f9dd8436`, `79ed853d`, `99f5c540`, `8e61828e`, `4bff15f3`, `4fb29cf2`, `0b612932`, `abf05dbb`) |
| **Phase 3 — Colour & Sound** | C1 Per-channel HSL, C2 LUTs & Colour Presets, C3 Scopes, C4 Voice Cleanup (export + live preview DSP), C5 Shot Matching | Colour stays in Adjust tab; voice cleanup stays in Audio inspector; scopes in Video Scopes modal | Committed & verified (`df31fe62`, `071bb536`, `a6d44d10`, `f1201bd0`, `b3d48101`, `01d16be1`, `a2154d1c`, `617f448e`, `754c82b5`, `557395f2`) |
| **Phase 4 — Motion Graphics** | ADR + D1 Shapes (full pipeline + inspector), D2 Parenting, D3 Motion Paths, D4 Track Mattes math, D5 Text on Path solver, D6 Drawing Cels | `ShapeInspectorSection` shown only for shape clips; zero clutter on existing tabs | Core & D1 pipeline committed (`f72b4323`, `1f780fe2`, `0e7bfa56`, `6682884d`, `35e4895b`, `3a5eeef3`, `72a7761a`, `3386fb4c`, `a605d5a7`) |
| **Runtime Stability Fixes** | Cold-start deferral (`3c55c2ed`), `NATIVE_COLOR_GRADE_KEYS` (`617f448e`), `CaptionGeneratePanel` disabled feedback (`f12c2ebe`) | Existing surfaces | Committed & verified |

## 3. Explicit Remaining Gaps (No Hidden Claims)

- **Phase 3 / C1:** `Curves`, `Color Wheel`, and `Mask` sub-tabs remain locked (`common.comingSoon`) pending GPU shader + export parity.
- **Phase 4 / D4:** `trackMatte` WGSL texture binding in `multi_track_blend.wgsl` is not yet wired.
- **Phase 4 / D2, D3, D5, D6:** Math/data/evaluator layers are verified; interactive canvas drag handles, inspector pickers, and an add-shape button in the sidebar/toolbar remain to be wired.
- **Platform verification:** Automated tests ran on macOS. Windows/Linux native runtime smoke checks remain required before release tagging.

## 4. Manual Tester Checklist (After Restarting `npm run tauri dev`)

- [ ] **Cold Open Preview:** Open a project with video + audio; confirm frame 0 paints cleanly with **no** `exceeded 3s` red toast or black screen.
- [ ] **C2 Colour Presets:** Click **Cinematic Warm**; confirm zero `outside the native contract` toast and smooth GPU grading.
- [ ] **C1 Per-Channel HSL:** Pick a named chip (e.g., Red/Blue) and drag Hue/Sat/Brightness; confirm preview responds live.
- [ ] **C4 Live Voice Cleanup:** Adjust Noise Suppression / De-Esser on a speech clip; confirm preview audio reflects the 80 Hz HPF / 6.5 kHz cut and export matches.
- [ ] **B4 Tracking Tab:** Select a text clip → **Tracking** tab → test **Object** mode (no download needed) and **Face** mode (with MediaPipe model); confirm Undo restores original keyframes.
- [ ] **B1 Auto-Reframe:** Select a 16:9 clip → click **9:16**; confirm smooth reframed keyframes (plus Pan Offset override & Cancel).
- [ ] **B2 Export Targets:** Open Export → select **TikTok (9:16)** or **YouTube Shorts (9:16)**; verify resolution/fps updates and duration warning appears if timeline exceeds limit.
- [ ] **B3 Filler Removal:** Click **Remove Filler Words** on a captioned clip; confirm both caption text/words AND linked media clip shrink in one Undo step.
- [ ] **Captions Generate Button (Windows):** With no style or model selected, confirm button is visibly dimmed with an explicit reason displayed directly underneath.

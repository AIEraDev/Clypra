# Clypra Mobile — Master Multi-Stage Build Plan (Android Kotlin/Compose + iOS SwiftUI)

> **Golden Rule**: Every stage is built in **lockstep on Android (`mobile/android-prototype/` → `android-app`) and iOS (`mobile/ios-prototype/` → `ios-app`)**, verified with real builds/screenshots before moving to the next stage, and committed cleanly on `feat/mobile-engine-sandbox` with **zero desktop edits**.

---

## Global Completion Rules (Apply to Every Stage)
1. **Both Platforms Compile**: Android (`./gradlew :app:assembleDebug`) **and** iOS (`bash mobile/scripts/build-ios-prototype.sh`) exit `0` with zero errors.
2. **Design Tokens Only**: Zero raw hex colors or arbitrary spacing/radii inside screen files — everything reads from `ThemeTokens.kt` / `ThemeTokens.swift` (synced to `design-tokens.json`).
3. **Accessibility Baseline**: Every icon-only button has `contentDescription` / `accessibilityLabel`, hit targets ≥48dp (Android) / ≥44pt (iOS), WCAG AA contrast verified.
4. **All Applicable States**: Every new screen/sheet supports `loading`, `empty`, `populated`, and `offline` / `error` (where network or permissions apply).
5. **Single Command History**: Every timeline/clip mutation routes through `executeCommand()` so Undo, Redo, and Visual History always stay exact.
6. **Clean Milestone Commit**: Commit at the end of every stage with a clear `feat(mobile): stage N - ...` message and report what was verified vs. not yet verified.

---

## Stage Overview

| Stage | Goal | Key Deliverables | Status |
|---|---|---|---|
| **Stage 1** | **Direct-Manipulation Preview & Overlay Transform** | Pinch/drag/rotate overlays on canvas, snap-to-center guides, Crop, Flip H/V, Opacity, Blend Mode sheet, Fit/Fill toggle | Next |
| **Stage 2** | **iOS + Android Prototype Parity & Timeline Polish** | Bring SwiftUI up to Kotlin/Compose parity: drag-to-move/stack, left & right trim handles + magnifier loupe, Duplicate/Stack, Keyframes, Voice-Over, Search, Debug Menu | Planned |
| **Stage 3** | **Remote Studio API Catalog Client & Offline Cache** | Unified catalog client (`revisionId` + `contentHash` pinning, LRU disk cache, offline built-in fallbacks) for all 9 desktop API catalogs | Planned |
| **Stage 4** | **Creative Sheets (Rich Text, Captions, Transitions, Color, Effects, Audio, Stickers)** | Font/color/stroke/bubble/animation text sheet, editable caption cue list, transition picker + diamonds, full Color/LUT/Effects + Hold-to-Compare, audio waveforms & fades, sticker library | Planned |
| **Stage 5** | **Adaptive Tablet/Foldable, Accessibility & Real-Device UX Validation** | 3-pane tablet layout, keyboard shortcuts (`Space`, `Cmd/Ctrl+Z`, `S`, `Delete`), Dynamic Type 200%, Reduce Motion, Frame-Time HUD captures (`p50`/`p95`/`p99`), 3–5 person user test | Planned |
| **Stage 6** | **Wire Real Rust `clypra-engine` & Native Media** | Replace dummy canvas with `SurfaceView` / `CAMetalLayer` + `clypra_engine_ffi`, real `PlaybackClock`, real Photo Picker / `PHPicker`, CameraX / `AVCaptureSession`, real microphone Voice-Over, SQLite/JSON persistence | Planned |
| **Stage 7** | **Real Export, Background Services & LocalSend v2 Handoff** | Hardware-backed export (MediaCodec / AVAssetWriter / FFmpeg), Android Foreground Service + iOS Live Activity, native Share Sheet, real LocalSend v2 LAN discovery + QR pairing to Clypra Desktop | Planned |

---

## Stage-by-Stage Guide & Exit Criteria

### Stage 1 — Direct-Manipulation Preview & Overlay Transform
- **What to build**:
  - Extended `Clip` fields: `offsetX`, `offsetY`, `rotationDeg`, `flipX`, `flipY`, `blendMode`, `cropLeft/Top/Right/Bottom`, `fitMode` (`fit` / `fill`).
  - Canvas gestures on selected overlay/text/sticker: **drag** to reposition (with snap-to-center guides + haptic), **two-finger pinch/rotate** to scale & rotate.
  - Compact `Transform / Blend` non-blocking sheet (`Fit/Fill`, `Flip H`, `Flip V`, `Opacity` slider, `Blend` chips, `Crop`, `Reset`).
- **Completion rule**:
  - You can select a stacked overlay on both Android and iOS, drag/pinch/rotate it on the preview, adjust Opacity/Flip/Blend, undo/redo every change, and both platforms build cleanly.

### Stage 2 — iOS + Android Prototype Parity & Timeline Polish
- **What to build**:
  - Add **left trim handle** + live `TRIM MM:SS.ff` magnifier on Android.
  - Bring **iOS SwiftUI** to full feature parity with Android: drag-to-move/stack + green magnetic snap guide, left & right trim handles + magnifier loupe, `Duplicate` / `Stack` / `Speed` / `Mute` / `Keyframe` buttons, Voice-Over recorder, Home search bar, Project Actions sheet (Duplicate/Delete confirm).
  - Add **Track Headers** (`Mute`, `Lock`, `Hide`) and **Gap actions** (`Close gap`).
- **Completion rule**:
  - All 10 task scripts in `06-phase7-validation.md` pass on **both** Android and iOS prototypes with identical tap counts and behavior.

### Stage 3 — Remote Studio API Catalog Client & Offline Cache
- **What to build**:
  - Shared `CatalogModels` + `CatalogRepository` interface (Kotlin & Swift) supporting all 9 desktop catalogs:
    1. Text Effects & Text Templates (`textEffectsApi.ts`)
    2. Caption Styles (`captionCatalogStore.ts`)
    3. Text & Media Animations (`animationCatalog.ts`, `mediaAnimationCatalog.ts`)
    4. Stickers (`stickersApi.ts`)
    5. Filters & LUTs (`filtersApi.ts`)
    6. Video Effects (`videoEffectsApi.ts`)
    7. Transitions (`transitionsApi.ts`)
    8. Audio Library (`audioLibraryApi.ts`)
    9. Stock Clips (`clipsApi.ts`)
  - Mock server layer simulating `loading` (shimmer), `success`, `offline` (fallback to cached/built-in), and `revisionId` + `contentHash` pinning.
- **Completion rule**:
  - Every catalog sheet displays shimmer loading, category filter chips, cached/offline fallback banners, and pins `revisionId` + `contentHash` on items added to a project.

### Stage 4 — Full Creative Sheets
- **What to build**:
  - **Text & Templates**: Font selector, color palette, stroke/shadow/background bubble, alignment, In/Out/Loop animations, template baking.
  - **Captions**: Editable timestamped cue list + style picker + word-highlight toggle + offline manual fallback.
  - **Transitions**: Diamond indicator between adjacent video clips; tapping opens Transition Picker (`Fade`, `Dissolve`, `Slide`, duration slider).
  - **Filters, Color & Effects**: Look presets, `Exposure`, `Contrast`, `Saturation`, `Temperature`, `Tint`, `Vignette`, effect intensity sliders, **press-and-hold preview = Original**.
  - **Audio**: Simulated waveform bars on audio clips, fade-in/fade-out handles, pitch/noise-reduction toggles, voice-over recording bar.
  - **Stickers**: Categorized sticker grid from Stage 3 catalog with tap-to-place at playhead.
- **Completion rule**:
  - Every desktop sidebar tab (`Media`, `Audio`, `Text`, `Captions`, `Stickers`, `Filters`, `Effects`, `Transitions`, `Overlay`) has a polished, working mobile sheet on both Android and iOS.

### Stage 5 — Adaptive Layouts, Accessibility & User Testing
- **What to build**:
  - Verify 3 breakpoints (`Phone 390dp`, `Foldable/Medium 680dp`, `Tablet 1024dp` 3-pane layout + keyboard shortcuts: `Space`, `Cmd/Ctrl+Z`, `S`, `Delete`).
  - Dynamic Type 200%, TalkBack/VoiceOver full walk-through, Reduced Motion verification.
  - Capture Frame-Time HUD stats (`p50`/`p95`/`p99`) on a real device and run the 3–5 person user test using `06-phase7-validation.md`.
- **Completion rule**:
  - Zero clipping at 200% font scale, zero critical usability blockers from user testing, and documented frame-time numbers.

### Stage 6 — Wire Real Rust `clypra-engine` & Native Media
- **What to build**:
  - Replace `DummyPreviewCanvas` with real `SurfaceView` (Android JNI) / `CAMetalLayer` (iOS C ABI) bound to `mobile/crates/clypra-engine`.
  - Wire single native `PlaybackClock`, real Photo Picker / `PHPicker`, CameraX / `AVCaptureSession`, real microphone Voice-Over, real local persistence (`Project` JSON matching desktop `src/types/index.ts`), and real HTTP fetching against the Clypra Studio API.
- **Completion rule**:
  - Mixed portrait + landscape real videos & photos play, scrub, stack, trim, split, save, and reopen accurately on real Android & iOS hardware with zero stretching or blank frames.

### Stage 7 — Real Export, Background Services & LocalSend v2 Handoff
- **What to build**:
  - Real video export (`720p`/`1080p`/`4K`, `24`/`30`/`60 fps`) with Android `ForegroundService` progress notification and iOS `BGProcessingTask` + `ActivityKit` Live Activity.
  - Native Share Sheet out & `ACTION_SEND` / Share Extension in.
  - Real LocalSend v2 LAN discovery (`224.0.0.167:53317`) + `/qr` scanner + consent flow to transfer editable projects to/from Clypra Desktop.
- **Completion rule**:
  - End-to-end test passes: import on phone → edit multi-track with text/captions/overlay/audio → background export to Gallery → share → send editable project over Wi-Fi and open it cleanly on Clypra Desktop.

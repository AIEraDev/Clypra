# Phase 1: Mobile UX, Platform Guidelines & Workflow Research

All entries below are labeled **RESEARCHED** (with cited guideline/product) or **VERIFIED IN CODE** (with repo file/line) or **ASSUMPTION**.

---

## 1. Apple Human Interface Guidelines (iOS) & Material 3 (Android) — RESEARCHED

| Area | Apple HIG (iOS 18+) | Material Design 3 (Android 14/15) | Clypra Mobile Rule |
|---|---|---|---|
| **Navigation** | Flat top-level tabs or hub → push stack (`NavigationStack`). Keep primary actions in bottom bar. | Bottom Navigation Bar (3–5 destinations) or Navigation Rail (tablet) + modal sheets. | Home hub (Projects / Capture / Settings) → Editor stack (no bottom tab bar inside Editor; contextual toolbars & sheets instead). |
| **Sheets** | `.sheet` with detents (`.medium`, `.large`), grabber handle, swipe-to-dismiss; non-modal inspector sheets when preview must stay visible. | `ModalBottomSheet` / `StandardBottomSheet` with drag handle, scrim, predictable peek height. | **Non-blocking bottom sheets** inside Editor (height ~38–45% of screen) so the video preview remains visible while adjusting Text, Color, Audio, or Effects. |
| **Gestures** | Standardize tap, long-press, pinch-to-zoom, swipe-to-delete; avoid horizontal edge drags within 20pt of screen edges (conflicts with system back). | Standardize tap, long-press, drag, pinch; avoid drags starting in left/right 24dp system gesture exclusion zones. | All timeline horizontal drags & trim handles respect edge insets; two-finger pinch cancels active single-finger scroll/drag cleanly. |
| **Touch Target Sizes** | Minimum **44 × 44 pt** hit area (Apple HIG *Layout & Touch*). | Minimum **48 × 48 dp** hit area with ≥8dp spacing between adjacent targets (Material 3 *Accessibility*). | Enforce **≥48dp (Android) / ≥44pt (iOS)** interactive hit targets on every toolbar button, transport control, and trim handle (visual icon can be 20–24dp inside a 48dp hit box). |
| **Motion** | Spring-driven physics (`response`, `dampingFraction`), interruptible gestures, respect `UIAccessibility.isReduceMotionEnabled`. | Emphasized easing (`cubic-bezier(0.2, 0, 0, 1)`), standard (`0.2, 0, 0, 1`), spring tokens, respect `Settings.Global.ANIMATOR_DURATION_SCALE`. | All transitions interruptible; zero decorative loops; full Reduced Motion cross-fade/instant fallback. |

---

## 2. Thumb-Zone & One-Handed Reach — RESEARCHED
- **Source**: Steven Hoober (*Designing Mobile Interfaces*, 49% of users hold phones one-handed; 75% of interactions use the thumb) + Apple HIG / Material 3 ergonomics.
- **Finding**:
  - **Easy thumb zone**: Bottom 40% of the screen (bottom toolbar, timeline, play/pause, undo/redo, sheets).
  - **Stretch zone**: Middle 35% (video preview canvas — mostly watched, tapped to play/pause, or two-finger zoomed).
  - **Hard-to-reach zone**: Top 25% (reserved for low-frequency, intentional actions: Close project `✕` top-left, Export top-right — prevents accidental taps while editing).

---

## 3. Safe Areas & System Gestures — RESEARCHED
- **iOS**: Respect `safeAreaInsets` for Dynamic Island / notch (top), Home Indicator bar (bottom ~34pt), and landscape left/right sensor housing. Never place trim handles or primary buttons flush against the Home Indicator.
- **Android**: Edge-to-edge (`WindowInsets.Type.systemBars()` + `displayCutout()`). Android 14/15 predictive back gesture occupies ~24dp on left/right edges; declare `View.setSystemGestureExclusionRects` on the timeline strip where trim handles sit near edges (up to the Android 200dp vertical limit).

---

## 4. Permissions & Privacy — RESEARCHED
- **Photo/Video Picker**:
  - **iOS**: Use `PHPickerViewController` (zero upfront permission prompt; system handles privacy) + support iOS Limited Photo Library access (`PHAccessLevel.readWrite` with "Select More Photos" banner if library view is used).
  - **Android**: Use `ACTION_OPEN_DOCUMENT` / Android Photo Picker (`PickMultipleVisualMedia`) — requires **zero** broad `READ_MEDIA_VIDEO`/`READ_EXTERNAL_STORAGE` runtime permissions on Android 13+.
- **Camera & Microphone**: Request **just-in-time** only when the user taps Record Video or Record Voice-Over, preceded by a plain-language pre-prompt explaining *why*. If permanently denied, show an in-app recovery card with a one-tap **Open Settings** button.
- **Notifications**: Request `POST_NOTIFICATIONS` (Android 13+) / `UNUserNotificationCenter` (iOS) only when starting a long export so the user can leave the app and see progress.

---

## 5. Background Export — RESEARCHED
- **Android**: Use a `ForegroundService` (`foregroundServiceType="mediaProcessing"` on Android 15 / `dataSync` on Android 14) with a persistent progress notification (percentage, ETA, Cancel action) so the OS does not kill the export if the user switches apps.
- **iOS**: Request `beginBackgroundTask` for short exports (<30s), `BGProcessingTask` for longer exports, and surface real-time progress via **ActivityKit Live Activities** (Lock Screen & Dynamic Island) with a notification on completion or failure.

---

## 6. Share Sheet & Receiving Media from Other Apps — RESEARCHED
- **Sharing Out**: System share sheet (`Intent.ACTION_CHOOSER` on Android; `UIActivityViewController` on iOS) directly from the Export Success screen, plus quick-save to Camera Roll / Gallery.
- **Receiving In**: Register `Intent.ACTION_SEND` and `Intent.ACTION_SEND_MULTIPLE` (`video/*`, `image/*`, `audio/*`) in AndroidManifest, and an iOS Share Extension so users can send clips from Photos, WhatsApp, or Files straight into a new or existing Clypra project.

---

## 7. Tablet & Foldable Layouts — RESEARCHED
- **Material 3 Window Size Classes** & **iOS Size Classes**:
  - **Compact (<600dp, phone portrait)**: Vertical stack — Top Bar → Preview (~42%) → Transport → Timeline (~36%) → Bottom Toolbar.
  - **Medium (600–839dp, foldables unfolded / phone landscape / small tablet)**: Split top row — Preview (left 60%) + Inspector/Tool panel (right 40%), full-width Timeline across bottom.
  - **Expanded (≥840dp, iPad / Android tablet)**: Desktop-like 3-pane adaptive layout — Left Tool Rail + Media/Inspector Drawer, Center Preview, Bottom Full-Width Multi-Track Timeline; supports system Drag & Drop, hardware keyboard shortcuts (`Space` play/pause, `Cmd/Ctrl+Z` undo, `S` split, `Delete`), and stylus (Apple Pencil / S Pen) for precision scrubbing and future mask/draw tools.

---

## 8. Accessibility — RESEARCHED
- **Screen Readers (TalkBack / VoiceOver)**: Every icon-only button has a descriptive `contentDescription` / `accessibilityLabel` (e.g., `"Play preview"`, `"Undo last edit"`, `"Trim clip start"`). Timeline announces clip name, track, start time, and duration.
- **Dynamic Type / Large Text**: Support up to 200% font scaling without clipping labels (icon + label toolbars scroll horizontally; dialogs wrap cleanly).
- **Reduce Motion**: Detect Android `ANIMATOR_DURATION_SCALE == 0` and iOS `UIAccessibility.isReduceMotionEnabled`; replace springs/zooms with instant cuts or 120ms opacity fades.
- **Contrast**: WCAG 2.2 AA minimum (**4.5:1** for body/captions, **3:1** for large text and non-text UI controls/borders).

---

## 9. Offline & Low-Battery Behavior — RESEARCHED
- **Offline-First**: Core editing, local media, timeline, text, filters, and export work **100% offline**. Features requiring local Wi-Fi (Send to Desktop via LocalSend v2, `docs/phone-transfer-architecture.md`) or cloud/AI models (auto-captions if remote) display a clear offline banner with actionable retry—never a blank screen or silent failure.
- **Low-Battery / Thermal**: Detect Android `PowerManager.isPowerSaveMode` and iOS `ProcessInfo.isLowPowerModeEnabled` / `thermalState`. Warn before starting a heavy 4K export when battery < 15% and offer "Continue anyway" or "Export at 1080p to save battery".

---

## 10. Mobile Editor Workflow Patterns Studied (Workflows Only, Zero Copied Assets) — RESEARCHED
- **CapCut**: Center-pinned playhead with horizontally scrolling timeline; contextual bottom toolbar that swaps when a clip is selected; dedicated `Overlay → + Add overlay` sub-toolbar; magnetic snapping; inline trim handles.
- **VN Video Editor**: Clear multi-track hierarchy (Video, Overlay/PIP, Text, Music) with visible track lanes and non-destructive undo/redo; clean keyframe diamond toggle on selected clips.
- **InShot**: Fast aspect-ratio canvas switching (`9:16`, `16:9`, `1:1`) and instant photo+video mixing with non-stretching fit/fill toggle.
- **LumaFusion**: Tablet/landscape multi-track ergonomics, visible timecode ruler, and desktop-grade inspector sheets without hiding the preview.
- **Premiere Rush / iMovie**: Simple guided project creation, clear export presets (resolution + FPS + estimated file size), and clean handoff to desktop editing.

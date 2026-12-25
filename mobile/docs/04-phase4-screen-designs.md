# Phase 4: Screen Designs & Interaction Specification (Gate 3)

> Plain-language guide: This spec defines what every screen looks like at **Phone**, **Large Phone / Foldable**, and **Tablet** sizes, how every gesture feels, and how every edge case (`empty`, `loading`, `populated`, `long/large content`, `error`, `no permission`, `offline`) behaves identically on **Android (Kotlin + Jetpack Compose)** and **iOS (Swift + SwiftUI)**.

---

## 1. Adaptive Breakpoints (Android WindowSizeClass & iOS SizeClass)

| Tier | Width | Orientation | Layout Pattern |
|---|---|---|---|
| **Phone (Compact)** | 360–430 dp/pt | Portrait (primary) | 3-tab bottom bar on Home; vertical stack in Editor (Top Bar 48dp → Preview 42% → Transport 44dp → Timeline 36% → Contextual Toolbar 60dp + safe area). |
| **Large Phone / Foldable (Medium)** | 600–839 dp/pt | Portrait / Landscape / Unfolded | Home uses 2-column project grid; Editor splits top row (**Preview 60% left + Inspector Sheet 40% right**) over full-width multi-track Timeline. |
| **Tablet (Expanded)** | ≥840 dp/pt | Landscape (primary) / Portrait | Home uses Left Navigation Rail + 3-column grid; Editor uses **3-pane desktop-aligned layout** (Left Tool Rail + Inspector Drawer 280dp, Center Preview, Bottom Full-Width Timeline with visible track headers). |

---

## 2. Core Screens & All 7 States

### Screen 1: Projects Hub (`Home` — Tab 1)
- **Layout**: Top header (Clypra mark — long-press opens Hidden Debug Menu, Search icon, Theme toggle, `Send to Desktop` icon) → Hero action row (`New Project` primary CTA + `Import Media` secondary CTA) → Quick Resume banner (if crash-recovery draft exists) → Recent Projects list (1-col phone, 2-col foldable, 3-col tablet).
- **Card contents**: Aspect-matched thumbnail, project name, duration + aspect badge (`01:42 · 9:16`), track count pill (`4 tracks`), last edited time.
- **Swipe / Long-press**: Swipe left on card reveals `Duplicate` + `Delete` (with confirmation dialog); long-press opens Project Actions sheet (`Open`, `Duplicate`, `Send to Desktop`, `Delete`).
- **States**:
  - `Empty`: Friendly illustration + `"Start your first edit"` + `New Project` & `Import Media` buttons.
  - `Loading`: 3 shimmer skeleton cards (`surface.raised`).
  - `Populated`: Recent projects sorted newest first.
  - `Long/Large`: 20+ projects scroll smoothly with sticky search bar; long project names ellipsize to 1 line (`maxLines = 1`).
  - `Error`: Card shows warning badge `"1 missing clip"` with tap-to-repair prompt.
  - `Offline`: Subtle pill in `Send to Desktop` only (local editing remains 100% enabled).

### Screen 2: Capture (`Camera` — Tab 2)
- **Layout**: Full-bleed dummy camera viewfinder with aspect frame guides (`9:16` / `16:9` / `1:1`), top bar (Flash, Flip camera, Aspect pill), bottom bar (Record red button with live timer `00:00`, clip counter, `Use Clips → Editor`).
- **States**:
  - `No Permission`: Full centered recovery card (`"Camera & Microphone Needed"`, plain-language explanation, `Allow Access` / `Open Settings` CTA, plus `Import Existing Video` fallback).
  - `Populated / Recording`: Red pulsing timer badge, recorded clip chips queued at bottom.

### Screen 3: Settings (Tab 3)
- **Sections**: Appearance (`Dark` / `Light` / `System`), Editing (`Haptic Feedback` on/off, `Magnetic Snap` on/off, `Default Aspect Ratio`, `Default FPS 30/60`), Accessibility (`Reduce Motion` override, `Large Controls`), Storage (`Clear Thumbnail Cache`), About (`Version 0.2.0-proto` — long-press opens **Hidden Debug Scenario Menu**).

### Screen 4: Editor (Main Workspace)
- **Top Bar (48dp + top safe area)**: Left `✕` Close (autosaves & returns Home), Center subtle `Saved` indicator / Undo-count pill, Right `Send to Desktop` icon + `+` Quick Import + `Export` primary button (`accent.primary` + `accent.onPrimary`, ≥48dp hit target).
- **Preview Canvas**: Centered aspect-locked canvas (`bg.preview` `#07080b`), tap to play/pause, press-and-hold to compare `Original` (when filter applied), pinch/drag selected overlay directly on canvas to reposition/resize PIP.
- **Transport Row (44dp)**: Left `Fullscreen` expand (48dp hit), Center `Play / Pause` (48dp hit), Right `Undo` + `Redo` (tap = step; **long-press = open Visual History Sheet**).
- **Multi-Track Timeline**:
  - Sticky top Ruler (`00:00 / 00:45` monospace timecode left, zoomable dot-and-second ruler right, center-pinned vertical white playhead).
  - Vertically + horizontally scrollable track lanes with color-coded clips (`Video`, `Overlay`, `Audio`, `Text`, `Captions`), zero corner radius (`radius.clip = 0`).
- **Contextual Bottom Toolbar (60dp + bottom safe area, easy thumb zone)**:
  - **Nothing selected (`Default`)**: `Edit`, `Audio`, `Text`, `Captions`, `Overlay`, `Filters`, `Effects`, `Stickers`.
  - **Overlay mode (`Overlay Sub-Toolbar`)**: Left `<` Back card + centered `+ Add overlay` button (CapCut pattern).
  - **Clip selected (`Clip Contextual Toolbar`)**: Left `<` Back + `Split`, `Speed`, `Volume`, `Keyframe` (diamond toggle), `Duplicate`, `Stack`, `Delete` (instant + `"Clip deleted · Undo"` toast — no annoying modal!).
- **States**:
  - `Empty`: Preview shows `"Tap + to add videos or photos"`; Timeline shows clean drop prompt; Play & Export disabled.
  - `Loading`: Shimmer filmstrip tiles while thumbnails decode.
  - `Long/Large`: 5+ tracks, 30+ clips across a 3-minute timeline; vertical + horizontal scroll stays locked to 60/120fps.
  - `Error`: Red striped edge on missing-asset clip + tap to relink.

### Screens 5–11: Non-Blocking Editor Sheets (~40% height so Preview stays visible)
- **Media Picker Sheet**: Tabs (`All`, `Video`, `Photos`, `Audio`), multi-select numbered badges (`1`, `2`, `3`), iOS Limited Access banner (`"Showing selected photos · Select More"`), `No Permission` recovery card, bottom bar `Add (N)` (`Main Track` or `As Overlay`).
- **Text & Templates Sheet**: Text field + desktop-aligned templates (`Plain`, `Bold Title`, `Lower Third`, `Neon Glow`, `Outline`, `Caption Box`) + live preview above.
- **Captions Sheet**: `Auto Captions` (shows `Offline` banner with `Switch to Manual` when offline) + editable timestamped caption list.
- **Audio & Voice-Over Sheet**: `Music & SFX` dummy library with preview play + `Voice-Over` live waveform recorder (with `No Mic Permission` recovery card).
- **Filters, Color & Effects Sheet**: `Presets` (Cinematic, Warm, Cool, B&W, Vivid) + `Adjust` sliders (`Exposure`, `Contrast`, `Saturation`, `Temperature`, live value bubble above thumb, `Reset`) + `Effects` (`Blur`, `Glow`, `Grain`, `Vignette`).
- **History Sheet**: Chronological list of executed commands (aligned with `src/core/history/CommandJournal.ts`) so user can tap any step to jump back/forward.

### Screens 12–15: Export, Share & Send to Desktop
- **Export Settings Sheet**: Resolution (`720p`, `1080p`, `4K`), Frame Rate (`24`, `30`, `60 fps`), Estimated File Size, **Low-Battery Advisory Banner** (if battery < 15% or Low Power scenario active), `Start Export` CTA.
- **Export Progress Screen**: Circular progress ring (`0% → 100%`), stage label (`Preparing → Rendering → Saving`), background-safe note (`"You can switch apps — we'll notify you when done"` — simulates Android Foreground Notification / iOS Live Activity), `Cancel` button (requires confirmation so user doesn't lose progress by accident).
- **Export Complete / Failed**:
  - *Complete*: Restrained animated checkmark + video card + `Save to Gallery`, `Share…` (native share sheet), `Send to Desktop`, `Done`.
  - *Failed*: Plain-language reason (`"Not enough storage"` / `"Render interrupted"`), `Retry at 1080p`, `Back to Editor` (project intact).
- **Send to Desktop Sheet** (aligned with `docs/phone-transfer-architecture.md`):
  - LAN device list (`Clypra Desktop — MacBook Pro · 192.168.1.x`) + `Scan QR Code` button.
  - States: `Scanning` → `Waiting for desktop approval…` → `Transferring 64%` → `Sent! Open on Desktop` | `Offline` (`"Connect to the same Wi-Fi as your computer"` + `Retry`) | `Declined`.

### Screen 16: Hidden Debug Scenario Menu
- **Trigger**: Long-press Clypra logo on Home OR Version row in Settings.
- **Toggles**:
  - Load fixture: `Empty Project`, `Short Project (3 clips)`, `Large Multi-Track Project (5 tracks, 18 clips, text, captions, audio)`.
  - Force states: `Export Succeeds` / `Export Fails`, `Permissions Granted` / `Permission Denied (Photos & Mic)`, `Online` / `Offline`, `Normal Battery` / `Low Battery (11%)`, `Normal Speed` / `Slow Loading (1.5s skeleton)`, `Show Frame-Time HUD (FPS / ms)` on/off.

---

## 3. Gestures, Haptics, Native Integrations & Safety

- **Gestures**:
  - *Tap*: Select clip / toggle playhead.
  - *Long-press (~200ms) + Drag*: Lift clip (`dragLift` elevation), move horizontally with **magnetic snap** (green `timeline.snapGuide` vertical line + light haptic tick) or vertically across tracks to stack.
  - *Trim Handles + Magnifier*: Dragging left/right white handle of selected clip opens a floating **Trim Magnifier loupe** (`84×56dp` above the finger, never obscured by thumb) displaying exact frame thumbnail and `MM:SS.ff` timecode.
  - *Pinch-to-Zoom*: Two fingers anywhere on timeline smoothly scale `12–400 dp/s` anchored at playhead, cancelling any single-finger drag and never fighting Android/iOS edge-back gestures (system gesture exclusion rects on Android, 20pt edge inset on iOS).
- **Haptics Matrix** *(all honor Settings → Haptics toggle)*:
  - Magnetic snap → Light impact (`CLOCK_TICK` / `UIImpactFeedbackGenerator(.light)`)
  - Split / Trim limit hit → Medium impact (`CONFIRM` / `.medium`)
  - Drop clip → Crisp confirmation (`KEYBOARD_TAP` / `.rigid`)
  - Delete clip/project → Warning pulse (`REJECT` / `UINotificationFeedbackGenerator(.warning)`)
- **Native Integrations (Mocked cleanly in prototype, real APIs in Phase 8)**:
  - Share sheet out (`ACTION_CHOOSER` / `UIActivityViewController`) & Receive in (`ACTION_SEND` / Share Extension).
  - Home Screen Widget / App Shortcut `"Resume Last Project"` (simulated in Debug Menu & documented for Android `AppWidgetProvider` / iOS `WidgetKit`).
  - Tablet & Foldable: Keyboard shortcuts (`Space`, `Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`, `S` split, `Backspace` delete), Drag & Drop media from split-screen Files/Photos, Stylus hover/scrub precision.
- **Safety Rules**:
  - **Autosave** on every command + backgrounding.
  - **Crash Recovery**: Simulated draft-recovery banner on Home if app closed mid-edit.
  - **Confirmations that matter (and none that don't)**:
    - Confirm: `Delete Project`, `Cancel Export (>15% done)`.
    - Do NOT confirm (instant + Undo toast): `Delete Clip`, `Split`, `Reset Color`, `Remove Effect`.

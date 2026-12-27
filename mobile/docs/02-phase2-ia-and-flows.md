# Phase 2: Information Architecture & User Flows

> Plain-language guide: **Information Architecture (IA)** is the map of all screens and how they connect. **User Flows** are the exact tap-by-tap paths a user takes to finish a job, including what happens when something goes wrong.

---

## 1. Nine Core Mobile Jobs (Shortest Path, Screen Sequence & Failure Paths)

### Job 1: Start a Project
- **Shortest path**: **2 taps** (Home → `New Project` → choose media or `Blank Canvas` → Editor).
- **Screen sequence**: `Home (Projects Hub)` → `New Project Sheet` (aspect ratio + quick pick) → `Editor`.
- **Failure paths**:
  - User cancels media picker → lands in Editor empty state with clear `+ Import Media` call-to-action (never a broken blank screen).
  - Storage low (<200MB) → warning banner before copying media.

### Job 2: Import & Arrange Clips (Main Track + Stacked Overlays)
- **Shortest path**: **3 taps** (Editor → `+` or `Overlay → + Add overlay` → select 1+ clips → Confirm).
- **Screen sequence**: `Editor` → `Media Picker Sheet` (dummy mixed library: video, photo, audio) → `Editor` (clips placed on Track 0 sequentially or Track 1+ at playhead).
- **Arrange / Stack**: Long-press any clip (~200ms) → drag horizontally to exact time (magnetic snap to `00:00`, playhead, clip edges) or vertically to stack onto another track.
- **Failure paths**:
  - Photo/media permission denied → `Permission Recovery Card` with explanation + `Open Settings` + `Use Sample Media` fallback.
  - Unsupported or corrupted file → toast + non-blocking error badge on failed item; valid selected items still import.

### Job 3: Trim & Split
- **Shortest path (Split)**: **2 taps** (Tap clip to select → tap `Split` in contextual toolbar).
- **Shortest path (Trim)**: **1 tap + 1 drag** (Tap clip to select → drag left/right trim handle with live **Trim Magnifier** loupe showing exact frame/timecode).
- **Screen sequence**: `Editor (Default Toolbar)` → `Editor (Clip Contextual Toolbar)` → Undoable command pushed to history.
- **Failure paths**:
  - Playhead is at clip start or end when tapping `Split` → disabled/haptic-bump + helper hint `"Move playhead inside clip to split"`.
  - Trimming below minimum duration (`0.2s`) → soft haptic stop at minimum length.

### Job 4: Add Text & Captions
- **Shortest path (Text)**: **3 taps** (Editor → `Text` → `Add Text` / pick template → type & `Done`).
- **Shortest path (Captions)**: **3 taps** (Editor → `Captions` → `Auto Captions` or `Manual` → `Apply`).
- **Screen sequence**: `Editor` → `Text / Captions Bottom Sheet` (preview stays visible above sheet) → creates `text` / `caption` track clip in timeline.
- **Failure paths**:
  - Empty text submitted → inline validation, `Done` disabled.
  - Offline during Auto Captions → clear offline banner offering `Manual Captions` instead.

### Job 5: Add Music or Record Voice-Over
- **Shortest path (Music)**: **3 taps** (Editor → `Audio` → `Sounds / Music` → tap `+` on track).
- **Shortest path (Voice-Over)**: **3 taps** (Editor → `Audio` → `Voice-Over` → hold/tap `Record` → `Stop`).
- **Screen sequence**: `Editor` → `Audio Sub-Toolbar` → `Music Picker Sheet` or `Voice-Over Recorder Bar` → adds clip to dedicated `audio` track.
- **Failure paths**:
  - Microphone permission denied → inline `Enable Microphone` recovery card with `Open Settings`.
  - Audio clip longer than video → automatically trims or shows indicator; user can trim freely.

### Job 6: Apply Effects, Filters & Color
- **Shortest path**: **3 taps** (Select clip or Editor → `Filters` or `Effects` → tap preset / adjust slider → `Done`).
- **Screen sequence**: `Editor` → `Filters & Color Sheet` (Presets / Adjust tabs: Exposure, Contrast, Saturation, Temperature) or `Effects Sheet` (Blur, Glow, Grain, Vignette) → live badge on clip.
- **Failure paths**:
  - User wants to compare before/after → press-and-hold preview canvas for instant `Original` comparison; `Reset` button restores defaults (undoable).

### Job 7: Preview & Scrub
- **Shortest path**: **1 tap** (`Play / Pause` button, or horizontal drag on timeline to scrub, or tap `Fullscreen` expand icon).
- **Screen sequence**: `Editor` ↔ `Fullscreen Preview Overlay` (tap to toggle minimal playhead + back controls).
- **Failure paths**:
  - Empty timeline → Play button disabled with subtle hint `"Add a clip to preview"`.
  - Playback reaches end → stops cleanly at final frame (no jarring auto-loop; tapping Play again replays from `00:00`, VERIFIED IN CODE `EditorActivity.java:149-153`).

### Job 8: Export & Share
- **Shortest path**: **3 taps** (Editor → `Export` → confirm preset & tap `Start Export` → `Share` on completion).
- **Screen sequence**: `Editor` → `Export Settings Sheet` (Resolution 720p/1080p/4K, FPS 24/30/60, estimated size) → `Export Progress Screen` (progress ring, ETA, background notice, Cancel) → `Export Complete Screen` (Save to Gallery, System Share Sheet, Send to Desktop, Done).
- **Failure paths**:
  - Export fails (simulated in prototype via debug scenario or low-storage trigger) → `Export Failed State` with plain-language reason + `Retry at 1080p` + `Back to Editor` (project stays intact, never lost).
  - Low battery (<15%) → non-blocking advisory banner inside Export Settings Sheet.

### Job 9: Continue on Desktop (Phone-to-Desktop Transfer)
- **Shortest path**: **3 taps** (Home or Editor → `Send to Desktop` → scan QR / tap discovered desktop on Wi-Fi → `Send Project`).
- **Screen sequence**: `Home` or `Editor / Export Complete` → `Send to Desktop Sheet` (aligned with `docs/phone-transfer-architecture.md`: LAN discovery list + QR Scanner + Consent status `Waiting for desktop approval… → Transferring → Complete`).
- **Failure paths**:
  - Offline / not on Wi-Fi → clear offline card `"Connect phone and computer to the same Wi-Fi network"` with `Retry Scan`.
  - Desktop rejects transfer or times out → clear message `"Desktop declined or timed out"` + `Try Again`.

---

## 2. Navigation Map

```mermaid
flowchart TD
    Launch["App Launch"] --> Home["Home: Projects Hub (Tab 1: Projects | Tab 2: Capture | Tab 3: Settings)"]

    Home --> NewProj["Sheet: New Project (Aspect + Pick Media)"]
    Home --> ProjMenu["Sheet: Project Actions (Open, Duplicate, Send to Desktop, Delete)"]
    Home --> Transfer["Sheet: Send to Desktop (QR / LAN Discovery)"]
    Home --> Debug["Sheet: Hidden Debug Menu (Long-press Logo / Version)"]

    NewProj --> Editor["Editor Stack Screen"]
    Home -->|Tap Recent Project| Editor
    ProjMenu -->|Open| Editor

    Editor --> Fullscreen["Overlay: Fullscreen Preview"]
    Editor --> MediaPicker["Sheet: Media Library / Multi-Import"]
    Editor --> History["Sheet: Undo / Redo History List"]
    Editor --> TextSheet["Sheet: Text & Templates"]
    Editor --> CaptionsSheet["Sheet: Captions (Auto / Manual)"]
    Editor --> AudioSheet["Sheet: Audio & Voice-Over"]
    Editor --> EffectsSheet["Sheet: Filters, Color & Effects"]
    Editor --> ExportSettings["Sheet: Export Settings"]

    ExportSettings --> ExportProgress["Screen: Export Progress"]
    ExportProgress --> ExportResult["Screen: Export Complete / Failed"]
    ExportResult --> ShareSheet["System Share Sheet"]
    ExportResult --> Transfer
```

---

## 3. One-Page Screen Inventory

| # | Screen / Sheet Name | Type | Entry Point | Core Purpose |
|---|---|---|---|---|
| 1 | **Projects Hub (`Home`)** | Root Tab 1 | App launch | Recent projects, search, quick `New Project`, `Import`, `Send to Desktop`, dark/light toggle |
| 2 | **Capture (`Camera`)** | Root Tab 2 | Home tab / shortcut | In-app video recording with aspect guide & timer directly into a project |
| 3 | **Settings** | Root Tab 3 | Home tab | Theme (Dark/Light), Haptics toggle, Default Aspect/FPS, Reduced Motion, Storage, About (long-press → Debug Menu) |
| 4 | **New Project Sheet** | Modal Sheet | Home `New Project` | Pick aspect ratio (`9:16`, `16:9`, `1:1`, `21:9`) and start with media or blank canvas |
| 5 | **Editor** | Stack Screen | Home / New Project | Preview canvas, transport bar, multi-track timeline, contextual toolbars (`Default`, `Clip Selected`, `Overlay`) |
| 6 | **Fullscreen Preview** | Modal Overlay | Editor expand icon | Distraction-free playback & scrub at full screen |
| 7 | **Media Picker Sheet** | Modal Sheet | Editor `+`, `Clips`, `Add overlay` | Multi-select videos, photos, audio (with permission-denied & empty states) |
| 8 | **Text & Templates Sheet** | Non-modal Sheet | Editor `Text` | Type text, choose desktop-aligned templates/styles, keep preview visible |
| 9 | **Captions Sheet** | Non-modal Sheet | Editor `Captions` | Auto-captions (with offline fallback) and manual subtitle list |
| 10 | **Audio & Voice-Over Sheet** | Non-modal Sheet | Editor `Audio` | Music/SFX library + live Voice-Over mic recorder (with mic permission state) |
| 11 | **Filters, Color & Effects Sheet** | Non-modal Sheet | Editor `Filters` / `Effects` | Preset looks, Exposure/Contrast/Saturation sliders, Blur/Glow/Grain effects |
| 12 | **History Sheet** | Modal Sheet | Long-press Undo/Redo | Visual list of recent commands to jump to any prior state |
| 13 | **Export Settings Sheet** | Modal Sheet | Editor `Export` | Resolution, FPS, codec/quality, estimated size, low-battery warning |
| 14 | **Export Progress & Result** | Stack Screen | `Start Export` | Live progress ring, background notice, Cancel, Success + Share / Send to Desktop, or Failure + Retry |
| 15 | **Send to Desktop Sheet** | Modal Sheet | Home / Editor / Export | LocalSend v2 LAN discovery, QR code scan, approval & transfer progress (with offline state) |
| 16 | **Debug Scenario Menu** | Hidden Sheet | Long-press version/logo | Switch fixtures (`empty`, `short`, `long-multitrack`), force `export-fail`, `permission-denied`, `offline`, `low-battery`, `slow-load` |

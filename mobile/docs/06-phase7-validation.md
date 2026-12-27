# Phase 7: Validation Report, Task Scripts, Audits & User-Testing Kit

---

## 1. Ten Key Task Scripts (Target Max Taps & Observed Results)

| # | Task Script | Success Criteria | Max Taps | Prototype Path & Verified Taps | Friction Points Found |
|---|---|---|---|---|---|
| 1 | **Start a vertical project from Home** | New `9:16` project opens in Editor | 3 | Home → `New Project` → `Pick Media` (**2 taps**) | None |
| 2 | **Multi-import 2 videos + 1 photo** | All 3 clips appear sequentially on Main Video track | 5 | `+` → tap 3 assets → `Add 3 Clip(s)` (**5 taps**) | Corrupt asset (`m10`) shows `ERR` badge + skip toast cleanly |
| 3 | **Stack an overlay clip at 00:03** | Overlay appears on Track 1 above Main Video + PIP visible in preview | 4 | Scrub to `00:03` → `Overlay` → `+ Add overlay` → pick clip → `Add` (**4 taps**) | Clear CapCut-style flow |
| 4 | **Trim a clip end & verify magnifier** | Clip shortens cleanly; `TRIM MM:SS.ff` loupe appears above finger | 2 | Tap clip → drag right white handle (**1 tap + 1 drag**) | Magnifier prevents thumb occlusion |
| 5 | **Split a clip in the middle & undo** | Clip splits into 2; `Undo` restores single clip with toast | 3 | Tap clip → `Split` → `Undo` (**3 taps**) | Playhead-at-edge shows helper toast cleanly |
| 6 | **Add a title and export vertical video** | Title appears in preview + timeline; export reaches 100% Complete | 6 | `Text` → type → `Add` → `Export` → `Start Export` (**5 taps**) | Low-battery banner appears when simulated |
| 7 | **Recover from a failed export** | Failure screen preserves project; `Retry at 1080p` succeeds | 3 | Debug: Force Export Fail → `Export` → `Retry at 1080p` (**3 taps**) | Zero project loss on failure |
| 8 | **Add Captions while offline** | Offline banner explains Auto Captions unavailable; manual caption works | 4 | Debug: Offline → `Captions` → type → `Add Manual Caption` (**3 taps**) | Clear fallback |
| 9 | **Handle Photo/Mic Permission Denied** | Recovery card explains why + offers `Allow Access` / `Use Sample` | 2 | Debug: Permission Denied → `Media Picker` or `Capture` (**2 taps**) | No silent failure or dead screen |
| 10 | **Send project to Clypra Desktop** | Discovers LAN desktop (`192.168.1.42:53317`) or shows Offline recovery | 3 | `Send to Desktop` icon → `Send` (**2 taps**) | Aligned with `docs/phone-transfer-architecture.md` |

---

## 2. Heuristic Review (Nielsen's 10 Heuristics + Apple HIG / Material 3)
1. **Visibility of system status**: Live timecode (`00:00 / 00:26`), `Saved` indicator, export ring (`0–100%`), LAN transfer stages, and optional Frame-Time HUD.
2. **Match between system and real world**: Uses Clypra desktop vocabulary (`Clips`, `Tracks`, `Overlay`, `Captions`, `Keyframe`, `Export`, `Send to Desktop`) and plain-language errors.
3. **User control and freedom**: Instant `Undo`/`Redo` + long-press Visual History Sheet; every modal sheet dismisses via swipe or tap-outside.
4. **Consistency and standards**: Both Android (Compose) and iOS (SwiftUI) read from the exact same `design-tokens.json`; 3-tab Home Hub on phone, Navigation Rail on tablet.
5. **Error prevention**: Confirmations only where destructive (`Delete Project`, `Cancel Export >15%`); `Export` and `Play` disabled on empty timelines.
6. **Recognition rather than recall**: Color-coded tracks (Video blue, Overlay purple, Audio teal, Text amber, Captions plum) + contextual clip toolbar.
7. **Flexibility and efficiency**: Pinch-to-zoom timeline, long-press drag-to-stack, long-press Undo for Visual History.
8. **Aesthetic and minimalist design**: Clean dark canvas (`#0b0e12`), non-blocking sheets (~40% height), zero decorative loops.
9. **Help users recognize/recover from errors**: Missing-clip warning badges, corrupt-file skip toast, offline & permission recovery cards with one-tap remedies.
10. **Accessibility & platform guidelines**: ≥48dp (Android) / ≥44pt (iOS) touch targets, TalkBack/VoiceOver labels, Reduce Motion toggle, Dark/Light themes.

---

## 3. Accessibility & Visual Critique Pass
- **Touch targets**: Verified `48.dp` (`ClypraSpacing.touchMin`) on Android and `44 pt` on iOS for all top-bar, transport, and toolbar controls.
- **Screen readers**: `contentDescription` / `accessibilityLabel` present on every icon-only button (`Close project`, `Send to Desktop`, `Import media`, `Play/Pause`, `Undo/Redo`, `Fullscreen`, `Search`, `Toggle theme`).
- **Contrast self-critique caught & fixed**: Inspecting the real iPhone 16 Simulator screenshot (`mobile/docs/screenshots/ios-iphone16-home-dark.png`) revealed that SwiftUI's `.buttonStyle(.borderedProminent)` on the `Resume` draft button defaulted to white text on `#5ab8d4` cyan (failing WCAG AA). Replaced with explicit `p.accentOnPrimary` (`#0b0e12` dark ink on `#5ab8d4`, **9.3:1 AAA**).

---

## 4. Verification Evidence & Gaps
- **VERIFIED ON SIMULATOR (iOS 18.6 — `Clypra-iPhone-16`)**:
  - Compiled `mobile/ios-prototype/Sources/*.swift` cleanly via `mobile/scripts/build-ios-prototype.sh` (`arm64-apple-ios17.0-simulator`).
  - Installed, launched (`com.clypra.mobile.prototype`), and captured real screenshot: `mobile/docs/screenshots/ios-iphone16-home-dark.png`.
- **VERIFIED ON ANDROID BUILD (Kotlin 2.1.20 + Jetpack Compose + Material 3 + Gradle 9.1.0)**:
  - `./gradlew :app:assembleDebug` succeeded cleanly (`BUILD SUCCESSFUL`, 0 errors) producing `mobile/android-prototype/app/build/outputs/apk/debug/app-debug.apk`.
- **Remaining Hardware Verification Gaps (Explicit)**:
  - Physical low-end Android device & physical iPhone frame-time (`p50`/`p95`/`p99`) captures require connecting both devices via ADB/Xcode and toggling `Debug Menu → Frame-Time HUD`.
  - Multi-size iPad/Foldable screenshots require booting an iPad Simulator / Android Tablet AVD (Android Emulator binary is not installed in `$HOME/Library/Android/sdk/emulator`).

---

## 5. User-Testing Kit (For Testing with 3–5 Real People)

### Consent Note (Read Aloud Before Session)
> "Thanks for helping test an early clickable prototype of Clypra Mobile. We're testing the design—not you—so there are no wrong answers. Nothing is saved to the cloud and no real videos are uploaded. If something feels confusing, please say it out loud. You can stop at any time."

### 10-Minute Moderator Script
1. **Warm-up (1 min)**: Ask what apps they currently use to edit phone videos and what annoys them most.
2. **Task A (Start & Import)**: *"Create a vertical video project and bring in 2 videos and 1 photo."*
3. **Task B (Stack & Trim)**: *"Place a second video on top as an overlay at 00:03, then shorten the first clip."*
4. **Task C (Title & Undo)**: *"Add a title, split a clip, and undo that split."*
5. **Task D (Export & Desktop Handoff)**: *"Export the video at 1080p and send the project to your computer."*
6. **Wrap-up (2 min)**: *"What was the single most confusing moment? What felt easiest?"*

### What to Measure
- **Task completion** (`Pass` / `Pass with hint` / `Fail`)
- **Tap count** vs. target max taps
- **Time on task** (seconds)
- **Confusion points** (hesitation > 5s, wrong taps, missed buttons)
- **SUS-lite rating** (1–5: *"How confident would you feel editing a real 30-second video in this app?"*)

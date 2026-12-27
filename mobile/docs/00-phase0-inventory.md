# Phase 0: Inventory & UI Technology Decision (Gate 1)

- **Branch (VERIFIED IN CODE)**: `feat/mobile-engine-sandbox`
- **Commit (VERIFIED IN CODE)**: `0106b401`
- **Scope Guard**: Zero desktop files modified; all mobile prototype work stays strictly under `mobile/`.

---

## 1. What Exists on the Mobile Branch (`feat/mobile-engine-sandbox`)

### 1.1 Native Android App (`mobile/android-app/`) — VERIFIED IN CODE
- **Stack**: Hand-coded Java 11 programmatic Android Views (no XML layouts, no Jetpack Compose), JNI C bridge (`mobile/android-app/jni/clypra_android_jni.c`), and statically linked Rust engine (`libclypra_engine_ffi.so`) + FFmpeg 8.0 (`aarch64-linux-android`). Built via `mobile/scripts/build-android-app.sh` (`javac --release 11` → `d8` → `aapt2`).
- **SDK target**: `minSdkVersion="24"`, `targetSdkVersion="34"` (`mobile/android-app/AndroidManifest.xml:6-8`).
- **Screens (2 Activities)**:
  1. `HomeActivity` (`mobile/android-app/src/com/clypra/mobile/app/HomeActivity.java`, 595 lines): New Project, Import Media, Camera capture, aspect ratio selector (`16:9`, `9:16`, `1:1`, `21:9`), dark/light mode toggle, Recent Projects list with long-press drawer (Open / Delete).
  2. `EditorActivity` (`mobile/android-app/src/com/clypra/mobile/app/EditorActivity.java`, 1,647 lines): Top bar (Close, `+`, Export dialog), `SurfaceView` preview (Rust wgpu) + `playbackSurfaceView` (`MediaPlayer`), transport row (Fullscreen, Play/Pause, Undo/Redo), multi-track `TimelineView` (555 lines) with `RulerView` (78 lines) and `FilmstripView` (285 lines), bottom toolbars (`defaultToolbar`, `clipToolbar`, `overlayToolbar`), and an Add Text sheet.
- **Data Model**: Lightweight Java POJO `TimelineClip` (`mobile/android-app/src/com/clypra/mobile/app/ui/TimelineClip.java`, 133 lines) with tab-delimited `serialize()`/`deserialize()`. Does **not** share types with the desktop TypeScript schema (`src/types/index.ts`).
- **Storage**: Android `SharedPreferences("clypra_prefs")` storing `recent_projects` (pipe-delimited lines) and `project_state_<projectId>` snapshots, plus copied media/RGBA files in `getFilesDir()` and cached JPEG thumbnails in `getFilesDir()/thumbs/` (`ThumbnailCache.java`, 124 lines).
- **Navigation**: Two-screen Android `Intent` stack (`HomeActivity` → `EditorActivity`).
- **Known Toolchain Constraint**: `build-tools/34.0.0` `d8` hits a `NullPointerException` on Java inner/anonymous classes compiled by OpenJDK 25 (`mobile/ENGINEERING_LOG.md`).

### 1.2 Portable Rust Engine & Spikes (`mobile/crates/`, `mobile/android-spike/`, `mobile/ios-spike/`) — VERIFIED IN CODE
- **Rust Crates**: `clypra-engine-api` (FrameRequest v2 contract, scene types), `clypra-engine` (wgpu `MultiTrackCompositor`, FFmpeg decoder, LRU caches), `clypra-engine-ffi` (C ABI).
- **iOS Spike**: Minimal SwiftUI + `CAMetalLayer` 4-file harness (`mobile/ios-spike/Sources/`, `mobile/ios-spike/README.md:1-23`) for verifying `clypra-engine` on iPhone (not a full editor UI).
- **Android Spike**: Minimal early harness (`mobile/android-spike/`).

---

## 2. What Exists in the Repo for Mobile (Root & Desktop) — VERIFIED IN CODE

- **Capacitor 8 Config & Projects**:
  - `capacitor.config.ts:1-32` (`appId: "com.clypra.app"`, `appName: "Clypra"`, `webDir: "dist"`, optional `CAPACITOR_LIVE_RELOAD`).
  - `package.json:98-100, 149-151`: `@capacitor/core ^8.4.0`, `@capacitor/filesystem ^8.1.2`, `@capacitor/share ^8.0.1`, `@capacitor/android ^8.4.0`, `@capacitor/ios ^8.4.0`, scripts `mobile:sync` and `mobile:live` (`package.json:93-94`).
  - `android/` Gradle project (`android/app/build.gradle:1-54`) and `ios/App/App/` Xcode project (`AppDelegate.swift`, `Info.plist`, `Assets.xcassets`).
  - Note: `docs/architecture/adr/0004-mobile-native-engine-spike.md:14-21, 79-86` marks the existing Capacitor shell as *frozen* for the production engine and chose native shells (SwiftUI + Kotlin/Compose) for the final Rust-engine shipping app.
- **Phone-to-Desktop Transfer Module**:
  - Design doc: `docs/phone-transfer-architecture.md:1-233` (Production, LocalSend v2 LAN protocol on port `53317`, UDP multicast `224.0.0.167:53317` + `/24` subnet scan, QR code endpoint `/qr`, consent state machine `Pending → Accepted/Rejected → Complete/Cancelled`).
  - Rust backend: `src-tauri/src/transfer/` (`mod.rs`, `device.rs`, `discovery.rs`, `session.rs`, `server/`).
  - Desktop UI: `src/components/ui/TransferPanel.tsx` (70.8 KB).
- **Desktop Project Schema & Command History (Source of Truth)**:
  - Core types: `src/types/index.ts` (`Project` L139, `Track` L228, `TrackType` L218, `MediaAsset` L297, `Clip` L438, `AudioClip` L673, `FilterClip` L687, `CaptionWord` L726, `TransitionTimelineItem` L914, `ClipMarker` L985).
  - Keyframes: `src/types/keyframes.ts` (`KeyframeSpringConfig` L44, `Keyframe<T>` L62, `KeyframeTrack<T>` L81).
  - Undo/Redo Command Pattern: `src/core/history/` (`Command.ts`, `CommandJournal.ts`, `Transaction.ts`, `commands/`).

---

## 3. Desktop Features That Matter on a Phone — VERIFIED IN CODE

Derived from desktop sidebar tabs (`src/components/editor/sidebar/tabs/`) and stores (`src/store/`):

| Desktop Feature (Verified File) | Plain-Language Meaning | Mobile Priority |
|---|---|---|
| **Projects & Aspect Presets** (`projectStore.ts`) | Create, reopen, duplicate, delete projects in 9:16, 16:9, 1:1, 21:9 | Must-have (P0) |
| **Media Import & Library** (`MediaTab.tsx`) | Multi-import videos, photos, audio from phone gallery/files | Must-have (P0) |
| **Multi-Track Timeline** (`timelineStore.ts`) | Main video track + stacked overlay/PIP tracks, audio tracks, text tracks | Must-have (P0) |
| **Trim, Split, Speed, Volume, Reorder** (`timelineStore.ts`, `history/`) | Cut a clip in two (split), shorten ends (trim), change playback speed, mute/adjust volume | Must-have (P0) |
| **Undo / Redo History** (`historyStore.ts`, `src/core/history/`) | Step backward or forward through edits safely | Must-have (P0) |
| **Text & Text Templates** (`TextTab.tsx`) | Titles, lower-thirds, styled text presets on the timeline | Must-have (P0) |
| **Captions** (`CaptionsTab.tsx`, `captionStore.ts`) | Auto-generated or manual subtitles synced to speech | Must-have (P0) |
| **Audio & Voice-Over** (`AudioTab.tsx`, `recordingStore.ts`) | Add music tracks, sound effects, or record voice-over directly | Must-have (P0) |
| **Filters & Color Grading** (`FiltersTab.tsx`, `lutStore.ts`) | Visual look presets (LUTs) and exposure/contrast/saturation adjustments | Important (P1) |
| **Effects & Smart Overlays** (`SmartOverlaysTab.tsx`) | Visual effects (blur, glow, grain) and overlay layers | Important (P1) |
| **Transitions** (`TransitionsTab.tsx`) | Smooth blends (fade, dissolve) between two adjacent clips | Important (P1) |
| **Stickers** (`StickersTab.tsx`) | Animated/static graphics placed over video | Important (P1) |
| **Keyframes** (`src/types/keyframes.ts`) | Animate position, scale, opacity, or volume over time between two points | Important (P1) |
| **Export & Share** (`exportStore.ts`, `exportHistoryStore.ts`) | Render final video at chosen resolution/FPS and share to social apps | Must-have (P0) |
| **Send to Desktop (Phone Transfer)** (`docs/phone-transfer-architecture.md`, `TransferPanel.tsx`) | Scan QR code over local Wi-Fi (LocalSend v2) to continue editing on Clypra Desktop | Must-have (P0) |

---

## 4. UI Technology Comparison for the Clickable Prototype (Gate 1)

| Criterion | Option A: Existing Native Android Java (`mobile/android-app/`) | Option B: Capacitor 8 + React 19 + TypeScript (Dedicated Mobile Prototype) | Option C: Cross-Platform Native Toolkit (Flutter / React Native) |
|---|---|---|---|
| **Code Reuse with Desktop** | **None (0%)**. Must rewrite `Project`, `Track`, `Clip`, `Keyframe`, `Command` types in Java and maintain them separately. | **Very High (~80% schema/logic)**. Directly imports real TypeScript types (`src/types/index.ts`, `src/types/keyframes.ts`), Zustand patterns, `lucide-react` icons, and `i18next`. | **Low–Medium**. Flutter (Dart) = 0% reuse. React Native can import TS types, but is not installed in the repo. |
| **Animation Quality** | Good native `ViewPropertyAnimator`, but springs, magnifiers, and sheets require verbose boilerplate Java (and no inner classes due to `d8` bug). | **High for UI prototype**. GPU-composited CSS `transform`/`opacity` + Web Animations API / springs easily hit 60/120fps on dummy data (ASSUMPTION: to be measured in Phase 7). | **Very High** (native Skia/Impeller or Reanimated). |
| **Performance** | High native View performance; zero WebView overhead. | Smooth 60fps for UI/gestures on dummy data; WebView adds ~30–50MB RAM overhead (not suitable for zero-copy 4K Rust video per ADR-0004, which is why production uses native shells). | High native performance. |
| **iOS Support** | **None** (Android only). Cannot validate iOS HIG, safe areas, or iOS share/Live Activity flows. | **Full iOS + Android + Web/Tablet**. Uses existing `ios/` and `android/` Capacitor 8 projects already in the repo (`package.json:149-151`). | Full iOS + Android, but requires creating brand-new Xcode/Gradle projects from scratch. |
| **Effort to Build Full Prototype** | **High** (verbose raw Java Views, no layout preview, no hot reload, no tablet/foldable media queries, `d8` inner-class restriction). | **Lowest**. Hot reload in Vite, instant responsive testing (phone / large phone / tablet / portrait / landscape), Playwright automated screenshots & accessibility audits, plus real-device Capacitor APK/IPA. | **High** (new toolchain install, offline dependency risk, rejected by ADR-0004:84). |

### Gate 1 & Gate 2 Decisions — APPROVED BY OWNER
- **Chosen Architecture**: **100% Native Android (Kotlin + Jetpack Compose) and Native iOS (Swift + SwiftUI)** built together in lockstep; Capacitor is removed from the mobile roadmap.
- **Home Navigation**: **3 Bottom Tabs** (`Projects` | `Capture` | `Settings`) on phone; Navigation Rail on tablet.
- **Dark-Mode Contrast**: WCAG 2.2 AA enforced across all tokens (`#0b0e12` dark ink on `#5ab8d4` cyan Export/primary buttons in Dark mode; `#ffffff` on `#2a7d99` teal in Light mode).
- **Implication for Prototype**:
  - Both Android (`mobile/android-prototype/` — Kotlin + Jetpack Compose + Material 3) and iOS (`mobile/ios-prototype/` — Swift + SwiftUI) consume the exact same `mobile/docs/design-tokens.json`, dummy project fixtures modeled after desktop's `src/types/index.ts` & `src/types/keyframes.ts`, and identical command/history contracts.
  - Zero desktop files are touched during prototype phases.

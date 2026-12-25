# Phase 8: Engine & Data Handoff Contract

This document defines the exact contract that the real **Rust `clypra-engine`** (`mobile/crates/clypra-engine`) and native platform services must satisfy to replace the dummy layer **without changing any screen**.

---

## 1. Per-Screen Data, Command & Event Contract

| Screen / Sheet | Data Read | Commands Issued (Aligned with `src/core/history/`) | Events Expected |
|---|---|---|---|
| **Projects Hub (`Home`)** | `ProjectSummary[]`, `crashDraftProjectId`, `isLoading` | `CreateProjectCommand`, `DuplicateProjectCommand`, `DeleteProjectCommand`, `OpenProjectCommand` | `ProjectsChanged`, `ThumbnailReady(projectId)` |
| **Capture (`Camera`)** | `CameraPermissionState`, `recordingDurationSec`, `capturedClipCount` | `StartCaptureCommand`, `StopCaptureCommand`, `CommitCapturedClipsCommand` | `CameraPermissionChanged`, `CaptureSaved(assetId)` |
| **Editor (Preview + Timeline)** | `Project`, `playheadSec`, `isPlaying`, `EvaluatedScene` (`FrameRequest` v2), `selectedClipId`, `history[]` | `ImportMediaCommand`, `MoveClipCommand`, `TrimClipCommand`, `SplitClipCommand`, `DeleteClipCommand`, `DuplicateClipCommand`, `SetClipSpeedCommand`, `SetClipVolumeCommand`, `ToggleKeyframeCommand`, `UndoCommand`, `RedoCommand`, `JumpHistoryCommand` | `FramePresented(pts, latencyUs)`, `PlaybackEnded`, `AutosaveCommitted`, `MissingAssetDetected(clipId)` |
| **Media Picker Sheet** | `PhotoPermissionState`, `limitedAccess`, `MediaAsset[]` | `RequestPhotoAccessCommand`, `ImportMediaCommand(assetIds, asOverlay)` | `MediaProbed(assetId, metadata)`, `MediaCorrupt(assetId, reason)` |
| **Text / Captions Sheets** | Active text/caption clips, `isOnline` | `AddTextClipCommand`, `UpdateTextClipCommand`, `GenerateAutoCaptionsCommand`, `AddManualCaptionCommand` | `CaptionsGenerated(segments[])`, `CaptionsFailed(reason)` |
| **Audio / Voice-Over Sheet** | `MicPermissionState`, `AudioAsset[]`, `voiceOverLevel` | `ImportMediaCommand`, `StartVoiceOverCommand`, `StopVoiceOverCommand` | `MicPermissionChanged`, `VoiceOverSaved(assetId)` |
| **Filters / Color / Effects** | Selected `Clip` grading & effect fields | `UpdateColorGradeCommand`, `SetClipEffectCommand`, `ResetColorGradeCommand` | `FramePresented` (live GPU preview) |
| **Export Flow** | `ExportConfig`, `batteryPercent`, `availableStorageMb` | `StartExportCommand(config)`, `CancelExportCommand` | `ExportProgress(0..1, stage)`, `ExportCompleted(outputPath)`, `ExportFailed(reason)` |
| **Send to Desktop** | `isWifiConnected`, `DiscoveredDevice[]`, `TransferSession` | `StartLanScanCommand`, `PairViaQrCommand(url)`, `SendProjectBundleCommand(deviceId)` | `DeviceDiscovered`, `TransferApproved`, `TransferProgress(0..1)`, `TransferCompleted`, `TransferDeclined` |

---

## 2. Remote Server Catalog API Contract (Clypra Studio API — VERIFIED IN CODE)

Mobile must reuse the same server-fetched catalogs as Desktop, with **revision-pinned caching** (`revisionId` + `contentHash`) and **offline built-in fallbacks** so projects never break without Wi-Fi:

| Catalog | Desktop Source (Verified) | Mobile Sheet & UX Behavior | Offline / Error Fallback |
|---|---|---|---|
| **Text Effects & Text Templates** | `src/features/text-effects/api/textEffectsApi.ts`, `src/features/text-effects/store/effectsStore.ts`, `src/features/text-templates/instantiateTemplate.ts` | `Text & Templates Sheet` fetches categories, shows preview cards, and **bakes/snapshots** the chosen template at creation time (`revisionId` + `contentHash`). | Built-in presets + cached catalog items; remote items show cloud badge / offline banner. |
| **Caption Styles & Catalog** | `src/store/captionCatalogStore.ts`, `src/features/subtitles/captionCatalog.ts` | `Captions Sheet` fetches caption style catalog via `TextEffectsApi` + caches locally. | Built-in styles + `"Caption catalog unavailable"` banner with Retry. |
| **Text Animations & Media Animations** | `src/features/text-animations/animationCatalog.ts`, `src/features/media-animations/mediaAnimationCatalog.ts` | `Animate` tab on selected clip/text shows In/Out/Loop presets with live preview. | Cached/built-in presets. |
| **Stickers** | `src/features/stickers/api/stickersApi.ts` | `Stickers Sheet` with category chips, search, lazy preview thumbnails. | Show cached stickers + offline retry state. |
| **Filters & LUTs** | `src/features/filters/api/filtersApi.ts` | `Filters Sheet` fetches preset cards & downloads LUT/grade payload on demand. | Built-in core presets (`Cinematic`, `Warm`, `Cool`, `B&W`). |
| **Video Effects** | `src/features/video-effects/api/videoEffectsApi.ts` | `Effects Sheet` fetches effect catalog + parameter defaults. | Built-in core effects (`Blur`, `Glow`, `Grain`). |
| **Transitions** | `src/features/transitions/api/transitionsApi.ts` | `Transition Picker` (between two adjacent clips) fetches transition presets. | Built-in `Fade` / `Dissolve`. |
| **Audio Library (Music & SFX)** | `src/features/audio-library/api/audioLibraryApi.ts` | `Audio Sheet` streams preview snippet, downloads full track into project cache when added. | Show already-downloaded tracks + offline banner. |
| **Stock Clips / Media** | `src/features/clips/api/clipsApi.ts` | `Media Picker → Library` tab fetches curated clips & downloads on selection. | Device Photo Picker always works offline. |
| **Shared Media Resolution** | `src/lib/api/catalogMedia.ts`, `src/lib/api/apiUtils.ts` | Single HTTP/cache client on Android (Kotlin) & iOS (Swift) handling base URL, auth headers, disk LRU cache, and `revisionId`/`contentHash` invalidation. | Serve stale cached preview cleanly with subtle offline badge. |

---

## 3. Dummy-to-Real Replacement Map

| Dummy Component in Prototype | Real Production Replacement |
|---|---|
| `DummyFixtures.initialProjects()` + in-memory `projects` | SQLite / JSON project store (`Project` schema from `src/types/index.ts`) + disk thumbnail cache (`ThumbnailCache`) |
| `DummyPreviewCanvas` (colored boxes + overlays) | Rust `clypra-engine` (`clypra_engine_load_scene_json` + `clypra_engine_render_to_surface` on `SurfaceView` / `CAMetalLayer`) |
| 30fps Compose/SwiftUI `delay(33ms)` ticker | Single native `PlaybackClock` driven by audio/display sync (Invariant 1) |
| `DummyFixtures.mediaLibrary` | Android Photo Picker (`PickMultipleVisualMedia`) + iOS `PHPickerViewController` + `MediaMetadataRetriever` / `AVAsset` probe |
| Simulated `ExportStage` loop | Rust FFmpeg/MediaCodec/AVAssetWriter export pipeline + Android `ForegroundService` / iOS `BGProcessingTask` + `ActivityKit` Live Activity |
| Simulated `TransferStage` loop | LocalSend v2 LAN client (`docs/phone-transfer-architecture.md`, port `53317`, UDP multicast `224.0.0.167:53317` + `/qr`) |
| Mock `CaptureView` / `VoiceOver` | Android CameraX + `MediaRecorder` / iOS `AVCaptureSession` + `AVAudioRecorder` |

---

## 3. Open Questions & Top 10 Risks

### Open Questions
1. Should the project bundle format sent over LocalSend v2 to Desktop zip media assets inline or send a manifest + streamed media files?
2. Should Auto Captions run on-device via `whisper-rs` (offline-capable, larger app binary) or hybrid?
3. What minimum Android API (`24` vs `26`) and iOS version (`16.0` vs `17.0`) will production target?

### Top 10 Risks
1. **Android/iOS schema drift**: Native Kotlin and Swift models must be kept in sync with desktop `src/types/index.ts` (mitigate with JSON Schema / codegen or golden round-trip tests).
2. **Thermal throttling on 4K multi-track preview**: Stacked video layers on mid-range phones can drop below 30fps without proxy/half-res preview tiering.
3. **FFmpeg LGPL / App Store compliance**: Statically linked FFmpeg needs legal review (flagged in `ADR-0004:70-72`).
4. **Background export OS kills**: Android 14/15 `mediaProcessing` foreground service time limits and iOS background task expiry on long exports.
5. **Android predictive back gesture conflicts**: Left-edge trim handles must register `setSystemGestureExclusionRects` to avoid accidental back navigation.
6. **Mixed EXIF / video rotation metadata**: Portrait photos and phone videos can stretch or flip if pre-rotation dimensions aren't normalized (already caught & fixed in `engine.rs`).
7. **Memory pressure from high-MP photos & filmstrips**: Uncapped 12–48MP bitmaps can OOM mobile GPUs (must cap preview textures ≤1920–2048px and use LRU eviction).
8. **iOS Limited Photo Library access**: Users selecting "Limit Access" need a clear in-app "Select More" affordance so missing photos don't look like a bug.
9. **Local Wi-Fi AP isolation**: Hotel/office Wi-Fi networks often block UDP multicast for Send to Desktop (QR code direct HTTP fallback is essential).
10. **Gradle / JDK toolchain alignment**: OpenJDK 25 requires Gradle 9.x; pin a reproducible JDK (17 or 21) in CI and developer setup docs.

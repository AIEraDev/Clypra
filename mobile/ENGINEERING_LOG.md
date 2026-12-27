# Clypra Mobile Engineering Log (Issues, Root Causes & Solutions)

> Append-only record of real defects, platform quirks, root causes, and verified fixes encountered while building Clypra Mobile (`mobile/`) on `feat/mobile-engine-sandbox`.
> Intended for engineers and AI agents to understand **why** decisions were made and avoid repeating solved pitfalls.

---

## Format for New Entries
```markdown
### [YYYY-MM-DD] Short Title
- **Symptom**: What was observed on device/build.
- **Root Cause**: Exact code/platform/spec cause verified in source or logs.
- **Solution**: Concrete fix applied and files changed.
- **Verification**: How it was verified.
```

---

## 2026-12-05 — Android Bring-up, Engine Integration & UI

### 1. JNI Return Code Mismatch (`ERR_SKIPPED_INVALID_CONTRACT` / `0` Treated as `false`)
- **Symptom**: `clypra_engine_attach_android_window` and `clypra_engine_load_scene_json` reported `ERR` in the Android UI even when returning `0`.
- **Root Cause**: `clypra_engine_*` C ABI functions return `int32_t` where `0 == success`, but the initial JNI shim stored the return value in a `bool` (`0 == false`).
- **Solution**: Updated `mobile/android-app/jni/clypra_android_jni.c` to check `rc == 0 ? "OK" : "ERR"` for all `int32_t` FFI functions.
- **Verification**: Verified `Attach=OK`, `Scene=OK`, `Render=OK` on Galaxy S22 (`SM_G9910`).

### 2. `FrameRequest` v2 Contract Validation Failures
- **Symptom**: `clypra_engine_load_scene_json` failed with `JSON_MISSING_FIELD_ASSET_ID`, `JSON_MISSING_FIELD_CONTRACT_VERSION`, and `JSON_MISSING_FIELD_REQUEST_ID`.
- **Root Cause**: The initial Android JSON payload used an ad-hoc schema instead of the canonical `FrameRequest` v2 schema in `mobile/crates/clypra-engine-api/src/scene.rs` (`contractVersion: 2`, `requestId`, `frameTime: { frameIndex, ticks, timescale }`, `project`, `outputWidth`, `outputHeight`, `quality`, `colorPolicy`, `renderGraphVersion`, `generation`).
- **Solution**: Aligned `EditorActivity.buildSceneJson()` with `clypra-engine-ffi/tests/ffi_smoke.rs`.
- **Verification**: Confirmed `Scene=OK` and live `decode_attempts > 0` on Galaxy S22.

### 3. `d8` (`R8_8.2.2-dev`) `NullPointerException` on Java Inner Classes
- **Symptom**: `d8` crashed during DEX conversion with `NullPointerException: Cannot invoke "String.length()" because "<parameter1>" is null` on `EditorActivity$1.class` / inner classes when compiled with OpenJDK 25 `javac`.
- **Root Cause**: Android build-tools `34.0.0` `d8` (`R8_8.2.2-dev`) hits an internal metadata bug on anonymous/inner classes emitted by newer JDKs.
- **Solution**: Avoided anonymous/nested inner classes in `EditorActivity.java` by having `EditorActivity` implement `SurfaceHolder.Callback`, `Runnable`, and `TextWatcher` directly.
- **Verification**: `bash mobile/scripts/build-android-app.sh release` succeeds cleanly.

### 4. APK Update Signature Mismatch (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`)
- **Symptom**: `adb install -r` failed with `INSTALL_FAILED_UPDATE_INCOMPATIBLE` across rebuilds.
- **Root Cause**: `build-android-apk.sh` regenerated `debug.keystore` inside `mobile/target/` which was wiped by `rm -rf "$OUT_DIR"`.
- **Solution**: Stored `debug.keystore` persistently at `mobile/android-app/debug.keystore` in `build-android-app.sh`.
- **Verification**: Incremental `adb install -r` succeeds across rebuilds.

### 5. Portrait Phone Video Rendered Rotated / Upside Down
- **Symptom**: Portrait `9:16` phone videos (with container rotation metadata `90°`/`270°`) initially rendered sideways, and then upside down when positive radians were passed.
- **Root Cause**:
  1. FFmpeg 8.0 stores display rotation in packet/stream display matrix side-data rather than legacy `stream.metadata().get("rotate")`.
  2. `MultiTrackCompositor` (`multi_track_composer.rs`) applies counter-clockwise positive radians in NDC/canvas space, so clockwise display rotation `deg` requires `-deg.to_radians()`.
- **Solution**:
  - `EditorActivity.java` reads `MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION`, swaps `w`/`h` for `90`/`270` aspect fit, and passes `"rotation": videoRotationDeg` in `videoLayers`.
  - `mobile/crates/clypra-engine/src/engine.rs` falls back to `layer.rotation` and passes `rotation_rad: -(layer.rotation_deg as f32).to_radians()` into `LayerTransform`.
- **Verification**: Portrait `9:16` video renders upright and aspect-fitted on Galaxy S22 (`commit 2a00a94f`).

### 6. Washed-Out / Milky White Contrast on Paused `wgpu` Preview
- **Symptom**: Paused/initial `wgpu` preview frame had a milky white contrast over the video, while playing frames looked normal.
- **Root Cause**: Double-gamma encoding. `surface_presenter.rs` configures the swapchain surface as `Rgba8UnormSrgb` / `Bgra8UnormSrgb`, while `engine.rs` created the CPU-decoded `sws_scale` RGBA texture as `wgpu::TextureFormat::Rgba8Unorm` (linear). The GPU therefore applied linear-to-sRGB gamma encoding a second time to already-sRGB pixels.
- **Solution**: Changed the decoded CPU layer texture descriptor in `mobile/crates/clypra-engine/src/engine.rs` from `Rgba8Unorm` to `wgpu::TextureFormat::Rgba8UnormSrgb`.
- **Verification**: Paused `wgpu` preview matches hardware `MediaPlayer` color accuracy 1:1 on Galaxy S22 (`commit 614b83c6`).

### 7. Slow Playback & Main-Thread Stalls
- **Symptom**: Playback stuttered on ARM64 Android.
- **Root Cause**:
  1. Initial builds used `dev` (unoptimized) Rust profile and ran `loadScene` + `renderToSurface` synchronously on the Android UI thread.
  2. `engine.rs` called `PortableVideoDecoder::open` on every frame instead of reusing the open decoder.
  3. Per-frame CPU software decode + `sws_scale` + `queue.write_texture` cannot match hardware `MediaCodec` throughput for 60fps playback.
- **Solution**:
  - Built `clypra-engine-ffi` with `--release`, offloaded `EditorActivity` frame rendering to `renderExecutor` with `renderInFlight` coalescing.
  - Added `decoder_cache` on `EngineInner` in `engine.rs` to reuse `PortableVideoDecoder` across sequential frames (`commit fd479ed6`).
  - Wired hardware-accelerated `MediaPlayer` → `SurfaceView` during active playback, handing back to `clypra-engine` (`wgpu`) on pause/scrub (`commit 66b5bf0a`).
- **Verification**: Smooth 60fps playback and accurate paused/scrubbed frames on Galaxy S22.

### 8. Timeline Touch Interception Blocked Clip Selection
- **Symptom**: Tapping a clip on the timeline jumped the playhead instead of selecting the clip.
- **Root Cause**: `timelineArea.setOnTouchListener` intercepted `ACTION_DOWN` across the entire timeline height.
- **Solution**: Restricted `ACTION_DOWN` scrubbing in `EditorActivity.java` to the top ruler band (`y <= dp(34)`), letting taps below pass through to clip views.
- **Verification**: Tapping clips toggles selection reliably without moving the playhead.

### 9. Bottom Drawer 1-Frame Flash & Recent Projects Not Refreshing on Back
- **Symptom**: Long-press bottom drawer flashed at `translationY = 0` for 1 frame before sliding up; returning from `EditorActivity` to `HomeActivity` did not show newly created projects.
- **Root Cause**:
  1. `View.VISIBLE` was set before `post()` measured `getHeight()` and set `translationY(h)`.
  2. `HomeActivity` only loaded `SharedPreferences("clypra_prefs")` in `onCreate()`, not `onResume()`.
- **Solution**:
  1. Set `projectDrawer.setAlpha(0f)` before `View.VISIBLE`, then `setTranslationY(h)` + `setAlpha(1f)` inside `post()`.
  2. Extracted `refreshRecentProjects()` and called it from both `onCreate()` and `onResume()` in `HomeActivity.java`.
- **Verification**: Verified smooth drawer slide-in/out and immediate recent project refresh on Galaxy S22.

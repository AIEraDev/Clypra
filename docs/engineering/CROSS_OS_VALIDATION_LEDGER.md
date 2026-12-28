# Cross-OS Integration & Validation Ledger (macOS vs Windows vs Linux)

> **Purpose:** Single source of truth listing **every subsystem and logic path** in Clypra that is currently **integrated and/or hardware-validated on macOS only**, and explicitly needs **Windows and/or Linux** implementation, parity work, or real-hardware validation.
> **Rule (Invariant 11):** Never assume success on macOS proves readiness on Windows or Linux. Update this ledger whenever a subsystem is ported or hardware-verified on another OS.
> **Related:** [`platform-compatibility.md`](./platform-compatibility.md), [`ARCHITECTURAL_RULES.md`](./ARCHITECTURAL_RULES.md).

---

## Status Legend

- **Validated (macOS M1):** Implemented and empirically verified on real Apple Silicon hardware (often backed by `dev_logs`).
- **Implemented (Unverified):** Code path exists behind `#[cfg(target_os = "...")]` or OS branch, compiles in CI/typecheck, but has **NOT** been verified on real target hardware yet.
- **Fallback Only:** Uses generic software/CPU fallback path; lacks hardware-accelerated parity with macOS.
- **macOS-Only:** Feature or optimization currently exists exclusively on macOS (`#[cfg(target_os = "macos")]`).

---

## Master Cross-OS Validation Matrix

| # | Subsystem / Logic | Primary Code Locations | macOS | Windows | Linux | What Needs Windows / Linux Validation or Work |
|---|---|---|---|---|---|---|
| 1 | **Zero-Copy Hardware Video Decode & GPU Texture Import** | `src-tauri/src/filmstrip_engine/decoder/mod.rs`, `src-tauri/src/wgpu_compositor/metal_import.rs`, `src-tauri/src/wgpu_compositor/dxgi_import.rs` | Validated (VideoToolbox + `CVPixelBuffer` → `IOSurface` → Metal) | Implemented (Unverified: D3D11VA + `ID3D11Texture2D` → DXGI shared handle → DX12) | Fallback Only (CPU NV12 upload; no VAAPI zero-copy yet) | Verify DXGI shared-texture import on NVIDIA, AMD, and Intel iGPU on Windows 11 (NV12 alignment, color space, multi-GPU adapter mismatch). Design VAAPI/Vulkan DMA-BUF import for Linux. |
| 2 | **Zero-Copy Reverse GOP & Keyframe Texture Caches** | `src-tauri/src/filmstrip_engine/decoder/mod.rs` (`metal_gop_cache`, `keyframe_metal_cache`, `playback_catchup_exceeded`, 40ms budgeted decode) | Validated (12-frame `metal_gop_cache`, 16-frame `keyframe_metal_cache`, 40ms budgeted shuttle) | **macOS-Only** (`decode_frame_dxgi_windows` lacks `dxgi_gop_cache`, `keyframe_dxgi_cache`, and 40ms budgeted shuttle loop) | Fallback Only (uses 64-entry `raw_nv12_cache`; lacks 40ms budgeted shuttle loop) | Port bounded 40ms shuttle budget, `playback_catchup_exceeded`, and GOP/keyframe handle caching to `decode_frame_dxgi_windows` (Windows) and `decode_frame_raw_nv12_with_options` (Linux). |
| 3 | **Raw Shuttle `AVDISCARD_NONREF` Fast-Path** | `src-tauri/src/filmstrip_engine/decoder/mod.rs` (`select_decoder_skip_frame_mode`, `apply_skip_frame_mode`) | Validated (unit-tested; ready for `dev_logs` on uncached 4K) | Implemented (Unverified on D3D11VA) | Implemented (Unverified on FFmpeg SW/VAAPI) | Verify D3D11VA on Windows and VAAPI/SW on Linux respect `AVDISCARD_NONREF` cleanly without reference-frame corruption or green frames when switching `4×` → `1×` → pause. |
| 4 | **All-Intra Edit Proxy Transcoding (`540p` / `720p`)** | `src-tauri/src/commands/media/asset.rs` (`get_or_create_edit_proxy`) | Validated (4-way parallel zero-copy `scale_vt` + `h264_videotoolbox` + concat; ~52s for 4m19s 4K on M1) | Implemented (Unverified: single-stream `h264_nvenc` → `h264_qsv` → `h264_amf` → `libx264`) | Fallback Only (single-stream `libx264 -preset ultrafast -tune fastdecode`) | Benchmark and validate `h264_nvenc` / `h264_qsv` / `h264_amf` `-g 1 -bf 0` flags on real Windows GPUs (verify NVENC B-frame/GOP syntax across driver versions); consider multi-chunk parallel encode on Windows if >100s. Validate Linux `libx264` CPU load. |
| 5 | **Playback-Aware Proxy Yielding (Process Suspend/Resume)** | `src-tauri/src/commands/media/asset.rs` (`set_edit_proxy_paused`, `signal_edit_proxy_pid`), `src/core/media/proxyRegistry.ts`, `src/core/runtime/ProjectSession.ts` | Validated (`SIGSTOP` / `SIGCONT` + async `Notify` gate + TS queue yield) | Partial (TS queue yield + async `Notify` gate work; **in-flight FFmpeg child suspend is Unix-only**) | Implemented (Unverified: `SIGSTOP`/`SIGCONT` works on POSIX, needs live test) | On Windows, `signal_edit_proxy_pid` is currently a no-op for already-spawned FFmpeg processes (only pre-spawn gate and TS queue pause). Add Windows process priority throttling (`BELOW_NORMAL_PRIORITY_CLASS`) or safe `NtSuspendProcess`/JobObject suspension and verify on Windows. |
| 6 | **Native GPU Preview Surface & Child Window Attachment** | `src-tauri/src/commands/native_surface/runtime.rs`, `config.rs`, `src-tauri/src/wgpu_compositor/adapter_selector.rs`, `session.rs`, `preview_capabilities.rs` | Validated (`CAMetalLayer` / `NSView` child attachment, HiDPI backing scale, resize/reposition) | Implemented (Unverified: Win32 `HWND` + DX12 swapchain) | Implemented (Unverified: X11/Wayland + Vulkan/GLES fallback) | Validate Win32 child `HWND` DPI scaling (125%/150%/200%), multi-monitor drag, minimize/restore swapchain recreation, and Wayland/X11 surface lifecycle on Linux. |
| 7 | **Native UI Thread Safety (Invariant 16)** | `src-tauri/src/lib.rs`, `src-tauri/src/commands/native_surface/runtime.rs` | Validated (AppKit main-thread dispatch via `run_on_main_thread`) | Implemented (Unverified: Win32 `HWND` thread affinity) | Implemented (Unverified: GTK main-loop dispatch) | Verify zero Win32 message-pump deadlocks (`SetWindowPos` / `ShowWindow` on main thread) and zero GTK thread-safety assertions on Linux. |
| 8 | **Hardware Export Video Encoding** | `src-tauri/src/commands/native_export/encoder.rs`, `executor.rs` | Validated (`h264_videotoolbox`, `hevc_videotoolbox`, software fallback) | Implemented (Unverified: `h264_nvenc`, `h264_qsv`, `h264_amf`, software fallback) | Fallback Only (`libx264` / `libx265`) | Test 720p, 1080p, and 4K hardware export on Windows (NVIDIA/AMD/Intel) and verify color range, bitrate, audio sync, and cancellation (`kill`). |
| 9 | **Browser-Playable Codec & Stream-Copy Heuristics** | `src-tauri/src/commands/media/asset.rs` (`is_browser_playable_video`, `can_stream_copy_video`, `is_browser_playable_audio`) | Validated (HEVC, ProRes, HW AV1 on M3+, AC3/EAC3 enabled on macOS WebKit) | Conservative (`h264`/`vp8`/`vp9` only; HEVC/ProRes/AV1/AC3/EAC3 disabled) | Conservative (`h264`/`vp8`/`vp9` only) | Verify WebView2 (Chromium on Windows) HEVC/AV1/AC3 playback matrix and keep fallback transcode reliable when codecs are absent. |
| 10 | **Native Audio Engine & Hardware Clock Authority** | `src-tauri/src/audio/`, `src/core/audio/nativeAudioPreviewController.ts` | Validated (CPAL CoreAudio, 12s fast-start window, WSOLA pitch-preserved shuttle) | Implemented (Unverified: CPAL WASAPI shared mode) | Implemented (Unverified: CPAL ALSA / PulseAudio / PipeWire) | Validate WASAPI sample-rate conversion (44.1kHz vs 48kHz), Bluetooth headset hot-swap, and PipeWire/ALSA underrun recovery on Linux. |
| 11 | **Local AI Transcription (Whisper.cpp)** | `src-tauri/src/commands/media/transcribe.rs` | Validated (Whisper.cpp + Metal GPU acceleration) | Implemented (Unverified: CPU / Vulkan / CUDA build flags) | Implemented (Unverified: CPU) | Verify model loading, memory footprint, and transcription speed on Windows and Linux without Metal. |
| 12 | **Sidecar Binary Resolution (`ffmpeg` / `ffprobe`)** | `src-tauri/src/commands/binary_resolver/target.rs`, `resolver.rs`, `executable_check.rs` | Validated (macOS `.app/Contents/MacOS/` sidecar + PATH resolution) | Implemented (Unverified: `.exe` suffix, `CREATE_NO_WINDOW`, Windows installer paths) | Implemented (Unverified: `.deb`/AppImage sidecar paths) | Validate packaged `.msi`/NSIS installer on Windows and `.deb`/AppImage on Linux resolve bundled `ffmpeg` without console window flashes. |
| 13 | **OS Permissions & Privacy Prompts** | `src-tauri/src/commands/permissions.rs` | Validated (macOS TCC microphone/camera/screen checks) | Implemented (Unverified: Windows capability/device checks) | Stub / No-op | Validate Windows microphone recording permissions (Voiceover) and Linux PipeWire/PulseAudio capture permissions. |
| 14 | **Cold-Start Metrics, Transfer & Frontend Platform Profiles** | `src-tauri/src/cold_start/os.rs`, `src-tauri/src/commands/transfer/filesystem.rs`, `src-tauri/src/transfer/device.rs`, `src/core/media/proxyPolicy.ts`, `src/lib/platform/windowPlatform.ts` | Validated (`proxyPolicy.ts` macOS profile, macOS transfer server, RSS probes) | Implemented (Unverified: Windows `proxyPolicy` profile, Windows Firewall LAN transfer, Win32 memory probes) | Implemented (Unverified: Linux `proxyPolicy` profile, `/proc` memory probes) | Verify Windows Defender Firewall prompt for LAN/mobile sharing, `navigator.userAgent` platform detection in WebView2/WebKitGTK, and cold-start RSS measurement accuracy. |

---

## Priority Validation Roadmap (Before Cross-OS Release)

### Priority 1 — Windows Real-Hardware Verification (Required before Windows GA)
1. **Native Preview Surface (`DX12` + `dxgi_import.rs`):** Run 4K H.264/HEVC playback, resize, multi-monitor DPI scaling, and `J`/`K`/`L` shuttle on NVIDIA, AMD, and Intel iGPU.
2. **Decoder Parity (`decode_frame_dxgi_windows` — Release 17 risk):** Port the 40ms budgeted high-speed shuttle loop, `playback_catchup_exceeded`, and DXGI GOP/keyframe handle cache from `decode_frame_metal_macos`. **Uncompiled/untested Windows edit (2026-12-28):** `decode_frame_dxgi_windows` in `src-tauri/src/filmstrip_engine/decoder/mod.rs` was updated alongside `raw_nv12` and `metal` to cache `cached_actual_pts` (actual decoded `frame_pts`) instead of truncated requested `target_pts`. Must be compiled and verified on Windows before Release 17.
3. **Edit Proxy on Windows (`asset.rs`):** Verify `h264_nvenc` / `h264_qsv` / `h264_amf` all-intra output and add Windows in-flight FFmpeg pause/priority yielding (`BELOW_NORMAL_PRIORITY_CLASS` or process suspend).
4. **CPAL WASAPI Audio:** Verify 12s fast-start audio chunking, shuttle pitch preservation, and audio device hot-plug on Windows 11.

### Priority 2 — Linux Real-Hardware Verification
1. **Wayland & X11 Native Surface:** Verify `wgpu` surface creation and fallback behavior on Ubuntu/Fedora (Wayland + XWayland).
2. **Decode & Proxy:** Verify `AVDISCARD_NONREF`, `SIGSTOP`/`SIGCONT` proxy yielding, and `libx264` all-intra proxy CPU impact.
3. **Audio (PipeWire / PulseAudio):** Verify CPAL clock stability and voiceover recording.

---

## How to Update This Ledger

Whenever you:
- Add a new `#[cfg(target_os = "...")]` or OS-specific branch in Rust or TypeScript → **add or update a row in the Master Matrix** in the same PR.
- Verify a Windows or Linux path on real hardware → change its status from `Implemented (Unverified)` to `Validated (<hardware/OS details>)` and link the evidence or test run.

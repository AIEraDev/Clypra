# Edit Proxy & High-Speed Shuttle Architecture

This document records the architecture, invariants, and verified performance outcomes for Clypra's automatic all-intra edit proxy pipeline, single-settle native seeking, and `J`/`K`/`L` shuttle decoding.

## 1. Problem Context

Long-GOP 4K media (H.264/HEVC) cannot sustain real-time `2×`/`4×` forward shuttle (`L`), reverse shuttle (`J`), or instant random seeks when decoded synchronously from the original container:

- **Forward `2×`/`4×` (`L`) without proxies:** Playhead advances faster than a single-stream 4K decoder (~20ms/frame), causing unbounded catch-up lag or keyframe-slideshow stalls.
- **Reverse (`J`) without proxies:** Stepping backward requires seeking to the prior keyframe and decoding the entire GOP forward on every frame (`75–168ms`/frame, `~6–10 fps`).
- **Double-settle on seek:** Switching the persistent native render session's `outputWidth`/`outputHeight`/`quality` between `proxy` and `full` during seeks rebuilt GPU pipelines twice and cancelled lookahead prefetches.

## 2. Architectural Design

### 2.1 OS-Aware Smart All-Intra Edit Proxies (`540p` & `720p`)
- **OS Platform Profiles ([`proxyPolicy.ts`](../../src/core/media/proxyPolicy.ts)):** Isolates OS-specific defaults while keeping timeline and export semantics 100% platform-identical (Invariant 11):
  - **macOS (Apple Silicon / VideoToolbox):** Default **`540p`** (`720p` opt-in in Settings), 100% GPU zero-copy pipeline (`-hwaccel videotoolbox -hwaccel_output_format videotoolbox_vld` + `scale_vt` + `h264_videotoolbox` baseline, `2500k` at 540p / `4500k` at 720p) with **4-way parallel segmented transcode + lossless concat** for clips `>= 60s` (`81s → 52s` on M1, zero CPU scaling load). `long_form` threshold `>= 60s`.
  - **Windows (DX12 / D3D11VA):** Default **`540p`**, GPU encoder ladder (`h264_nvenc` → `h264_qsv` → `h264_amf` → `libx264`), `long_form` threshold `>= 45s`.
  - **Linux:** Default **`540p`**, `libx264 -preset ultrafast -tune fastdecode`, `long_form` threshold `>= 45s`.
- **Media Categorization (`classifyProxyMediaCategory`):**
  - `uhd_4k_plus` (`> 1080p` / 4K+) and `long_form` (`>= OS threshold`) are automatically proxied in **`Auto`** mode; `standard_hd` (short `<= 1080p`) is skipped in `Auto` mode and proxied in **`Always`** mode; `non_video` (audio/image/unhydrated) is never proxied.
- **Rust generator:** [`get_or_create_edit_proxy`](../../src-tauri/src/commands/media/asset.rs) encodes video-only all-intra (`-g 1 -bf 0`, `-an -sn`) MP4 proxies at `540p` or `720p` into `UnifiedDiskCacheManager` (`CacheNamespace::PreviewProxies`) with atomic `.tmp.<uuid>.mp4` → rename writes and per-path single-flight locking (`PREVIEW_PROXY_LOCKS`). Each resolution is cached independently (`build_edit_proxy_cache_key`).
- **Runtime registry & silent background UX:** [`proxyRegistry.ts`](../../src/core/media/proxyRegistry.ts) maintains per-resolution mappings (`${path}@${height}p`) with bounded background concurrency (`1`).
  - Proxies generate silently at **media import** ([`useMediaImport.ts`](../../src/hooks/useMediaImport.ts)) and **pre-mount project open** ([`ProjectSession.ts`](../../src/core/runtime/ProjectSession.ts)), with no distracting proxy setup spinner on the timeline toolbar. Users can configure **Proxy Mode**, **Proxy Resolution (`540p` / `720p`)**, and **Proxy Policy (`Auto` / `Always`)** in **Settings → Editor** ([`EditorTab.tsx`](../../src/components/settings/EditorTab.tsx)).
  - **Export isolation (Invariant 8):** Proxy path resolution occurs exclusively in [`nativeVideoPreview.ts`](../../src/components/editor/preview/nativeVideoPreview.ts) (`buildNativeFrameRequest`). Export pipelines never consult `proxyRegistry` and always read original source assets.
  - **Pre-editor startup bootstrap:** [`settingsStore.ts`](../../src/store/settingsStore.ts) (`version: 5` migration + `initSettings()` / `onRehydrateStorage`) configures the OS-aware proxy profile on app boot—for both first-time and upgrading users—before the editor opens, while preserving explicit user overrides on subsequent launches. [`ProjectSession.ts`](../../src/core/runtime/ProjectSession.ts) kicks off `ensureEditProxiesForAssets()` immediately on project open (before `NativeProgramPreview` mounts) so cached on-disk proxies resolve immediately.
  - **Session hygiene (Invariant 2):** In-memory mappings are cleared on project close in [`ProjectStateReset.ts`](../../src/core/runtime/ProjectStateReset.ts) while on-disk cached proxies remain in `UnifiedDiskCacheManager` for instant reload.

### 2.2 Canonical Persistent Render Session & Per-Demand Quality
- [`NativePlaybackFrameDemand`](../../src-tauri/src/native_core/contracts.rs) and [`createNativePlaybackFrameDemand`](../../src/lib/platform/nativeCore.ts) carry optional per-demand `quality` and `allowKeyframeApprox` overrides applied in [`render_session.rs`](../../src-tauri/src/commands/native_playback/render_session.rs) (`materialize_request`).
- [`NativeProgramPreview.tsx`](../../src/components/editor/preview/NativeProgramPreview.tsx) anchors `ensureNativePlaybackRenderSnapshot` to the canonical full `renderTarget` (`getNativeRenderTarget(state, false)`), eliminating `295×166` ↔ `590×332` session thrashing and double `paused-settle` on seeks.
- The redundant toolbar Preview Quality Quick Picker (`Full/High/Medium/Proxy` dropdown) was removed in favor of the automatic Proxy Mode toggle.

### 2.3 Non-Proxy Fallback Resilience (Original Media)
When Proxy Mode is disabled or while a proxy is still generating:
- **Budgeted high-speed forward decode (`>= 2×`):** [`decode_frame_metal_macos`](../../src-tauri/src/filmstrip_engine/decoder/mod.rs) caps high-speed playback decode to a `40ms` per-tick budget and resyncs via keyframe seek only when more than `1.0s` behind (`playback_catchup_exceeded`), preventing unbounded lag freezes.
- **macOS Metal zero-copy caches:** Bounded `metal_gop_cache` (12 frames) for backward exact decode and `keyframe_metal_cache` (16 frames) for paused keyframe-approx scrubs.
- **LookaheadMiss bypass:** [`present_native_frame_internal`](../../src-tauri/src/commands/native_preview/mod.rs) excludes `allow_keyframe_approx == Some(true)` from `playback_lookahead_miss` drops so high-speed shuttle falls through to on-demand decode.

## 3. Verified `dev_logs` Benchmarks (macOS Apple Silicon, 4K 04:19 MP4)

Measured from local `dev_logs` sessions (`session-1797414778854` before vs `session-1797417055094` with active 540p all-intra proxy):

| Metric | Before (4K Long-GOP) | After (540p All-Intra Proxy) |
|---|---|---|
| `L` (`1×`/`2×`/`4×`) presented FPS | 0–2 fps freeze (30s stall) | **60–62 fps sustained** (50+ sec) |
| `L` median decode latency | 95–1,541ms (max 3,140.7ms) | **2.9–3.9ms** (overall `p50 = 3.99ms`, `max = 129.82ms`) |
| `J` (`-1×`/`-2×`/`-4×`) presented FPS | 6–10 fps (`78–168ms`/frame) | **25–34 fps** (`~14.3ms` median decode) |
| Random click-seek decode | 493–867ms | **0.31–2.73ms** (`15–19ms` max) |
| Persistent session snapshot swaps per seek | 2 (`295×166` ↔ `590×332`) | **0** (single canonical snapshot) |
| Audio fast-start (`syncNativeAudioTimeline`) | 9,359ms (pre-chunking) | **2.0ms** (warm) / **492–669ms** (cold) |

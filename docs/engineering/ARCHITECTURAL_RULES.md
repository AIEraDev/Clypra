# Clypra Architectural Rules (Human & AI Agent Standard)

> **Audience:** Human engineers (design reviews, onboarding, PR audits) and AI coding agents (autonomous implementation & verification).
> **Authority:** Canonical operational guide complementing [`AGENTS.md`](../../AGENTS.md) and [`architecture-invariants.md`](./architecture-invariants.md).
> **Related:** Every macOS-only or unvalidated cross-OS implementation detail is tracked in [`CROSS_OS_VALIDATION_LEDGER.md`](./CROSS_OS_VALIDATION_LEDGER.md).

---

## 1. Core Engineering Philosophy

1. **Solve architecturally, never patch symptoms.** When a frame stalls, audio drifts, or a cache deadlocks, trace the root cause end-to-end across Tier 1 (React/TS), IPC, and Tier 3 (Rust/FFmpeg/wgpu) before editing.
2. **Evidence over intuition.** Performance and playback claims must be backed by empirical `dev_logs` (`~/Library/Application Support/com.deenminder.clypra/dev_logs/` on macOS) or deterministic automated tests. Compilation and passing mocks are never proof of runtime smoothness.
3. **One canonical authority per domain.** Never create duplicate clocks, duplicate render caches, or parallel state stores.
4. **Cross-platform semantics, localized adapters.** Timeline math, project files, and editing behavior must be 100% OS-agnostic. Platform differences (Metal vs DX12, VideoToolbox vs D3D11VA/NVENC, AppKit vs Win32/GTK) belong strictly inside localized native adapters.

---

## 2. Three-Tier Compute Boundary

| Tier | Runtime | Owns | Strictly Forbidden |
|---|---|---|---|
| **Tier 1 (UI / Main Thread)** | React 19 + TypeScript + Zustand | User interaction, layout, `EvaluatedScene` dispatch, command execution | Heavy CPU loops, synchronous file I/O, per-frame `console.log`, unbatched IPC in `requestAnimationFrame` |
| **Tier 2 (Web Workers)** | Dedicated JS Workers | Waveform bucketing, scopes, heavy JSON/SVG parsing | Direct DOM access, mutating Zustand stores directly, leaking workers without `{ type: "DISPOSE" }` |
| **Tier 3 (Native Core)** | Rust + Tauri v2 + FFmpeg 8 + wgpu 24 + CPAL | Hardware video decode, GPU compositing, audio hardware playback, disk caching, export, proxy transcoding | Blocking the UI thread, calling AppKit/Win32/GTK from Tokio workers, mutating frontend state |

---

## 3. Non-Negotiable Domain Rules

### 3.1 Playback, Time & Transport
- **Single Time Source:** `src/core/playback/PlaybackClock.ts` is the sole session authority for playback time. Never create secondary `setInterval` or RAF playback clocks.
- **Scrub/Seek Auto-Pause:** Scrubbing or click-seeking during playback must pause transport cleanly and never unexpectedly autoplay.
- **Two-Phase Seeking:** Scrub drags emit lightweight keyframe-approximate preview frames; exact frame settle triggers once after debounce (`150ms`) on scrub release.

### 3.2 Timeline State & Scene Evaluation
- **EvaluatedScene Currency:** All renderers (native preview, web fallback, export, filmstrip) consume immutable `EvaluatedScene` snapshots from `evaluateTimelineSceneCached()`. Render loops must **never** read `timelineStore.getState()` directly.
- **Command-Pattern Undo:** Every undoable timeline mutation must flow through `useHistoryStore.getState().execute(command)` (or `beginTransaction` / `commitTransaction`).
- **Async Asset Hydration:** `MediaAsset.path` may be `""` until probing finishes. Always guard Rust IPC calls against empty paths.

### 3.3 Native GPU Preview & Decoding
- **Native Surface Default:** Native GPU preview (`wgpu` Metal on macOS, DX12 on Windows) is the default presenter. `VITE_CLYPRA_NATIVE_SURFACE=0` forces DOM/canvas fallback. Always verify the active runtime presenter rather than assuming from env vars.
- **Canonical Render Target:** Persistent native sessions use the full canonical `renderTarget` (`getNativeRenderTarget(state, false)`) to avoid double-settle resolution thrashing on seek.
- **Closure-Guarded Render Loops:** `NativeProgramPreview.tsx` guards async render loops with epoch counters and resets `renderInFlight = false` across **all** exit paths (`try/finally`).
- **High-Speed Shuttle Fast-Path (`>= 2×`):**
  - Frontend marks `allow_keyframe_approx = true` on `>= 2×` playback demands.
  - Native preview skips 1× sequential lookahead and bypasses `LookaheadMiss` / `LateForAudio` frame drops for approximate shuttle demands.
  - `VideoDecoder` enables `AVDISCARD_NONREF` during forward high-speed shuttle (`is_playback && allow_keyframe_approx && !is_backward`) so raw uncached 4K footage decodes 30–60% faster immediately on first-time open, and restores `AVDISCARD_DEFAULT` for 1× playback, pause, and reverse.
  - High-speed decode runs under a bounded `40ms` per-frame budget with a `1.0s` catchup resync window (`playback_catchup_exceeded`).

### 3.4 All-Intra Edit Proxy & Export Isolation
- **Preview-Only Swap:** `proxyRegistry.ts` (`resolvePreviewVideoPath`) swaps heavy/long-form clips to cached all-intra (`-g 1 -bf 0`) proxies (`540p` default, optional `720p`) **exclusively for preview**.
- **Export Non-Interference (Invariant 8):** The export pipeline must **never** consult `proxyRegistry` and must **never** mutate timeline or project store state. Export always reads original source media.
- **Playback-Aware Proxy Yielding (Zero GPU Contention):**
  - Background proxy generation must **never** compete with live playback or scrubbing for the hardware media engine (VideoToolbox / NVDEC).
  - `ProjectSession` subscribes to `PlaybackClock`: active playback or scrubbing immediately pauses queued proxy dispatches (`proxyRegistry.ts`) and suspends in-flight FFmpeg proxy workers (`set_edit_proxy_paused(true)` → `SIGSTOP` on Unix, cooperative wait gate cross-platform).
  - After `1500ms` of paused/idle time, background proxy generation resumes seamlessly (`SIGCONT` / `Notify::notify_waiters()`).
- **Generation-Scoped Lifecycle:** Project switches increment `registryGeneration` and clear pending queues so an in-flight proxy from Project A can never deadlock or pollute Project B.

### 3.5 Audio & Filmstrip Fast-Start
- **Fast-Start Audio Window:** Any video clip `> 15s` initializes native audio with an immediate `12s` fast-start chunk around the playhead, then expands the full timeline asynchronously in the background.
- **Range-Scoped Filmstrip Prewarm:** Filmstrip thumbnail fetching for trimmed/cut clips is strictly bounded to `[trimIn, trimOut]` rather than decoding the full underlying media file.

### 3.6 Native UI Thread Safety (Invariant 16)
- All OS window/view/surface operations (macOS AppKit `NSWindow`/`NSView`, Windows Win32 `HWND`, Linux GTK `GtkWidget`) **must** execute on the main UI thread via `window.run_on_main_thread()` or `app.run_on_main_thread()`.
- Background Tokio tasks, audio callbacks, and decode workers must never invoke restricted OS UI APIs directly.

### 3.7 Caching & Session Cleanup
- **Two-Pillar Cache:** Rust `UnifiedDiskCacheManager` (atomic temp-file + rename writes, corrupted file quarantine, weighted LRU) + TypeScript `CacheCoordinator` (RAM/VRAM budgets).
- **Deterministic Teardown:** Closing a project must cancel timers, unsubscribe clock listeners, resume/release any paused background gates, terminate workers, and clear per-session in-memory caches while preserving valid on-disk caches.

### 3.8 Localization, UI & Code Hygiene
- **Zero Hardcoded UI Strings:** All user-facing labels, tooltips, dialogs, and settings must live in `src/i18n/catalogs/en.json` with 100% parity across all 9 locales (`npm run i18n:check`).
- **Clean Timeline Chrome:** Keep the timeline toolbar uncluttered; configuration controls (such as proxy resolution and policy) belong in Settings (`EditorTab.tsx`) rather than persistent toolbar spinners.
- **No Unapproved Scope:** Follow the 5-phase pairing protocol (Analyze → Trade-Offs First → Spec & Tasks → One Atomic Task → Verify).

---

## 4. Mandatory Verification Checklist

Before declaring any architectural or performance change complete:

```bash
# 1. TypeScript, architecture invariants & append-only preview render-loop suite
npm run verify:fast

# 2. Targeted Rust backend tests (decoder, media/proxy, native playback)
cargo test --manifest-path src-tauri/Cargo.toml --lib commands::media::tests
cargo test --manifest-path src-tauri/Cargo.toml --lib filmstrip_engine::decoder::tests
cargo test --manifest-path src-tauri/Cargo.toml native_playback::tests

# 3. Localization & documentation integrity
npm run i18n:check
npm run docs:check

# 4. Production frontend bundle
npm run build
```

When changing preview, playback, audio, or proxy paths, also validate empirically against `dev_logs` on real media (both **first-time uncached** and **cached** runs).

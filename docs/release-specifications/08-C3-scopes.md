# Phase 3 / C3 — Video Scopes

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `16973fa3`

## 1. User goal and UI placement

Give editors live colour/exposure telemetry (`Waveform`, `RGB Parade`, `Vectorscope`, `Histogram`, and `All`) inside the existing **Video Scopes** modal opened from preview controls.

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src/components/editor/scopes/VideoScopesModal.tsx:1-120` renders scopes from:
  - Native path: `invoke("get_video_scopes", { request: nativeReq, scopeType })` (`VideoScopesModal.tsx:73-77`), backed by `src-tauri/src/wgpu_compositor/scopes.rs`.
  - Fallback path: `getColorScopesWorkerClient().analyzeCanvas(...)` (`VideoScopesModal.tsx:83-112`) on Web Worker (`Tier 2`).
- Scope analysis is capped at `Math.min(canvasWidth, 960) × Math.min(canvasHeight, 540)` to bound GPU/CPU cost.

## 3. Gaps & proposed scope

1. **Throttling & non-interference:** Verify scope refreshes never contend with 30 fps playback or trigger `render_native_frame` timeouts (drop stale in-flight scope requests with a latest-request token; never queue unbounded IPC calls).
2. **Parity between native and worker fallback:** Confirm both paths populate the same `VideoScopePayload` fields (`histogram`, `vectorscope`, `waveform`, `rgb_parade`) consistently.
3. **Localization & accessibility:** Ensure scope tab labels, empty state, and close button use `useI18n()` keys across all 9 locales with proper `aria-label`/`aria-pressed` states.

## 4. Non-goals

- Adding a docked permanent scopes sidebar tab.
- Full HDR PQ/HLG nit graticules in this slice.

## 5. Verification & measurements

- Measure scope update latency during paused grading and 30 fps playback via devlogs (verify playback stays smooth and `0` preview timeouts occur).
- Test modal open/close cleanup cancels pending scope work.
- Verify `npm run i18n:check` and `npx tsc --noEmit`.

# Mobile Text Effect & Kinetic Engine Bundles

- **`studio-text-engine.js` (FROZEN `1.6.0`):** Retained untouched for the `1.0` store release branch (`a5176b4c` / `dd3de76b`). Do not overwrite.
- **`studio-text-engine-1.7.0.js` (M1, `838,633` bytes):** Reproducibly built from frozen `clypra-packages` commit `7179629` (branch `feat/kinetic-text-v1`).
  - SHA-256: `4ff5381e5b75590bd981dae417a16a40f32fab3c5d0885f4b4a28d585b239f49`
  - Build recipe:
    ```bash
    node mobile/scripts/build-kinetic-engine-bundle.mjs
    ```
  - Verified against:
    - `evaluate-plan-golden.json`: **9/9 exact matches**
    - 51 public `1.4.0`/`1.5.0` templates (`255` frames): **255/255 bit-identical (`0` diffs)**
    - macOS `WKWebView` live execution: `solveAndEvaluateBatch()` (150 frames @ 30fps) = `3 ms`; `renderKineticBeatToCanvas()` (1422×321 retained beat @ 1080p) = `66 ms` once per beat.

## User-Run On-Device Checklist (iPhone + Mid-Range Android)
Local Android emulator/system-images are **not** installed on this Mac. **All Android parity numbers in repo reports are `simulation only` (macOS CoreImage composite of Kovesi 3-pass box blur) until an Android device or emulator run exists.** Real-device numbers must be measured directly by the user:
1. Build/install M1 debug APK (mid-range Android, note API level `< 31` vs `>= 31`) and iOS Simulator/iPhone build.
2. Open a 10 s `1080p30` clip with **1 animated `Intro Pop v1` template + 1 caption track**.
3. Record:
   - Export wall time (s) and effective export fps
   - **Android `API < 31` Kovesi 3-pass box-blur per-frame cost (ms/beat pre-blur + peak heap MB during 4-level cache build)** and verify `API >= 31` uses `RenderEffect`
   - Peak RSS / memory footprint (MB)
   - Thermal state before/after (iOS `ProcessInfo.thermalState`, Android `PowerManager.currentThermalStatus`)
   - Preview frame drops during live playback (confirm whether preview hits 30 fps)
   - Visual check: verify `blur-in` has zero quad clipping and `behind-subject` displays gated notice rather than silently dropping data.

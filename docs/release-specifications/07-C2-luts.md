# Phase 3 / C2 — LUTs & Colour Preset Packs

Status: Proposed — awaiting review  
Date: 2026-12-24  
Branch: `master`  
Commit inspected: `16973fa3`

## 1. User goal and UI placement

Allow editors to apply one-click **Colour Presets / LUT Packs** (e.g. *Cinematic*, *Warm Film*, *Teal & Orange*, *Clean Editorial*, *Moody Noir*, *Soft Matte*) **and** import custom `.cube` 3D LUT files with adjustable intensity (`0–100%`), skin-tone protection, and removal — all inside **Properties → Adjust → Basic → LUT** (`LUTSection.tsx`). Do **not** move these into the Filters sidebar tab.

## 2. Verified current architecture

**VERIFIED IN CODE:**
- `src/components/editor/properties/video/sections/LUTSection.tsx:1-120` handles `.cube` import via `@tauri-apps/plugin-dialog` and `invoke("load_lut_cube", ...)`.
- Active LUT state is written to `clip.colorGrade.{lutId, hasLut, lutIntensity, lutSize}` (`LUTSection.tsx:46-66`).
- `protectSkinTone` is stored separately on `clip.adjustments.lut.protectSkinTone` (`LUTSection.tsx:40-42`).
- Native backend exists in `src-tauri/src/commands/lut.rs`, `src-tauri/src/wgpu_compositor/lut_parser.rs`, and `src-tauri/src/wgpu_compositor/lut_texture.rs`.
- `useLutStore` (`src/store/lutStore.ts`) is **session-scoped**.

## 3. Gaps & proposed scope

1. **Built-in Colour Preset / LUT Packs (offline-safe, zero new renderer):**
   - Add a small curated **pack model** (`colorLookPacks.ts`) organized by category:
     - **Cinematic** (*Cinematic Warm*, *Teal & Orange*, *Blockbuster Contrast*)
     - **Film** (*Golden Film*, *Faded Matte*, *Vintage Kodak*)
     - **Moody** (*Deep Noir*, *Midnight Blue*, *Muted Urban*)
     - **Editorial** (*Clean Daylight*, *Crisp Portrait*, *Soft Pastel*)
   - Each built-in preset writes deterministic parameters into the **existing** `clip.adjustments` / `clip.colorGrade` schema so native preview, canvas fallback, and export share one code path.
   - Include a compact **None / Reset** option and highlight the active preset card.
   - Reusable **intensity slider (`0–100%`)** scales the applied look uniformly; switching or resetting commits as **one atomic undo step**.
   - Keep future downloadable `.cube` LUT packs on the same pack interface (R2-fetched on demand, never bloating the app bundle).
2. **Localization (Invariant 12):** Replace hardcoded strings (e.g. `"Import LUT (.cube)"`, pack names, categories) with canonical i18n keys across all 9 locales.
3. **Error & missing-LUT feedback:** Surface actionable toast/inline feedback when `.cube` parsing fails or when a project references a `lutId` that is missing from the current session store.
4. **Intensity & bypass parity:** Confirm `lutIntensity` (`0..1`) and deselection (`hasLut: 0`) match between preview and export.
5. **Compatibility with C5 Shot Matching:** Because active LUTs live on `clip.colorGrade`, C5 must copy `lutId`/`hasLut`/`lutIntensity`/`lutSize` cleanly (without wiping unrelated `colorGrade` fields).

## 4. Non-goals

- Shipping/uploading an R2 LUT marketplace catalog in this slice (publishing stays a separate human step).
- Automatic background filesystem scanning for `.cube` files.

## 5. Verification & measurements

- Unit tests for:
  - applying each colour preset pack (writes expected `adjustments`/`colorGrade`, zero mutation of geometry/timing/audio)
  - scaling preset & LUT intensity (`0–100%`)
  - resetting to neutral in a single undo step
  - `.cube` import failure does not mutate `clip.colorGrade`, plus missing-LUT fallback.
- Verify `npm run i18n:check` (all 9 locales), `npx tsc --noEmit`, and `cargo test --manifest-path src-tauri/Cargo.toml` for LUT parser tests.

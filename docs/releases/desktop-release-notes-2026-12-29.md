# Clypra Desktop Release Notes (2026-12-29)

## Highlights & Fixes
- **Accurate Rec.709 Color on Export:** Fixed a color-matrix mismatch where exports of saturated colors and neutral greys shifted relative to the preview compositor (e.g. green/blue drift on BT.709 video exports). RGB/palette outputs (such as GIF/PNG) are excluded from limited-range YUV scaling.
- **Full-Resolution Exports (No Proxy Substitution):** Exports now always decode original source media instead of 540p edit proxies — including **4K**, **vertical 1080×1920**, and **long clips** — preserving crisp fine detail. Portrait 1080×1920 clips are also no longer auto-proxied based on height alone.
- **Unavailable Legacy Effects Handling:** Projects referencing retired or unpublished catalog v1 effect, transition, or filter IDs now open, save, and export cleanly while showing an **"Effect Unavailable"** placeholder instead of silently rendering wrong output or crashing.
- **Local Filter Presets & Catalog v2 Groundwork:** All 15 built-in local filter presets (`filter-*`) remain available locally while the new validated Catalog v2 pipeline (`tr-cross-dissolve`, `fx-pixelate`, `bfx-body-glow`) stays gated behind experimental controls until reliability cards receive final approval.

## Known Limitations in This Release
- **Subject Matte Models Flag Off:** `subjectMatteModels` remains disabled (`false`) by default in this release.
- **Offline Thumbnail Cutout & Pose/Body Capture Unavailable:** Remote model/runtime fallback URLs are blocked in release builds by the offline model gate. In offline/release mode, thumbnail subject cutout and live pose/body capture display a clear unavailable message rather than silently failing.
- **GIF Palette Quantization:** Default FFmpeg GIF export currently uses a fixed coarse palette (neutral grey-128 shifts `[+16, +16, +42]`). A `palettegen`/`paletteuse` pass is deferred to a follow-up update.
- **VideoToolbox `-realtime` Setting Unchanged:** Hardware H.264/HEVC export retains `-realtime 1` in this release.

# Clypra Desktop Release Notes (2026-12-29)

## Highlights & Fixes
- **Accurate Rec.709 Color on Export:** Fixed a color-matrix mismatch where exports of saturated colors and neutral greys shifted relative to the preview compositor (e.g. green/blue drift on BT.709 video exports). RGB/palette outputs (such as GIF/PNG) are excluded from limited-range YUV scaling.
- **Full-Resolution Exports (No Proxy Substitution):** Exports now always decode original source media instead of 540p edit proxies — including **4K**, **vertical 1080×1920**, and **long clips** — preserving crisp fine detail. Portrait 1080×1920 clips are also no longer auto-proxied based on height alone.
- **Unavailable Legacy Effects Handling:** Projects referencing retired or unpublished catalog v1 effect, transition, or filter IDs now open, save, and export cleanly while showing an **"Effect Unavailable"** placeholder instead of silently rendering wrong output or crashing.
- **Local Filter Presets & Catalog v2 Groundwork:** All 15 built-in local filter presets (`filter-*`) remain available locally while the new validated Catalog v2 pipeline (`tr-cross-dissolve`, `fx-pixelate`, `bfx-body-glow`) stays gated behind experimental controls until reliability cards receive final approval.

## Known Limitations in This Release
- **Subject Matte Models Flag Off:** `subjectMatteModels` remains disabled (`false`) by default in this release.
- **Offline Thumbnail Cutout & Pose/Body Capture Unavailable:** Remote model/runtime fallback URLs are blocked in release builds by the offline model gate. In offline/release mode, thumbnail subject cutout and live pose/body capture display a clear unavailable message rather than silently failing.
- **GIF Palette Quantization & OOM Guard:** GIF exports use `split+palettegen`/`paletteuse` when estimated uncompressed RGBA bytes fit within 1 GB (keeping neutral grey-128 exact and peak RSS bounded); larger exports fall back to FFmpeg's streaming default GIF encoder.
- **Lazy LocalSend Transfer Startup:** The LAN transfer service (`*:53317`) no longer auto-starts at app launch. It starts lazily when the Transfer panel is opened, avoiding unnecessary listening sockets and first-launch OS firewall prompts while keeping receiver acceptance required.
- **VideoToolbox `-realtime` Setting Unchanged:** Hardware H.264/HEVC export retains `-realtime 1` in this release.

## Release Rollback & Post-Promotion Updater Verification
- **Rollback:** If a promoted release exhibits an issue, mark the GitHub release back to **Prerelease** (in Releases → Edit → check *Set as a pre-release* → Update). Because the updater endpoint queries `/releases/latest/download/latest.json`, GitHub immediately falls back to the previous published non-prerelease.
- **Post-Promotion Updater Checks:**
  1. Confirm `https://github.com/AIEraDev/Clypra/releases/latest/download/latest.json` returns HTTP 200 and lists all 6 platform keys (`darwin-aarch64`, `darwin-x86_64`, `linux-x86_64`, `windows-x86_64`, `windows-x86_64-msi`, `windows-x86_64-nsis`) with direct tag URLs.
  2. Confirm `updater.json` matches `latest.json` and the Homebrew tap received the `update-cask` dispatch.
  3. Launch the previous installed desktop version on macOS and Windows and verify the updater prompts for the new version, downloads the signed installer, and restarts cleanly without losing project state.

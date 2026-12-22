# Clypra Stickers (Track A)

Use this skill when designing, validating, or bundling original animated stickers for Clypra's Stickers tab (`@clypra-studio/generator --kind sticker`).

## Track A Rules & Allowlist
1. **Verified Worker Allowlist (Probe 0a):**
   - Layer types: `0` (precomp), `4` (shape).
   - Shape types: `sh` (path), `rc` (rect), `el` (ellipse), `sr` (polystar), `fl` (fill), `st` (stroke), `tm` (trim path), `gf` (gradient fill), `gs` (gradient stroke), `gr` (group), `tr` (transform).
   - Every layer **must** define numeric `ip`, `op`, and `st` bounds (`lottie-web`'s `BaseRenderer.checkLayers` skips layers with missing bounds), and animated keyframes (`a: 1`) must include `o`, `i`, and `e`.
   - Zero expressions (`x` alongside `k`) and zero remote URLs (`http://`, `https://`).
   - Primary Lottie JSON size cap: **300 KiB** (`307200` bytes).
2. **Design & Legibility Checks:**
   - Transparent background (no opaque full-canvas backdrop).
   - Safe margin around the `512×512` composition so motion doesn't clip edges.
   - Smooth loop seam when `loop: true` (matching start/end keyframe values).
   - Legible SVG thumbnail at `64px` on both light and dark surfaces.
3. **License & Provenance Integrity:**
   - Clypra-authored originals use `spdx: "LicenseRef-Clypra-Original"`, `author: "Clypra Studio Team"`, `origin: "original"`.
   - Never claim third-party authors (e.g. Noto, Kenney) on original code-authored stickers.
4. **CLI Usage (`@clypra-studio/generator`):**
   - Validate single spec: `clypra-generator validate --kind sticker --input spec.json --json`
   - Bundle single or batch (`{ "stickers": [...] }`): `clypra-generator bundle --kind sticker --input batch.json --out ./out --json`
5. **Publish Path (Human-Gated, Dry-Run Only by Agents):**
   - `POST /stickers/validate-manifest` -> `POST /stickers/stage` -> `POST /stickers/upload` (`status: "draft"`) -> local editor verification -> deliberate production publish by a human with host confirmation and lock file.
   - Never commit generated bundles or lock files to Git, and never publish to production autonomously.

## Original activation description retained for coverage

```yaml
description: Design, validate, bundle and prepare Clypra original Lottie stickers (Track A geometric specs) for the editor catalog or Clypra Studio. Enforces the Probe 0a worker allowlist, LicenseRef-Clypra-Original provenance, and human-gated publish discipline. Never uploads or publishes to production.
```

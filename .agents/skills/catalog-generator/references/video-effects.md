# Clypra Video Effects

Video effects are gated in `RendererEffectsBrowser.tsx`, `catalogPresets.ts`, and `video-effect-manifest.v1.json` to the 8 renderers verified in `src-tauri/src/shaders/multi_track_blend.wgsl`:
- `vignette` (`light`): `intensity` `[0, 1]`, `vignette` `[0, 1]`
- `film_grain` (`film`): `intensity` `[0, 1]`, `grainIntensity` `[0, 1]`, `grainSize` `[0.1, 8]`
- `chromatic_aberration` (`optical`): `intensity` `[0, 1]`, `amount` `[0, 40]`, `angleDegrees` `[0, 360]`, `edgeFeather` `[0, 1]`
- `rgb_split` (`optical`): `intensity` `[0, 1]`, `splitX` `[0, 40]`, `splitY` `[0, 40]`
- `glitch` (`distortion`): `intensity` `[0, 1]`, `glitchIntensity` `[0, 60]`, `sliceCount` `[1, 64]`, `colorShift` `[0, 2]`
- `light_leak` (`light`): `intensity` `[0, 1]`, `leakIntensity` `[0, 1]`, `angle` `[0, 360]`, `leakColor` (`^#[0-9a-fA-F]{6}$`)
- `pixelate` (`stylize`): `intensity` `[0, 1]`, `pixelateSize` `[1, 64]`
- `glow` (`light`): `intensity` `[0, 1]`, `glowAmount` `[0, 64]`, `glowIntensity` `[0, 1]`, `glowColor` (`^#[0-9a-fA-F]{6}$`)

## Categories
`light`, `film`, `optical`, `distortion`, `stylize` (all localized under `effects.categories.*`).

## Workflow
1. **Author**: Write `VideoEffectManifestV1` JSON (`schemaVersion: 1`, `id`, `name`, `category`, `renderer`, `params`, `license: "LicenseRef-Clypra-Original"`).
2. **Validate**: Run `validateVideoEffectPreset()` from `@clypra-studio/generator` against `video-effect-manifest.v1.json` (which enforces the 8 renderers and `x-rendererParamBounds`).
3. **Golden & Distinctness**: Verify preview vs real MP4 export (`mean <= 4.0`, `SSIM >= 0.95`), negative control vs no-effect, and pairwise distinctness across all presets.
4. **Handoff**: Deliver a Studio-ready draft bundle (`published: false`); never upload or publish from the generator.

## Original activation description retained for coverage

```yaml
description: Design, validate and bundle Clypra video effect presets gated to native-supported renderers (`vignette`, `film_grain`, `chromatic_aberration`, `rgb_split`, `glitch`, `light_leak`, `pixelate`, `glow`). Never uploads or publishes.
```

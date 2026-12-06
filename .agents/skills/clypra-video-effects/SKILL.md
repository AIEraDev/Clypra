---
name: clypra-video-effects
description: Design, validate and bundle Clypra video effect presets gated to native-supported renderers (`vignette`, `film_grain`, `chromatic_aberration`, `rgb_split`). Never uploads or publishes.
---

# Clypra Video Effects

1. **Design**: Use only native-verified renderers (`vignette`, `film_grain`, `chromatic_aberration`, `rgb_split`) with bounded `params`.
2. **Validate**: Run `validateVideoEffectPreset()` from `@clypra-studio/generator` against `video-effect-manifest.v1.json`.
3. **Preview**: Render the effect on a sample clip and verify native preview/export parity.
4. **Handoff**: Deliver a Studio-ready draft bundle; never upload or publish from the generator.

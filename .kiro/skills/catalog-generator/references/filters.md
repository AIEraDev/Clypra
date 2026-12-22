# Clypra Filters

1. **Design**: Define unique `id` (kebab-case), `name`, `category`, and `gradingParams` (`contrast` 0..3, `saturation` 0..3, `temperature` -1..1, `sepia` 0..1, `vignette` 0..1).
2. **Validate**: Run `validateFilterPreset()` from `@clypra-studio/generator` against `filter-manifest.v1.json`.
3. **Preview**: Render `gradingParams` across 2–3 sample images and verify no clipping/artifacts.
4. **Handoff**: Deliver a Studio-ready draft bundle; never upload or publish from the generator.

## Original activation description retained for coverage

```yaml
description: Design, validate and bundle Clypra color grading filter presets (`gradingParams`) for the editor or Clypra Studio. Never uploads or publishes.
```

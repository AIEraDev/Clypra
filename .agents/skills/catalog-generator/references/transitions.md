# Clypra Transitions

1. **Design**: Reuse native-verified `renderer` IDs (`cross-dissolve`, `wipe-left`, `iris-wipe`, `glitch`, `whip-pan`, etc.) with distinct `params`, `duration` (0.1–5.0s), and `easing`.
2. **Validate**: Run `validateTransitionPreset()` from `@clypra-studio/generator` against `transition-manifest.v1.json`.
3. **Preview**: Render frames at `t = 0, 0.25, 0.5, 0.75, 1.0` between two clips and verify distinctness.
4. **Handoff**: Deliver a Studio-ready draft bundle; never upload or publish from the generator.

## Original activation description retained for coverage

```yaml
description: Design, validate and bundle Clypra transition presets using native-verified `TransitionRenderer` IDs for the editor or Clypra Studio. Never uploads or publishes.
```

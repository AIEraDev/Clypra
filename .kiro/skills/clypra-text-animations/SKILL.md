---
name: clypra-text-animations
description: >-
  Design distinctive Clypra text animation presets (in, out and loop phases, with
  optional per-glyph stagger) grounded in what the editor compiler and glyph
  animator really support. Use for new text motion; audit and publish go through
  clypra-animation-generator.
---

# Clypra text animations

Use to design a text animation preset: a phase (`in`, `out` or `loop`) of track
keyframes, optionally staggered per character, word or line. Lifecycle (validate,
audit, publish, API routes) is `clypra-animation-generator`
(`.agents/skills/clypra-animation-generator/SKILL.md` and its `references/api-contract.md`).
This skill is for the design. Do not publish from here.

## Before starting

1. Read the current preset schema from Studio or the API, and at least two existing
   presets of the phase you are making. Copy field names exactly. Do not invent fields.
2. Read `src/core/animation/motionPresets.ts` and `src/core/animation/glyphAnimator.ts`
   if the checkout has them. They are the ground truth for what plays.
3. Survey the catalog. Prefer a phase or feel that is missing.

## What the editor supports

- Phases: `in`, `out`, `loop`. `combo` is a media category and is never a text phase.
- Track properties: opacity, scale, scaleX, scaleY, translateX, translateY, rotation,
  skewX, tracking, blur.
- Keyframe: `{progress 0..1, value, easing}`. Presets carry `minDuration`,
  `maxDuration`, `defaultDuration` and `previewLoopDuration`, optional
  `stagger {unit, overlap, order}` and `procedural {type, intensity, frequency}`.
- **Clip path** (`compileClipMotionKeyframes`): only opacity (multiplied with the clip
  value), translateX and translateY (additive pixels), rotation (additive degrees),
  and scale, scaleX, scaleY (multiplied into width and height).
  skewX, tracking and blur are ignored there. They play only in glyph rendering, so a
  non-stagger preset that relies on them will do nothing in the editor.
- **Glyph path**: stagger presets go through `glyphAnimator.ts` and are never compiled
  into clip keyframes. Use stagger when the effect must differ per glyph.
- Out presets are end-anchored: progress 0 is where the exit begins.
- Loop presets repeat over `defaultDuration` (default 1.2 s) scaled by speed, with
  amplitude scaled by intensity. Values must return to the start value at progress 1
  so the loop has no seam.
- Easing names: linear, easeIn, easeInQuad, easeOut, easeOutQuad, easeInOut,
  easeInCubic, easeOutCubic, easeInBack, easeOutBack, easeOutBounce, easeOutElastic.
- Keyframe progress must be strictly increasing from first to last. The editor
  guards against collapsed progress, but a preset that needs the guard is a bug.

## Design

Follow `.agents/skills/clypra-text-generator/references/unique-design-protocol.md`,
with these axes: phase, what moves (position, scale, rotation, opacity, per-glyph),
easing character (snappy, soft, springy), stagger unit and order, duration, and the
signature move.

- Ease the entrance out and the exit in. Overshoot (easeOutBack, easeOutElastic) is
  for playful presets only, and keep it under about 15% beyond the target.
- An `in` ends at the neutral state (opacity 1, scale 1, offset 0, rotation 0).
  An `out` starts at neutral. Loops start and end at neutral.
- Keep distances proportional. Translate values are pixels on the clip, so keep them
  readable on 1080p and test a short and a long string.
- Keep durations short: in 0.3 to 0.8 s, out 0.2 to 0.6 s, loop period 0.8 to 2.4 s.
  A stagger preset must still finish within `maxDuration` for a long string.
- A distinct preset differs from its neighbours in at least three axes above.

## Workflow

1. Brief: phase, feel, signature move, intended text length.
2. Write the preset in the shape of a real existing preset.
3. Hand off to `clypra-animation-generator` Audit mode for validation, then Publish
   only on a human request.
4. Report the preset, which path plays it (clip or glyph), and any property that will
   be ignored in the editor.

## Never

- Never publish, upload or call the API from this skill.
- Never use skewX, tracking or blur on a non-stagger preset and call it working.
- Never invent preset fields or easing names.
- Never leave a loop with a visible seam.

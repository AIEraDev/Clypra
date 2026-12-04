---
name: clypra-media-animations
description: >-
  Design distinctive Clypra media animation presets (in, out and combo motion for
  video, image and sticker clips) as keyframe manifests grounded in the editor
  animation system. Audit and publish go through clypra-animation-generator.
---

# Clypra media animations

Use to design a media animation: motion applied to a video, image or sticker clip.
Categories are `in`, `out` and `combo`. Lifecycle (validate, audit, publish, API
routes) is `clypra-animation-generator`
(`.agents/skills/clypra-animation-generator/SKILL.md` and `references/api-contract.md`).
Text motion is `clypra-text-animations`. Do not publish from here.

## Before starting

1. Read the current manifest schema from Studio or the API and at least two existing
   media presets of the category you are making. Copy field names exactly.
2. Read `src/features/media-animations/mediaAnimationCatalog.ts` and
   `cache/mediaAnimationCache.ts` if the checkout has them.
3. Survey the catalog. Prefer a missing category or feel.

## Manifest shape

`{slug, version, contentHash, tracks, durationFrames, frameRateNum, frameRateDen, compositionRules}`

- `slug` is stable and lowercase. Do not set `contentHash`. The tooling computes it.
- `tracks` use the same property names and keyframe form as the animation system
  (`progress`, `value`, `easing`). Use only properties the editor reads for media.
  Check the catalog and the compiler before using any other.
- `durationFrames` with `frameRateNum` and `frameRateDen` gives the length in
  seconds. Keep `in` and `out` short (0.3 to 1.0 s), and `combo` within its limits.
- `compositionRules` say how the preset combines with the clip's own transform and
  keyframes. Do not guess. Copy the rules from a working preset of the same category.
- Publishing is a multipart upload (`payload`, `thumbnail`, `preview`). That belongs
  to `clypra-animation-generator`.

## Design

Follow `.agents/skills/clypra-text-generator/references/unique-design-protocol.md`.
Axes: category, primary motion (slide, zoom, spin, drop, wipe, pop), easing character,
secondary motion (opacity, rotation, scale), duration, and the signature move.

- `in` ends at neutral, `out` starts at neutral, and `combo` begins and ends at
  neutral unless it is a deliberate one-way move.
- Motion must stay legible on both a landscape and a vertical clip. Express distances
  as proportions where the schema allows, not fixed pixels for one canvas size.
- Avoid edge reveals that need the clip to be larger than the canvas.
- Avoid flicker: no opacity changes faster than about 4 frames unless it is a glitch
  preset.
- Compose with the clip's existing keyframes through the editor's automation path,
  not by overwriting them.

## Workflow

1. Brief: category, feel, signature move, clip types it suits.
2. Write the manifest from a real working example.
3. Hand off to `clypra-animation-generator` Audit mode, then Publish only on a human
   request.
4. Report the manifest, the frame count and duration, and any assumption you could not
   verify.

## Never

- Never publish, upload or call the API from this skill.
- Never set `contentHash` by hand.
- Never invent track properties, categories or manifest fields.
- Never mark a preset verified without checking it plays in the editor or preview.

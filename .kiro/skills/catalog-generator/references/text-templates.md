# Clypra text templates

Use for a layout of several nodes (text, shapes, containers) with user-editable
controls and animation. One styled look is an effect (`clypra-text-effects`).
Caption styles are `clypra-captions`. Reusable motion presets are
`clypra-text-animations`. The generator is `@clypra-studio/generator` in
`clypra-packages`. Lifecycle, CLI usage, gallery and the handoff to local and
production are in `../SKILL.md`.

This skill uses only plain shell, file and image-viewing steps so any AI agent can
follow it.

## Before starting

1. Generator built, `@napi-rs/canvas` installed, preview fonts registered. Otherwise
   stop and say what is missing.
2. Pass the editor font catalog (`fontCatalog`, `strictFontCatalog`). Static families
   (Anton, Bebas Neue, Poppins, Permanent Marker, Bangers, Press Start 2P, Pacifico,
   Lato) are weight 400 only.
3. Count existing templates per category and fill empty categories first.
4. Ask at most one question.

## Design

Follow `unique-design-protocol.md`.
Template brief additions: the moment in a video where it appears, where it sits and
what it covers, one hero element and one support element, two type families at most,
one signature entrance followed by a calm hold. Fingerprint axes: layout structure,
shape language, type pairing, palette, entrance motion, hold state. Vary the
composition, not only the colours. Defaults must look finished with real wording.
Standards: intro at most 1.2 s, outro at most 0.5 s, hold at least 1 s, seed any
random direction, keep text inside about 5% of the canvas edge.

## Input

v4 flat `nodes[]` with `parentId` nesting. Never `layers[]`, `elements[]` or a
`children` array.

`{id, label, category, description, tags, duration, fps, canvasWidth, canvasHeight, timing, nodes, controls, dependencies: {assets, fonts, textEffects}}`

- `id` matches `^[a-z0-9][a-z0-9._-]{1,127}$`. Categories: lower-third, title-card,
  callout, social, countdown, kinetic-type, cta, credits, quotes, sports, gaming,
  news, minimal. Avoid `caption` (admin-only).
- Node kinds: text, shape, media, container. Unique `id`, explicit `x, y, width,
  height`. `"auto"` only on text and container nodes.
- Set every property a control targets explicitly on its node. A control default must
  equal the node value.
- Controls: `id, label, type (text, color, number, boolean, enum, font, media),
  defaultValue, group, constraints, target: {nodeId, propertyPath}`. Every
  user-facing text gets a control with a `maxLength` verified at the canvas size.
  Keep control IDs stable and each target unique. Single target by default. Do not
  use `additionalTargets` unless asked, the editor compatibility gate has shipped
  and the released renderer is 1.6.0 or newer.
- Animation presets: none, fade, slide-up, slide-down, slide-left, slide-right,
  scale-in, scale-out, blur-in, blur-out, typewriter. Other names fail the zod enum.
  Avoid `scale-out` (the engine formula starts at 1.2 and jumps from the held 1.0).
- `timing`: `durationPolicy: "stretch"` keeps `intro` and `outro` regions 1:1 and
  stretches the middle. `intro.end` must be at least the longest in-duration and the
  last intro keyframe time. `outro.start` must be at most duration minus the longest
  out-duration. Use `fixed` for countdowns, progress bars and scrolling credits.
- Limits: duration at most 3600 s, fps at most 240, at most 500 nodes and 100
  controls. `src` and `uri` use http, https or data URLs only.
- Do not set `revision`, `previews` or hashes.

## Renderer facts (verified against engine source)

- Presets run on `[0, inDuration]` and `[duration - outDuration, duration]`.
- `splitAnimator` (character, word, line) is driven only by `animation.inDuration`,
  has no out phase (set `in: none` and give an out preset), is normalised over the
  in-duration, ignores `delayPerUnit`, draws on one baseline, does not wrap and
  ignores `letterSpacing`. Lines after the first start at the left edge, so use it
  for single-line or left-aligned text. Cap length with `maxLength`.
- `propertyKeyframes` honour only x, y, width and height. A step (appear or
  disappear) is a jump of `x` between two adjacent frame times, so align keyframe
  times to multiples of 1/fps.
- Wrapped text collapses newline characters into spaces. For credits and lists use one
  single-line node per row, not one multi-line node.
- Shapes are all drawn as rounded rectangles and `shapeType` is ignored. For a circle
  set `style.borderRadius` to half the size. For rounded panels set a radius.
  Confirm the target editor build renders `borderRadius` before relying on it.
- The editor v1.7.6 (engine 2.0.0) double-applies or ignores some opacity fields.
  Put alpha in `rgba()` colours on fills that are not controlled, avoid `fillOpacity`,
  and give colour controls opaque hex defaults.
- Validators reject tight letter spacing that collapses spaces
  (`LETTER_SPACING_TOO_TIGHT`, `SPACE_GLYPH_WIDTH`). Add small positive spacing when a
  font collapses word gaps.
- The preview check rejects a blank first, middle or last frame. Keep one element
  visible from t = 0 (for example a bar whose keyframes start at time 0) and do not
  scroll content fully off before the last frame.
- Overflow: `shrink` is a single line scaled to fit; `wrap` wraps by width. Use `wrap`
  with a box tall enough for three lines for quotes and long text.

## Cinematic template architecture

Cinematic looks are still text templates, not a separate renderer family or a
pack-specific branch. Build each look as a normal v4 multi-node artifact and
let the existing template compiler, timeline snapshot, native raster bridge,
preview and export paths render it.

- Treat the authored node layout as the source of truth. Give every line an
  explicit visual box and baseline-friendly `y`; use `layout.lineGap` for a
  stacked composition instead of moving nodes ad hoc in the renderer.
- Use relative entrance presets such as `slide-down` and `slide-right` when a
  line must enter from outside its own authored location. Do not add an
  absolute `x`/`y` property track to that node: absolute tracks replace the
  resolved layout position and make line spacing and template controls fight
  the animation.
- Prefer opacity-led entrances for large type. Keep font size and scale
  constant unless the look explicitly calls for a scale hit; this preserves
  the designed geometry and prevents selection bounds from jumping.
- When a line uses a much larger font than its neighbours, compensate its
  authored `y` for the font's visible glyph padding. Do not “fix” that gap by
  changing animation offsets, because the offset will only be correct during
  one animation phase.
- Keep timing controls artifact-compatible: every control target must point to
  a real node, even when the shared adapter interprets a timing or layout path
  at artifact scope. Add a regression test that compiles the complete artifact
  and resolves every control.
- A template clip is compositor content. Export eligibility must route both
  `text` and `text-template` clips through the compositor path; the cut-only
  video fast path has no text payload and must never accept either kind.
- Test the first frame, entrance midpoint and held frame. Then test the same
  snapshot through the native raster/export request so preview and final video
  cannot silently diverge.

The successful Crown of Thorns pattern is the reference implementation for
these rules: three editable text nodes, a controlled accent colour, a line-gap
control, constant type geometry, and motion expressed as template data. New
cinematic templates should add a distinct composition and motion fingerprint,
not a renderer exception.

## Workflow

1. Brief, then input JSON.
2. `clypra-generator validate <input.json> --kind template --font-catalog <file>`.
   Fix every diagnostic. Stop after three rounds and report what still fails.
3. `clypra-generator bundle ... --kind template --out <dir> --font-catalog <file>`. Look at
   start, middle and end frames and the filmstrip: contrast on a mid-tone background,
   clipping, overlap, intro and outro behaviour, determinism.
4. Test the longest allowed text in every text control.
5. Deliver the bundle and report per the protocol. Publishing is a separate human step.

## Never

- Never upload, publish or call the API.
- Never say a preview passed without looking at the frames.
- Never skip validation or hide a diagnostic.
- Never copy a real brand, logo or character, or a gallery entry's ID.

## Original activation description retained for coverage

```yaml
description: >-
  Design, validate and bundle a distinctive animated Clypra text template (v4
  multi-node layout with editable controls: lower thirds, title cards, callouts,
  social, countdown, kinetic type, CTA, credits, quotes, sports, gaming, news,
  minimal) for the editor or Clypra Studio. Never uploads or publishes.
```

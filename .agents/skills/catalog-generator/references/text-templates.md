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

## Cinematic behaviour goals

Cinematic templates are production editing primitives, not still-image samples.
The default must communicate a clear visual beat while remaining editable and
predictable in an NLE timeline:

- **Designed moment:** define the editorial moment, reading order, intended
  screen position, subject-safe area and hold state before authoring nodes.
- **Readable entrance:** lines arrive in a deliberate order with a calm hold;
  use opacity and relative motion to reveal the authored layout, not a scale hit
  that changes the final geometry unexpectedly.
- **Stable layout:** the settled frame is the source of truth. Text edits,
  accent-colour edits, line-gap changes and duration changes must not move a
  neighbouring line outside its safe area or cause glyph clipping.
- **Timeline correctness:** the look must remain correct at the first frame,
  every seek target, a paused frame, a scrubbed frame, the held frame, the last
  frame and after project reopening. A preview that is correct only after play
  is not acceptable.
- **Parity:** the same evaluated template snapshot must produce the same visible
  result in native preview, canvas fallback, thumbnail/filmstrip and export.
- **Persistence:** applying a template stores its complete artifact and control
  values on the clip. Reopening a project restores the applied template and its
  selected control values without relying on the catalog's current defaults.

### Required behaviour matrix

Before a cinematic template is promoted, exercise these scenarios against the
same artifact:

| Scenario | Required result |
| --- | --- |
| Frame 0 before playback | At least the intended base element is visible; no stale frame from another asset or template |
| Entrance playback | Nodes appear in the authored order and settle at their authored positions |
| Pause during entrance | The rendered frame is stable and matches the current timeline time |
| Seek and scrub | The frame is rebuilt from the evaluated scene; no stale text, missing line or old bounding geometry |
| Held frame | All default lines are readable, inside safe margins and free of overlap/clipping |
| Edit text or colour | Only the targeted control changes; layout and animation contracts remain intact |
| Change duration | Motion retimes through the declared timing policy without changing the settled composition |
| Reopen project | The applied artifact and controls are restored from the clip snapshot |
| Export | The exported frames match the approved preview at the same timecodes |

For a bug fix, add a regression test for the failing scenario. For a new
cinematic template, add artifact-level tests for node identity, control targets,
safe bounds, timing order and catalog registration. Do not substitute a schema
test for a rendered-frame inspection.

## Production and R2 asset contract

Generated cinematics are intended for the production catalog and may eventually
be stored in Cloudflare R2. The generator remains a pure authoring tool: it
validates and writes an external bundle, but it never uploads, mutates catalog
indexes or receives production credentials.

Every production-bound template must satisfy this handoff contract:

1. The external bundle contains the canonical template envelope, `thumbnail.png`,
   `preview-start.png`, `preview-middle.png`, `preview-end.png`, `filmstrip.png`,
   `filmstrip.json` and `report.md`.
2. The template has a stable unique ID, explicit category, description, tags,
   dependencies and controls. Authors leave `revision`, `previews` and content
   hashes unset; the catalog service assigns production metadata.
3. The bundle is deterministic: no machine paths, secrets, random IDs, local
   font files, unreviewed remote assets or environment-specific values may enter
   the artifact. Fonts must resolve through the editor font catalog.
4. The exact reviewed bundle bytes are validated, locked and staged locally
   before production. The same external bundle root and lock file must be used
   for production staging and publishing; changed bytes require a new review.
5. R2 writes, public URLs, catalog indexes and cache invalidation are owned by
   the Studio/API promotion workflow. Never add direct R2 calls to the editor,
   generator or a template definition, and never place API keys or admin tokens
   in a bundle or Git.
6. Production promotion is a deliberate human action after local-editor review,
   API verification and host confirmation. A successful generator bundle is not
   evidence that the asset has been published or is available in production.

The intended lifecycle is:

```text
template data
  -> strict generator validation
  -> rendered frame and filmstrip inspection
  -> Studio catalog validation and external hash lock
  -> local R2/API staging
  -> review in the local editor
  -> production staging and API verification
  -> deliberate production publish to R2
```

If a future cinematic needs a renderer capability that this contract cannot
represent, stop and write a compatibility-gap report. Extend the shared
template compiler, preview, export and validation contracts first; do not hide
the gap in a pack-specific branch or ship a template that only works in one
preview path.

## Workflow

1. Brief, then input JSON.
2. `clypra-generator validate <input.json> --kind template --font-catalog <file>`.
   Fix every diagnostic. Stop after three rounds and report what still fails.
3. `clypra-generator bundle ... --kind template --out <dir> --font-catalog <file>`. Look at
   start, middle and end frames and the filmstrip: contrast on a mid-tone background,
   clipping, overlap, intro and outro behaviour, determinism.
4. Test the longest allowed text in every text control.
5. Run the required cinematic behaviour matrix for production-bound templates.
6. Deliver the external bundle and report per the protocol. R2 staging and
   publishing are separate human-approved Studio steps.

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

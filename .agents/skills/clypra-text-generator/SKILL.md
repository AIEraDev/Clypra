---
name: clypra-text-generator
description: >-
  Generate Clypra text effects and v4 text templates from a chat request. Use
  when asked to create, design or build a text effect, text style, title,
  lower third or other text template for the Clypra editor or Clypra Studio.
  Writes generator input, validates it against the engine and API rules,
  renders preview frames, and delivers an upload-ready bundle for Studio.
  Never uploads or publishes.
---

# Clypra text generator

Use this when the user asks for a new text effect or text template for the Clypra editor or Clypra Studio. The generator package is `@clypra-studio/generator` in the `clypra-packages` repo. It canonicalizes, validates, renders preview frames and writes an upload bundle. It never uploads or publishes.

## Before starting

1. Confirm the generator package is present and built, and that a canvas implementation (`@napi-rs/canvas`) is installed. If not, say what is missing and stop before inventing output.
2. Get the font list the editor can load. Pass it as `fontCatalog` with `strictFontCatalog` on. Never choose a font that is not in it.
3. Ask at most one question, and only if the request cannot be built without it (effect or template, or the text to show). Otherwise pick defaults and state them.

## Workflow

1. Decide the kind: an effect is a styled look for one piece of text, a template is a layout of several nodes with user-editable controls.
2. Write the input JSON (rules below).
3. Validate. Read every diagnostic. Fix errors in the input and re-run. Stop after three rounds and report what still fails.
4. Render the preview frames and look at the PNGs yourself. The generator registers the editor's approved preview fonts and fails with `PREVIEW_FONT_NOT_REGISTERED` rather than silently falling back. Check contrast, clipping at the canvas edge, blank frames and typography. Fix and re-run if anything is wrong.
5. Write the bundle, then report: the files, the category, the defaults you chose, any warnings, and that the user uploads through Studio. Do not publish.

## Compatibility baseline

The editor `v1.7.6` tag declares `@clypra-studio/engine ^2.0.0`, but that engine release carries the text-template renderer contract at `1.5.0` (and the canonical scene renderer at `1.4.0`). Keep generated templates single-target by default. Do not emit `additionalTargets` until the editor compatibility gate has shipped and the released renderer is `1.6.0` or newer.

The CLI covers the chat workflow:

```text
clypra-generator validate <input.json> --kind effect|template [--font-catalog <file>] [--json]
clypra-generator bundle <input.json> --kind effect|template --out <dir> [--font-catalog <file>] [--frames start,mid,end]
```

Use a font catalog when one is available. A supplied catalog makes unknown fonts errors (`FONT_NOT_IN_CATALOG`) and gives a nearest-match suggestion; without one, the report says `Font catalog: not checked`. `bundle` validates before creating files, writes the JSON envelope, thumbnail, three preview frames and `report.md`, and never uploads or publishes.

## Gallery

The reusable examples live in `.agents/skills/clypra-text-generator/gallery/`. Pick one to three entries closest to the requested category and tags, read their `entry.json` and `notes.md`, and adapt them. Gallery entries are examples, not catalog records: never copy their IDs, and always change the text, palette and name. Say which entries inspired the result.

Every gallery entry must pass strict generator validation in CI. Do not include other people's assets or fonts; reference font families through the supplied catalog only. Keep each `notes.md` to at most 12 lines and document the layer stack, colour/contrast, glow ratios, safe area or size limits, and exposed controls.

## Effect input

Shape: `{kind: "effect", id, name, category, description, tags, published: false, config}`.

- `id` matches `^[a-z0-9-]+$`. `category` is one of: essentials, neon, 3d, glitch, gradient, outline, cinematic, retro, minimal, grunge, metallic, handwritten. `caption` is admin-only, so avoid it.
- `config` may be partial: the generator resolves it over the engine's `defaultConfig`. Use the full Studio surface deliberately rather than relying on solid fill alone. Fields include `text`, `fontFamily`, `fontWeight` (integer 100-900), `fontStyle`, `fontSize`, `letterSpacing`, `lineHeight`, `canvasWidth`, `canvasHeight`, `textPosX`, `textPosY`, `wrapText`, `autoFitText`, `fillType`, `fillColor`, `fillGradientAngle`, `fillGradientStops`, `patternType`, `perCharFillEnabled`, `charFillColors`, `stroke*`, `shadow*`, `bevel*`, up to three `glowLayers`, `panel*`, and `stack*`.
- When `fillType` is `pattern`, choose `patternType` from the Studio textures: `chalk`, `noise`, `grunge`, `carbon`, `stripes`, `film`, `brushed`, `marble`, `halftone`, or `paper`. Treat the pattern as a material choice: pair it with a deliberate accent colour, stroke or panel so the text remains readable.
- For professional variety, vary at least two independent groups when the brief allows it: fill/gradient or pattern, stroke treatment, glow stack, shadow, extrusion/bevel, duplicate stack, or bounding panel. Keep each enabled contributor intentional and check the rendered result for muddy overlaps and clipping.
- Do not hand-write `scene` or layers. The generator builds them with the engine converters. Layer IDs and order are fixed: panel, glow-1..N, shadow, extrusion, duplicate-stack, stroke, fill, mask, compositor.
- Leave room for stroke, glow, shadow and extrusion inside the canvas. Text must not touch the edge.
- Colors are hex, rgb(), hsl(), a CSS named color or var(--name). Never use retired Ink Brush fields.
- Keyframes only target animatable params within their ranges, with finite times inside the duration and easing of linear, easeIn, easeOut or easeInOut.

## Template input

Shape: `{id, label, category, duration, fps, nodes[], controls[], timing, dependencies}`. Use a v4 flat `nodes[]` and never the legacy `layers[]` or `elements[]`.

- `id` matches `^[a-z0-9][a-z0-9._-]{1,127}$`. Categories: lower-third, title-card, callout, social, countdown, kinetic-type, cta, credits, quotes, sports, gaming, news, minimal. Avoid `caption` (admin-only).
- Nodes: `text`, `shape`, `media`, `container`. Every node has a unique `id`, `x`, `y`, `width`, `height`. Nest only with `parentId`. A `children` array is rejected. `"auto"` sizes are allowed only on text and container nodes.
- Set every property a control will target explicitly on its node (for example `style.textColor`, `visible: true`). The validator requires the property to exist, and the control's default must match its current value.
- Every value a user would change gets a control: `id`, `label`, `type` (text, color, number, boolean, enum, font, media), `defaultValue`, `group`, `constraints` (`min`, `max`, `step`, `maxLength`, `options`), and a `target` of `{nodeId, propertyPath}`. Keep control IDs stable and each target unique.
- Animation presets: none, fade, slide-up, slide-down, slide-left, slide-right, scale-in, scale-out, blur-in, blur-out, typewriter. Other presets fail the engine's zod enum.
- `src` and `uri` use http, https or data URLs only. Text is at most 10,000 UTF-16 units, and style spans are UTF-16 offsets.
- Limits: duration at most 3600 s, fps at most 240, at most 500 nodes and 100 controls.
- Controls default to one required primary target. Do not use `additionalTargets` unless the user explicitly asks, the editor compatibility gate has shipped, and the released renderer is `1.6.0` or newer; older released editors ignore the extra targets.
- Do not set `revision`, `previews` or any content hash. The server assigns them.

## Design checks

- Text contrast is readable against the intended background, including transparent overlays.
- Defaults look finished with no user edits. Names and labels are plain words.
- Safe margins: keep text inside about 5% of the canvas edge for lower thirds and titles.
- Do not copy a real brand, logo or character.

## Never

- Never upload, publish or call the API. Delivery is the bundle only.
- Never say a preview passed without looking at the frames.
- Never skip validation or hide a diagnostic.

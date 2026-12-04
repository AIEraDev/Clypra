---
name: clypra-text-effects
description: >-
  Design, validate and bundle a distinctive Clypra text effect (a styled look for
  one piece of text: neon, 3D, gradient, glitch, outline, cinematic, retro,
  minimal, grunge, metallic, handwritten, essentials) for the editor or Clypra
  Studio. Writes generator input, validates it, renders previews and delivers an
  upload-ready bundle. Never uploads or publishes.
---

# Clypra text effects

Use for a styled look applied to one piece of text. A layout of several nodes is a
template (`clypra-text-templates`). Caption styles are `clypra-captions`. Motion is
`clypra-text-animations`. The generator is `@clypra-studio/generator` in the
`clypra-packages` repo. It canonicalizes, validates, renders previews and writes a
bundle. It never uploads. Lifecycle, CLI usage, gallery and the local-to-production
handoff are in `.agents/skills/clypra-text-generator/SKILL.md`.

This skill uses only plain shell, file and image-viewing steps so any AI agent can
follow it.

## Before starting

1. Generator present and built, `@napi-rs/canvas` installed, preview fonts
   registered. If not, say what is missing and stop.
2. Pass the editor font catalog as `fontCatalog` with `strictFontCatalog`. Only pick
   fonts and weights in it. Static families (Anton, Bebas Neue, Poppins, Permanent
   Marker, Bangers, Press Start 2P, Pacifico, Lato) are weight 400 only, so a bold
   request is a fake bold. Variable families allow any weight.
3. Survey the catalog and gallery per `references/unique-design-protocol.md`. Prefer
   empty or thin categories.
4. Ask at most one question, only if the request cannot be built without it.

## Design

Follow `.agents/skills/clypra-text-generator/references/unique-design-protocol.md`:
brief, difference rule (three or more axes versus neighbours in the category),
restraint, critique loop. For effects the fingerprint axes are font family, fill
type, palette hue, stroke or panel structure, shadow or glow structure, and
signature move. Do not ship the generic white-text, black-outline, drop-shadow
recipe outside the `essentials` category. Use short real sample text that suits the
look (for example NIGHT MARKET), and also test one long string.

## Input

Shape: `{kind: "effect", id, name, category, description, tags, published: false, config}`.

- `id` matches `^[a-z0-9-]+$`. Categories: essentials, neon, 3d, glitch, gradient,
  outline, cinematic, retro, minimal, grunge, metallic, handwritten. `caption` is
  admin-only, so avoid it.
- `config` holds overrides over the engine `defaultConfig`: `text`, `fontFamily`,
  `fontWeight` (100-900), `fontStyle`, `letterSpacing`, `lineHeight`, canvas size,
  `fillType`, `fillColor`, `fillGradientAngle`, `fillGradientStops`, `stroke*`,
  `shadow*`, `bevel*`, `glowLayers`, `panel*`, `stack*`.
- Never hand-write `scene` or layers. Layer IDs and order are fixed: panel,
  glow-1..N, shadow, extrusion, duplicate-stack, stroke, fill, mask, compositor.
- Leave room inside the canvas for stroke, glow, shadow and extrusion.
- Colours are hex, rgb(), rgba(), hsl(), a CSS named colour or var(--name). Never use
  retired Ink Brush fields.
- Keyframes only target animatable params inside their ranges, with finite times and
  easing of linear, easeIn, easeOut or easeInOut.

## Compatibility facts (verified)

- **Opacity**: the editor v1.7.6 (engine 2.0.0) double-applies or ignores some
  opacity fields. Encode alpha in `rgba()` colours, for example
  `shadowColor: "rgba(0,0,0,0.5)"` with `shadowOpacity: 100`. Do not rely on fill
  opacity.
- **Name-keyed rendering**: `renderer.ts` changes output when `effectName` contains
  `ink`, `grunge`, `scratch`, `comic` or `glitch`, and always applies an ink texture
  to Permanent Marker. Use those words and that font only when you want that look.
  Never include them in a name by accident.
- **Preview fidelity**: the generator preview can render variable-font weights
  lighter than the editor. Judge weight in the editor when it matters.
- Unregistered preview fonts fail with `PREVIEW_FONT_NOT_REGISTERED`. Do not hide it
  with a fallback font.
- Negative letter spacing can collapse word gaps. Keep the letter-spacing and
  space-glyph validators green.
- A thin stroke on a near-transparent fill can read as plain thin text. Check the
  outline is visible in the frame before naming an effect an outline.

## Workflow

1. Brief, then input JSON.
2. `clypra-generator validate <input.json> --kind effect --font-catalog <file>`. Read
   every diagnostic, fix, re-run. Stop after three rounds and report what still fails.
3. `clypra-generator bundle ... --kind effect --out <dir> --font-catalog <file>`. Look
   at the PNG frames for contrast, clipping, fallback fonts, unintended texture or
   spikes, and blank frames.
4. Deliver the bundle and report per the protocol. Publishing is a separate human
   step through Studio.

## Never

- Never upload, publish or call the API.
- Never say a preview passed without looking at the frames.
- Never skip validation or hide a diagnostic.
- Never copy a real brand, logo or character, or a gallery entry's ID.

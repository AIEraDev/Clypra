---
name: clypra-text-generator
description: >-
  Router and shared lifecycle for Clypra text effects, text templates and
  captions: generator CLI, compatibility baseline, gallery and the handoff to
  Studio. Use first for any text-look request, then follow the specialised
  skill. Never uploads or publishes.
---

# Clypra text generator

Use this first when the user asks for a new text effect, text template or caption style for the Clypra editor or Clypra Studio. It routes to a specialised skill and holds the lifecycle they share. The generator package is `@clypra-studio/generator` in the `clypra-packages` repo. It canonicalizes, validates, renders preview frames and writes an upload bundle. It never uploads or publishes.

## Route the request

| The user wants | Follow |
|---|---|
| A styled look for one piece of text | `clypra-text-effects` |
| A multi-node animated layout with editable controls | `clypra-text-templates` |
| Word-by-word caption styles | `clypra-captions` |
| Original Lottie stickers (Track A) | `clypra-stickers` |
| Reusable text motion (in, out, loop) | `clypra-text-animations` |
| Reusable media motion (in, out, combo) | `clypra-media-animations` |
| Validate, audit or publish an animation preset | `clypra-animation-generator` |

All of them follow `references/unique-design-protocol.md`: survey, five-line brief,
difference rule, restraint, critique loop, report. Read it before designing.

## Before starting

1. Confirm the generator package is present and built, and that a canvas implementation (`@napi-rs/canvas`) is installed. If not, say what is missing and stop before inventing output.
2. Get the font list the editor can load. Pass it as `fontCatalog` with `strictFontCatalog` on. Never choose a font that is not in it.
3. Ask at most one question, and only if the request cannot be built without it (effect or template, or the text to show). Otherwise pick defaults and state them.

## Workflow

1. Decide the kind: an effect is a styled look for one piece of text, a template is a layout of several nodes with user-editable controls.
2. Write the input JSON (rules below).
3. Validate. Read every diagnostic. Fix errors in the input and re-run. Stop after three rounds and report what still fails.
4. Render the preview frames and look at the PNGs yourself. Check contrast, clipping at the canvas edge, blank frames and font fallback. Fix and re-run if anything is wrong.
5. Write the bundle, then report: the files, the category, the defaults you chose, any warnings, and that the user uploads through Studio. Do not publish.

## Compatibility baseline

The editor `v1.7.6` tag declares `@clypra-studio/engine ^2.0.0`, but that engine release carries the text-template renderer contract at `1.5.0` (and the canonical scene renderer at `1.4.0`). Keep generated templates single-target by default. Do not emit `additionalTargets` until the editor compatibility gate has shipped and the released renderer is `1.6.0` or newer.

The CLI covers the chat workflow:

```text
clypra-generator validate <input.json> --kind effect|template [--font-catalog <file>] [--json]
clypra-generator bundle <input.json> --kind effect|template --out <dir> [--font-catalog <file>] [--frames start,mid,end]
```

Use a font catalog when one is available. A supplied catalog makes unknown fonts errors (`FONT_NOT_IN_CATALOG`) and gives a nearest-match suggestion; without one, the report says `Font catalog: not checked`. `bundle` validates before creating files, writes the JSON envelope, thumbnail, three preview frames and `report.md`, and never uploads or publishes.

## Handoff to local review and production

The generator remains upload-free. After the bundle has been reviewed, use the
manifest-driven workflow in `clypra-studio/docs/catalog-workflow.md`:

```text
generator validate/bundle
  -> clypra-studio catalog:validate
  -> catalog:lock (external bundle hashes)
  -> catalog:stage:local -- --apply --lock-file <external>/catalog-lock.json
  -> catalog:verify -- --target local
  -> review in the local editor
  -> catalog:stage:production -- --apply --confirm-host <host> --lock-file <external>/catalog-lock.json
  -> catalog:verify -- --target production
  -> deliberate catalog:publish:production -- --apply --confirm-host <host> --lock-file <external>/catalog-lock.json
```

Catalog bundles and lock files stay outside Git. Local staging reads the API
key from `clypra-api/.dev.vars` without printing it. Production requires
`CLYPRA_ADMIN_TOKEN` from a secret manager and explicit host confirmation. The
same reviewed bundle root, manifests and lock file must be used for both
targets. An app release is not required to promote a compatible catalog item.

## Gallery

The reusable examples live in `.agents/skills/clypra-text-generator/gallery/`. Pick one to three entries closest to the requested category and tags, read their `entry.json` and `notes.md`, and adapt them. Gallery entries are examples, not catalog records: never copy their IDs, and always change the text, palette and name. Say which entries inspired the result.

Every gallery entry must pass strict generator validation in CI. Do not include other people's assets or fonts; reference font families through the supplied catalog only. Keep each `notes.md` to at most 12 lines and document the layer stack, colour/contrast, glow ratios, safe area or size limits, and exposed controls.

## Input rules

Effect, template and caption input rules live in their own skills. Read the one you
routed to. Do not rely on a copy here.

## Shared design checks

- Text contrast is readable against the intended background, including transparent overlays.
- Defaults look finished with no user edits. Names and labels are plain words.
- Safe margins: keep text inside about 5% of the canvas edge for lower thirds and titles.
- Do not copy a real brand, logo or character.

## Never

- Never upload, publish or call the API. Delivery is the bundle only.
- Never say a preview passed without looking at the frames.
- Never skip validation or hide a diagnostic.

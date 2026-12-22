---
name: catalog-generator
description: >-
  Create, validate, preview, and bundle Clypra catalog items. Use for text effects, templates, captions, text or media animations, stickers, grading filters, transitions, and video effects. Route to the matching type reference; use shared lifecycle rules for generator validation and Studio handoff.
---

# Clypra Catalog Generator

## Route by catalog type

| Request | Trigger words | Reference |
|---|---|
| Text effect | effect, glow, outline | [Text effects](references/text-effects.md) |
| Text template | template, lower third, editable | [Text templates](references/text-templates.md) |
| Caption style | caption, karaoke, word highlight | [Captions](references/captions.md) |
| Text animation | text animation, glyph, stagger | [Text animations](references/text-animations.md) |
| Media animation | media animation, combo, motion | [Media animations](references/media-animations.md) |
| Sticker | sticker, Lottie, overlay | [Stickers](references/stickers.md) |
| Grading filter | filter, grading, color | [Filters](references/filters.md) |
| Transition | transition, cut, wipe | [Transitions](references/transitions.md) |
| Video effect | video effect, renderer | [Video effects](references/video-effects.md) |
| Animation validation or publication | validate animation, publish preset | [Animation workflow](references/animation-workflow.md) |

## Shared lifecycle

For generator CLI, compatibility, validation, previews, gallery reuse, and Studio handoff, read [shared lifecycle](references/shared-lifecycle.md). For original design guidance, read [unique design protocol](references/unique-design-protocol.md). Type-specific constraints remain in the selected reference.

Read [animation API contract](references/animation-api-contract.md) for preset compatibility and schema validation.

## Safety boundary

Follow the selected type's upload and publication restrictions. Catalog generation produces reviewable output; never publish unless the type-specific workflow and user authorization explicitly permit it.

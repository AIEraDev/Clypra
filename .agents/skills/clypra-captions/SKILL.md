---
name: clypra-captions
description: >-
  Design, validate and bundle distinctive Clypra caption styles (word-level active
  highlight, karaoke, kinetic, creator, boxed, minimal) for the editor catalog.
  Never uploads or publishes.
---

# Clypra captions

Use for caption styles: text that follows speech word by word, with an active-word
treatment. A one-off styled title is an effect (`clypra-text-effects`). A multi-node
layout is a template (`clypra-text-templates`). Lifecycle, CLI usage, gallery and the
handoff are in `.agents/skills/clypra-text-generator/SKILL.md`.

This skill uses only plain shell, file and image-viewing steps so any AI agent can
follow it.

## Before starting

1. Generator built, `@napi-rs/canvas` installed, preview fonts registered. Otherwise
   stop and say what is missing.
2. Read the caption schema and at least one working caption entry in the repo and the
   generator package. Copy its field names exactly. Do not invent caption fields. If
   no caption entry or schema is available in the checkout, stop and report that.
3. Pass the editor font catalog with strict checking. Static families (Anton, Bebas
   Neue, Poppins, Permanent Marker, Bangers, Press Start 2P, Pacifico, Lato) are
   weight 400 only.
4. Survey existing caption styles per `unique-design-protocol.md`.

## Design

Follow `.agents/skills/clypra-text-generator/references/unique-design-protocol.md`.
Caption brief additions: the content it serves (talking head, podcast, tutorial,
music, gaming, news), where it sits in the frame, words per line, and the active-word
treatment, which is the signature move. Fingerprint axes: font, case, active-word
treatment (colour, scale, box, underline, glow), inactive-word treatment, position,
palette.

Rules for legibility on moving footage:
- Strong contrast with no assumption about the background. Use stroke, shadow or a
  panel.
- Active and inactive words must be clearly distinct at a glance, with a change that is
  not colour only.
- Two to four words per line, no more than two lines, text inside the safe area and
  clear of platform UI at the bottom.
- Use a size that stays readable on a phone-sized preview.

## Compatibility

- The editor v1.7.6 does not understand newer caption fields and falls back to the
  default caption look. Captions publish only after the editor release that supports
  them. Say so in the report.
- Opacity in the editor 1.7.6 is unreliable. Encode alpha in `rgba()` colours.
- Name-keyed effect rendering applies to names containing ink, grunge, scratch, comic
  or glitch. Avoid those words in names unless wanted.
- `caption` is an admin-only category. Do not use it for effects or templates.

## Workflow

1. Brief, then input JSON from a working entry.
2. Validate with the generator CLI. Fix every diagnostic. Stop after three rounds.
3. Bundle and look at frames with the first, middle and last word active, using a long
   word and a short word, on both a dark and a bright background.
4. Report per the protocol and state the editor version gate.

## Never

- Never upload, publish or call the API.
- Never invent caption schema fields.
- Never say a preview passed without looking at the frames.
- Never copy a real brand, creator or channel style by name.

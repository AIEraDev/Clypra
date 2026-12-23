# Release 8 — Cinematic Text and Focus

Status: active architecture amendment

This document updates the Release 8 plan so cinematic looks extend Clypra's
existing text-template, animation, evaluation, preview, export, and persistence
systems. It supersedes the interim single-text cinematic line-reveal approach.

## Architecture decision

Cinematic looks are catalog entries backed by `TextTemplateArtifact` data. They
are not a second style system and they must not add a cinematic-specific branch
to a renderer.

Each cinematic template owns:

- its node structure and fixed layout;
- its animation program and timing;
- editable text, color, font, and numeric controls;
- pinned revision and dependency snapshots;
- preview, paused-canvas, native-preview, thumbnail, and export parity.

Applying a cinematic look creates one pinned `text-template` timeline clip. The
clip may contain multiple text, shape, media, or container nodes internally, but
it remains one selectable, undoable, persistable timeline entity.

The existing template systems are the only systems extended:

| Concern | Existing owner | Release 8 extension |
| --- | --- | --- |
| Layout | `TextTemplateArtifact.document.nodes` | Multi-node cinematic compositions |
| Editable values | Template controls and `templateControlValues` | Per-line text, accent color, duration, and future controls |
| Motion | Template node animation and shared animation runtime | Sequential line entrances, blur, stagger, spring, and easing |
| Evaluation | `evaluateTimelineSceneCached()` | Template snapshot/control evaluation |
| Rendering | Shared text-template renderer | Same artifact in native preview, canvas fallback, and export |
| Persistence | Timeline clip snapshot fields | Pinned template revision and control values |
| Catalog | Existing text-template catalog | Cinematic entries in `title-card`, `kinetic-type`, or `quotes` |

No new cinematic store, renderer, clip kind, or pack-specific renderer branch is
permitted. A new module or schema field requires a documented capability gap
and must be reusable by future templates.

## Crown of Thorns — first template

`Crown of Thorns` is the first template to be built and validated from scratch.
It is a multi-node title composition matching the reference sample:

1. `IS THE` — white, smaller top line;
2. `CROWN OF` — white, larger middle line;
3. `THORNS` — large accent line with an editable color.

The three lines are separate text nodes with explicit positions, dimensions,
typography, and z-order. They must not be produced by splitting one ordinary
text clip at render time.

### Controls

The template exposes stable control IDs for:

- top-line text;
- middle-line text;
- accent-line text;
- accent color;
- total reveal duration, defaulting to `0.5s`.

The layout, typography hierarchy, and animation remain template-owned when the
user edits those values. Text changes must use the node's declared fit policy
and must not silently move unrelated nodes.

### Motion

The three lines reveal consecutively within the total reveal duration. They are
not displayed simultaneously at the start of the animation. Timing uses the
shared template animation contract, including the selected easing, rather than
a `Crown of Thorns` branch in the rasterizer.

The default must be inspectable at the first, middle, and settled frames:

- first frame: the authored entrance state is visible and deterministic;
- middle frame: the sequential reveal is observable;
- settled frame: all three lines are in the authored final layout.

## Release 8 phase alignment

### 8a — Smooth motion and blur

Extend the shared text animation engine for per-glyph styling preservation,
spring/overshoot easing, blur-in/out, text blur keyframes, and video backdrop
blur/dim. Preview and export must consume the same evaluated scene.

### 8b — Mixed-style phrases

Keep per-word rich text runs for one-line phrases. Fixed multi-line compositions
such as Crown of Thorns are template nodes, not clip-level reveal modes.

### 8c — Word-timed text

Keep transcript-driven coming, active, and past word states in the shared text
engine. Do not use word timing as a substitute for a fixed multi-node template.

### 8f — Cinematic template catalog

Build the six cinematic looks as validated entries in the existing text-template
catalog. Each entry must have a stable artifact ID, revision, content hash,
controls, preview assets, and a rendered validation bundle. Future looks may
use different node structures and must not require changes to the renderer.

## Required migration

The interim `lineReveal` implementation is not the canonical architecture.

Migration requirements:

- stop applying `lineReveal` to `Crown of Thorns`;
- instantiate the template artifact through the existing template path;
- persist `templateSnapshot` and `templateControlValues`;
- preserve existing projects when loading older cinematic fields;
- migrate or detach obsolete cinematic fields without changing visible content;
- remove obsolete line-reveal UI and renderer wiring once compatibility tests pass;
- retain generic shared animation capabilities only where they benefit other
  text clips or templates.

## Implementation task list

1. Define and validate the Crown of Thorns v4 template artifact.
2. Add it to the existing template catalog/index and fallback loading path.
3. Connect the cinematic catalog card to template instantiation.
4. Add template controls and bind them to the three text nodes, accent color,
   and total reveal duration.
5. Verify pinned snapshot persistence and project reopening.
6. Remove the incorrect Crown-specific `lineReveal` application and UI path.
7. Add regression tests for structure, controls, timing, persistence, preview,
   and export parity.
8. Render and inspect first, middle, settled, resized, reopened, and fallback
   frames before marking the template validated.

## Release gate additions

Release 8 does not pass until:

- a multi-node cinematic template renders identically in preview and export;
- native preview and canvas fallback show the same node layout and animation;
- editing each line changes only that line;
- accent color survives save and reopen;
- duration changes preserve sequential ordering;
- older projects open unchanged;
- no cinematic pack-specific renderer branch remains;
- the text performance acceptance scenario passes with three animated text
  nodes at 1080p/30fps;
- the relevant template, text-effects, preview, evaluation, and export contract
  suites pass.

## Release 12 relationship

Release 12 expands the same text-template catalog. Cinematic packs are not a
separate catalog or renderer. New entries use the existing categories,
generator validation, preview bundle, offline cache, revision pinning, and
approval workflow. Items requiring unsupported capabilities must produce an
extension report instead of introducing a one-off renderer implementation.

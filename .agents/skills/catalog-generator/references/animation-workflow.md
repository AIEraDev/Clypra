# Clypra animation generator

Use this skill for new or revised text-animation and media-animation presets.
It covers the complete asset lifecycle: generator input, schema validation,
deterministic preview evidence, duplicate and compatibility checks, upload-ready
bundle delivery, and—only when explicitly requested—publication to the API.

## Operating modes

- **Generate**: create an upload-ready animation bundle without network writes.
- **Audit**: inspect existing text/media catalogs and report duplicate IDs,
  duplicate content, missing revisions, invalid track timing, unsupported
  properties, category mismatches, and renderer inconsistencies.
- **Publish**: upload a reviewed bundle to the selected local or production API,
  verify the returned revision and public catalog visibility, and report the
  exact result. Never publish merely because a bundle was generated.

## Before starting

1. Read the current animation contracts in the app, Studio and API. The editor
   consumes API summaries, downloads immutable revisions/manifests, and stores
   deterministic keyframes on clips; do not introduce a second animation clock
   or a second clip-motion schema.
2. Confirm the target kind and phase: text uses `in`, `out`, or `loop`; media
   uses `in`, `out`, or `combo`. If the request does not specify a phase, choose
   the smallest coherent set and state the choice.
3. Load the current catalog before choosing an ID. IDs must be unique within the
   family and should not duplicate a published text or media animation. Compare
   normalized tracks/content, not only display names.
4. Ask at most one question, and only when the asset cannot be built safely
   without it. Otherwise choose conservative defaults and state them.

## Generation workflow

1. Write a generator input using the canonical animation schema. Keep server-
   owned fields such as revision IDs, publication flags, signed URLs and hashes
   unset unless the target API explicitly assigns them in the response.
2. Validate every track:
   - allowed property for the target renderer;
   - at least two finite keyframes;
   - progress/frame values are finite, monotonic and within the declared range;
   - no duplicate track properties or duplicate keyframe positions;
   - duration, frame rate, stagger and procedural parameters are bounded;
   - In/Out/Loop/Combo semantics match the consumer compiler.
3. Generate start, middle and end previews plus a deterministic filmstrip when
   the renderer supports it. Inspect the actual images/video for blank frames,
   clipping, jumps, reversed Out timing, excessive motion, and a mismatch
   between text and media composition.
4. Run cross-pipeline checks against the app compiler, Studio preview renderer,
   API normalization and the relevant contract tests. A successful TypeScript
   build alone is not proof that the preset renders correctly.
5. Deliver the bundle with its manifest, preview assets, content hash/report and
   diagnostics. Keep generated bundles outside source directories unless the
   user explicitly asks to add catalog fixtures to Git.

## Automation composition

For a property-panel “Auto animate” action, use the shared deterministic motion
selector in `src/core/animation/animationAutomation.ts`. It must:

- select only catalog entries that are actually available;
- prefer a coherent tag/subcategory family across phases;
- avoid duplicate IDs across the selected set;
- preserve manual In/Out/Loop/Combo selection;
- compile through `compileClipMotionKeyframes()` and the existing media
  manifest compiler, never by mutating timeline arrays directly;
- download immutable revisions before claiming that full tracks are available.

## Publication workflow

Publication is a separate operation from generation. Before mutating a remote
catalog, confirm the target (`local` or `production`), the exact bundle root,
the API namespace, and the authenticated account. Never print API keys or admin
tokens.

- Text animations use the Studio/API upload flow and then the category publish
  endpoint when the response is not already public.
- Media animations use the multipart media catalog endpoint with the manifest,
  thumbnail and preview assets. Verify the returned active revision, immutable
  content hash, R2 URLs and the public `GET /media-animations` response.
- After publication, re-fetch the exact category and revision as a public
  client. If it is absent, unpublished, or normalized differently from the
  bundle, stop and report the mismatch rather than retrying blindly.

## Bug and inconsistency audit

Always investigate these high-risk boundaries for animation work:

- API base URL and `/api/v1` namespace resolution;
- summary versus immutable revision/manifests;
- text phase versus media category normalization, especially `combo`;
- duplicate IDs across category indexes and global indexes;
- stale cache entries after revision changes;
- keyframe progress collapsed to zero, non-monotonic timing, and reversed Out
  anchors;
- missing thumbnail/preview URLs and unpublished records returned to public
  clients;
- concurrent catalog fetches and stale React external-store snapshots;
- text glyph/stagger animation being incorrectly compiled as a rigid box;
- media composition rules being applied inconsistently between editor preview,
  export and API timing code.

Every confirmed defect gets one regression test at the lowest appropriate layer.
Report observations separately from hypotheses and list platform or renderer
verification gaps explicitly.

## Never

- Never publish to production from a generate or audit request.
- Never call an animation “ready” without validation and inspected preview
  evidence.
- Never create a local fallback that hides a missing API preset or revision.
- Never copy a published ID, content hash or preview asset for a new preset.
- Never expose credentials in logs, reports, bundles or chat output.

## Original activation description retained for coverage

```yaml
description: >-
  Generate, validate, preview, deduplicate and publish Clypra text or media
  animation presets. Use when asked to create advanced In, Out, Loop or Combo
  animations for the editor, Studio or animation API. Checks renderer contracts,
  timing, tracks, composition behavior, duplicate IDs and cross-pipeline parity.
```

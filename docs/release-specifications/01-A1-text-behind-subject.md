# Phase 1 / A1 — Text Behind Subject

Status: Proposed — feature-spec approval required  
Date: 2026-12-23  
Branch: `master`  
Commit inspected: `4a1d9830d3e78ae0e25fb24418f5bb045e771534`

## Evidence legend

- **VERIFIED IN CODE:** current repository behavior, with file references.
- **RESEARCHED:** professional workflow reference, linked below.
- **ASSUMPTION:** product choice pending approval or measurement.

## 1. User goal

Put a selected text layer behind a moving person or object while keeping the text editable and the original video untouched. The user reaches for it when a title should feel embedded in the shot.

## 2. Professional workflow

**RESEARCHED:** Premiere's Object Mask workflow places the text between the background and the masked subject, with forward/backward tracking and correction controls: [Adobe — Put text behind your subject](https://www.adobe.com/learn/premiere-pro/web/text-behind-subject-object-mask). Resolve/Fusion uses a tracked mask/matte and layer/merge ordering: [DaVinci Resolve Fusion compositing](https://docs.blackmagicdesign.com/UserManuals/DaVinci-Resolve-19-Reference-Manual.pdf). These sources establish the workflow model, not assets or branding to copy.

Essential: select subject, generate/track matte, preview edges, enable behind-subject compositing, and recover when tracking fails. Optional for the first version: manual roto paint, multiple subjects, 3D depth ordering, and live AI re-segmentation on every frame.

## 3. Clypra UI placement

Primary: selected text clip → existing Text/Animation inspector → **Subject matte** subsection. The program preview shows the matte overlay only while the control is active. A compact status badge appears on the text clip when enabled.

Alternative considered: put the control on the video clip. Rejected for the first version because the user's intent is “this text goes behind that subject”; a video-level control becomes ambiguous when several text layers use different matte behavior.

```text
Properties / Text clip
  Animation
  Subject matte
    [Use subject matte] [Off]
    Source: [Video beneath ▼]
    Edge feather: [slider]
    Matte status: Not generated | Baking | Ready | Needs review
    [Preview matte] [Rebuild] [Clear]

Program preview: background → text → subject matte composite
Timeline: text clip badge “Behind subject”
```

## 4. Interaction flow

1. Select a text clip above a video clip.
2. Open Subject matte and choose the eligible video source.
3. Start analysis/bake; show cancellable progress and keep the text visible in front while work runs.
4. When ready, enable the behind-subject toggle and show the result in Program Preview.
5. Preview matte mode displays the matte with a clear legend and returns to normal compositing when closed.
6. If the source has no video, no matte, or unsupported media, disable the action with an actionable explanation.
7. If tracking loses the subject, mark the affected range and fall back to text-in-front; never hide the text or corrupt the project.
8. Offline source: preserve the setting and matte artifact if available; show unavailable status if the artifact cannot be read.

## 5. Output and persistence

- Preview: evaluated layer order is background, text, subject matte, foreground subject.
- Export: consumes the same `EvaluatedScene` and baked matte artifact as preview.
- Project: persist a reusable reference to the existing matte artifact, source clip ID, enabled state, feather, and artifact revision/hash. Do not persist generated pixels inside the text clip.
- Older project: unknown fields are ignored; text remains in front if the matte feature is unavailable.
- Source changes: invalidate the matte by source fingerprint and mark it stale; never silently reuse it.

## 6. Existing architecture

**VERIFIED IN CODE:** body-effect matte artifacts and restoration already exist in `src/features/body-effects/bake/matteArtifact.ts` and `src/store/projectStore.ts:1142-1144`; clips already carry body-effect/matte-related fields through the existing timeline model. Preview and export must continue to consume `EvaluatedScene`.

New concept: **matte binding metadata** is likely required if the existing artifact does not already record text-layer consumers. This is a schema gap, not permission for a new renderer or store. The detailed implementation task must prove the gap and add a migration test before introducing a field.

## 7. Needed / not needed

Needed: one subject source, bake/cancel/retry, edge feather, preview overlay, stale-artifact detection, front-of-text fallback, preview/export parity.

Not needed: multi-subject selection, manual frame painting, 3D occlusion, live per-frame segmentation, or a new compositing workspace.

## 8. Performance budget

**ASSUMPTION pending measurement:** analysis must run off the UI thread/native job boundary; UI interaction must remain responsive. Add structured events for job start/end/cancel, frames processed, cache hit/miss, stale discard, bake duration, matte size, and preview/export frame cost. No performance claim is approved until measured on representative 1080p and 4K clips.

## 9. Validation

Tester: apply to a moving person, inspect start/middle/end, toggle matte preview, cancel and retry, change source clip, reopen project, export a short range, and compare fixed preview/export frames.

Developer: artifact lifecycle tests, stale-source invalidation, cancellation, fallback, serialization migration, evaluated-scene layer order, and preview/export parity tests.

Failure signs: text disappears, subject edge flickers, old matte survives a source change, export differs from preview, or a failed bake leaves the project in “enabled” state.

## 10. Risks and dependencies

Depends on existing body segmentation/matte quality and export compositing. Main risks are stale asynchronous bake results, matte cache invalidation, and edge quality. Research gap: exact Clypra matte fields and native export integration must be audited before implementation.


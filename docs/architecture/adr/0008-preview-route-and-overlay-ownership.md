# ADR-0008: Unified Preview Route and Overlay Ownership

## Status

Accepted

## Context & Problem Statement

Clypra's preview presenter, native-surface eligibility, input routing, and
editor-overlay rendering were previously decided by separate code paths. On
Windows this allowed a paused DOM/canvas preview to receive a frame containing a
rasterized native selection box while the DOM interaction overlay rendered a
second selection box on top.

The platform difference is real: Windows WebView2 cannot reliably receive
editor hit-testing through the retained native child surface, while macOS can
use the native paused interaction path. The scene renderer should remain shared;
only presentation and interaction ownership should differ.

## Decision

Preview routing is represented by one ephemeral `PreviewRoute` containing:

- visible presenter (`native-surface` or `dom-canvas`),
- scene source (`native-surface`, `native-readback`, or `dom-render`),
- overlay owner (`native`, `dom`, or `none`),
- interaction owner (`native`, `dom`, or `none`), and
- native-surface visibility.

`choosePreviewRoute()` is the pure policy boundary. Platform capabilities are
provided by `getPreviewPlatformCapabilities()` and are not scattered through
rendering decisions.

The route is shared by the render loop and `NativeProgramPreviewStage`. A
visual editor overlay may be generated only for its route owner:

- **Paused editing (all desktop OSes — macOS, Windows, Linux):** high-resolution
  DOM canvas/readback scene (`resolvePausedCanvasRenderTarget`, up to 2560×1440 /
  1440×2560 orientation-agnostic), DOM interaction overlay (`NativeInteractionOverlay`),
  no native editor-overlay pixels, native child surface hidden (retained warm).
- **Active playback (all desktop OSes):** zero-copy native GPU surface
  (Metal / DX12 / Vulkan), no paused editor overlay, selection preserved in UI state.

The route state is ephemeral session state, not project state, and is published
through the existing preview presenter state module. Project semantics,
timeline math, and `EvaluatedScene` remain platform-independent.

## Alternatives Considered

- **Add a Windows-only overlay guard:** rejected because presenter and overlay
  ownership would remain independent and future OS differences could recreate
  the contradiction.
- **Maintain separate complete preview implementations per OS:** rejected due
  to duplicated playback, seeking, and rendering behavior.
- **Disable native rendering on Windows:** rejected because native playback can
  remain performant; only paused interaction ownership needs the DOM fallback.

## Consequences & Trade-offs

- **Positive:** one route prevents duplicate overlay ownership by construction;
  Windows retains native scene readback/playback where appropriate; future OS
  capability differences have one typed boundary; route behavior is pure and
  deterministic in tests.
- **Negative / Costs:** preview stage subscribes to ephemeral route changes and
  the existing presenter compatibility API remains temporarily available for
  older consumers.
- **Risks & Mitigations:** native-to-DOM handoff races remain guarded by the
  existing render epochs and surface lifecycle. Route policy tests cover
  Windows paused editing, macOS paused editing, Windows playback, and missing
  native scene data.

## Verification & Migration Strategy

- Keep `PreviewRoute` as the only source for presenter, interaction, and overlay
  ownership decisions.
- Add route-policy tests for every supported platform capability profile and
  route transition.
- Keep native playback and macOS paused-native behavior covered by the existing
  render-loop and overlay suites.
- Use route-decision diagnostics when investigating future platform-specific
  failures; do not infer ownership from environment variables alone.
- Roll back by reverting the route consumer changes while retaining the pure
  policy tests if an OS-specific runtime regression is found.

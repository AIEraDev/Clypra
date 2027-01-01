# ADR-0009: Modular Ownership and Dependency Boundaries

## Status
Accepted

## Context & Problem Statement

Clypra has clear runtime invariants, but its source layout does not consistently
show which layer owns shared logic. The same domain can span `src/core`,
`src/lib`, `src/features`, editor components, Zustand stores, and shared packages.
This makes it easy for reusable logic to be defined under a UI path and then
imported back into core or library code.

Verified examples include:

- `src/lib/transform/transformUtils.ts` imports a resize type and preview-route
  state from `src/components/editor/...`.
- `src/core/thumbnails/ProjectThumbnailService.ts` imports a native frame
  request builder from an editor preview module.
- Caption commands and retiming in `src/core/captions/` import orchestration
  from `src/features/subtitles/`.
- The architecture overview describes web-canvas as the default preview while
  `AGENTS.md` specifies native preview as the default.
- `scripts/harness/check-architecture.mjs` checks selected invariants but does
  not currently enforce general import-direction rules.

These are boundary and ownership problems, not evidence that the whole
application needs to become a single package or be moved wholesale.

## Decision

Keep the desktop app and `clypra-packages` as separate repositories for now.
Refactor toward an incremental modular monolith with these responsibilities:

1. **Shared packages** own portable, cross-application contracts and algorithms
   with explicit public exports and versioned compatibility. They do not own
   Clypra editor state or desktop UI.
2. **`src/core`** owns reusable application-domain mechanics, timeline math,
   evaluation, history primitives, render adapters, and runtime coordination.
   It must not depend on React presentation components.
3. **`src/features/<domain>`** owns domain workflows, feature state, commands,
   and feature-specific policy. Cross-feature reuse must move to a neutral
   shared module or use a narrow public interface rather than reach into a
   sibling feature's implementation.
4. **`src/components`** owns presentation and interaction surfaces. Components
   call domain/application interfaces; shared logic must not be defined solely
   under a component path.
5. **`src/lib`** is transitional. New code should have a clear domain owner;
   existing helpers move to `core` or a feature when touched, based on their
   actual responsibilities. No bulk rename is required.
6. **Stores** own state, while commands/application services coordinate
   cross-store workflows. Rendering and export continue to consume
   `EvaluatedScene`.

Establish and enforce dependency rules incrementally. Existing violations are
tracked as migration debt and may not grow. Each migration removes real edges
and preserves public behavior; no speculative generic framework or new
dependency is introduced.

## Alternatives Considered

### Move the repositories into one monorepo immediately

- **Benefits:** local source changes across app and engine can be coordinated
  in one checkout.
- **Costs:** package manager, release, CI, and ownership changes affect desktop,
  mobile, Studio, and API consumers. This does not resolve internal ownership
  boundaries by itself.
- **Decision:** defer until package integration evidence shows a net benefit.

### Keep the current layout and add more documentation only

- **Benefits:** low migration cost.
- **Costs:** import direction remains unenforced, so the same coupling can
  continue to grow.
- **Decision:** reject as incomplete; docs and small enforcement are paired.

### Perform a repository-wide folder reorganization

- **Benefits:** potentially clearer names after completion.
- **Costs:** large diff, high merge and regression risk, with no automatic
  improvement to data ownership or dependency direction.
- **Decision:** reject in favor of domain-by-domain migrations.

## Consequences & Trade-offs

- Shared contracts have an explicit home and editor code no longer defines
  reusable APIs for lower layers.
- `src/lib` and a few core/feature crossings remain during migration; tracked
  debt is intentional and must shrink over time.
- More precise public interfaces may require short-term adapters to avoid
  breaking consumers while modules move.
- Package versioning remains an operational boundary and needs compatibility
  checks when shared engine contracts change.

## Verification & Migration Strategy

1. Inventory actual imports and ownership for one slice at a time.
2. Move shared contracts out of presentation paths and update all callers.
3. Add import-boundary checks that prevent new violations and report remaining
   debt by edge, not only by folder.
4. Use captions as the first domain ownership pilot after the active Word Build
   work is integrated; preserve project serialization, undo/redo, preview, and
   export behavior.
5. Migrate other domains only when touched or when a concrete ownership defect
   justifies the change.
6. Reconcile architecture docs with verified runtime defaults and package
   versions as each boundary is confirmed.

Rollback is a per-slice revert. Project schemas and runtime behavior do not
change merely because module paths move.

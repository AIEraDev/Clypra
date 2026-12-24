# Release 8 Phase 1 — Specification Index

Status: Proposed — Gate 2 approval required before implementation  
Date: 2026-12-23  
Branch: `master`  
Commit inspected: `4a1d9830d3e78ae0e25fb24418f5bb045e771534`

## Scope

Phase 1 contains the first five text/focus capabilities:

1. [A1 — Text Behind Subject](01-A1-text-behind-subject.md)
2. [A2 — Ten Shared Text Animations](02-A2-text-animations.md)
3. [A3 — Mixed-Style Phrases](03-A3-mixed-style-phrases.md)
4. [A4 — Word-Timed Text](04-A4-word-timed-text.md)
5. [A5 — Readable Placement and Backdrop](05-A5-readable-placement-and-backdrop.md)

## Recommended implementation order after approval

1. **A2 shared animation contract** — finish the generic catalog/compiler/glyph parity foundation and validate one preset end-to-end.
2. **A5 readable backdrop** — existing evaluator fields and preview overlay make this the smallest adjacent vertical slice.
3. **A3 mixed-style runs** — preserve style through the animation/raster pipeline before adding more word-state complexity.
4. **A4 word timing** — build on the run and animation foundations, then validate caption/manual-text reuse.
5. **A1 text behind subject** — highest compositing and matte lifecycle risk; implement after the shared text behavior is stable.

This order is a recommendation, not implementation approval. Each item still requires an individual task boundary and regression evidence.

## Gate 2 approval checklist

- [ ] A1 behavior and fallback are approved.
- [ ] A2 ten preset definitions and catalog placement are approved.
- [ ] A3 run model and migration behavior are approved.
- [ ] A4 transcript/timing ownership and fallback are approved.
- [ ] A5 manual versus suggested placement behavior is approved.
- [ ] The owner approves the recommended implementation order or supplies a replacement order.

No code, catalog upload, R2 publication, or schema migration is authorized until these decisions are approved.

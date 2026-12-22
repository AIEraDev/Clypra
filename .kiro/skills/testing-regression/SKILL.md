---
name: testing-regression
description: >-
  Find, reproduce, fix, and verify Clypra defects. Use for bug reports, bug hunting, negative controls, boundary cases, concurrency defects, severity and confidence reports, regression tests, user behavior scenarios, Playwright/native coverage, media probing, AV sync, EvaluatedScene, exports, and composite fixtures.
---

# Clypra Testing and Regression

## Route by task

- Map user journeys, boundaries, platform states, and behavior-to-test coverage: [behavior coverage](references/testing-regression.md).
- Reproduce and fix a known defect, prove the regression test, and verify the repair: [bug fix and regression](references/testing-regression.md).
- Discover and validate defects with severity, confidence, reproduction, and evidence: [bug hunting](references/bug-hunting.md).
- Test media probing, timeline math, AV synchronization, EvaluatedScene, and export: [media regression](references/media-regression.md).
- Run mixed-stack composite fixtures and behavioral contracts: [composite media automation](references/composite-media-automation.md).

## Operating modes

Default to read-only investigation when asked to find or audit defects. Implement a fix only when requested. For a confirmed bug, reproduce it, add an observable regression test, validate the negative control when applicable, and report actual test results and remaining gaps.

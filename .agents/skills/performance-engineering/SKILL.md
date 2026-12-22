---
name: performance-engineering
description: >-
  Investigate Clypra performance, preview frame pacing, native GPU versus canvas readback, perf_logs and dev_logs, cache invalidation and LRU budgets, multi-tier IPC bandwidth, worker queues, profiling, memory leaks, resource reliability, code-path complexity research, and optimization options. Compare equivalent presenter compositing output and native/canvas fallback frame pacing. Measure before claiming gains.
---

# Clypra Performance Engineering

## Route by investigation

- Native/canvas preview and playback benchmarks: [preview](references/preview.md).
- Structured local and remote telemetry analysis: [performance logs](references/performance-logs.md).
- RAM/VRAM/disk cache design, eviction, and reset: [caching](references/caching.md).
- React, worker, Rust, and IPC tier analysis: [multi-tier](references/multi-tier.md).
- Targeted code-path research and optimization trade-offs: [optimization research](references/optimization-research.md).
- Reliability, queues, resource cleanup, and lifecycle: [reliability](references/reliability.md).

## Evidence rule

Trace the actual execution path and verify runtime presenter state. Separate measurements, source-backed facts, and hypotheses. Preserve correctness and equivalent output before comparing speed. Never claim an improvement from compilation or a plan alone.

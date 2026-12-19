# Performance Log

Entries are append-only. Observations and hypotheses must remain separate.

## session-1797614297200 | commit 5fd36dd9 | 2026-12-18
- Build: 5fd36dd9 + uncommitted diagnostics (dirty). Baseline only. Predates seek_intent / playback_clock_resync instrumentation.
- Scenario: Hands-off playback session; project opened fresh and playback allowed to run without deliberate seeks.
- Metrics:

  | Span | Count | p50 | p95 | Max |
  |---|---:|---:|---:|---:|
  | audio.flush_on_seek | 67 | 91.765 ms | 230.635 ms | 1470.58 ms |
  | audio.play_to_first_sample | 8 | 282.06 ms | 2176.34 ms | 2176.34 ms |
  | audio.device_open | 1 | 663.98 ms | 663.98 ms | 663.98 ms |

- Observed: 67 seek spans were recorded. All had `seekInFlightBefore=0`. One seek exceeded 500 ms. The first play-to-first-sample span was 2176.34 ms. The device-open span was 663.98 ms and ended before that first-sample span began. The recorded session header identified the producing build as `5fd36dd9` and did not contain a branch value.
- Hypotheses: The repeated seeks may be repeated transport/clock notifications rather than concurrent seeks. Confirm or reject with intent-layer `audio.seek_intent` events in a new session. Device open may contribute to startup latency, but this session does not establish causality because the spans were not contiguous.
- Not proven: The actual upstream caller for the repeated seeks; whether the run was completely hands-off; whether render/decode stalls triggered or followed the seeks; whether the 500 ms timeout fired.
- Suggested next step (one, smallest): Run one fresh hands-off session with the intent-layer logging and compare `intentId`, source, and reason for every seek.
- Compared with: session-1797610685270; this session had 67 seeks instead of 36 and included device-open timing, but the scenarios were not identical.

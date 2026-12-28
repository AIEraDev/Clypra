# Gate 0 — Subject Matte Decision Record

Status: **PROVISIONAL — harness frozen; not an Auto-model approval**  
Date: 2026-12-25  
Branch: `master`  
Scope: people-only subject matte evaluation for text-behind-subject and related body effects.

## Decision

For the current evidence set, use:

- **MODNet — quality bake:** provisional leader for an offline/high-quality bake path.
- **MediaPipe Selfie Segmentation — fast draft:** provisional fast-preview/draft candidate.
- **Auto:** unchanged and **not eligible to switch**. A provisional leader, a human-preference result, or a disagreement flag cannot change Auto.

This is a use-case direction, not a production winner. The harness must continue to report a provisional leader while the holdout has one clip and must not label it a winner.

## Gate 0 evidence

The pinned private run is [`keyed-human-run`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/), with the report, analyzer output, saved decoded frames, montages, triage galleries, and cache verification kept outside the repository because they contain private footage.

- [`manifest.json`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/manifest.json) pins clip/model hashes, decoded frame indices, frame hashes, preprocessing, runtime, decision tolerances, seed, and reference tiers.
- [`report.md`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/report.md) lists all five keyed clips, per-clip metrics, pairwise model IoU, 48-frame flicker, text-edge flicker, and composite generation status.
- [`analysis.json`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/analysis.json) records the keyed provisional leader and the all-clip paired bootstrap interval.
- [`cache-verification.json`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/cache-verification.json) records identical first/second report output after path normalization, with 66 primary frame cache hits in each run.
- [`a-measurement-debug.md`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/a-measurement-debug.md) and [`a-montages`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/a-montages/) contain the measurement-fault investigation.

Observed analysis result:

- keyed recommendation: `provisional-leader`, MODNet, `autoEligible: false`;
- MODNet vs MediaPipe all-eligible-clip paired median difference: `0.2211006163` soft-IoU;
- paired bootstrap interval over three eligible clips: `[0.1728042024, 0.3085907568]`;
- holdout contains one clip, so its interval is degenerate and cannot produce a winner;
- green-1 and green-3 remain `reference-limited` after the one time-boxed re-key/despill repair and are excluded from absolute metrics, with their reasons retained in the manifest;
- all five keyed clips still participate in the pairwise/flicker evidence and remain visible in the report.

The report generated 66/66 text-behind SVG evidence renders. This verifies evidence generation, not raster export parity.

## Model inventory and licensing

| Model | Intended provisional use | Runtime/input | Checkpoint | License evidence | Installed size |
|---|---|---|---|---|---:|
| MODNet portrait | Quality bake | ONNX Runtime, 512×512 | `d381d71c0e85f0edc28df99a6dd59544b0c33cc2bf234b1fc22aa417fec127be` | Original model/code: Zhanghan Ke, Jiayu Sun, Kaican Li, Qiong Yan, Rynson W.H. Lau; official MODNet repository states code and models are Apache-2.0. Shipped ONNX is a `clibdev/MODNet` repackage; the exact release's separate weight/NOTICE provenance is **not recorded in the repository** and remains an audit item. | 25,944,071 bytes |
| MediaPipe Selfie Segmentation | Fast draft | ONNX Runtime, 256×256 | `7f4519a63cdcdadeabc085682985e9dd9c55abd15f730d27d68c776414d3e668` | Original model: Tingbo Hou, Siargy Pisarchyk, Karthik Raveendran, Google; the official model card states Apache-2.0 for the model/weights. Shipped ONNX is a Qualcomm Hugging Face conversion/repackage; the Google model-card license and attribution govern the underlying weights, while the conversion/repository NOTICE must still be retained. | 454,109 bytes |

The exact checkpoint, preprocessing, and runtime are pinned in the manifest. The MODNet source repository identifies the original model and its Apache-2.0 license ([official repository](https://github.com/ZHKKKe/MODNet)); the shipped `clibdev` artifact is not itself the original-author repository and must carry a traceable release/NOTICE record before shipping. The MediaPipe model card identifies the original authors and Apache-2.0 model license ([official model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Selfie%20Segmentation.pdf)); Qualcomm's repository describes itself as based on the MediaPipe implementation and an export toolchain, so it is a repackager rather than the model's original author ([Qualcomm model README](https://github.com/qualcomm/ai-hub-models/tree/main/src/qai_hub_models/models/mediapipe_selfie)). License approval is therefore **provisional** until the exact ONNX files, notices, and redistribution terms are archived with the release evidence.

### Accuracy evidence: green-screen versus composite

The current run has keyed green-screen references and generated 66/66 SVG text-behind composites. It does **not** have a numeric reference for production-adapter composites over varied real backgrounds, so the composite column remains deliberately `N/A`; the SVG gallery is visual evidence only and must not be mistaken for a second IoU measurement. R7 is still blocked because the pinned manifest contains no varied-real-background fixtures.

| Model | Green-screen median soft-IoU (eligible development clips) | Green-screen median thresholded IoU | Composite numeric accuracy | Composite evidence status |
|---|---:|---:|---:|---|
| MediaPipe | 0.8008 | 0.8146 | N/A | 66 generated text-behind SVG renders; no raster/reference comparison |
| MODNet | 0.9810 | 0.9886 | N/A | 66 generated text-behind SVG renders; no raster/reference comparison |

The missing composite numeric table is a measurement gap, not a zero. It must be filled only after a reference-backed composite test exists.

### R4 production flicker table

These are the native `.clymatte` 48-frame windows before and after the temporal
post-process. Lower is better. The post-process was tuned only against the
synthetic regression suite, not these keyed clips. `provisional-6` is the
holdout and is shown separately.

| Clip window | Engine | Before matte / text-edge | After matte / text-edge | Result |
|---|---|---:|---:|---|
| provisional-2 | MediaPipe | 0.009731 / 0.152244 | 0.009150 / 0.146540 | improved |
| provisional-2 | MODNet | 0.008574 / 0.244880 | 0.007867 / 0.230891 | improved |
| provisional-3 | MediaPipe | 0.005725 / 0.258987 | 0.005326 / 0.254232 | improved |
| provisional-3 | MODNet | 0.005686 / 0.265970 | 0.005371 / 0.256955 | improved |
| provisional-4 | MediaPipe | 0.000150 / 0.002822 | 0.000973 / 0.010798 | worse |
| provisional-4 | MODNet | 0.000013 / 0.000948 | 0.000250 / 0.010355 | worse |
| provisional-5 | MediaPipe | 0.001536 / 0.020940 | 0.001315 / 0.019128 | improved |
| provisional-5 | MODNet | 0.000460 / 0.031972 | 0.000429 / 0.025185 | improved |
| provisional-6 holdout | MediaPipe | 0.000059 / 0.000850 | 0.000052 / 0.000838 | improved |
| provisional-6 holdout | MODNet | 0.000001 / 0.000072 | 0.000001 / 0.000080 | text-edge worse |

The worsened development window is `provisional-4` for both engines. It is
reference-limited and remains excluded from absolute metrics.

### Empty-frame contract and quality profile

The native bake uses a confident alpha threshold of **128/255**. The
benchmark's empty foreground-area threshold is now a calibration output, not
a decision-record constant: it measures person clips (excluding explicitly
marked enter/leave frames) against registered background/no-person fixtures
and chooses a threshold only when the distributions are separated. If they
overlap, the report requires a persistence/connected-component check instead
of inventing a cutoff. Calibration numbers are pending the private
background/no-person fixtures; no threshold or model is claimed from this
run. The production bake remains on its existing conservative threshold until
the calibrated value is recorded and promoted in a separate implementation.
The real no-person adapter test is present but remains gated until those
fixtures and installed checkpoints are supplied.

`quality` changes the maximum bake dimension: `fast` = 384 px, `balanced` =
512 px, and `high` = 1024 px. It changes the model's requested input/output
working resolution and the stored `.clymatte` raster dimensions; it does not
select an engine. The benchmark manifest pinned evaluation frames at 512×288,
while the model identities pinned their own native inputs (MediaPipe 256×256,
MODNet 512×512). No production-scored IoU or full-bake timing exists yet for a
non-pinned 384px or 1024px profile.

The complete-production-bake timing endpoint is dev-feature-gated: the helper
uses `#[cfg(any(debug_assertions, feature = "perf-driver"))]` in
`src-tauri/src/commands/native_clymatte/bake.rs`; its HTTP route exists only in
the `#[cfg(debug_assertions)]` debug IPC server in `src-tauri/src/commands/debug.rs`.
The release `perf-driver` server exposes only `/debug/run_perf_scenario`, so the
production-bake timing endpoint is absent from release builds.

### Results with and without reference-limited clips

All five clips remain listed below; green-1 and green-3 are never silently removed from the run. Their absolute metrics are `N/A` because the time-boxed re-key/despill repair left visible holes/haloing. The “without” view is the eligible absolute-metric aggregate; the “with” view reports all-clip paired evidence without pretending that invalid references are numeric ground truth.

| View | Clips represented | MediaPipe median soft-IoU | MODNet median soft-IoU | MODNet−MediaPipe paired median | Interpretation |
|---|---|---:|---:|---:|---|
| With reference-limited clips | all five: green-1, green-2, green-3, slap-green, green-4 | N/A for the aggregate absolute metric | N/A for the aggregate absolute metric | 0.2211 across all-clip paired results | Reference-limited clips remain visible and contribute only to explicitly supported pairwise/flicker evidence |
| Without reference-limited clips | green-2, slap-green, green-4 | 0.8008 development / 0.4082 holdout | 0.9810 development / 0.7168 holdout | 0.2211 all-eligible paired median | Three eligible clips in the analysis; one holdout makes the holdout CI degenerate |

The all-clip paired bootstrap interval is `[0.1728042024, 0.3085907568]` over three eligible clip-level paired results as recorded by the analyzer. Because the holdout has one clip, the record remains `PROVISIONAL LEADER`, not `winner`; `Auto` remains unchanged.

## Performance evidence

The existing performance report is [`performance-720-1440.json`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/performance-720-1440.json). It is **invalid and does not qualify** because machine load was not idle, even though the machine was plugged in, Low Power Mode was off, thermal state was nominal, and memory pressure was acceptable.

The corrected launcher was exercised afterward and wrote [`performance-preflight.json`](/Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/performance-preflight.json): it reported the estimate first, detected the same non-idle condition, aborted before inference, and recorded zero timing results.

The earlier harness figure of approximately `43 s/min` for MODNet is
**retracted**. It measured a short clip through the launcher/HTTP control path
and included startup, transport, and driver overhead; it was not comparable to
the native production bake and did not use the same timing endpoint. It is not
evidence for an engine comparison and must not appear in Auto-selection data.

The retained production measurements are the native UI bake measurements:
MediaPipe **42.6 fps** and MODNet **6.0 fps**, on battery with Low Power Mode
off. They remain machine/session-specific until the broader production timing
confirmation conditions below are satisfied.

The harness now prints the expected duration before measurement and aborts before inference when preflight conditions fail. On abort it prints and persists the measured 1-minute load average, the calculated idle threshold, and the top five CPU processes. The planning estimate is approximately 1–3 minutes for four serial passes of 30 samples; it is not a measured performance result.

## Confirmation conditions

This record may be promoted only when all of these are satisfied:

1. A blind A/B session is completed on text-behind-subject renders. It may block an Auto change but cannot create one; a keyed/human disagreement leaves Auto unchanged until resolved.
2. Bake time per video minute is measured in real-world conditions with interleaved engines and recorded power source, Low Power Mode, thermal state, memory-pressure, and background-load samples. A controlled-idle reference run is optional and non-blocking.
3. Production-runtime parity is demonstrated: the same checkpoint, preprocessing, runtime, baked `.clymatte` artifact, preview frame request, and export path produce equivalent subject ordering.
4. The no-person behavior, stale-artifact invalidation, cancellation, and export parity are verified in the live editor.

## Frozen harness and regression command

No new benchmark scripts are introduced by this record. The frozen synthetic regression command is:

```bash
node --test scripts/benchmarks/*.test.mjs
```

The private Gate 0 run remains a local, manifest-driven command:

```bash
npm run benchmark:subject:validate -- /Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/manifest.json && npm run benchmark:subject:run -- /Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run/manifest.json /Users/AIEraDev/Documents/clypra-private-benchmarks/subject-matte/keyed-human-run
```

It must not be run in CI because private footage, frames, masks, and galleries are excluded from the repository and CI.

## Remaining Gate 0 gaps

- blind A/B answers have not been entered;
- a valid idle performance pass has not been recorded;
- production preview/export runtime parity remains to be verified;
- the provisional decision must not be used as an Auto-routing change.


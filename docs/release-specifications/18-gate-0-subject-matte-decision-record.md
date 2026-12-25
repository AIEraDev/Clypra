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

The current run has keyed green-screen references and generated 66/66 SVG text-behind composites. It does **not** have a numeric reference for the composite renders, so the composite column is deliberately `N/A`; the SVG gallery is visual evidence only and must not be mistaken for a second IoU measurement.

| Model | Green-screen median soft-IoU (eligible development clips) | Green-screen median thresholded IoU | Composite numeric accuracy | Composite evidence status |
|---|---:|---:|---:|---|
| MediaPipe | 0.8008 | 0.8146 | N/A | 66 generated text-behind SVG renders; no raster/reference comparison |
| MODNet | 0.9810 | 0.9886 | N/A | 66 generated text-behind SVG renders; no raster/reference comparison |

The missing composite numeric table is a measurement gap, not a zero. It must be filled only after a reference-backed composite test exists.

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

Recorded unqualified bake-time estimates:

- 720p: MediaPipe `19.873 s/min`; MODNet `43.449 s/min`.
- 1440p: MediaPipe `29.747 s/min`; MODNet `52.359 s/min`.

The harness now prints the expected duration before measurement and aborts before inference when preflight conditions fail. On abort it prints and persists the measured 1-minute load average, the calculated idle threshold, and the top five CPU processes. The planning estimate is approximately 1–3 minutes for four serial passes of 30 samples; it is not a measured performance result.

## Confirmation conditions

This record may be promoted only when all of these are satisfied:

1. A blind A/B session is completed on text-behind-subject renders. It may block an Auto change but cannot create one; a keyed/human disagreement leaves Auto unchanged until resolved.
2. A separate performance pass completes with AC power, Low Power Mode off, nominal thermal state, acceptable memory pressure, and an idle machine, at 720p and 1440p for both models. Report bake time per video minute.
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


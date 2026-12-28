import { describe, expect, it } from "vitest";
import {
  estimateSubjectMatteBakeSeconds,
  selectFlaggedAutoSubjectMatteEngine,
  selectSubjectMatteEngine,
  SUBJECT_MATTE_MODELS,
} from "../bake/subjectMatteModels";

describe("subject matte model registry", () => {
  it("keeps the model list truthful about current runtime support", () => {
    expect(SUBJECT_MATTE_MODELS.map((model) => model.id)).toEqual([
      "mediapipe",
      "modnet",
      "rvm",
      "sam2",
    ]);
    expect(SUBJECT_MATTE_MODELS.find((model) => model.id === "rvm")?.supportedNow).toBe(false);
    expect(SUBJECT_MATTE_MODELS.find((model) => model.id === "sam2")?.requiresPrompt).toBe(true);
  });

  it("falls back from an unavailable or unsupported preference", () => {
    expect(
      selectSubjectMatteEngine("modnet", { mediapipe: true, modnet: false }),
    ).toBe("mediapipe");
    expect(
      selectSubjectMatteEngine("rvm", { mediapipe: true, modnet: true, rvm: true }),
    ).toBe("modnet");
  });

  it("does not rewrite an explicit MediaPipe choice into Auto or another engine", () => {
    expect(
      selectSubjectMatteEngine("mediapipe", { mediapipe: true, modnet: true }, {
        benchmarks: [
          { model: "modnet", temporalStabilityScore: 1, edgeQualityScore: 1, latencyP95Ms: 1 },
        ],
      }),
    ).toBe("mediapipe");
  });

  it("prefers the benchmark winner for Auto while preserving the installed check", () => {
    expect(
      selectSubjectMatteEngine(
        "auto",
        { mediapipe: true, modnet: true },
        {
          quality: "high",
          benchmarks: [
            {
              model: "mediapipe",
              temporalStabilityScore: 0.4,
              edgeQualityScore: 0.7,
              latencyP95Ms: 8,
            },
            {
              model: "modnet",
              temporalStabilityScore: 0.9,
              edgeQualityScore: 0.95,
              latencyP95Ms: 120,
            },
          ],
        },
      ),
    ).toBe("modnet");
  });

  it("uses the fast model when interactive speed dominates the measurements", () => {
    expect(
      selectSubjectMatteEngine(
        "auto",
        { mediapipe: true, modnet: true },
        {
          mode: "interactive",
          benchmarks: [
            {
              model: "mediapipe",
              temporalStabilityScore: 0.75,
              edgeQualityScore: 0.6,
              latencyP95Ms: 8,
            },
            {
              model: "modnet",
              temporalStabilityScore: 0.95,
              edgeQualityScore: 0.98,
              latencyP95Ms: 300,
            },
          ],
        },
      ),
    ).toBe("mediapipe");
  });

  it("uses an explicitly supplied holdout winner before legacy proxy scores", () => {
    expect(
      selectSubjectMatteEngine(
        "auto",
        { mediapipe: true, modnet: true },
        {
          benchmarks: [
            { model: "mediapipe", temporalStabilityScore: 1, edgeQualityScore: 1, latencyP95Ms: 1 },
            { model: "modnet", temporalStabilityScore: 0, edgeQualityScore: 0, latencyP95Ms: 1000 },
          ],
          accuracyRecommendation: {
            status: "winner",
            referenceTier: "keyed",
            model: "modnet",
            modelFingerprint: "checkpoint-hash",
            manifestId: "subject-matte-v1",
            appCommit: "0123456789012345678901234567890123456789",
            confidenceLowerBound: 0.04,
            measuredAt: 1,
          },
        },
      ),
    ).toBe("modnet");
  });

  it("uses MODNet first for flagged Auto and falls back only when the measured estimate exceeds 5x", () => {
    expect(estimateSubjectMatteBakeSeconds(10, { latencyP95Ms: 100 })).toBe(30);
    expect(selectFlaggedAutoSubjectMatteEngine({
      modnetAvailable: true,
      neededDurationSeconds: 10,
      modnetBenchmark: { latencyP95Ms: 100 },
    })).toBe("modnet");
    expect(selectFlaggedAutoSubjectMatteEngine({
      modnetAvailable: true,
      neededDurationSeconds: 10,
      modnetBenchmark: { latencyP95Ms: 200 },
    })).toBe("mediapipe");
    expect(selectFlaggedAutoSubjectMatteEngine({
      modnetAvailable: false,
      neededDurationSeconds: 10,
    })).toBe("mediapipe");
  });

  it("maps Fast and Balanced to 320 and Best to 512 in the artifact quality contract", async () => {
    const { matteMaxDimensionForQuality } = await import("../bake/matteArtifact");
    expect(matteMaxDimensionForQuality("fast")).toBe(320);
    expect(matteMaxDimensionForQuality("balanced")).toBe(320);
    expect(matteMaxDimensionForQuality("high")).toBe(512);
  });
});

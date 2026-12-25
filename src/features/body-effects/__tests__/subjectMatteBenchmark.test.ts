import { describe, expect, it } from "vitest";
import {
  createSubjectMatteBenchmarkRecord,
  clearSubjectMatteAccuracyRecommendation,
  findSubjectMatteBenchmarkResults,
  importSubjectMatteAccuracyAnalysis,
  loadSubjectMatteBenchmarkStore,
  loadSubjectMatteAccuracyRecommendation,
  saveSubjectMatteBenchmarkRecord,
} from "../bake/subjectMatteBenchmark";
import { selectSubjectMatteEngine } from "../bake/subjectMatteModels";

function makeStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

describe("subject matte benchmark persistence", () => {
  it("clamps measured values at the persistence boundary", () => {
    const record = createSubjectMatteBenchmarkRecord({
      model: "modnet",
      sourceFingerprint: "clip-a",
      modelFingerprint: "modnet-v1",
      measuredAt: 100,
      sampleCount: 2.4,
      temporalStabilityScore: 2,
      edgeQualityScore: -1,
      latencyP95Ms: -10,
    });
    expect(record.sampleCount).toBe(2);
    expect(record.temporalStabilityScore).toBe(1);
    expect(record.edgeQualityScore).toBe(0);
    expect(record.latencyP95Ms).toBe(0);
  });

  it("replaces only the same clip/model/model-version result", () => {
    const storage = makeStorage();
    const first = createSubjectMatteBenchmarkRecord({
      model: "mediapipe",
      sourceFingerprint: "clip-a",
      modelFingerprint: "mediapipe-v1",
      measuredAt: 100,
      sampleCount: 10,
      temporalStabilityScore: 0.5,
      edgeQualityScore: 0.5,
      latencyP95Ms: 10,
    });
    const replacement = { ...first, measuredAt: 200, latencyP95Ms: 8 };
    const otherClip = { ...first, sourceFingerprint: "clip-b" };
    saveSubjectMatteBenchmarkRecord(first, storage);
    saveSubjectMatteBenchmarkRecord(otherClip, storage);
    saveSubjectMatteBenchmarkRecord(replacement, storage);
    expect(loadSubjectMatteBenchmarkStore(storage).records).toHaveLength(2);
    expect(findSubjectMatteBenchmarkResults("clip-a", storage)[0]?.latencyP95Ms).toBe(8);
  });

  it("drops malformed records instead of allowing them into Auto selection", () => {
    const storage = makeStorage();
    storage.setItem(
      "clypra.subjectMatteBenchmarks.v1",
      JSON.stringify({
        records: [
          { schemaVersion: 1, model: "modnet", sourceFingerprint: "clip-a" },
          { schemaVersion: 1, model: "modnet", sourceFingerprint: "clip-b", modelFingerprint: "v1", measuredAt: 1, sampleCount: 1, temporalStabilityScore: 0.8, edgeQualityScore: 0.8, latencyP95Ms: 12 },
        ],
      }),
    );
    expect(loadSubjectMatteBenchmarkStore(storage).records).toHaveLength(1);
    expect(findSubjectMatteBenchmarkResults("clip-b", storage)).toHaveLength(1);
  });

  it("does not expose a result measured with an outdated model fingerprint", () => {
    const storage = makeStorage();
    saveSubjectMatteBenchmarkRecord(
      createSubjectMatteBenchmarkRecord({
        model: "modnet",
        sourceFingerprint: "clip-a",
        modelFingerprint: "modnet-v1",
        measuredAt: 100,
        sampleCount: 12,
        temporalStabilityScore: 0.9,
        edgeQualityScore: 0.9,
        latencyP95Ms: 100,
      }),
      storage,
    );

    expect(
      findSubjectMatteBenchmarkResults("clip-a", storage, {
        modnet: "modnet-v2",
      }),
    ).toEqual([]);
    expect(
      findSubjectMatteBenchmarkResults("clip-a", storage, {
        modnet: "modnet-v1",
      }),
    ).toHaveLength(1);
  });

  it("imports only a rule-passing accuracy recommendation into its separate store", () => {
    const storage = makeStorage();
    expect(
      importSubjectMatteAccuracyAnalysis(
        {
          manifestId: "subject-matte-v1",
          appCommit: "0123456789012345678901234567890123456789",
          analyzedAt: 100,
          modelFingerprints: { modnet: "checkpoint-hash" },
          recommendation: {
            status: "inconclusive",
            comparisons: [],
          },
        },
        storage,
      ),
    ).toBeNull();
    const recommendation = importSubjectMatteAccuracyAnalysis(
      {
        manifestId: "subject-matte-v1",
        appCommit: "0123456789012345678901234567890123456789",
        analyzedAt: 100,
        modelFingerprints: { modnet: "checkpoint-hash" },
        recommendation: {
          status: "winner",
          model: "modnet",
            referenceTier: "keyed",
          comparisons: [{ candidate: "modnet", bootstrap: { lower: 0.04 } }],
        },
      },
      storage,
    );
    assertRecommendation(recommendation);
    expect(loadSubjectMatteAccuracyRecommendation(storage)).toEqual(recommendation);
  });

  it("rejects provisional and human-preference winners from the Auto recommendation store", () => {
    const storage = makeStorage();
    const baseline = selectSubjectMatteEngine("auto", { mediapipe: true, modnet: true });
    for (const referenceTier of ["provisional", "human-preference"] as const) {
      const recommendation = importSubjectMatteAccuracyAnalysis({
          manifestId: "subject-matte-v1",
          appCommit: "0123456789012345678901234567890123456789",
          analyzedAt: 100,
          modelFingerprints: { modnet: "checkpoint-hash" },
          recommendation: {
            status: "winner",
            model: "modnet",
            referenceTier,
            comparisons: [],
          },
        }, storage);
      expect(recommendation).toBeNull();
      expect(
        selectSubjectMatteEngine("auto", { mediapipe: true, modnet: true }, {
          accuracyRecommendation: recommendation ?? undefined,
        }),
      ).toBe(baseline);
    }
    expect(loadSubjectMatteAccuracyRecommendation(storage)).toBeNull();
  });

  it("blocks Auto and clears a previously stored winner after human disagreement", () => {
    const storage = makeStorage();
    const imported = importSubjectMatteAccuracyAnalysis({
      manifestId: "subject-matte-v1",
      appCommit: "0123456789012345678901234567890123456789",
      analyzedAt: 100,
      modelFingerprints: { modnet: "checkpoint-hash" },
      recommendation: {
        status: "winner",
        model: "modnet",
        referenceTier: "keyed",
        comparisons: [{ candidate: "modnet", bootstrap: { lower: 0.04 } }],
      },
    }, storage);
    expect(imported?.model).toBe("modnet");

    const baseline = selectSubjectMatteEngine("auto", { mediapipe: true, modnet: true });
    expect(
      importSubjectMatteAccuracyAnalysis({
        manifestId: "subject-matte-v1",
        appCommit: "0123456789012345678901234567890123456789",
        analyzedAt: 101,
        modelFingerprints: { modnet: "checkpoint-hash" },
        humanPreferenceDisagreement: true,
        recommendation: {
          status: "winner",
          model: "modnet",
          referenceTier: "keyed",
          comparisons: [],
        },
      }, storage),
    ).toBeNull();
    expect(loadSubjectMatteAccuracyRecommendation(storage)).toBeNull();
    expect(
      selectSubjectMatteEngine("auto", { mediapipe: true, modnet: true }, {
        accuracyRecommendation: loadSubjectMatteAccuracyRecommendation(storage) ?? undefined,
      }),
    ).toBe(baseline);
    clearSubjectMatteAccuracyRecommendation(storage);
  });
});

function assertRecommendation(value: unknown): asserts value {
  expect(value).not.toBeNull();
}

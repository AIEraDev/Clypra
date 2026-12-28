import { describe, expect, it } from "vitest";
import { validateReleaseModelArtifact } from "../bake/releaseModelGate";

describe("validateReleaseModelArtifact", () => {
  it("accepts reviewed Apache-2.0 local models with valid SHA-256 digests", () => {
    const hash = "a".repeat(64);
    expect(
      validateReleaseModelArtifact({
        modelId: "modnet",
        license: "Apache-2.0",
        supportedNow: true,
        checkpointSha256: hash,
      }),
    ).toEqual({ allowed: true, violations: [] });

    expect(
      validateReleaseModelArtifact({
        modelId: "mediapipe",
        license: "Apache-2.0",
        supportedNow: true,
        checkpointSha256: hash,
      }),
    ).toEqual({ allowed: true, violations: [] });
  });

  it("rejects remote model, runtime script, and WASM URLs", () => {
    const result = validateReleaseModelArtifact({
      modelId: "mediapipe",
      modelUrl: "https://storage.googleapis.com/mediapipe-models/selfie_segmenter.tflite",
      runtimeScriptUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.mjs",
      wasmBaseUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm",
    });
    expect(result.allowed).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual([
      "remote-model-url",
      "remote-runtime-url",
      "remote-wasm-url",
    ]);
  });

  it("rejects GPL-3.0, unsupported, and unreviewed artifacts", () => {
    const rvm = validateReleaseModelArtifact({ modelId: "rvm" });
    expect(rvm.allowed).toBe(false);
    expect(rvm.violations.map((v) => v.code)).toEqual([
      "disallowed-license",
      "unsupported-model",
    ]);

    const sam2 = validateReleaseModelArtifact({ modelId: "sam2" });
    expect(sam2.allowed).toBe(false);
    expect(sam2.violations.map((v) => v.code)).toContain("unsupported-model");

    const unknown = validateReleaseModelArtifact({ modelId: "some-unreviewed-net" });
    expect(unknown.allowed).toBe(false);
    expect(unknown.violations.map((v) => v.code)).toContain("unreviewed-model");

    const badLicense = validateReleaseModelArtifact({
      modelId: "modnet",
      license: "unknown",
    });
    expect(badLicense.allowed).toBe(false);
    expect(badLicense.violations.map((v) => v.code)).toContain("disallowed-license");
  });

  it("rejects malformed checkpoint SHA-256 digests", () => {
    const result = validateReleaseModelArtifact({
      modelId: "modnet",
      checkpointSha256: "not-a-sha",
    });
    expect(result.allowed).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["invalid-checkpoint-hash"]);
  });
});

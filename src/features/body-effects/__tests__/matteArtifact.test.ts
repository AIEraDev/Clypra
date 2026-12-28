import { describe, expect, it } from "vitest";
import type { Clip, MediaAsset } from "@/types";
import {
  BODY_MATTE_MODEL_SIGNATURE,
  createPersistedMatteArtifact,
  getPersistedMatteArtifact,
  matteModelIdentityForEngine,
  matteModelSignatureForEngine,
  subjectMatteNeededRange,
  isSubjectMatteTimeCovered,
} from "../bake/matteArtifact";

const clip: Clip = {
  id: "clip-1",
  trackId: "track-1",
  mediaId: "asset-1",
  startTime: 0,
  duration: 10,
  trimIn: 2,
  trimOut: 12,
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  opacity: 1,
  rotation: 0,
};

const asset: MediaAsset = {
  id: "asset-1",
  name: "interview.mp4",
  path: "/media/interview.mp4",
  type: "video",
  duration: 30,
  width: 1920,
  height: 1080,
  size: 123456,
};

describe("persisted body matte artifacts", () => {
  it("creates a stable, cache-safe descriptor from clip and source identity", () => {
    const first = createPersistedMatteArtifact(clip, asset);
    const second = createPersistedMatteArtifact(clip, asset);

    expect(first).toEqual(second);
    expect(first.clipHash).toMatch(/^[a-f0-9]{8}$/);
    expect(first.width).toBe(320);
    expect(first.height).toBe(180);
    expect(first.startUs).toBe(2_000_000);
    expect(first.endUs).toBe(12_000_000);
    expect(first.modelSignature).toBe(BODY_MATTE_MODEL_SIGNATURE);
    expect(first.modelIdentity?.modelId).toBe("mediapipe-selfie-segmentation");
  });

  it("changes baked dimensions and identity when matte quality changes", () => {
    const fast = createPersistedMatteArtifact(clip, asset, undefined, "fast");
    const high = createPersistedMatteArtifact(clip, asset, undefined, "high");

    expect(fast.width).toBe(320);
    expect(fast.height).toBe(180);
    expect(high.width).toBe(512);
    expect(high.height).toBe(288);
    expect(fast.clipHash).not.toBe(high.clipHash);
  });

  it("rejects malformed persisted metadata instead of trusting project input", () => {
    expect(
      getPersistedMatteArtifact({
        effectId: "body_cutout",
        renderer: "body_cutout",
        params: { matteArtifact: { version: 1, clipHash: "../escape" } },
      } as never),
    ).toBeNull();
  });

  it("changes the canonical identity signature when quality changes", () => {
    expect(matteModelSignatureForEngine("mediapipe", "fast")).not.toBe(
      matteModelSignatureForEngine("mediapipe", "high"),
    );
    expect(matteModelIdentityForEngine("modnet", "balanced").checkpointSha256).toHaveLength(64);
  });

  it("unions consumer spans in source time and adds only the requested margin", () => {
    const range = subjectMatteNeededRange(
      clip,
      [{ startTime: 1, duration: 2 }, { startTime: 6, duration: 1 }],
      0.5,
    );
    expect(range).toEqual({ startUs: 2_500_000, endUs: 9_500_000 });
    expect(isSubjectMatteTimeCovered(range, 2)).toBe(false);
    expect(isSubjectMatteTimeCovered(range, 8)).toBe(true);
  });

  it("keeps a moved consumer inside the expanded source range", () => {
    const range = subjectMatteNeededRange(
      clip,
      [{ startTime: 6, duration: 4 }],
      0.5,
    );
    expect(range.startUs).toBe(7_500_000);
    expect(range.endUs).toBe(12_000_000);
  });

  it("loads pre-identity artifacts as legacy without forcing a rebuild", () => {
    const legacy = getPersistedMatteArtifact({
      effectId: "body_cutout",
      renderer: "body_cutout",
      params: {
        matteArtifact: {
          ...createPersistedMatteArtifact(clip, asset),
          modelSignature: "mediapipe-selfie-segmentation-v1",
          modelIdentity: undefined,
          status: "ready",
        },
      },
    } as never);

    expect(legacy?.status).toBe("legacy");
    expect(legacy?.modelIdentity).toBeUndefined();
  });
});

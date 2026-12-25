import { describe, expect, it } from "vitest";
import type { Clip, MediaAsset } from "@/types";
import {
  BODY_MATTE_MODEL_SIGNATURE,
  createPersistedMatteArtifact,
  getPersistedMatteArtifact,
  matteModelIdentityForEngine,
  matteModelSignatureForEngine,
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
    expect(first.width).toBe(512);
    expect(first.height).toBe(288);
    expect(first.startUs).toBe(2_000_000);
    expect(first.endUs).toBe(12_000_000);
    expect(first.modelSignature).toBe(BODY_MATTE_MODEL_SIGNATURE);
    expect(first.modelIdentity?.modelId).toBe("mediapipe-selfie-segmentation");
  });

  it("changes baked dimensions and identity when matte quality changes", () => {
    const fast = createPersistedMatteArtifact(clip, asset, undefined, "fast");
    const high = createPersistedMatteArtifact(clip, asset, undefined, "high");

    expect(fast.width).toBe(384);
    expect(fast.height).toBe(216);
    expect(high.width).toBe(1024);
    expect(high.height).toBe(576);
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
  });
});

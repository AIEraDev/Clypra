import { describe, it, expect } from "vitest";
import {
  computeZoomedRect,
  focusPointFromFaceBox,
  buildSlowZoomKeyframes,
  clearSlowZoomKeyframes,
  buildPunchInCutPatches,
} from "../cinematicZoom";
import type { Clip } from "@/types";

const baseClip: Clip = {
  id: "v1",
  kind: "video",
  trackId: "track-v",
  mediaId: "m1",
  startTime: 0,
  duration: 4,
  trimIn: 0,
  trimOut: 4,
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  opacity: 1,
  rotation: 0,
};

describe("Release 8g (Slow Zoom) & 8i (Punch-In Cuts)", () => {
  it("pins the chosen focus point when zooming", () => {
    const centered = computeZoomedRect(
      { x: 0, y: 0, width: 1920, height: 1080 },
      1.2,
      { fx: 0.5, fy: 0.5 },
    );
    expect(centered.width).toBe(2304);
    expect(centered.height).toBe(1296);
    expect(centered.x).toBe(-192);
    expect(centered.y).toBe(-108);

    const upperFace = computeZoomedRect(
      { x: 0, y: 0, width: 1920, height: 1080 },
      1.2,
      { fx: 0.5, fy: 0.25 },
    );
    expect(upperFace.y).toBe(-54);
  });

  it("derives normalized focus point from a face bounding box", () => {
    const fp = focusPointFromFaceBox(
      { x: 860, y: 200, width: 200, height: 240 },
      1920,
      1080,
    );
    expect(fp.fx).toBeCloseTo(0.5, 2);
    expect(fp.fy).toBeCloseTo(320 / 1080, 2);
  });

  it("builds push-in and pull-out keyframes while preserving unrelated keyframes", () => {
    const clipWithOpacity: Clip = {
      ...baseClip,
      visualKeyframes: {
        opacity: [{ id: "op-0", time: 0, value: 0.8, easing: "linear" }],
      },
    };

    const pushIn = buildSlowZoomKeyframes(clipWithOpacity, {
      direction: "push-in",
      scale: 1.15,
      easing: "ease-in-out",
    });
    expect(pushIn.opacity).toHaveLength(1);
    expect(pushIn.width?.[0].value).toBe(1920);
    expect(pushIn.width?.[1].value).toBe(2208);
    expect(pushIn.width?.[1].time).toBe(4);

    const pullOut = buildSlowZoomKeyframes(clipWithOpacity, {
      direction: "pull-out",
      scale: 1.15,
    });
    expect(pullOut.width?.[0].value).toBe(2208);
    expect(pullOut.width?.[1].value).toBe(1920);

    const cleared = clearSlowZoomKeyframes(pushIn);
    expect(cleared?.width).toBeUndefined();
    expect(cleared?.opacity).toHaveLength(1);
  });

  it("alternates wide and punched-in framing across sorted clips for 8i", () => {
    const cuts = [
      { ...baseClip, id: "c2", startTime: 4 },
      { ...baseClip, id: "c1", startTime: 0 },
      { ...baseClip, id: "c3", startTime: 8 },
      { ...baseClip, id: "c4", startTime: 12 },
    ];

    const patches = buildPunchInCutPatches(cuts, { scale: 1.14 });
    expect(patches.map((p) => [p.clipId, p.isPunchedIn])).toEqual([
      ["c1", false],
      ["c2", true],
      ["c3", false],
      ["c4", true],
    ]);
    expect(patches[0].patch.width).toBe(1920);
    expect(patches[1].patch.width).toBeCloseTo(1920 * 1.14, 1);
  });
});

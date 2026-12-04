import { describe, expect, it } from "vitest";
import { applyNativeTransformSnapping } from "../nativeSnap";
import type { Clip } from "@/types";

const clip = (id: string, x: number, y: number, width: number, height: number) =>
  ({ id, kind: "video", x, y, width, height } as Clip);

describe("native transform snapping", () => {
  it("snaps move geometry to canvas center and exposes guides", () => {
    const result = applyNativeTransformSnapping({
      geometry: { x: 453, y: 247, width: 100, height: 100, rotation: 0 },
      clip: clip("selected", 453, 247, 100, 100),
      activeClips: [],
      canvasWidth: 1000,
      canvasHeight: 600,
      scale: 1,
      handle: "move",
    });
    expect(result.geometry).toMatchObject({ x: 450, y: 250 });
    expect(result.guides).toMatchObject({ snappedX: true, snappedY: true, snapGuideX: 500, snapGuideY: 300 });
  });

  it("snaps a resize edge to another clip edge", () => {
    const result = applyNativeTransformSnapping({
      geometry: { x: 198, y: 100, width: 99, height: 80, rotation: 0 },
      clip: clip("selected", 198, 100, 99, 80),
      activeClips: [clip("other", 300, 100, 100, 100)],
      canvasWidth: 1000,
      canvasHeight: 600,
      scale: 1,
      handle: "se",
    });
    expect(result.geometry.x).toBe(198);
    expect(result.geometry.width).toBe(102);
    expect(result.guides).toMatchObject({ snappedX: true, snapGuideX: 300 });
  });

  it("snaps west resize to the canvas edge without collapsing the clip", () => {
    const result = applyNativeTransformSnapping({
      geometry: { x: 4, y: 100, width: 200, height: 100, rotation: 0 },
      clip: clip("selected", 4, 100, 200, 100),
      activeClips: [],
      canvasWidth: 1000,
      canvasHeight: 600,
      scale: 1,
      handle: "sw",
    });
    expect(result.geometry.x).toBe(0);
    expect(result.geometry.width).toBe(204);
    expect(result.guides).toMatchObject({ snappedX: true, snapGuideX: 0 });
  });

  it("CLY-BUG-005d: allows shrunk text clips to snap resize edges below 130px", () => {
    const result = applyNativeTransformSnapping({
      geometry: { x: 100, y: 100, width: 78, height: 32, rotation: 0 },
      clip: { id: "text-1", kind: "text", x: 100, y: 100, width: 78, height: 32 } as Clip,
      activeClips: [clip("other", 180, 100, 100, 100)],
      canvasWidth: 1920,
      canvasHeight: 1080,
      scale: 1,
      handle: "se",
    });
    expect(result.geometry.width).toBe(80);
    expect(result.guides).toMatchObject({ snappedX: true, snapGuideX: 180 });
  });
});

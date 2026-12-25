import { describe, it, expect } from "vitest";
import {
  resolveWorldTransform,
  wouldCreateParentCycle,
  type LocalTransform,
} from "../parenting";

describe("D2 Parenting (parenting.ts)", () => {
  it("detects self-parenting and multi-hop ancestor cycles", () => {
    const clips = [
      { id: "a", parentClipId: null },
      { id: "b", parentClipId: "a" },
      { id: "c", parentClipId: "b" },
    ];
    expect(wouldCreateParentCycle(clips, "a", "a")).toBe(true);
    expect(wouldCreateParentCycle(clips, "a", "c")).toBe(true);
    expect(wouldCreateParentCycle(clips, "a", "b")).toBe(true);
    expect(wouldCreateParentCycle(clips, "c", "a")).toBe(false);
    expect(wouldCreateParentCycle(clips, "c", null)).toBe(false);
  });

  it("composes translation, rotation, and opacity along a parent chain", () => {
    const locals = new Map<string, LocalTransform>([
      ["parent", { x: 100, y: 50, width: 200, height: 100, rotation: 90, opacity: 0.5 }],
      ["child", { x: 20, y: 0, width: 50, height: 50, rotation: 15, opacity: 0.8 }],
    ]);
    const parents = new Map<string, string | null>([
      ["parent", null],
      ["child", "parent"],
    ]);

    const resolved = resolveWorldTransform("child", locals, parents);
    // (20, 0) rotated by 90° => (0, 20), plus parent (100, 50) => (100, 70)
    expect(resolved.x).toBeCloseTo(100, 2);
    expect(resolved.y).toBeCloseTo(70, 2);
    expect(resolved.rotation).toBeCloseTo(105, 2);
    expect(resolved.opacity).toBeCloseTo(0.4, 2);
  });
});

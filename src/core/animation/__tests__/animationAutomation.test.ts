import { describe, expect, it } from "vitest";
import { selectAutomaticMotion } from "../animationAutomation";

const candidates = [
  { id: "in-slide", name: "Slide In", phase: "in" as const, subCategory: "Motion" as const, tags: ["slide", "soft"], defaultDuration: 0.6 },
  { id: "in-glitch", name: "Glitch In", phase: "in" as const, subCategory: "Glitch" as const, tags: ["glitch"], defaultDuration: 0.5 },
  { id: "out-slide", name: "Slide Out", phase: "out" as const, subCategory: "Motion" as const, tags: ["slide", "soft"], defaultDuration: 0.6 },
  { id: "out-fade", name: "Fade Out", phase: "out" as const, subCategory: "Basic" as const, tags: ["fade"], defaultDuration: 0.7 },
  { id: "loop-float", name: "Float", phase: "loop" as const, subCategory: "Motion" as const, tags: ["soft", "float"], defaultDuration: 1.5 },
];

describe("automatic animation selection", () => {
  it("selects a coherent family without duplicate preset ids", () => {
    const result = selectAutomaticMotion(candidates);

    expect(result.presetIds).toEqual({
      in: "in-slide",
      out: "out-slide",
      loop: "loop-float",
    });
    expect(result.motion.inDuration).toBe(0.6);
    expect(result.motion.outDuration).toBe(0.6);
  });

  it("is deterministic and respects expressive tuning", () => {
    const first = selectAutomaticMotion(candidates, { tone: "expressive" });
    const second = selectAutomaticMotion(candidates, { tone: "expressive" });

    expect(first).toEqual(second);
    expect(first.presetIds.in).toBe("in-glitch");
    expect(first.motion.loopSpeed).toBe(1.25);
    expect(first.motion.loopIntensity).toBe(1.25);
  });

  it("supports partial catalogs without inventing unavailable presets", () => {
    const result = selectAutomaticMotion(candidates.slice(0, 1), { phases: ["in", "out"] });

    expect(result.motion).toEqual({ inPreset: "in-slide", inDuration: 0.6 });
    expect(result.presetIds).toEqual({ in: "in-slide" });
  });
});

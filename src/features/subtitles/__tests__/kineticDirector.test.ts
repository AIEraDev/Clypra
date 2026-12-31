import { describe, expect, it } from "vitest";
import { runKineticDirector, scoreDirectorExample } from "../kineticDirector";
import type { CaptionCue } from "@/types/captions";

const cue = (id: string, start: number, end: number, text: string): CaptionCue => ({
  id,
  startTicks: Math.round(start * 1_000_000),
  endTicks: Math.round(end * 1_000_000),
  text,
  styleVersion: 1,
  timingSource: "speech",
});

describe("kinetic Director scorer", () => {
  it("reproduces the worked example from the feature weight table", () => {
    expect(scoreDirectorExample({ hook: 0.875, pause: true, pace: true, imperative: true, shortPunchy: true, contrast: true })).toBe(0.772);
    expect(scoreDirectorExample({ hook: 0, pause: true, question: true })).toBe(0.256);
    expect(scoreDirectorExample({ hook: 0, pause: true, pace: true, number: true, question: true, contrast: true })).toBe(0.589);
  });

  it("uses selected range runtime for budget and ranks proposals deterministically", () => {
    const cues = [
      cue("a0", 0, 0.2, "Earlier line."),
      cue("a1", 0.5, 4.5, "Please make 3 changes now?"),
      cue("b1", 20, 22, "Really?"),
      cue("c1", 40, 44, "This is number 2, but why?"),
    ];
    const result = runKineticDirector(cues, { startTicks: 0, endTicks: 60_000_000 }, "balanced", 400_000);
    expect(result.selectedRangeRuntimeSeconds).toBe(60);
    expect(result.budgetSeconds).toBeCloseTo(9.6);
    expect(result.proposals.map((proposal) => proposal.score)).toEqual(
      [...result.proposals.map((proposal) => proposal.score)].sort((a, b) => b - a),
    );
    expect(result.selectedSeconds).toBeLessThanOrEqual(result.budgetSeconds);
    expect(result.proposals.every((proposal) => proposal.rank > 0)).toBe(true);
  });
});

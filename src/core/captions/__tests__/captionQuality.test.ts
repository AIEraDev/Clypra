import { describe, expect, it } from "vitest";
import {
  calculateActiveWordQuality,
  calculateTimestampQuality,
  calculateWordErrorRate,
} from "../captionQuality";

describe("caption quality metrics", () => {
  it("calculates WER with substitutions, deletions and insertions", () => {
    const result = calculateWordErrorRate(
      ["Build", "ship", "repeat"],
      ["Build", "ship", "again", "repeat"],
    );

    expect(result.wer).toBeCloseTo(1 / 3);
    expect(result.insertions).toBe(1);
    expect(result.substitutions).toBe(0);
    expect(result.deletions).toBe(0);
  });

  it("ignores punctuation and case when calculating WER", () => {
    const result = calculateWordErrorRate(
      ["Hello,", "WORLD!"],
      ["hello", "world"],
    );

    expect(result.editDistance).toBe(0);
    expect(result.wer).toBe(0);
  });

  it("reports onset and end timing drift for matched words", () => {
    const result = calculateTimestampQuality(
      [
        { word: "Build", startMs: 100, endMs: 400 },
        { word: "ship", startMs: 500, endMs: 800 },
      ],
      [
        { word: "build", startMs: 120, endMs: 420 },
        { word: "ship", startMs: 560, endMs: 820 },
      ],
    );

    expect(result.matchedWords).toBe(2);
    expect(result.onsetErrorsMs).toEqual([20, 60]);
    expect(result.medianOnsetErrorMs).toBe(60);
    expect(result.p95OnsetErrorMs).toBe(60);
    expect(result.meanEndErrorMs).toBe(20);
  });

  it("measures active-word highlight accuracy at audio samples", () => {
    const result = calculateActiveWordQuality(
      [
        { word: "Build", startMs: 0, endMs: 300 },
        { word: "ship", startMs: 300, endMs: 600 },
      ],
      [
        { timeMs: 100, expectedWordIndex: 0 },
        { timeMs: 450, expectedWordIndex: 1 },
        { timeMs: 700, expectedWordIndex: -1 },
      ],
    );

    expect(result.accuracy).toBe(1);
    expect(result.mismatches).toHaveLength(0);
  });
});

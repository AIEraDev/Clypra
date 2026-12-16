import { describe, expect, it } from "vitest";
import { findActiveWordIndex } from "../captionTime";

describe("findActiveWordIndex", () => {
  it("finds active word in O(log N) across a 10,000-word 1-hour transcript", () => {
    const words = Array.from({ length: 10_000 }, (_, i) => ({
      startMs: i * 350,
      endMs: i * 350 + 300,
    }));

    expect(findActiveWordIndex(words, 0)).toBe(0);
    expect(findActiveWordIndex(words, 299)).toBe(0);
    expect(findActiveWordIndex(words, 300)).toBe(-1); // gap between words
    expect(findActiveWordIndex(words, 350)).toBe(1);
    expect(findActiveWordIndex(words, 9_999 * 350 + 150)).toBe(9_999);
    expect(findActiveWordIndex(words, 9_999 * 350 + 300)).toBe(-1);
    expect(findActiveWordIndex(words, Number.NaN)).toBe(-1);
    expect(findActiveWordIndex([], 100)).toBe(-1);
  });

  it("preserves first-match semantics for overlapping words", () => {
    const words = [
      { startMs: 100, endMs: 500 },
      { startMs: 300, endMs: 700 },
    ];
    expect(findActiveWordIndex(words, 350)).toBe(0);
    expect(findActiveWordIndex(words, 550)).toBe(1);
  });
});

import { describe, it, expect } from "vitest";
import {
  analyzeBeatsFromPcm,
  mapSourceBeatsToTimeline,
} from "../beatDetection";

describe("beatDetection (Release 7)", () => {
  it("detects periodic 120 BPM impulses and estimates BPM", () => {
    const sampleRate = 8000;
    const durationSec = 4;
    const samples = new Float32Array(sampleRate * durationSec);

    // Inject crisp drum-like impulses every 0.5s (120 BPM) at 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5
    for (let t = 0.5; t < durationSec; t += 0.5) {
      const idx = Math.round(t * sampleRate);
      for (let k = 0; k < 200 && idx + k < samples.length; k++) {
        samples[idx + k] = Math.exp(-k / 40) * 0.9;
      }
    }

    const result = analyzeBeatsFromPcm(samples, sampleRate);
    expect(result.beats.length).toBeGreaterThanOrEqual(5);
    expect(result.bpm).not.toBeNull();
    expect(Math.abs((result.bpm ?? 0) - 120)).toBeLessThanOrEqual(5);
  });

  it("returns empty beats for silent or empty buffers", () => {
    expect(analyzeBeatsFromPcm(new Float32Array(0), 44100)).toEqual({
      beats: [],
      bpm: null,
    });
    expect(analyzeBeatsFromPcm(new Float32Array(4410), 44100)).toEqual({
      beats: [],
      bpm: null,
    });
  });

  it("maps source-time beats to timeline positions respecting trimIn, duration, and speed", () => {
    const mapped = mapSourceBeatsToTimeline(
      [0.5, 1.0, 2.0, 3.0, 5.0],
      10, // clipStartTime
      1.0, // trimIn
      2.0, // timeline duration
      1.0,
    );
    expect(mapped).toEqual([10, 11, 12]);

    const mappedFast = mapSourceBeatsToTimeline(
      [1.0, 2.0, 3.0, 4.0],
      5,
      1.0,
      1.5,
      2.0, // 2x speed -> covers source [1.0, 4.0] in 1.5s
    );
    expect(mappedFast).toEqual([5, 5.5, 6, 6.5]);
  });
});

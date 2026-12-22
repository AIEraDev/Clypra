import { describe, it, expect } from "vitest";
import {
  buildAutoReframeKeyframes,
  getTargetDimensionsForAspect,
} from "../autoReframe";
import {
  SOCIAL_PLATFORM_PRESETS,
  computePlatformSafeRect,
} from "../platformPresets";
import {
  findFillerWordIndices,
  buildCutRangesFromDeletedWords,
} from "../transcriptEditing";
import { buildMotionTrackKeyframes } from "../motionTracking";

describe("Release 9: Social-ready shorts (9a-9d)", () => {
  it("9a: auto-reframes 16:9 to 9:16 following speaker detections with manual override", () => {
    const dims = getTargetDimensionsForAspect("9:16");
    expect(dims).toEqual({ width: 1080, height: 1920 });

    const kfs = buildAutoReframeKeyframes(
      { width: 1920, height: 1080, duration: 5 },
      {
        targetAspect: "9:16",
        targetCanvasWidth: 1080,
        targetCanvasHeight: 1920,
        detections: [
          { time: 0, centerX: 0.25, centerY: 0.45 },
          { time: 2.5, centerX: 0.75, centerY: 0.45 },
        ],
      },
    );

    expect(kfs.x).toHaveLength(2);
    // Moving subject right (0.25 -> 0.75) pans the frame left (x becomes more negative)
    expect(kfs.x![1].value).toBeLessThan(kfs.x![0].value);
    expect(kfs.height![0].value).toBe(1920);
  });

  it("9b: defines vertical/square platform presets with safe-zone rects", () => {
    expect(SOCIAL_PLATFORM_PRESETS.length).toBeGreaterThanOrEqual(5);
    const tiktok = SOCIAL_PLATFORM_PRESETS.find((p) => p.id === "tiktok")!;
    const safe = computePlatformSafeRect(tiktok);
    expect(safe.x).toBeGreaterThan(0);
    expect(safe.y).toBeGreaterThan(100);
    expect(safe.y + safe.height).toBeLessThan(1920 - 300);
  });

  it("9c: detects filler words and merges deleted transcript words into cut ranges", () => {
    const words = [
      { word: "So", start: 0.0, end: 0.2 },
      { word: "um,", start: 0.2, end: 0.5 },
      { word: "you", start: 0.52, end: 0.7 },
      { word: "know", start: 0.71, end: 0.95 },
      { word: "this", start: 1.2, end: 1.5 },
      { word: "works", start: 1.5, end: 1.9 },
    ];

    const fillers = findFillerWordIndices(words);
    expect(fillers).toEqual([1, 2, 3]);

    const cuts = buildCutRangesFromDeletedWords(words, fillers, {
      reason: "filler-word",
    });
    expect(cuts).toHaveLength(1);
    expect(cuts[0].start).toBe(0.2);
    expect(cuts[0].end).toBe(0.95);
  });

  it("9d: converts tracked face/object samples into real (x, y) visualKeyframes", () => {
    const kfs = buildMotionTrackKeyframes(
      { width: 200, height: 60 },
      [
        { time: 0, x: 500, y: 400 },
        { time: 1, x: 600, y: 420 },
      ],
      { offsetY: -80, smoothing: 0 },
    );
    expect(kfs.x).toHaveLength(2);
    expect(kfs.x![0].value).toBe(400); // 500 - 200/2
    expect(kfs.y![0].value).toBe(290); // 400 - 80 - 60/2
    expect(kfs.x![1].value).toBe(500);
  });
});

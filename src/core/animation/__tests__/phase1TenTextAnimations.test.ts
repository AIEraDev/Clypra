import { describe, expect, it } from "vitest";
import {
  getBuiltinTextAnimationPresets,
  getTextAnimationPreset,
  mergePhaseAnimationPresets,
} from "@/features/text-animations/animationCatalog";
import {
  calculateGlyphStaggerProgress,
  evaluateGlyphTransform,
  isGlyphAnimatedPreset,
} from "../glyphAnimator";
import { applyLoopMotion, compileClipMotionKeyframes } from "../motionPresets";
import { evaluateTimelineScene } from "@/core/evaluation/evaluator";
import { buildNativeTextRasterKey } from "@/components/editor/preview/nativeTextPreview";
import type { Project, TextClip, Track } from "@/types";

const baseClip = {
  x: 120,
  y: 240,
  width: 600,
  height: 120,
  rotation: 0,
  opacity: 1,
  letterSpacing: 0,
};

const EXPECTED_IDS = [
  "soft-fade-in",
  "rise-word-in",
  "slide-left-in",
  "blur-in",
  "spring-pop-in",
  "soft-fade-out",
  "blur-out",
  "drop-line-out",
  "tracking-breathe",
  "float-word",
] as const;

describe("Phase 1 / A2 — ten shared text animations", () => {
  it("exposes all ten built-in presets with valid strictly-increasing keyframes and durations", () => {
    const builtins = getBuiltinTextAnimationPresets();
    expect(builtins.map((p) => p.id)).toEqual([...EXPECTED_IDS]);

    for (const id of EXPECTED_IDS) {
      const preset = getTextAnimationPreset(id);
      expect(preset).toBeDefined();
      expect(preset!.minDuration).toBeGreaterThan(0);
      expect(preset!.maxDuration).toBeGreaterThanOrEqual(preset!.minDuration);
      expect(preset!.defaultDuration).toBeGreaterThanOrEqual(preset!.minDuration);
      expect(preset!.defaultDuration).toBeLessThanOrEqual(preset!.maxDuration);
      expect(preset!.tracks.length).toBeGreaterThan(0);

      for (const track of preset!.tracks) {
        for (let i = 1; i < track.keyframes.length; i += 1) {
          expect(track.keyframes[i].progress).toBeGreaterThan(
            track.keyframes[i - 1].progress,
          );
        }
      }
    }
  });

  it("soft-fade-in: midpoint opacity is between endpoints with no position delta", () => {
    const preset = getTextAnimationPreset("soft-fade-in")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(false);
    const kf = compileClipMotionKeyframes(
      baseClip,
      { inPreset: "soft-fade-in", inDuration: 0.45 },
      1920,
      1080,
      [preset],
    );
    expect(kf.opacity?.map((k) => k.value)).toEqual([0, 1]);
    expect(kf.x).toBeUndefined();
    expect(kf.y).toBeUndefined();

    const mid = evaluateGlyphTransform(preset, 0.5, 0, 1);
    expect(mid.opacity).toBeGreaterThan(0);
    expect(mid.opacity).toBeLessThan(1);
    expect(mid.translateX).toBe(0);
    expect(mid.translateY).toBe(0);
  });

  it("rise-word-in: word 2 starts after word 1 and final bounds equal authored bounds", () => {
    const preset = getTextAnimationPreset("rise-word-in")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(true);
    expect(preset.stagger?.unit).toBe("word");

    // Short and long string stagger ordering
    for (const totalWords of [2, 8]) {
      const pWord1 = calculateGlyphStaggerProgress(0.2, 0, totalWords, preset.stagger);
      const pWord2 = calculateGlyphStaggerProgress(0.2, 1, totalWords, preset.stagger);
      expect(pWord1).toBeGreaterThan(pWord2);

      const finalWord = evaluateGlyphTransform(preset, 1, totalWords - 1, totalWords);
      expect(finalWord.opacity).toBeCloseTo(1, 4);
      expect(finalWord.translateY).toBeCloseTo(0, 4);
      expect(finalWord.translateX).toBeCloseTo(0, 4);
      expect(finalWord.scaleX).toBeCloseTo(1, 4);
      expect(finalWord.scaleY).toBeCloseTo(1, 4);
    }
  });

  it("slide-left-in: first frame is offset left and final x equals base x", () => {
    const preset = getTextAnimationPreset("slide-left-in")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(false);
    const kf = compileClipMotionKeyframes(
      baseClip,
      { inPreset: "slide-left-in", inDuration: 0.45 },
      1920,
      1080,
      [preset],
    );
    expect(kf.x![0].value).toBeLessThan(baseClip.x);
    expect(kf.x![kf.x!.length - 1].value).toBe(baseClip.x);
    expect(kf.y).toBeUndefined();
  });

  it("blur-in: blur decreases monotonically per word", () => {
    const preset = getTextAnimationPreset("blur-in")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(true);
    expect(preset.stagger?.unit).toBe("word");

    let prevBlur = Number.POSITIVE_INFINITY;
    for (const overall of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const t = evaluateGlyphTransform(preset, overall, 0, 4);
      expect(t.blur).toBeLessThanOrEqual(prevBlur + 1e-6);
      prevBlur = t.blur;
    }
    expect(prevBlur).toBeCloseTo(0, 4);
  });

  it("spring-pop-in: uses character stagger, overshoot stays below 15%, no final-size drift", () => {
    const preset = getTextAnimationPreset("spring-pop-in")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(true);
    expect(preset.stagger?.unit).toBe("character");

    let maxScale = 0;
    for (let step = 0; step <= 20; step += 1) {
      const t = evaluateGlyphTransform(preset, step / 20, 0, 10);
      maxScale = Math.max(maxScale, t.scaleX, t.scaleY);
    }
    expect(maxScale).toBeGreaterThan(1);
    expect(maxScale).toBeLessThan(1.15);

    const end = evaluateGlyphTransform(preset, 1, 9, 10);
    expect(end.scaleX).toBeCloseTo(1, 4);
    expect(end.scaleY).toBeCloseTo(1, 4);
    expect(end.opacity).toBeCloseTo(1, 4);
  });

  it("soft-fade-out: end-anchored opacity reaches zero without position change", () => {
    const preset = getTextAnimationPreset("soft-fade-out")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(false);
    const kf = compileClipMotionKeyframes(
      baseClip,
      { outPreset: "soft-fade-out", outDuration: 0.35 },
      1920,
      1080,
      [preset],
    );
    expect(kf.opacity?.every((k) => k.anchor === "end")).toBe(true);
    expect(kf.opacity?.[0].value).toBe(1);
    expect(kf.opacity?.[kf.opacity!.length - 1].value).toBe(0);
    expect(kf.x).toBeUndefined();
    expect(kf.y).toBeUndefined();
  });

  it("blur-out: begins neutral and blur increases toward the end", () => {
    const preset = getTextAnimationPreset("blur-out")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(true);
    const start = evaluateGlyphTransform(preset, 0, 0, 4);
    const mid = evaluateGlyphTransform(preset, 0.25, 0, 4);
    const end = evaluateGlyphTransform(preset, 1, 0, 4);
    expect(start.blur).toBeCloseTo(0, 4);
    expect(start.opacity).toBeCloseTo(1, 4);
    expect(mid.blur).toBeGreaterThan(start.blur);
    expect(end.blur).toBeGreaterThan(mid.blur);
    expect(end.opacity).toBeCloseTo(0, 4);
  });

  it("drop-line-out: lines have distinct start times and descend without reordering", () => {
    const preset = getTextAnimationPreset("drop-line-out")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(true);
    expect(preset.stagger?.unit).toBe("line");

    const l0 = calculateGlyphStaggerProgress(0.35, 0, 3, preset.stagger);
    const l1 = calculateGlyphStaggerProgress(0.35, 1, 3, preset.stagger);
    const l2 = calculateGlyphStaggerProgress(0.35, 2, 3, preset.stagger);
    expect(l0).toBeGreaterThan(l1);
    expect(l1).toBeGreaterThan(l2);

    const end = evaluateGlyphTransform(preset, 1, 2, 3);
    expect(end.translateY).toBeGreaterThan(0);
    expect(end.opacity).toBeCloseTo(0, 4);
  });

  it("tracking-breathe: seamless loop endpoints and modulates letterSpacing", () => {
    const preset = getTextAnimationPreset("tracking-breathe")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(false);
    const period = preset.defaultDuration ?? 1.6;
    const start = applyLoopMotion("tracking-breathe", 0, baseClip, 1, 1);
    const mid = applyLoopMotion("tracking-breathe", period / 2, baseClip, 1, 1);
    const end = applyLoopMotion("tracking-breathe", period, baseClip, 1, 1);
    expect(start.letterSpacing).toBeCloseTo(0, 4);
    expect(mid.letterSpacing).toBeGreaterThan(0);
    expect(end.letterSpacing).toBeCloseTo(start.letterSpacing ?? 0, 4);
  });

  it("float-word: alternating word stagger with matching loop endpoints and bounded amplitude", () => {
    const preset = getTextAnimationPreset("float-word")!;
    expect(isGlyphAnimatedPreset(preset)).toBe(true);
    expect(preset.stagger?.unit).toBe("word");
    expect(preset.stagger?.order).toBe("alternating");

    // Loop must NOT be flattened into clip-level transforms
    expect(applyLoopMotion("float-word", 0.5, baseClip, 1, 1)).toEqual(baseClip);

    // Endpoints match seamlessly across all words
    for (let i = 0; i < 4; i += 1) {
      const start = evaluateGlyphTransform(preset, 0, i, 4);
      const end = evaluateGlyphTransform(preset, 1, i, 4);
      expect(start.translateY).toBeCloseTo(0, 4);
      expect(end.translateY).toBeCloseTo(0, 4);
      expect(start.opacity).toBeCloseTo(1, 4);
      expect(end.opacity).toBeCloseTo(1, 4);
    }

    // Even words lead odd words
    const evenProg = calculateGlyphStaggerProgress(0.25, 0, 4, preset.stagger);
    const oddProg = calculateGlyphStaggerProgress(0.25, 1, 4, preset.stagger);
    expect(evenProg).toBeGreaterThan(oddProg);
  });

  it("leaves unknown preset ids neutral without throwing", () => {
    expect(getTextAnimationPreset("does-not-exist")).toBeUndefined();
    expect(
      compileClipMotionKeyframes(baseClip, { inPreset: "does-not-exist" }, 1920, 1080, []),
    ).toEqual({});
    expect(applyLoopMotion("does-not-exist", 0.5, baseClip, 1, 1)).toEqual(baseClip);
  });

  it("evaluates tracking-breathe and float-word end-to-end with distinct raster keys", () => {
    const project: Project = {
      id: "a2-loop-e2e",
      name: "A2 Loop E2E",
      createdAt: 0,
      updatedAt: 0,
      aspectRatio: "16:9",
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: 10,
    };
    const tracks: Track[] = [
      {
        id: "t-text",
        type: "text",
        name: "Text",
        muted: false,
        locked: false,
        visible: true,
        height: 56,
      },
    ];
    const makeTextClip = (loopPreset: string): TextClip => ({
      id: `clip-${loopPreset}`,
      trackId: "t-text",
      mediaId: "",
      kind: "text",
      startTime: 0,
      duration: 6,
      trimIn: 0,
      trimOut: 6,
      x: 100,
      y: 200,
      width: 600,
      height: 120,
      rotation: 0,
      opacity: 1,
      text: "Hello world again",
      fontFamily: "Inter",
      fontSize: 48,
      fontWeight: "normal",
      fontStyle: "normal",
      color: "#ffffff",
      align: "center",
      valign: "middle",
      lineHeight: 1.2,
      letterSpacing: 0,
      paddingX: 0,
      paddingY: 0,
      motion: { loopPreset, loopSpeed: 1, loopIntensity: 1 },
    });

    const trackingStart = evaluateTimelineScene(0, [makeTextClip("tracking-breathe")], tracks, [], project, []).visualLayers[0] as any;
    const trackingMid = evaluateTimelineScene(0.8, [makeTextClip("tracking-breathe")], tracks, [], project, []).visualLayers[0] as any;
    const trackingEnd = evaluateTimelineScene(1.6, [makeTextClip("tracking-breathe")], tracks, [], project, []).visualLayers[0] as any;
    expect(trackingStart.letterSpacing).toBeCloseTo(0, 4);
    expect(trackingMid.letterSpacing).toBeGreaterThan(0);
    expect(trackingEnd.letterSpacing).toBeCloseTo(0, 4);

    const floatA = evaluateTimelineScene(0.2, [makeTextClip("float-word")], tracks, [], project, []).visualLayers[0] as any;
    const floatB = evaluateTimelineScene(0.9, [makeTextClip("float-word")], tracks, [], project, []).visualLayers[0] as any;
    expect(floatA.motionLoopProgress).toBeGreaterThanOrEqual(0);
    expect(floatA.motionLoopProgress).toBeLessThan(1);
    expect(floatB.motionLoopProgress).not.toBeCloseTo(floatA.motionLoopProgress, 3);
    expect(buildNativeTextRasterKey(floatA)).not.toBe(buildNativeTextRasterKey(floatB));
  });

  it("merges built-in phase presets with remote presets without overriding remote ids", () => {
    const remoteOverride = {
      ...getTextAnimationPreset("blur-in")!,
      name: "Remote Blur In",
    };
    const mergedIn = mergePhaseAnimationPresets([remoteOverride], "in");
    expect(mergedIn.find((p) => p.id === "blur-in")?.name).toBe("Remote Blur In");
    expect(mergedIn.filter((p) => p.id === "blur-in")).toHaveLength(1);
    expect(mergedIn.map((p) => p.id)).toEqual(
      expect.arrayContaining(["soft-fade-in", "rise-word-in", "slide-left-in", "blur-in", "spring-pop-in"]),
    );

    const mergedOut = mergePhaseAnimationPresets([], "out");
    expect(mergedOut.map((p) => p.id)).toEqual(["soft-fade-out", "blur-out", "drop-line-out"]);

    const mergedLoop = mergePhaseAnimationPresets([], "loop");
    expect(mergedLoop.map((p) => p.id)).toEqual(["tracking-breathe", "float-word"]);
  });
});

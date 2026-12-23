import { describe, it, expect } from "vitest";
import { evaluateTextFinishing } from "@/core/render/textFinishing";
import {
  buildFilmLookEffects,
  hasFilmLookApplied,
  toggleFilmLookOnClip,
} from "@/lib/video/filmLookPreset";

describe("Release 8k: Text finishing", () => {
  it("evaluates reveal wipe clip rect, animated tracking, and draw-on underline", () => {
    const config = {
      revealWipe: { direction: "left-to-right" as const, duration: 1.0 },
      animatedTracking: { from: 12, to: 0, duration: 1.0 },
      underlineDrawOn: { enabled: true, duration: 1.0, color: "#FACC15" },
    };

    const atStart = evaluateTextFinishing(config, 0);
    expect(atStart.wipeClip).toEqual({ x: 0, y: 0, width: 0, height: 1 });
    expect(atStart.letterSpacing).toBe(12);
    expect(atStart.underlineProgress).toBe(0);

    const atMid = evaluateTextFinishing(config, 0.5);
    expect(atMid.wipeClip!.width).toBeGreaterThan(0.5);
    expect(atMid.letterSpacing!).toBeLessThan(6);
    expect(atMid.underlineProgress!).toBeGreaterThan(0.5);

    const atEnd = evaluateTextFinishing(config, 1.0);
    expect(atEnd.wipeClip).toBeNull();
    expect(atEnd.letterSpacing).toBeCloseTo(0, 4);
    expect(atEnd.underlineProgress).toBe(1);
  });

  it("uses cinematic speed and easing for finishing durations", () => {
    const config = {
      revealWipe: { direction: "left-to-right" as const, duration: 1.0 },
    };

    const faster = evaluateTextFinishing(config, 0.25, {
      speed: 2,
      easing: "linear",
    });
    expect(faster.wipeClip!.width).toBeCloseTo(0.5, 4);
  });
});

describe("Release 8l: Film Look preset", () => {
  it("builds vignette, grain, glow, and shake stack and toggles cleanly without removing user effects", () => {
    const stack = buildFilmLookEffects();
    expect(stack.map((e) => e.renderer)).toEqual([
      "vignette",
      "film-grain",
      "glow",
      "shake",
    ]);

    const userEffect = {
      id: "user-fx-1",
      effectId: "blur",
      type: "effect" as const,
      name: "Custom Blur",
      renderer: "blur",
      startTime: 0,
      duration: 5,
      intensity: 0.5,
      params: {},
    };

    const applied = toggleFilmLookOnClip({ effects: [userEffect], duration: 5 });
    expect(applied).toHaveLength(5);
    expect(hasFilmLookApplied({ effects: applied })).toBe(true);

    const removed = toggleFilmLookOnClip({ effects: applied, duration: 5 });
    expect(removed).toEqual([userEffect]);
    expect(hasFilmLookApplied({ effects: removed })).toBe(false);
  });
});

import { describe, expect, it, beforeEach } from "vitest";
import {
  getPropertyPreviewController,
  isEphemeralVisualPropertyPatch,
  resetPropertyPreviewController,
} from "../PropertyPreviewController";

describe("PropertyPreviewController", () => {
  beforeEach(() => {
    resetPropertyPreviewController();
  });

  it("identifies GPU-compositor-only visual patches and rejects structural/temporal fields", () => {
    expect(isEphemeralVisualPropertyPatch({ opacity: 0.5 })).toBe(true);
    expect(
      isEphemeralVisualPropertyPatch({
        x: 100,
        y: 200,
        width: 400,
        height: 300,
        rotation: 15,
        opacity: 0.8,
        blendMode: "screen",
        adjustments: { exposure: 0.5 },
        colorGrade: { lutId: "film", hasLut: 1, lutIntensity: 0.7 },
        filter: { id: "warm", name: "Warm", intensity: 0.6 },
        effects: [],
      }),
    ).toBe(true);

    expect(isEphemeralVisualPropertyPatch({})).toBe(false);
    expect(isEphemeralVisualPropertyPatch({ opacity: 0.5, visualKeyframes: {} })).toBe(false);
    expect(isEphemeralVisualPropertyPatch({ conform: { mode: "cover" } })).toBe(false);
    expect(isEphemeralVisualPropertyPatch({ startTime: 2.0 })).toBe(false);
    expect(isEphemeralVisualPropertyPatch({ chromaKey: { enabled: true } })).toBe(false);
  });

  it("merges patches within the same clip session and resets on clip change or clear", () => {
    const controller = getPropertyPreviewController();
    const events: Array<number | null> = [];
    const unsub = controller.onPropertyPreview((active) => {
      events.push(active ? active.revision : null);
    });

    const first = controller.update("clip-1", { opacity: 0.6 });
    expect(first.sessionId).toBe(1);
    expect(first.revision).toBe(1);
    expect(first.fields).toEqual({ opacity: 0.6 });

    const second = controller.update("clip-1", { rotation: 12 });
    expect(second.sessionId).toBe(1);
    expect(second.revision).toBe(2);
    expect(second.fields).toEqual({ opacity: 0.6, rotation: 12 });

    const switched = controller.update("clip-2", { opacity: 0.3 });
    expect(switched.sessionId).toBe(2);
    expect(switched.revision).toBe(1);
    expect(switched.fields).toEqual({ opacity: 0.3 });

    // Clearing another clipId does not wipe clip-2
    controller.clear("clip-1");
    expect(controller.getActive()?.clipId).toBe("clip-2");

    controller.clear("clip-2");
    expect(controller.getActive()).toBeNull();
    expect(events).toEqual([1, 2, 1, null]);

    unsub();
  });
});

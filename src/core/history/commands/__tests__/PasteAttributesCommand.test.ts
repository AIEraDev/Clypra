import { describe, expect, it } from "vitest";
import { PasteAttributesCommand } from "../PasteAttributesCommand";
import type { Clip } from "@/types";

function clip(id: string, overrides: Partial<Clip> = {}): Clip {
  return {
    id,
    trackId: "track-1",
    mediaId: "media-1",
    startTime: 0,
    duration: 5,
    trimIn: 0,
    trimOut: 5,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    opacity: 1,
    rotation: 0,
    ...overrides,
  };
}

describe("PasteAttributesCommand", () => {
  it("applies only selected categories and restores every target on undo", () => {
    const source = clip("source", {
      x: 25,
      y: 40,
      opacity: 0.7,
      colorGrade: { exposure: 1 } as never,
      effects: [{ id: "effect-1" }] as never,
      volume: 0.35,
    });
    const target = clip("target", { x: 0, y: 0, opacity: 1, volume: 1 });
    const initial = { clips: [target], epoch: 0 };
    const command = new PasteAttributesCommand(source, [target], ["transform", "audio"]);

    const applied = command.apply(initial);
    expect(applied.clips[0]).toMatchObject({ x: 25, y: 40, opacity: 0.7, volume: 0.35 });
    expect(applied.clips[0].colorGrade).toBeUndefined();
    expect(applied.clips[0].effects).toBeUndefined();

    const restored = command.invert().apply(applied);
    expect(restored.clips[0]).toEqual(target);
  });
});

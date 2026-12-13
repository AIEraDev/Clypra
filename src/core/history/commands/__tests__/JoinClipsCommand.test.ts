import { describe, expect, it } from "vitest";
import { JoinClipsCommand } from "../JoinClipsCommand";
import type { Clip } from "@/types";

function clip(id: string, startTime: number, overrides: Partial<Clip> = {}): Clip {
  return {
    id,
    trackId: "track-1",
    mediaId: "media-1",
    kind: "video",
    startTime,
    duration: 2,
    trimIn: startTime,
    trimOut: startTime + 2,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    opacity: 1,
    rotation: 0,
    markers: [{ id: `${id}-marker`, localTime: 1, name: id, color: "#ffffff" }],
    ...overrides,
  };
}

describe("JoinClipsCommand", () => {
  it("joins adjacent source-contiguous clips and restores both clips on undo", () => {
    const left = clip("left", 0, { trimIn: 0, trimOut: 2 });
    const right = clip("right", 2, { trimIn: 2, trimOut: 4 });
    const command = new JoinClipsCommand(left, right, 0);

    const applied = command.apply({ clips: [left, right], epoch: 0 });
    expect(applied.clips).toHaveLength(1);
    expect(applied.clips[0]).toMatchObject({ id: "left", duration: 4, trimIn: 0, trimOut: 4 });
    expect(applied.clips[0].markers?.map((marker) => marker.localTime)).toEqual([1, 3]);

    const restored = command.invert().apply(applied);
    expect(restored.clips).toEqual([left, right]);
  });

  it("rejects clips that are not source-contiguous", () => {
    const left = clip("left", 0, { trimIn: 0, trimOut: 2 });
    const right = clip("right", 2, { trimIn: 3, trimOut: 5 });

    expect(JoinClipsCommand.validate(left, right, false)).toBe("Source ranges are not contiguous");
  });
});

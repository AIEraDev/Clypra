import { describe, expect, it } from "vitest";
import type { TextClip } from "@/types";
import { BatchAddClipsCommand } from "../BatchClipCommands";

function makeClip(id: string, startTime: number): TextClip {
  return {
    id,
    trackId: "captions",
    mediaId: "caption-media",
    startTime,
    duration: 1,
    trimIn: 0,
    trimOut: 1,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    opacity: 1,
    rotation: 0,
    speed: 1,
    volume: 1,
    kind: "text",
    text: `Caption ${id}`,
    fontFamily: "Inter",
    fontSize: 48,
    fontWeight: 700,
    color: "#ffffff",
    align: "center",
    valign: "middle",
    lineHeight: 1.2,
    paddingX: 0,
    paddingY: 0,
  };
}

describe("BatchAddClipsCommand", () => {
  it("adds all generated clips in one state transition and restores them on undo", () => {
    const existing = makeClip("existing", 0);
    const additions = [makeClip("cue-1", 1), makeClip("cue-2", 2)];
    const command = new BatchAddClipsCommand(additions);

    const after = command.apply({ clips: [existing], epoch: 7 });
    expect(after.clips.map((clip) => clip.id)).toEqual([
      "existing",
      "cue-1",
      "cue-2",
    ]);
    expect(after.epoch).toBe(8);

    const restored = command.invert().apply(after) as {
      clips: TextClip[];
      epoch: number;
    };
    expect(restored.clips.map((clip) => clip.id)).toEqual(["existing"]);
    expect(restored.epoch).toBe(9);
  });

  it("does not duplicate a clip when a generation retry reuses an id", () => {
    const existing = makeClip("cue-1", 1);
    const after = new BatchAddClipsCommand([
      existing,
      makeClip("cue-2", 2),
    ]).apply({ clips: [existing], epoch: 0 });

    expect(after.clips.map((clip) => clip.id)).toEqual(["cue-1", "cue-2"]);
  });
});

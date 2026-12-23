import { describe, expect, it } from "vitest";
import {
  CINEMATIC_STYLE_PACK,
  applyCinematicStylePreset,
} from "../cinematicStylePack";
import type { TextClip } from "@/types";

describe("cinematic style-pack persistence", () => {
  const clip = {
    text: "so this COULD be the nail?",
    width: 600,
    height: 140,
  } as Pick<TextClip, "text" | "width" | "height">;

  it("writes the applied pack id into the clip patch", () => {
    const preset = CINEMATIC_STYLE_PACK[3];

    expect(applyCinematicStylePreset(preset, clip).cinematicStylePackId).toBe(
      preset.id,
    );
    expect(applyCinematicStylePreset(preset, clip).cinematicMotion).toEqual({
      speed: 1,
      easing: "ease-out",
      wordTransitionDuration: 0.08,
    });
  });

  it("keeps the applied pack id through project clip JSON round-trip", () => {
    const preset = CINEMATIC_STYLE_PACK[1];
    const updatedClip = {
      ...clip,
      ...applyCinematicStylePreset(preset, clip),
    };
    const reopenedClip = JSON.parse(JSON.stringify(updatedClip)) as TextClip;

    expect(reopenedClip.cinematicStylePackId).toBe(preset.id);
  });
});

import { describe, expect, it } from "vitest";
import { getVisiblePropertyTabs } from "../propertyTabs";

describe("property inspector tabs", () => {
  it("keeps presentation tabs aligned with clip capabilities", () => {
    expect(getVisiblePropertyTabs("video", { hasAudioTrack: true }).map((tab) => tab.id))
      .toContain("audio");
    expect(getVisiblePropertyTabs("video", { hasAudioTrack: false }).map((tab) => tab.id))
      .not.toContain("audio");
    expect(getVisiblePropertyTabs("text").map((tab) => tab.id)).toEqual([
      "text", "animation", "subject", "tracking",
    ]);
    expect(getVisiblePropertyTabs("text", { isCaption: true }).map((tab) => tab.id))
      .toEqual(["text"]);
    expect(getVisiblePropertyTabs("audio").map((tab) => tab.id))
      .toEqual(["basic", "speed", "voice-changer"]);
    expect(getVisiblePropertyTabs("adjustment").map((tab) => tab.id)).toEqual(["adjust"]);
    expect(getVisiblePropertyTabs("filter")).toEqual([]);
    expect(getVisiblePropertyTabs(undefined)).toEqual([]);
  });
});

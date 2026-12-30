import { describe, expect, it } from "vitest";
import type { Clip, ClipKind, MediaAsset } from "@/types";
import {
  CLIP_CAPABILITY_MATRIX,
  getClipCapabilities,
  getVisiblePropertyTabs,
  resolveClipKind,
  type ClipCapabilities,
} from "../capabilityRegistry";

const ALL_CLIP_KINDS: ClipKind[] = [
  "video",
  "audio",
  "image",
  "sticker",
  "text",
  "text-template",
  "filter",
  "video-effect",
  "body-effect",
  "animated-overlay",
  "smart-overlay",
  "drawing",
  "adjustment",
  "compound",
];

const ALL_CAPABILITY_KEYS: (keyof ClipCapabilities)[] = [
  "transform",
  "opacity",
  "effects",
  "animation",
  "audio",
  "masks",
  "speed",
  "adjust",
  "text",
  "duration",
];

describe("capabilityRegistry", () => {
  it("defines every capability key for every ClipKind in the matrix", () => {
    for (const kind of ALL_CLIP_KINDS) {
      const entry = CLIP_CAPABILITY_MATRIX[kind];
      expect(entry, `Missing matrix entry for ${kind}`).toBeDefined();
      for (const key of ALL_CAPABILITY_KEYS) {
        expect(typeof entry[key]).toBe("boolean");
      }
    }
  });

  it("hides audio capability for video clips without an embedded audio stream", () => {
    const withAudio = getClipCapabilities("video", { hasAudioTrack: true });
    const withoutAudio = getClipCapabilities("video", { hasAudioTrack: false });

    expect(withAudio.audio).toBe(true);
    expect(withoutAudio.audio).toBe(false);

    const tabsWithAudio = getVisiblePropertyTabs("video", { hasAudioTrack: true });
    const tabsWithoutAudio = getVisiblePropertyTabs("video", {
      hasAudioTrack: false,
    });

    expect(tabsWithAudio.some((t) => t.id === "audio")).toBe(true);
    expect(tabsWithoutAudio.some((t) => t.id === "audio")).toBe(false);
  });

  it("returns expected tabs for every ClipKind", () => {
    expect(getVisiblePropertyTabs("text").map((t) => t.id)).toEqual([
      "text",
      "animation",
      "subject",
      "tracking",
    ]);
    expect(getVisiblePropertyTabs("text-template").map((t) => t.id)).toEqual([
      "text",
      "animation",
      "subject",
      "tracking",
    ]);
    expect(getVisiblePropertyTabs("audio").map((t) => t.id)).toEqual([
      "basic",
      "speed",
      "voice-changer",
    ]);
    expect(getVisiblePropertyTabs("image").map((t) => t.id)).toEqual([
      "image",
      "animation",
      "adjust",
    ]);
    expect(getVisiblePropertyTabs("sticker").map((t) => t.id)).toEqual([
      "image",
      "animation",
      "adjust",
    ]);
    expect(getVisiblePropertyTabs("filter")).toEqual([]);
    expect(getVisiblePropertyTabs("video-effect")).toEqual([]);
    expect(getVisiblePropertyTabs("body-effect")).toEqual([]);
    expect(getVisiblePropertyTabs(undefined)).toEqual([]);
  });

  it("resolves ClipKind from explicit kind and legacy fallbacks", () => {
    const baseClip = {
      id: "c1",
      trackId: "t1",
      mediaId: "m1",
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
    } as Clip;

    expect(resolveClipKind({ ...baseClip, kind: "video" })).toBe("video");
    expect(resolveClipKind({ ...baseClip, mediaId: "sticker-123" })).toBe(
      "sticker",
    );
    expect(resolveClipKind({ ...baseClip, id: "filter-clip-1" })).toBe(
      "filter",
    );
    expect(
      resolveClipKind({ ...baseClip, text: "Hello" } as unknown as Clip),
    ).toBe("text");
    expect(
      resolveClipKind(
        baseClip,
        { id: "m1", type: "image" } as unknown as MediaAsset,
      ),
    ).toBe("image");
    expect(resolveClipKind(null)).toBeUndefined();
  });

  it("supports adjust, effects, opacity, masks, and duration for adjustment layers", () => {
    const caps = getClipCapabilities("adjustment");
    expect(caps.adjust).toBe(true);
    expect(caps.effects).toBe(true);
    expect(caps.opacity).toBe(true);
    expect(caps.masks).toBe(true);
    expect(caps.duration).toBe(true);
    expect(caps.audio).toBe(false);
    expect(caps.speed).toBe(false);
    expect(caps.text).toBe(false);

    const tabs = getVisiblePropertyTabs("adjustment");
    expect(tabs.map((t) => t.id)).toEqual(["adjust"]);
  });
});

/**
 * E1 — Audio command visibility per clip kind.
 *
 * `clip.toggleMute` and `clip.resetAudioGain` must NOT be visible for clip
 * kinds that can never carry audio (text, text-template, sticker, filter,
 * video-effect, body-effect, animated-overlay, compound). Image clips are also
 * excluded: `clipHasAudio` (src/core/media/mediaAudioDetection.ts) returns
 * false for `kind === "image"` and image assets have no audio stream, so image
 * clips cannot have audio either.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clipCommands } from "../clipCommands";
import type { ClipCommandContext } from "../types";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";
import type { Clip, ClipKind, Track } from "@/types";

vi.mock("@/lib/toast", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));
vi.mock("@/hooks/usePlaybackClock", () => ({
  getPlaybackClock: () => ({ time: 5 }),
}));

const track: Track = {
  id: "track-v1",
  type: "video",
  name: "Video 1",
  muted: false,
  locked: false,
  visible: true,
  height: 68,
};

function clipOfKind(kind: ClipKind): Clip {
  const base = {
    id: `clip-${kind}`,
    trackId: "track-v1",
    mediaId: `asset-${kind}`,
    startTime: 2,
    duration: 10,
    trimIn: 0,
    trimOut: 10,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    opacity: 1,
    rotation: 0,
    volume: 1,
    kind,
  };
  if (kind === "text" || kind === "text-template")
    return { ...base, text: "Hello" } as Clip;
  if (kind === "filter" || kind === "video-effect" || kind === "body-effect")
    return { ...base, name: `${kind}`, intensity: 0.5 } as Clip;
  return base as Clip;
}

function ctxFor(kind: ClipKind, clips: Clip[]): ClipCommandContext {
  return {
    selectedClipIds: [`clip-${kind}`],
    clickedClipId: `clip-${kind}`,
    clickedTrackId: "track-v1",
    playheadTime: 5,
    clips,
    tracks: [track],
  };
}

describe("clip.toggleMute / clip.resetAudioGain visibility per clip kind", () => {
  const muteCmd = clipCommands.find((c) => c.id === "clip.toggleMute")!;
  const resetCmd = clipCommands.find((c) => c.id === "clip.resetAudioGain")!;
  const allKinds: ClipKind[] = [
    "video",
    "audio",
    "image",
    "text",
    "text-template",
    "sticker",
    "filter",
    "video-effect",
    "body-effect",
    "animated-overlay",
    "smart-overlay",
    "compound",
  ];
  const clips = allKinds.map(clipOfKind);

  beforeEach(() => {
    useTimelineStore.setState({
      tracks: [track],
      clips,
      gaps: [],
      transitions: [],
      mainVideoTrackId: "track-v1",
      epoch: 0,
      zoomLevel: 1,
      scrollLeft: 0,
      viewportWidth: 1200,
      pixelsPerSecond: 100,
      rippleEditEnabled: false,
      snapEnabled: true,
      snapGuides: [],
    });
    useUIStore.setState({
      selectedClipIds: ["clip-video"],
      selectedGapId: null,
      selectedTrackId: null,
    });
    useProjectStore.setState({
      mediaAssets: [
        {
          id: "asset-video",
          name: "video.mp4",
          path: "/tmp/video.mp4",
          type: "video",
          duration: 10,
          width: 1920,
          height: 1080,
          size: 1,
          streams: [
            { index: 0, type: "video", codec: "h264" },
            { index: 1, type: "audio", codec: "aac" },
          ],
        },
        {
          id: "asset-audio",
          name: "tone.wav",
          path: "/tmp/tone.wav",
          type: "audio",
          duration: 10,
          width: 0,
          height: 0,
          size: 1,
        },
        {
          id: "asset-image",
          name: "still.png",
          path: "/tmp/still.png",
          type: "image",
          duration: 10,
          width: 1920,
          height: 1080,
          size: 1,
        },
      ] as never,
    });
  });

  it("shows the audio commands only for video and audio clips", () => {
    for (const kind of allKinds) {
      const ctx = ctxFor(kind, clips);
      const expected = kind === "video" || kind === "audio";
      expect(
        muteCmd.isVisible(ctx),
        `clip.toggleMute isVisible for kind=${kind}`,
      ).toBe(expected);
      expect(
        resetCmd.isVisible(ctx),
        `clip.resetAudioGain isVisible for kind=${kind}`,
      ).toBe(expected);
    }
  });

  it("keeps the audio commands enabled for video and audio clips", () => {
    for (const kind of ["video", "audio"] as const) {
      const ctx = ctxFor(kind, clips);
      expect(muteCmd.isVisible(ctx)).toBe(true);
      expect(resetCmd.isVisible(ctx)).toBe(true);
      expect(muteCmd.isEnabled(ctx)).toBe(true);
      expect(resetCmd.isEnabled(ctx)).toBe(true);
    }
  });

  it("audio commands visible when mixed-kind selection includes an audio-capable clip", () => {
    // Two-clip mixed-kind context: video + text. Audio row should be visible
    // because targetsIncludeAudioCapableClip uses an any-of some() check.
    const videoClip = clips.find((c) => c.kind === "video")!;
    const textClip = clips.find((c) => c.kind === "text")!;
    const mixedCtx: ClipCommandContext = {
      selectedClipIds: [videoClip.id, textClip.id],
      clickedClipId: videoClip.id,
      clickedTrackId: "track-v1",
      playheadTime: 5,
      clips,
      tracks: [track],
    };
    expect(
      muteCmd.isVisible(mixedCtx),
      "toggleMute visible in mixed video+text",
    ).toBe(true);
    expect(
      resetCmd.isVisible(mixedCtx),
      "resetAudioGain visible in mixed video+text",
    ).toBe(true);
  });

  it("audio commands hidden when mixed-kind selection has no audio-capable clips", () => {
    // Two-clip mixed-kind context: text + sticker. Neither can have audio.
    const textClip = clips.find((c) => c.kind === "text")!;
    const stickerClip = clips.find((c) => c.kind === "sticker")!;
    const mixedCtx: ClipCommandContext = {
      selectedClipIds: [textClip.id, stickerClip.id],
      clickedClipId: textClip.id,
      clickedTrackId: "track-v1",
      playheadTime: 5,
      clips,
      tracks: [track],
    };
    expect(
      muteCmd.isVisible(mixedCtx),
      "toggleMute hidden in text+sticker",
    ).toBe(false);
    expect(
      resetCmd.isVisible(mixedCtx),
      "resetAudioGain hidden in text+sticker",
    ).toBe(false);
  });
});

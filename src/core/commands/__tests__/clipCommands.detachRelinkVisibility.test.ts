/**
 * E2 — detachAudio / relinkMedia visibility per clip kind.
 *
 * - `clip.detachAudio` is visible ONLY for video clips (only video clips can
 *   have a detachable audio stream).
 * - `clip.relinkMedia` is visible ONLY for clips backed by a real media file:
 *   video, audio, image, sticker. Effect/preset/text kinds carry preset IDs or
 *   inline payloads in `mediaId`, never relinkable filesystem paths.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clipCommands } from "../clipCommands";
import type { ClipCommandContext } from "../types";
import { RELINKABLE_KINDS } from "@/core/media/mediaAudioDetection";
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
    // mediaId stays populated for every kind so the assertions prove the
    // visibility gate is on clip kind, not on a missing mediaId.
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

describe("clip.detachAudio / clip.relinkMedia visibility per clip kind", () => {
  const detachCmd = clipCommands.find((c) => c.id === "clip.detachAudio")!;
  const relinkCmd = clipCommands.find((c) => c.id === "clip.relinkMedia")!;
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

  it("shows clip.detachAudio only for video clips", () => {
    for (const kind of allKinds) {
      const ctx = ctxFor(kind, clips);
      expect(
        detachCmd.isVisible(ctx),
        `clip.detachAudio isVisible for kind=${kind}`,
      ).toBe(kind === "video");
    }
  });

  it("shows clip.relinkMedia only for video, audio, image and sticker clips", () => {
    for (const kind of allKinds) {
      const ctx = ctxFor(kind, clips);
      expect(
        relinkCmd.isVisible(ctx),
        `clip.relinkMedia isVisible for kind=${kind}`,
      ).toBe(RELINKABLE_KINDS.has(kind));
    }
  });

  it("hides clip.relinkMedia when multiple clips are selected (requires single target)", () => {
    // targetClipIsRelinkable requires exactly one target id — relink hidden for multi-select
    const videoClip = clips.find((c) => c.kind === "video")!;
    const audioClip = clips.find((c) => c.kind === "audio")!;
    const mixedCtx: ClipCommandContext = {
      selectedClipIds: [videoClip.id, audioClip.id],
      clickedClipId: videoClip.id,
      clickedTrackId: "track-v1",
      playheadTime: 5,
      clips,
      tracks: [track],
    };
    expect(relinkCmd.isVisible(mixedCtx), "relink hidden with 2 targets").toBe(
      false,
    );
  });
});

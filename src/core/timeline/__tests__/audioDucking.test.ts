import { describe, expect, it } from "vitest";
import type { Clip, MediaAsset, Track } from "@/types";
import { normalizeClipAudioProperties } from "@/types/audio";
import { getActiveAudioClips } from "../audioClips";

const musicTrack: Track = {
  id: "music-track",
  type: "audio",
  name: "Music",
  muted: false,
  locked: false,
  visible: true,
  height: 40,
};

const voiceTrack: Track = {
  ...musicTrack,
  id: "voice-track",
  name: "Voiceover",
};

const asset = (id: string): MediaAsset => ({
  id,
  name: id,
  path: `/media/${id}.wav`,
  type: "audio",
  duration: 10,
  size: 1,
});

const clip = (
  id: string,
  trackId: string,
  startTime: number,
  duration: number,
  audio: Clip["audio"],
): Clip => ({
  id,
  kind: "audio",
  trackId,
  mediaId: id,
  startTime,
  duration,
  trimIn: 0,
  trimOut: duration,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  opacity: 1,
  rotation: 0,
  audio,
});

describe("audio ducking timeline contract", () => {
  it("shares the ducking envelope with native preview and export audio configs", () => {
    const music = clip(
      "music",
      musicTrack.id,
      0,
      5,
      normalizeClipAudioProperties({ kind: "audio" }),
    );
    const voiceover = clip(
      "voiceover",
      voiceTrack.id,
      2,
      1,
      normalizeClipAudioProperties({
        kind: "audio",
        audio: { origin: "recorded" },
      }),
    );

    const configs = getActiveAudioClips(
      [music, voiceover],
      [musicTrack, voiceTrack],
      [asset("music"), asset("voiceover")],
      0,
      5,
    );
    const musicConfig = configs.find((config) => config.clipId === "music")!;

    expect(musicConfig.volumeKeyframes).toEqual(expect.arrayContaining([
      expect.objectContaining({ time: 2, gain: 1 }),
      expect.objectContaining({ time: 2.15, gain: expect.closeTo(0.251, 2) }),
      expect.objectContaining({ time: 2.65, gain: expect.closeTo(0.251, 2) }),
      expect.objectContaining({ time: 3, gain: 1 }),
    ]));
  });
});

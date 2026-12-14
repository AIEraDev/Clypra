import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

import { loadNativeAudioClip, replaceNativeAudioClips } from "../tauri";

describe("native audio clipSpeed IPC serialization", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue([]);
    (globalThis as unknown as { window?: Record<string, unknown> }).window = {
      __TAURI_INTERNALS__: {
        invoke: invokeMock,
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { window?: Record<string, unknown> })
      .window;
  });

  it("forwards clipSpeed in replaceNativeAudioClips and defaults omitted clipSpeed to 1", async () => {
    await replaceNativeAudioClips([
      {
        path: "/media/clip-2x.mp4",
        clipId: "clip-2x",
        timelineStartTicks: 0,
        sourceStartTicks: 0,
        durationTicks: 5_000_000,
        clipSpeed: 2,
      },
      {
        path: "/media/clip-1x.mp4",
        clipId: "clip-1x",
        timelineStartTicks: 5_000_000,
        sourceStartTicks: 0,
        durationTicks: 3_000_000,
      },
    ]);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith(
      "replace_native_audio_clips",
      {
        clips: [
          expect.objectContaining({
            clipId: "clip-2x",
            clipSpeed: 2,
          }),
          expect.objectContaining({
            clipId: "clip-1x",
            clipSpeed: 1,
          }),
        ],
      },
      undefined,
    );
  });

  it("forwards clipSpeed in loadNativeAudioClip and defaults omitted clipSpeed to 1", async () => {
    invokeMock.mockResolvedValueOnce({ id: "clip-2x" });
    await loadNativeAudioClip({
      path: "/media/clip-2x.mp4",
      clipId: "clip-2x",
      timelineStartTicks: 0,
      durationTicks: 5_000_000,
      clipSpeed: 2,
    });

    expect(invokeMock).toHaveBeenLastCalledWith(
      "load_native_audio_clip",
      expect.objectContaining({
        clipId: "clip-2x",
        clipSpeed: 2,
      }),
      undefined,
    );

    invokeMock.mockResolvedValueOnce({ id: "clip-default" });
    await loadNativeAudioClip({
      path: "/media/clip-default.mp4",
      clipId: "clip-default",
      timelineStartTicks: 0,
      durationTicks: 5_000_000,
    });

    expect(invokeMock).toHaveBeenLastCalledWith(
      "load_native_audio_clip",
      expect.objectContaining({
        clipId: "clip-default",
        clipSpeed: 1,
      }),
      undefined,
    );
  });
});

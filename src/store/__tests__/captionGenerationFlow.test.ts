import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { useCaptionStore } from "../captionStore";

describe("caption generation flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useCaptionStore.setState({
      segments: [],
      isGenerating: false,
      generationError: null,
    });
  });

  it("passes the selected model and language to the local Whisper command", async () => {
    const segments = [
      {
        id: 0,
        text: "Hello world",
        startMs: 0,
        endMs: 1000,
        words: [],
      },
    ];
    invokeMock.mockResolvedValue(segments);

    await useCaptionStore.getState().generateCaptions("/fixtures/clip.wav", "base", "en");

    expect(invokeMock).toHaveBeenCalledWith(
      "generate_auto_captions",
      expect.objectContaining({
        videoPath: "/fixtures/clip.wav",
        modelSize: "base",
        language: "en",
        jobId: expect.stringMatching(/^caption-job-/),
      }),
    );
    expect(useCaptionStore.getState().segments).toEqual(segments);
    expect(useCaptionStore.getState().isGenerating).toBe(false);
    expect(useCaptionStore.getState().generationError).toBeNull();
  });

  it("uses null for auto language and exposes a failed generation", async () => {
    const error = new Error("Model files not found");
    invokeMock.mockRejectedValue(error);

    await expect(
      useCaptionStore.getState().generateCaptions("/fixtures/clip.wav", "tiny", "auto"),
    ).rejects.toBe(error);

    expect(invokeMock).toHaveBeenCalledWith(
      "generate_auto_captions",
      expect.objectContaining({
        modelSize: "tiny",
        language: null,
      }),
    );
    expect(useCaptionStore.getState().isGenerating).toBe(false);
    expect(useCaptionStore.getState().generationError).toBe("Model files not found");
  });
});

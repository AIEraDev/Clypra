import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useCaptionGenerationStore } from "../captionGenerationStore";

describe("caption generation store", () => {
  beforeEach(() => {
    invoke.mockClear();
    useCaptionGenerationStore.setState({
      status: "idle",
      activeJobId: null,
      generationProgress: null,
    });
  });

  it("keeps a running job after the panel boundary disappears", () => {
    const store = useCaptionGenerationStore.getState();
    store.beginGeneration("Transcribing…");
    store.setActiveJobId("job-1");
    store.setGenerationProgress("Transcribing 42%…");

    expect(useCaptionGenerationStore.getState()).toMatchObject({
      status: "running",
      activeJobId: "job-1",
      generationProgress: "Transcribing 42%…",
    });
  });

  it("cancels only when the explicit cancel action is invoked", async () => {
    const store = useCaptionGenerationStore.getState();
    store.beginGeneration();
    store.setActiveJobId("job-2");

    await store.cancelActiveJob();

    expect(invoke).toHaveBeenCalledWith("cancel_caption_transcription", { jobId: "job-2" });
    expect(useCaptionGenerationStore.getState().activeJobId).toBeNull();
  });
});

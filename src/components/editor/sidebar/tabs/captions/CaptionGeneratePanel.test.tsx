import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CaptionGeneratePanel } from "./CaptionGeneratePanel";
import { useCaptionGenerationStore } from "@/store/captionGenerationStore";

describe("CaptionGeneratePanel generation lifetime", () => {
  beforeEach(() => {
    useCaptionGenerationStore.setState({
      status: "idle",
      activeJobId: null,
      generationProgress: null,
    });
  });

  it("finishes a generation after the panel unmounts", async () => {
    let finish!: () => void;
    const generationFinished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const onGenerate = vi.fn(async (_setProgress, setActiveJobId) => {
      setActiveJobId("caption-job-away");
      await generationFinished;
    });

    const rendered = render(
      <CaptionGeneratePanel
        mode="standard"
        selectedModel="tiny"
        captionLanguage="auto"
        isModelDownloaded
        hasSelectedTemplate
        hasSelectedMediaClips
        pacingPreset="standard"
        onGenerate={onGenerate}
        onPacingChange={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Generate captions" }));
    await waitFor(() => {
      expect(useCaptionGenerationStore.getState()).toMatchObject({
        status: "running",
        activeJobId: "caption-job-away",
      });
    });

    rendered.unmount();
    finish();

    await waitFor(() => {
      expect(useCaptionGenerationStore.getState()).toMatchObject({
        status: "idle",
        activeJobId: null,
        generationProgress: null,
      });
    });
    expect(onGenerate).toHaveBeenCalledOnce();
  });
});

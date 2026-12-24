import { describe, expect, it, vi } from "vitest";
import { renderTemplatePreviewFrame } from "../TemplatePreviewPlayer";

const renderTextTemplateToCanvasMock = vi.hoisted(() => vi.fn());

vi.mock("@clypra-studio/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@clypra-studio/engine")>();
  return {
    ...actual,
    renderTextTemplateToCanvas: renderTextTemplateToCanvasMock,
  };
});

describe("TemplatePreviewPlayer render contract", () => {
  it("passes resolved controls and the current time to the canonical preview renderer", () => {
    const ctx = {} as CanvasRenderingContext2D;
    const artifact = {
      document: { canvas: { width: 1920, height: 1080 }, nodes: [] },
      timing: { duration: 1, fps: 30 },
    } as any;
    const controlValues = {
      "crown-reveal-duration": 1,
      "crown-line-gap": -48,
      "crown-accent-color": "#E31B23",
    };

    renderTemplatePreviewFrame(ctx, artifact, {
      time: 0.7,
      width: 1920,
      height: 1080,
      controlValues,
    });

    expect(renderTextTemplateToCanvasMock).toHaveBeenCalledTimes(1);
    expect(renderTextTemplateToCanvasMock).toHaveBeenCalledWith(ctx, {
      artifact,
      context: {
        environment: "preview",
        time: 0.7,
        width: 1920,
        height: 1080,
        controlValues,
      },
    });
  });
});

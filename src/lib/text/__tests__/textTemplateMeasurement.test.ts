import { afterEach, describe, expect, it, vi } from "vitest";

const { renderTemplateSpy, resolveArtifactSpy } = vi.hoisted(() => ({
  renderTemplateSpy: vi.fn(),
  resolveArtifactSpy: vi.fn(),
}));

vi.mock("@clypra-studio/engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clypra-studio/engine")>()),
  renderTextTemplateToCanvas: renderTemplateSpy,
  resolveTextTemplateArtifact: resolveArtifactSpy,
}));

import {
  createTextClip,
  measureTextTemplateContentSize,
  resolveTextClipStyleUpdate,
} from "../textClip";

class MeasurementCanvas {
  width: number;
  height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  getContext() {
    const context = {
      boundsWidth: 1,
      boundsHeight: 1,
      getImageData: () => {
        const data = new Uint8ClampedArray(this.width * this.height * 4);
        for (let y = 0; y < context.boundsHeight; y += 1) {
          for (let x = 0; x < context.boundsWidth; x += 1) {
            data[(y * this.width + x) * 4 + 3] = 255;
          }
        }
        return { data };
      },
    };
    return context;
  }
}

describe("text template measurement control parity", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("passes explicit template controls to the measurement renderer", () => {
    const artifact = {
      id: "template-controls",
      version: 1,
      document: {
        canvas: { width: 2, height: 2 },
        nodes: [],
      },
      controls: [],
    };
    resolveArtifactSpy.mockReturnValue(artifact);
    vi.stubGlobal("OffscreenCanvas", MeasurementCanvas);

    measureTextTemplateContentSize({
      templateDefinition: artifact as never,
      text: "Fallback text",
      customization: {},
      templateControlValues: { headline: "Explicit headline" },
    });

    expect(renderTemplateSpy).toHaveBeenCalledTimes(1);
    expect(renderTemplateSpy.mock.calls[0]?.[1]?.context.controlValues).toEqual(
      { headline: "Explicit headline" },
    );
  });

  it("refits a resolvable template control edit around the existing center", () => {
    const artifact = {
      id: "template-fit",
      version: 1,
      document: {
        canvas: { width: 100, height: 50 },
        nodes: [],
      },
      controls: [],
    };
    resolveArtifactSpy.mockReturnValue(artifact);
    renderTemplateSpy.mockImplementation((ctx, options) => {
      const measurementContext = ctx as {
        boundsWidth: number;
        boundsHeight: number;
      };
      measurementContext.boundsWidth =
        options.context.controlValues.headline === "Wide" ? 80 : 20;
      measurementContext.boundsHeight = 10;
    });
    vi.stubGlobal("OffscreenCanvas", MeasurementCanvas);

    const clip = createTextClip({
      trackId: "track-1",
      startTime: 0,
      text: "Narrow",
      canvasWidth: 1920,
      canvasHeight: 1080,
      templateId: "template-fit",
      templateDefinition: artifact as never,
      templateControlValues: { headline: "Narrow" },
    });
    const centerX = clip.x + clip.width / 2;
    const centerY = clip.y + clip.height / 2;

    const updated = resolveTextClipStyleUpdate(
      clip,
      { templateControlValues: { headline: "Wide" } },
      1920,
      1080,
    ) as Partial<typeof clip>;

    expect(updated.width).toBe(80);
    expect(updated.height).toBe(10);
    expect(updated.x! + updated.width! / 2).toBeCloseTo(centerX, 5);
    expect(updated.y! + updated.height! / 2).toBeCloseTo(centerY, 5);
  });

  it("measures animated templates at a settled time instead of t=0", () => {
    const artifact = {
      id: "fade-in-template",
      version: 4,
      timing: { defaultDuration: 3, inDuration: 0.6 },
      document: {
        canvas: { width: 800, height: 450 },
        nodes: [],
      },
      controls: [],
    };
    resolveArtifactSpy.mockReturnValue(artifact);
    renderTemplateSpy.mockImplementation((ctx, options) => {
      const measurementContext = ctx as {
        boundsWidth: number;
        boundsHeight: number;
      };
      // Simulate fade/scale-in at t=0 (empty) vs settled (120x40)
      if (options.context.time === 0) {
        measurementContext.boundsWidth = 0;
        measurementContext.boundsHeight = 0;
      } else {
        measurementContext.boundsWidth = 120;
        measurementContext.boundsHeight = 40;
      }
    });
    vi.stubGlobal("OffscreenCanvas", MeasurementCanvas);

    const measured = measureTextTemplateContentSize({
      templateId: "fade-in-template",
      templateDefinition: artifact as never,
      text: "Hello",
    });

    expect(measured?.source).toBe("template");
    expect(measured?.width).toBe(120);
    expect(measured?.height).toBe(40);
  });
});

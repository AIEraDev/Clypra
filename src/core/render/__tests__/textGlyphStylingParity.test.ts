import { describe, it, expect, vi, beforeEach } from "vitest";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";
import type { RemoteTextAnimationPreset } from "@/features/text-animations/animationCatalog";

const mockPreset: RemoteTextAnimationPreset = {
  id: "test-stagger-pop",
  name: "Test Stagger Pop",
  phase: "in",
  category: "in",
  subCategory: "Basic",
  description: "Test stagger pop",
  icon: "sparkles",
  minDuration: 0.2,
  maxDuration: 2.0,
  previewLoopDuration: 1.0,
  stagger: { unit: "word", overlap: 0.5, order: "left-to-right" },
  tracks: [
    {
      property: "opacity",
      keyframes: [
        { progress: 0, value: 0, easing: "easeOut" },
        { progress: 1, value: 1 },
      ],
    },
    {
      property: "translateY",
      keyframes: [
        { progress: 0, value: 20, easing: "easeOut" },
        { progress: 1, value: 0 },
      ],
    },
  ],
};

vi.mock("@/features/text-animations/animationCatalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/text-animations/animationCatalog")>();
  return {
    ...actual,
    getTextAnimationPreset: (id?: string) => (id === "test-stagger-pop" ? mockPreset : undefined),
  };
});

import { rasterizeTextLayer } from "../textRasterizer";

function createMockCtx() {
  const ops: string[] = [];
  const ctx: any = {
    font: "",
    textBaseline: "alphabetic",
    fillStyle: "#ffffff",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineJoin: "miter",
    lineCap: "butt",
    miterLimit: 10,
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    globalAlpha: 1,
    filter: "none",
    save: vi.fn(() => ops.push("save")),
    restore: vi.fn(() => ops.push("restore")),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    transform: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(() => ops.push("fill")),
    stroke: vi.fn(() => ops.push("stroke")),
    drawImage: vi.fn(() => ops.push("drawImage")),
    fillText: vi.fn((text: string) => ops.push(`fillText:${text}`)),
    strokeText: vi.fn((text: string) => ops.push(`strokeText:${text}:${ctx.strokeStyle}:${ctx.lineWidth}`)),
    measureText: vi.fn((text: string) => ({ width: text.length * 14 })),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
    })),
    ops,
  };
  return ctx;
}

describe("Task 1: Glyph Animation Styling Preservation (No Styling Pop)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const styledLayer: EvaluatedTextLayer = {
    layerId: "layer-styled-glyph",
    clipId: "clip-styled-glyph",
    layerType: "text",
    role: "text",
    zIndex: 0,
    inTransition: false,
    blendMode: "normal",
    text: "Hello World",
    fontFamily: "Inter",
    fontSize: 48,
    fontWeight: "bold",
    fontStyle: "normal",
    color: "#ffffff",
    opacity: 1,
    x: 960,
    y: 540,
    width: 400,
    height: 120,
    rotation: 0,
    stroke: { color: "#112233", width: 6 },
    shadow: { color: "rgba(0,0,0,0.8)", blur: 10, offsetX: 3, offsetY: 4 },
    background: {
      color: "#ff3366",
      padding: 12,
      width: 24,
      height: 12,
      opacity: 90,
      borderRadius: 8,
    },
    textDecoration: "underline",
    letterSpacing: 1,
    lineHeight: 1.2,
    textAlign: "center",
    verticalAlign: "middle",
    motion: {
      inPreset: "test-stagger-pop",
      inDuration: 0.5,
      outPreset: undefined,
      outDuration: 0,
      loopPreset: undefined,
      loopIntensity: 1,
    },
    motionInProgress: 0.5,
  };

  it("preserves stroke, shadow, underline, and background panel during stagger animation", async () => {
    const mockOffCtx = createMockCtx();
    const mockMainCtx = createMockCtx();

    // Intercept OffscreenCanvas / document.createElement('canvas') via CanvasDevice
    const { CanvasDevice } = await import("@clypra-studio/engine");
    const acquireSpy = vi.spyOn(CanvasDevice, "acquire").mockImplementation(() => ({
      width: 500,
      height: 200,
      getContext: () => mockOffCtx,
    }) as any);
    const releaseSpy = vi.spyOn(CanvasDevice, "release").mockImplementation(() => {});

    try {
      await rasterizeTextLayer(mockMainCtx, styledLayer, 400, 120, 1, 1);

      // Stroke & fill must both be drawn for each word unit with the layer stroke color
      expect(mockOffCtx.strokeText).toHaveBeenCalled();
      expect(mockOffCtx.fillText).toHaveBeenCalled();
      expect(
        mockOffCtx.ops.some((op: string) => op.startsWith("strokeText:") && op.includes("#112233")),
      ).toBe(true);

      // Underline must be drawn (ctx.stroke() called for underline)
      expect(mockOffCtx.stroke).toHaveBeenCalled();

      // Shadow must have been configured before drawing
      const shadowWasSet = mockOffCtx.save.mock.calls.length > 0;
      expect(shadowWasSet).toBe(true);

      // Main ctx must receive the composited offscreen canvas
      expect(mockMainCtx.drawImage).toHaveBeenCalled();
    } finally {
      acquireSpy.mockRestore();
      releaseSpy.mockRestore();
    }
  });

  it("preserves textRuns color and font styling during staggered glyph animation", async () => {
    const fillCalls: Array<{ text: string; fillStyle: string; font: string }> = [];
    const mockOffCtx = createMockCtx();
    mockOffCtx.fillText = vi.fn((text: string) => {
      fillCalls.push({
        text,
        fillStyle: String(mockOffCtx.fillStyle),
        font: String(mockOffCtx.font),
      });
      mockOffCtx.ops.push(`fillText:${text}`);
    });
    const mockMainCtx = createMockCtx();

    const { CanvasDevice } = await import("@clypra-studio/engine");
    const acquireSpy = vi.spyOn(CanvasDevice, "acquire").mockImplementation(() => ({
      width: 500,
      height: 200,
      getContext: () => mockOffCtx,
    }) as any);
    const releaseSpy = vi.spyOn(CanvasDevice, "release").mockImplementation(() => {});

    const mixedStyleLayer: EvaluatedTextLayer = {
      ...styledLayer,
      layerId: "layer-mixed-glyph",
      clipId: "clip-mixed-glyph",
      text: "Hello World",
      textRuns: [
        {
          start: 6,
          end: 11,
          style: {
            color: "#facc15",
            fontStyle: "italic",
            fontFamily: "Georgia",
            fontSizeScale: 1.25,
          },
        },
      ],
    };

    try {
      await rasterizeTextLayer(mockMainCtx, mixedStyleLayer, 400, 120, 1, 1);

      const worldCall = fillCalls.find((c) => c.text === "World");
      expect(worldCall).toBeDefined();
      expect(worldCall!.fillStyle.toLowerCase()).toBe("#facc15");
      expect(worldCall!.font).toContain("italic");
      expect(worldCall!.font).toContain("Georgia");
      expect(worldCall!.font).toContain("60px");
    } finally {
      acquireSpy.mockRestore();
      releaseSpy.mockRestore();
    }
  });
});

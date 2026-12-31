import { beforeEach, describe, expect, it, vi } from "vitest";
import { CAPTION_PRESET_CLASSIC_SUBTITLE, renderCaptionToCanvas } from "@clypra-studio/engine";
import { renderEditorCaption } from "../renderCaption";

vi.mock("@clypra-studio/engine", async (original) => {
  const engine = await original<typeof import("@clypra-studio/engine")>();
  return {
    ...engine,
    renderCaptionToCanvas: vi.fn((ctx, options) => {
      const layout = engine.CaptionEngine.computeLayout(
        ctx, options.cue, options.activeWordIndex, options.preset,
        options.canvasWidth, options.canvasHeight, options.scale, options.positionYRatio,
      );
      return layout;
    }),
  };
});

const mockContext = {
  font: "",
  save() {},
  restore() {},
  measureText(text: string) {
    const size = Number(mockContext.font.match(/(\d+)px/u)?.[1] ?? 40);
    return { width: text.length * size / 2 };
  },
};
const context = mockContext as unknown as CanvasRenderingContext2D;

function options(text: string) {
  return {
    cue: {
      id: "cue",
      text,
      startMs: 0,
      endMs: 1000,
      words: text.split(/\s+/u).filter(Boolean).map((word, i) => ({
        id: String(i), text: word, startMs: i * 100, endMs: (i + 1) * 100,
      })),
    },
    activeWordIndex: 2,
    preset: CAPTION_PRESET_CLASSIC_SUBTITLE,
    canvasWidth: 400,
    canvasHeight: 300,
    positionYRatio: 0.5,
  };
}

describe("editor caption layout", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fits a long generated phrase without changing the saved preset", () => {
    const input = options("a very long phrase here");
    const originalSize = input.preset.fontSize;
    const result = renderEditorCaption(context, input);
    expect(result.lines).toHaveLength(1);
    expect(input.preset.fontSize).toBe(originalSize);
    expect(vi.mocked(renderCaptionToCanvas).mock.calls[0][1].scale).toBeLessThan(1);
  });

  it("honors edited line breaks and preserves active word indices", () => {
    const result = renderEditorCaption(context, options("one two\nthree four"));
    expect(result.lines.map((line) => line.text)).toEqual(["one two", "three four"]);
    expect(result.lines[1].y).toBeGreaterThan(result.lines[0].y);
    expect(result.wordBoxes.filter((word) => word.isActive).map((word) => word.wordIndex)).toEqual([2]);
    expect(result.bounds.height).toBeGreaterThan(result.lines[0].height);
  });
});

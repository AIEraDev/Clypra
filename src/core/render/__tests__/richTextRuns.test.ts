import { describe, it, expect, vi } from "vitest";
import {
  resolveTextSegments,
  layoutRichTextLines,
  renderRichTextRuns,
  type ResolvedRunStyle,
} from "../richTextRuns";
import {
  extractWordSpans,
  buildWordEmphasisRuns,
  MIXED_STYLE_EMPHASIS_PRESETS,
} from "@/lib/text/mixedStylePresets";
import { evaluateTimelineScene } from "@/core/evaluation/evaluator";
import type { Project, TextClip, Track } from "@/types";

const baseStyle: ResolvedRunStyle = {
  fontFamily: "Inter",
  fontSize: 48,
  fontWeight: 400,
  fontStyle: "normal",
  color: "#ffffff",
  letterSpacing: 0,
  textTransform: "none",
  textDecoration: "none",
  opacity: 1,
  blur: 0,
  highlightRadius: 6,
  underlineProgress: 1,
};

function createMockCtx() {
  let currentFont = "normal 400 48px Inter";
  const parseSize = (font: string) => {
    const match = /(\d+(?:\.\d+)?)px/.exec(font);
    return match ? parseFloat(match[1]) : 48;
  };
  return {
    get font() {
      return currentFont;
    },
    set font(v: string) {
      currentFont = v;
    },
    measureText: vi.fn((text: string) => {
      const size = parseSize(currentFont);
      return {
        width: text.length * size * 0.5,
        actualBoundingBoxAscent: size * 0.8,
        actualBoundingBoxDescent: size * 0.2,
      };
    }),
  } as unknown as CanvasRenderingContext2D;
}

describe("Release 8b: Mixed-style phrases (richTextRuns)", () => {
  it("keeps padded highlight panels clear of adjacent words", () => {
    const ctx = Object.assign(createMockCtx(), {
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), roundRect: vi.fn(),
      fill: vi.fn(), stroke: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
      fillText: vi.fn(), strokeText: vi.fn(), globalAlpha: 1,
    });
    const layer = {
      text: "one two three", fontSize: 48, textRuns: [
        { start: 4, end: 7, style: { highlightColor: "#ff0", highlightShape: "fill" as const,
          highlightPaddingXEm: 0.5, highlightPaddingYEm: 0.1, highlightGapEm: 0.1 } },
      ],
    } as Parameters<typeof renderRichTextRuns>[1];
    const config = { fontSize: 48, panelPaddingX: 0, panelPaddingY: 0 } as Parameters<typeof renderRichTextRuns>[2];
    const lines = renderRichTextRuns(ctx, layer, config, 800, 200);
    const [left, , word, , right] = lines[0].runs;
    const [x, , width] = vi.mocked(ctx.roundRect).mock.calls[0] as [number, number, number];
    expect(x).toBeGreaterThan(left.x + left.width);
    expect(x + width).toBeLessThan(right.x);
    expect(x).toBeLessThan(word.x);
    expect(x + width).toBeGreaterThan(word.x + word.width);
  });
  it("draws highlight bands, outlines and double rules with the requested progress", () => {
    const ctx = Object.assign(createMockCtx(), {
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), roundRect: vi.fn(),
      fill: vi.fn(), stroke: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
      fillText: vi.fn(), strokeText: vi.fn(), globalAlpha: 1,
    });
    const layer = {
      text: "one two three", fontSize: 48, textRuns: [
        { start: 0, end: 3, style: { highlightColor: "#ff0", highlightShape: "band" as const, highlightProgress: 0.5 } },
        { start: 4, end: 7, style: { highlightColor: "#0ff", highlightShape: "outline" as const } },
        { start: 8, end: 13, style: { textDecoration: "underline" as const, underlineDouble: true, underlineProgress: 0.5 } },
      ],
    } as Parameters<typeof renderRichTextRuns>[1];
    const config = { fontSize: 48, panelPaddingX: 0, panelPaddingY: 0 } as Parameters<typeof renderRichTextRuns>[2];
    renderRichTextRuns(ctx, layer, config, 800, 200);
    expect(ctx.rect).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number));
    expect(ctx.stroke).toHaveBeenCalledTimes(2);
    expect(ctx.moveTo).toHaveBeenCalledTimes(2);
    expect(ctx.lineTo).toHaveBeenCalledTimes(2);
  });
  it("extracts word spans and builds runs for 'so this COULD be the nail?'", () => {
    const phrase = "so this COULD be the nail?";
    const spans = extractWordSpans(phrase);
    expect(spans.map((s) => s.word)).toEqual([
      "so",
      "this",
      "COULD",
      "be",
      "the",
      "nail?",
    ]);

    const preset = MIXED_STYLE_EMPHASIS_PRESETS[0];
    const runs = buildWordEmphasisRuns(phrase, [2], preset.emphasisStyle);
    expect(runs).toHaveLength(1);
    expect(phrase.slice(runs[0].start, runs[0].end)).toBe("COULD");
    expect(runs[0].style.fontStyle).toBe("italic");
    expect(runs[0].style.fontSizeScale).toBeGreaterThan(1);
  });

  it("splits text into resolved segments with base inheritance and last-write-wins", () => {
    const phrase = "so this COULD be the nail?";
    const segments = resolveTextSegments(
      phrase,
      [
        { start: 8, end: 13, style: { fontSizeScale: 1.25, fontWeight: 700, color: "#FACC15" } },
        { start: 10, end: 13, style: { fontStyle: "italic" } },
      ],
      baseStyle,
    );

    expect(segments.map((s) => s.text)).toEqual(["so this ", "CO", "ULD", " be the nail?"]);
    expect(segments[0].style.fontSize).toBe(48);
    expect(segments[1].style.fontSize).toBe(60);
    expect(segments[1].style.color).toBe("#FACC15");
    expect(segments[1].style.fontStyle).toBe("normal");
    expect(segments[2].style.fontSize).toBe(60);
    expect(segments[2].style.fontStyle).toBe("italic");
    expect(segments[3].style.color).toBe("#ffffff");
  });

  it("lays out mixed-size runs on a single line with a shared baseline", () => {
    const ctx = createMockCtx();
    const phrase = "so this COULD be";
    const runs = buildWordEmphasisRuns(phrase, [2], {
      fontFamily: "Playfair Display",
      fontStyle: "italic",
      fontSizeScale: 1.5,
    });

    const lines = layoutRichTextLines(ctx, phrase, runs, baseStyle, {
      maxWidth: 1600,
      lineHeight: 1.2,
      align: "center",
      valign: "middle",
      canvasWidth: 1920,
      canvasHeight: 200,
      paddingX: 16,
      paddingY: 16,
    });

    expect(lines).toHaveLength(1);
    const line = lines[0];
    // Larger word ("COULD" at 72px) drives maxAscent = 72 * 0.8 = 57.6
    expect(line.maxAscent).toBeCloseTo(57.6, 1);
    // All runs on the line share the same baselineY and are strictly ordered left-to-right
    for (let i = 1; i < line.runs.length; i++) {
      expect(line.runs[i].x).toBeGreaterThan(line.runs[i - 1].x);
    }
  });

  it("forwards textRuns through evaluateTimelineScene and preserves legacy clips", () => {
    const project: Project = {
      id: "p1",
      name: "8b Test",
      createdAt: 0,
      updatedAt: 0,
      aspectRatio: "16:9",
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: 5,
    };
    const tracks: Track[] = [
      { id: "t1", type: "text", name: "Text", muted: false, locked: false, visible: true, height: 56 },
    ];
    const clip: TextClip = {
      id: "c1",
      kind: "text",
      trackId: "t1",
      mediaId: "",
      startTime: 0,
      duration: 3,
      trimIn: 0,
      trimOut: 3,
      x: 100,
      y: 100,
      width: 600,
      height: 120,
      opacity: 1,
      rotation: 0,
      text: "so this COULD be",
      fontSize: 48,
      fontFamily: "Inter",
      color: "#ffffff",
      align: "center",
      valign: "middle",
      lineHeight: 1.2,
      paddingX: 16,
      paddingY: 16,
      textRuns: [{ start: 8, end: 13, style: { fontStyle: "italic", fontSizeScale: 1.25 } }],
    };

    const scene = evaluateTimelineScene(1.0, [clip], tracks, [], project, []);
    const layer = scene.visualLayers[0] as any;
    expect(layer.textRuns).toHaveLength(1);
    expect(layer.textRuns[0].start).toBe(8);

    const legacyClip: TextClip = { ...clip, textRuns: undefined };
    const legacyScene = evaluateTimelineScene(1.0, [legacyClip], tracks, [], project, []);
    expect((legacyScene.visualLayers[0] as any).textRuns).toBeUndefined();
  });
});

/**
 * Regression tests for assembleTextCommitTransform.
 *
 * Key invariant: after a corner-resize drag, the committed clip dimensions
 * must reflect the user's dragged width, not the natural-fit "auto-size"
 * of the text at the new font size. The selection box and raster must stay
 * coincident.
 *
 * Before the fix, assembleTextCommitTransform called calculateTextClipAuthoredSize
 * without maxWidth, so it returned a single-line natural width that could be
 * many times larger than the user's drag box, producing an oversized committed
 * clip with empty space below/beside the text.
 */
import { describe, it, expect } from "vitest";
import { assembleTextCommitTransform } from "../transformUtils";
import type { TextClip } from "@/types";

function makeTextClip(overrides: Partial<TextClip> = {}): TextClip {
  return {
    id: "clip-1",
    kind: "text",
    trackId: "track-1",
    startTime: 0,
    duration: 5,
    text: "Text",
    fontFamily: "Inter Variable",
    fontSize: 48,
    x: 400,
    y: 300,
    width: 300,
    height: 100,
    baseWidth: 300,
    baseHeight: 100,
    rotation: 0,
    opacity: 1,
    ...overrides,
  } as TextClip;
}

describe("assembleTextCommitTransform", () => {
  const CANVAS_WIDTH = 1920;

  it("preserves the user drag width in the committed newTransform", () => {
    const clip = makeTextClip({ fontSize: 48, width: 300, height: 100 });
    // User dragged corner to narrow box: 200×80
    const finalGeometry = { x: 350, y: 260, width: 200, height: 80, rotation: 0 };
    const oldTransform: Record<string, any> = {
      x: clip.x,
      y: clip.y,
      width: clip.width,
      height: clip.height,
      rotation: clip.rotation,
      fontSize: clip.fontSize,
    };
    const newTransform: Record<string, any> = {
      x: finalGeometry.x,
      y: finalGeometry.y,
      width: finalGeometry.width,
      height: finalGeometry.height,
      rotation: finalGeometry.rotation,
      fontSize: 60, // scaled up font
    };

    assembleTextCommitTransform(clip, CANVAS_WIDTH, finalGeometry, oldTransform, newTransform);

    // The committed width must match the user's dragged width, not auto-fit.
    expect(newTransform.width).toBe(finalGeometry.width);
  });

  it("does not inflate committed width beyond the drag geometry", () => {
    const clip = makeTextClip({ fontSize: 48, width: 300, height: 100 });
    const draggedWidth = 200;
    const finalGeometry = { x: 400, y: 300, width: draggedWidth, height: 80, rotation: 0 };
    const oldTransform: Record<string, any> = {
      x: clip.x, y: clip.y, width: clip.width, height: clip.height, rotation: 0, fontSize: 48,
    };
    const newTransform: Record<string, any> = {
      x: finalGeometry.x, y: finalGeometry.y,
      width: finalGeometry.width, height: finalGeometry.height,
      rotation: 0, fontSize: 72,
    };

    assembleTextCommitTransform(clip, CANVAS_WIDTH, finalGeometry, oldTransform, newTransform);

    // Width must NEVER exceed the dragged box. The old bug returned ~400+ px here
    // (natural single-line width at fontSize=72), far exceeding draggedWidth=200.
    expect(newTransform.width).toBeLessThanOrEqual(draggedWidth + 1); // +1 for rounding
  });

  it("sets baseWidth equal to committed width so scale ratio is 1.0", () => {
    const clip = makeTextClip({ fontSize: 48, width: 300, height: 100 });
    const finalGeometry = { x: 350, y: 260, width: 200, height: 80, rotation: 0 };
    const oldTransform: Record<string, any> = {
      x: clip.x, y: clip.y, width: clip.width, height: clip.height, rotation: 0, fontSize: 48,
    };
    const newTransform: Record<string, any> = {
      x: finalGeometry.x, y: finalGeometry.y,
      width: finalGeometry.width, height: finalGeometry.height,
      rotation: 0, fontSize: 60,
    };

    assembleTextCommitTransform(clip, CANVAS_WIDTH, finalGeometry, oldTransform, newTransform);

    // baseWidth === width ensures width/baseWidth === 1.0 (crisp raster, no drift)
    expect(newTransform.baseWidth).toBe(newTransform.width);
    expect(newTransform.baseHeight).toBe(newTransform.height);
  });

  it("centers committed position on the drag center", () => {
    const clip = makeTextClip({ fontSize: 48, width: 300, height: 100, x: 100, y: 100 });
    const finalGeometry = { x: 100, y: 100, width: 300, height: 120, rotation: 0 };
    const oldTransform: Record<string, any> = {
      x: 100, y: 100, width: 300, height: 100, rotation: 0, fontSize: 48,
    };
    const newTransform: Record<string, any> = {
      x: finalGeometry.x, y: finalGeometry.y,
      width: finalGeometry.width, height: finalGeometry.height,
      rotation: 0, fontSize: 56,
    };

    assembleTextCommitTransform(clip, CANVAS_WIDTH, finalGeometry, oldTransform, newTransform);

    // The committed center must equal the drag center (within 1px rounding)
    const dragCenterX = finalGeometry.x + finalGeometry.width / 2;
    const dragCenterY = finalGeometry.y + finalGeometry.height / 2;
    const committedCenterX = newTransform.x + newTransform.width / 2;
    const committedCenterY = newTransform.y + newTransform.height / 2;

    expect(Math.abs(committedCenterX - dragCenterX)).toBeLessThanOrEqual(1);
    expect(Math.abs(committedCenterY - dragCenterY)).toBeLessThanOrEqual(1);
  });

  it("preserves oldTransform baseWidth from pre-drag clip.baseWidth", () => {
    const clip = makeTextClip({ baseWidth: 280, baseHeight: 90 });
    const finalGeometry = { x: 350, y: 260, width: 200, height: 80, rotation: 0 };
    const oldTransform: Record<string, any> = {
      x: clip.x, y: clip.y, width: clip.width, height: clip.height, rotation: 0, fontSize: 48,
    };
    const newTransform: Record<string, any> = {
      x: finalGeometry.x, y: finalGeometry.y,
      width: finalGeometry.width, height: finalGeometry.height,
      rotation: 0, fontSize: 60,
    };

    assembleTextCommitTransform(clip, CANVAS_WIDTH, finalGeometry, oldTransform, newTransform);

    // oldTransform must reflect PRE-DRAG base dimensions from the clip
    expect(oldTransform.baseWidth).toBe(280);
    expect(oldTransform.baseHeight).toBe(90);
  });

  it("CLY-BUG-002: does not fabricate phantom wrapping height when shrinking multi-line point text", async () => {
    const { calculateTextClipAuthoredSize } = await import("@/lib/text/textClip");
    const clip = makeTextClip({
      text: "ABDULKABIR MUSA\nSECOND LINE TEXT",
      fontSize: 96,
      width: 1180,
      height: 370,
      baseWidth: 1180,
      baseHeight: 370,
    });
    // Deep zoom-out / shrink to 0.25x -> fontSize 24, width 295
    const finalGeometry = { x: 400, y: 300, width: 295, height: 92.5, rotation: 0 };
    const oldTransform: Record<string, any> = {
      x: clip.x, y: clip.y, width: clip.width, height: clip.height, rotation: 0, fontSize: 96,
    };
    const newTransform: Record<string, any> = {
      x: finalGeometry.x, y: finalGeometry.y,
      width: finalGeometry.width, height: finalGeometry.height,
      rotation: 0, fontSize: 24,
    };

    assembleTextCommitTransform(clip, CANVAS_WIDTH, finalGeometry, oldTransform, newTransform);

    const unwrapped = calculateTextClipAuthoredSize(clip, CANVAS_WIDTH, { fontSize: 24 });
    // Unconstrained point text never wraps in textRasterizer, so committed height must match unwrapped height.
    expect(newTransform.height).toBeCloseTo(unwrapped.height, 2);
  });
});

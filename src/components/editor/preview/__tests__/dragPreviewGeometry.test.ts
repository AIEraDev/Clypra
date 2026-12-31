import { describe, expect, it } from "vitest";
import type { TextClip } from "@/types";
import { buildNativeTextRasterKey } from "../nativeTextPreview";
import {
  applyDragPreviewGeometry,
  beginOrUpdateDragPreview,
  createDragPreviewSessionState,
  endDragPreview,
  resolveDragPreviewRenderClips,
} from "../dragPreviewGeometry";

const textClip = {
  id: "title",
  kind: "text",
  text: "HEY GUYS,\nABDULKABIR",
  fontFamily: "Inter",
  fontSize: 96,
  x: 100,
  y: 80,
  width: 640,
  height: 240,
  baseWidth: 640,
  baseHeight: 240,
} as TextClip;

describe("drag preview geometry", () => {
  it("retains the starting caption raster size when resizing an unauthored box", () => {
    const clip = { ...textClip, textRole: "caption" as const, baseWidth: undefined, baseHeight: undefined, color: "#3B82F6" };
    const resized = applyDragPreviewGeometry(clip, {
      x: 100, y: 80, width: 960, height: 360, rotation: 0,
    }, { x: 100, y: 80, width: 640, height: 240, rotation: 0 }) as TextClip;
    expect(resized).toMatchObject({
      width: 960, height: 360, baseWidth: 640, baseHeight: 240,
      fontSize: 96, color: "#3B82F6",
    });
  });
  it("CLY-TEXT-039: scales a text resize from one frozen raster layout during the drag", () => {
    const resized = applyDragPreviewGeometry(textClip, {
      x: 100,
      y: 80,
      width: 960,
      height: 360,
      baseWidth: 960,
      baseHeight: 360,
      rotation: 0,
      fontSize: 144,
    }) as TextClip;

    expect(resized).toMatchObject({
      width: 960,
      height: 360,
      baseWidth: textClip.baseWidth,
      baseHeight: textClip.baseHeight,
      fontSize: textClip.fontSize,
    });

    // The native presenter scales this one raster from the old base to the
    // new presentation rectangle. A changing base/font here would make the
    // raster and selection border advance on separate async schedules.
    expect(
      buildNativeTextRasterKey({
        layerId: resized.id,
        clipId: resized.id,
        role: "text",
        layerType: "text",
        zIndex: 1,
        x: resized.x,
        y: resized.y,
        width: resized.width,
        height: resized.height,
        baseWidth: resized.baseWidth,
        baseHeight: resized.baseHeight,
        rotation: 0,
        opacity: 1,
        inTransition: false,
        blendMode: "normal",
        text: resized.text,
        fontFamily: resized.fontFamily,
        fontSize: resized.fontSize,
        color: "#fff",
        fontWeight: 400,
        fontStyle: "normal",
        textAlign: "center",
        verticalAlign: "middle",
        lineHeight: 1.2,
        letterSpacing: 0,
      }),
    ).toBe(
      buildNativeTextRasterKey({
        layerId: resized.id,
        clipId: resized.id,
        role: "text",
        layerType: "text",
        zIndex: 1,
        x: resized.x,
        y: resized.y,
        width: textClip.width,
        height: textClip.height,
        baseWidth: textClip.baseWidth,
        baseHeight: textClip.baseHeight,
        rotation: 0,
        opacity: 1,
        inTransition: false,
        blendMode: "normal",
        text: resized.text,
        fontFamily: resized.fontFamily,
        fontSize: resized.fontSize,
        color: "#fff",
        fontWeight: 400,
        fontStyle: "normal",
        textAlign: "center",
        verticalAlign: "middle",
        lineHeight: 1.2,
        letterSpacing: 0,
      }),
    );
  });

  it("preserves persisted base bounds for a text move without a font resize", () => {
    const moved = applyDragPreviewGeometry(textClip, {
      x: 220,
      y: 120,
      width: textClip.width,
      height: textClip.height,
      rotation: 0,
    }) as TextClip;

    expect(moved).toMatchObject({
      x: 220,
      y: 120,
      baseWidth: textClip.baseWidth,
      baseHeight: textClip.baseHeight,
    });
  });

  it("CLY-BUG-001: clears pendingCommit once baseClips advances even when text resize commit changes height", () => {
    const state = createDragPreviewSessionState();
    const initialClips = [textClip];

    beginOrUpdateDragPreview(
      state,
      textClip.id,
      { x: 100, y: 80, width: 640, height: 240, rotation: 0 },
      1,
      0,
    );
    const dragGeometry = {
      x: 260,
      y: 140,
      width: 320,
      height: 120,
      rotation: 0,
      fontSize: 48,
    };
    beginOrUpdateDragPreview(state, textClip.id, dragGeometry, 1, 1);
    endDragPreview(state, 1, dragGeometry, initialClips);

    // Before React commits the store update, retain finalGeometry to prevent 1-frame snap.
    const preCommit = resolveDragPreviewRenderClips(state, initialClips);
    expect(preCommit.previewRevision).toBeGreaterThan(0);
    expect(preCommit.clips[0]?.height).toBe(120);
    expect(state.pendingCommit).toBe(true);

    // Committed clip has a refit height (168) different from finalGeometry.height (120).
    const committedClips = [
      {
        ...textClip,
        x: 260,
        y: 116,
        width: 320,
        height: 168,
        baseWidth: 320,
        baseHeight: 168,
        fontSize: 48,
      } as TextClip,
    ];
    const postCommit = resolveDragPreviewRenderClips(state, committedClips);
    expect(postCommit.previewRevision).toBe(0);
    expect(postCommit.clips).toBe(committedClips);
    expect(state.pendingCommit).toBe(false);
    expect(state.clipId).toBeNull();
    expect(state.geometry).toBeNull();

    // Subsequent text edit to single-line must not be overwritten by the old resize drag.
    const editedClips = [
      {
        ...committedClips[0],
        text: "ABDULKABIR MUSA",
        width: 520,
        height: 92,
        baseWidth: 520,
        baseHeight: 92,
      } as TextClip,
    ];
    const afterTextEdit = resolveDragPreviewRenderClips(state, editedClips);
    expect(afterTextEdit.previewRevision).toBe(0);
    expect(afterTextEdit.clips[0]?.width).toBe(520);
    expect(afterTextEdit.clips[0]?.height).toBe(92);
  });
});

import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { AUTO_DIM_BACKDROP } from "@/lib/text/readablePlacement";
import type { TextClip, VideoClip } from "@/types";
import { TextPlacementSection } from "../TextPlacementSection";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

const makeTextClip = (overrides: Partial<TextClip> = {}): TextClip => ({
  id: "text-1",
  trackId: "track-text",
  mediaId: "",
  kind: "text",
  startTime: 0,
  duration: 5,
  trimIn: 0,
  trimOut: 5,
  x: 10,
  y: 10,
  width: 600,
  height: 140,
  rotation: 0,
  opacity: 1,
  text: "Readable Title",
  fontFamily: "Inter",
  fontSize: 64,
  color: "#ffffff",
  align: "center",
  valign: "middle",
  lineHeight: 1.2,
  paddingX: 16,
  paddingY: 8,
  ...overrides,
});

const makeVideoClip = (): VideoClip => ({
  id: "video-1",
  trackId: "track-video",
  mediaId: "media-1",
  kind: "video",
  startTime: 0,
  duration: 10,
  trimIn: 0,
  trimOut: 10,
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  rotation: 0,
  opacity: 1,
  volume: 1,
  speed: 1,
});

describe("Phase 1 / A5 — TextPlacementSection", () => {
  beforeEach(() => {
    useProjectStore.setState({
      project: {
        id: "p1",
        name: "A5 Test",
        createdAt: 0,
        updatedAt: 0,
        aspectRatio: "16:9",
        canvasWidth: 1920,
        canvasHeight: 1080,
        frameRate: 30,
        duration: 10,
      },
    });
    useTimelineStore.setState({ clips: [makeTextClip()] });
    useUIStore.setState({ showSafeOverlay: false });
  });

  it("disables Auto-Dim when the timeline has no video clip and shows hint", () => {
    const handleUpdate = vi.fn();
    render(
      <TextPlacementSection
        textClip={makeTextClip()}
        handleUpdate={handleUpdate}
      />,
    );

    const autoDimBtn = screen.getByRole("button", {
      name: "properties.placement.autoDimVideo",
    });
    expect(autoDimBtn).toBeDisabled();
    expect(
      screen.getByText("properties.placement.noVideoHint"),
    ).toBeInTheDocument();

    fireEvent.click(autoDimBtn);
    expect(handleUpdate).not.toHaveBeenCalled();
  });

  it("enables Auto-Dim when a video clip is present and toggles backdrop", () => {
    useTimelineStore.setState({ clips: [makeVideoClip(), makeTextClip()] });
    const handleUpdate = vi.fn();
    const { rerender } = render(
      <TextPlacementSection
        textClip={makeTextClip()}
        handleUpdate={handleUpdate}
      />,
    );

    const autoDimBtn = screen.getByRole("button", {
      name: "properties.placement.autoDimVideo",
    });
    expect(autoDimBtn).not.toBeDisabled();
    fireEvent.click(autoDimBtn);
    expect(handleUpdate).toHaveBeenCalledWith("backdrop", AUTO_DIM_BACKDROP);

    rerender(
      <TextPlacementSection
        textClip={makeTextClip({ backdrop: { ...AUTO_DIM_BACKDROP } })}
        handleUpdate={handleUpdate}
      />,
    );
    const activeBtn = screen.getByRole("button", {
      name: "properties.placement.autoDimOn",
    });
    fireEvent.click(activeBtn);
    expect(handleUpdate).toHaveBeenCalledWith("backdrop", undefined);
  });

  it("marks Left/Right of Face unavailable unless faceSignalAvailable is true", () => {
    const handleUpdate = vi.fn();
    const handleUpdateMultiple = vi.fn();
    const { rerender } = render(
      <TextPlacementSection
        textClip={makeTextClip()}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    expect(
      screen.getByRole("button", { name: "properties.placement.leftOfFace" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "properties.placement.rightOfFace" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "properties.placement.lowerThird" }),
    ).not.toBeDisabled();

    rerender(
      <TextPlacementSection
        textClip={makeTextClip()}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
        faceSignalAvailable={true}
      />,
    );
    const leftBtn = screen.getByRole("button", {
      name: "properties.placement.leftOfFace",
    });
    expect(leftBtn).not.toBeDisabled();
    fireEvent.click(leftBtn);
    expect(handleUpdateMultiple).toHaveBeenCalledTimes(1);
  });

  it("clamps manual placement inside safe margins without mutating source clip", () => {
    const handleUpdateMultiple = vi.fn();
    render(
      <TextPlacementSection
        textClip={makeTextClip({ x: 0, y: 0 })}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "properties.placement.safeMargins" }),
    );
    expect(useUIStore.getState().showSafeOverlay).toBe(true);
    expect(handleUpdateMultiple).toHaveBeenCalledTimes(1);
    const patch = handleUpdateMultiple.mock.calls[0][0];
    expect(patch.x).toBeGreaterThan(0);
    expect(patch.y).toBeGreaterThan(0);
    expect(patch.width).toBeUndefined();
    expect(patch.fontSize).toBeUndefined();

    // Toggling Safe Margins off hides the overlay without mutating placement
    fireEvent.click(
      screen.getByRole("button", { name: "properties.placement.safeMargins" }),
    );
    expect(useUIStore.getState().showSafeOverlay).toBe(false);
    expect(handleUpdateMultiple).toHaveBeenCalledTimes(1);
  });

  it("proportionally scales oversized text on 9:16 canvas for Lower 3rd and Safe Margins", () => {
    useProjectStore.setState({
      project: {
        id: "p-916",
        name: "9:16 Test",
        createdAt: 0,
        updatedAt: 0,
        aspectRatio: "9:16",
        canvasWidth: 1080,
        canvasHeight: 1920,
        frameRate: 30,
        duration: 10,
      },
    });
    const oversized = makeTextClip({
      x: 0,
      y: 1500,
      width: 1200,
      height: 140,
      baseWidth: 1200,
      baseHeight: 140,
      fontSize: 100,
      text: "Abdulkabir Musa",
    });

    const handleUpdateMultiple = vi.fn();
    render(
      <TextPlacementSection
        textClip={oversized}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    // 8% safe margin on 1080x1920 => x: 86, width: 908, right edge: 994
    fireEvent.click(
      screen.getByRole("button", { name: "properties.placement.lowerThird" }),
    );
    const lowerThirdPatch = handleUpdateMultiple.mock.calls[0][0];
    expect(lowerThirdPatch.x).toBeGreaterThanOrEqual(86);
    expect(lowerThirdPatch.width).toBeLessThanOrEqual(908);
    expect(lowerThirdPatch.x + lowerThirdPatch.width).toBeLessThanOrEqual(994);
    expect(lowerThirdPatch.baseWidth).toBe(lowerThirdPatch.width);
    expect(lowerThirdPatch.baseHeight).toBe(lowerThirdPatch.height);
    expect(lowerThirdPatch.fontSize).toBeLessThan(100);
    expect(lowerThirdPatch.fontSize).toBeGreaterThanOrEqual(10);
    expect(lowerThirdPatch.align).toBe("center");

    fireEvent.click(
      screen.getByRole("button", { name: "properties.placement.safeMargins" }),
    );
    const safePatch = handleUpdateMultiple.mock.calls[1][0];
    expect(safePatch.x).toBeGreaterThanOrEqual(86);
    expect(safePatch.width).toBeLessThanOrEqual(908);
    expect(safePatch.x + safePatch.width).toBeLessThanOrEqual(994);
    expect(safePatch.fontSize).toBe(lowerThirdPatch.fontSize);
  });
});

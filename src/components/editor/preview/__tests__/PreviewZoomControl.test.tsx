import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getViewportController,
  resetViewportController,
} from "@/core/interactions";
import { PreviewZoomControl } from "../PreviewZoomControl";
import { PreviewZoomMinimap } from "../PreviewZoomMinimap";
import {
  VIEWPORT_ZOOM_MAX,
  VIEWPORT_ZOOM_MIN,
} from "@/core/interactions/ViewportController";

describe("PreviewZoomControl", () => {
  beforeEach(() => resetViewportController());
  afterEach(() => resetViewportController());

  it("CLY-PREVIEW-047: changes only the preview viewport and can restore fit", () => {
    render(<PreviewZoomControl />);

    fireEvent.click(screen.getByRole("button", { name: "Preview zoom" }));
    const zoomIn = screen.getByRole("button", { name: "Zoom in preview" });
    fireEvent.click(zoomIn);
    expect(getViewportController().getViewport().zoom).toBeCloseTo(1.1, 5);
    expect(getViewportController().getViewport().panX).toBe(0);
    expect(getViewportController().getViewport().panY).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Fit preview" }));
    expect(getViewportController().getViewport()).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
    });
  });

  it("closes with Escape without changing the viewport", () => {
    render(<PreviewZoomControl />);
    fireEvent.click(screen.getByRole("button", { name: "Preview zoom" }));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("slider")).toBeNull();
    expect(getViewportController().getViewport().zoom).toBe(1);
  });

  it("clamps zoom to VIEWPORT_ZOOM_MIN (20%) and VIEWPORT_ZOOM_MAX (800%) and snaps pan to center", () => {
    const controller = getViewportController();
    controller.setZoom(0.01);
    expect(controller.getViewport().zoom).toBe(VIEWPORT_ZOOM_MIN);

    controller.setZoom(99);
    expect(controller.getViewport().zoom).toBe(VIEWPORT_ZOOM_MAX);

    // Magnetic pan center snap within ±8px
    controller.setPan(5, -6);
    expect(controller.getViewport().panX).toBe(0);
    expect(controller.getViewport().panY).toBe(0);

    // Non-snap pan outside ±8px
    controller.setPan(24, -15);
    expect(controller.getViewport().panX).toBe(24);
    expect(controller.getViewport().panY).toBe(-15);
  });

  it("renders PreviewZoomMinimap only when zoomed in (> 100%) and resets to 100% center on click", async () => {
    const { rerender } = render(
      <PreviewZoomMinimap displayWidth={640} displayHeight={360} />,
    );
    expect(screen.queryByTestId("preview-zoom-minimap")).toBeNull();

    const controller = getViewportController();
    // Zoomed out (< 100%): minimap stays hidden
    controller.setZoom(0.5);
    rerender(<PreviewZoomMinimap displayWidth={640} displayHeight={360} />);
    expect(screen.queryByTestId("preview-zoom-minimap")).toBeNull();

    // Zoomed in (> 100%): minimap appears
    controller.setZoom(2.5);
    controller.setPan(40, -20);
    rerender(<PreviewZoomMinimap displayWidth={640} displayHeight={360} />);

    const minimap = await screen.findByTestId("preview-zoom-minimap");
    expect(minimap).toBeInTheDocument();
    expect(minimap.getAttribute("aria-label")).toContain("250%");

    fireEvent.click(minimap);
    expect(controller.getViewport()).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
    });
  });
});

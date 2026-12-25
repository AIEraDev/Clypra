import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { buildShapeClip } from "@/features/motion-graphics/shapeLayer";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

import { ShapeInspectorSection } from "../ShapeInspectorSection";

describe("ShapeInspectorSection (D1 Shapes UI)", () => {
  it("switches primitive and updates shapeSpec through handleUpdate", () => {
    const handleUpdate = vi.fn();
    const clip = buildShapeClip({
      id: "shape-ui-1",
      trackId: "t-overlay",
      startTime: 0,
      duration: 3,
    });

    render(
      <ShapeInspectorSection selectedClip={clip} handleUpdate={handleUpdate} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "properties.shape.ellipse" }));
    expect(handleUpdate).toHaveBeenCalledWith(
      "shapeSpec",
      expect.objectContaining({ version: 1, primitive: "ellipse" }),
    );
  });

  it("toggles fill between none and default color", () => {
    const handleUpdate = vi.fn();
    const clip = buildShapeClip({
      id: "shape-ui-2",
      trackId: "t-overlay",
      startTime: 0,
      duration: 3,
      shapeSpec: { fill: "#ff0000" },
    });

    render(
      <ShapeInspectorSection selectedClip={clip} handleUpdate={handleUpdate} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "properties.shape.none" }));
    expect(handleUpdate).toHaveBeenCalledWith(
      "shapeSpec",
      expect.objectContaining({ fill: "none" }),
    );
  });
});

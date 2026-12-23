import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PropertySectionHeader } from "../PropertySectionHeader";

describe("PropertySectionHeader", () => {
  it("uses the shared stroked chevron and rotates it when collapsed", () => {
    render(
      <PropertySectionHeader
        title="Transform"
        isCollapsed={false}
        onToggleCollapse={() => undefined}
        isKeyframe={false}
      />,
    );

    const header = screen.getByText("Transform").parentElement;
    const chevron = header?.querySelector("svg");
    expect(chevron?.querySelector("path")?.getAttribute("d")).toBe(
      "M6 9l6 6 6-6",
    );

    const { rerender } = render(
      <PropertySectionHeader
        title="Blend"
        isCollapsed={false}
        onToggleCollapse={() => undefined}
        isKeyframe={false}
      />,
    );
    const blendChevron = screen.getByText("Blend").parentElement?.querySelector("svg");
    expect(blendChevron).not.toHaveClass("-rotate-90");
    rerender(
      <PropertySectionHeader
        title="Blend"
        isCollapsed
        onToggleCollapse={() => undefined}
        isKeyframe={false}
      />,
    );
    expect(screen.getByText("Blend").parentElement?.querySelector("svg")).toHaveClass(
      "-rotate-90",
    );
  });

  it("keeps the header toggle interaction intact", () => {
    let toggles = 0;
    render(
      <PropertySectionHeader
        title="Canvas"
        onToggleCollapse={() => {
          toggles += 1;
        }}
        isKeyframe={false}
      />,
    );

    fireEvent.click(screen.getByText("Canvas"));
    expect(toggles).toBe(1);
  });
});

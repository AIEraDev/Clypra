import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { CustomCaptionStyles } from "./CustomCaptionStyles";
import type { CaptionTypographyStyle } from "@/features/subtitles/customCaptionStyles";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock("@/features/subtitles/customCaptionStyles", () => ({
  deleteCustomCaptionStyle: vi.fn().mockResolvedValue([]),
  loadCustomCaptionStyles: vi.fn().mockResolvedValue([]),
  saveCustomCaptionStyle: vi.fn().mockResolvedValue([]),
}));

const typography: CaptionTypographyStyle = {
  fontFamily: "Outfit Variable",
  fontSize: 34,
  fontWeight: 700,
  uppercase: false,
  fillColor: "#FFFFFF",
  hasStroke: false,
  strokeColor: "#000000",
  strokeWidth: 3,
  hasShadow: false,
  shadowColor: "#000000",
  shadowBlur: 4,
  shadowOffsetY: 2,
  hasBackground: false,
  backgroundColor: "#000000",
  backgroundPadding: 8,
  backgroundRadius: 8,
  verticalPosition: "center",
  align: "center",
};

describe("CustomCaptionStyles layout", () => {
  it("puts the design name input and save action before the saved designs list", () => {
    const { container } = render(
      <CustomCaptionStyles
        typography={typography}
        onApply={vi.fn()}
        onSaved={vi.fn()}
      >
        <div data-testid="typography-controls">Typography controls</div>
      </CustomCaptionStyles>,
    );

    const input = screen.getByRole("textbox", {
      name: "captions.design.nameLabel",
    });
    const save = screen.getByRole("button", {
      name: "captions.design.save",
    });
    const savedTitle = screen.getByRole("heading", {
      name: "captions.design.savedTitle",
    });
    const typographyControls = screen.getByTestId("typography-controls");

    expect(input.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(input.compareDocumentPosition(typographyControls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(typographyControls.compareDocumentPosition(savedTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector("section")?.className).not.toContain("rounded-lg");
    expect(container.querySelector("section")?.className).not.toContain("border-border-default");
  });
});

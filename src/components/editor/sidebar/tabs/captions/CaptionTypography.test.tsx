import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CaptionTypography } from "./CaptionTypography";
import type { CaptionTypographyStyle } from "@/features/subtitles/customCaptionStyles";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string) =>
      key === "captions.design.previewSample" ? "Clypra" : key,
  }),
}));

const typography: CaptionTypographyStyle = {
  fontFamily: "Outfit Variable",
  fontSize: 34,
  fontWeight: 700,
  uppercase: false,
  fillColor: "#FFFFFF",
  hasStroke: true,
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

describe("CaptionTypography live preview", () => {
  it("reflects current caption content and typography immediately", () => {
    const { rerender } = render(
      <CaptionTypography
        {...typography}
        previewText="First caption"
        onStyleChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    const preview = screen.getByTestId("caption-typography-live-preview");
    expect(preview).toHaveTextContent("First caption");
    expect(preview.querySelector("span[style]")).toHaveStyle({
      color: "#FFFFFF",
      fontFamily: "Outfit Variable",
      WebkitTextStroke: "3px #000000",
      paintOrder: "stroke fill",
      textAlign: "center",
    });

    rerender(
      <CaptionTypography
        {...typography}
        fontFamily="Inter Variable"
        fontSize={48}
        fillColor="#FF8800"
        uppercase
        previewText="Updated caption"
        onStyleChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    expect(preview).toHaveTextContent("Updated caption");
    expect(preview.querySelector("span[style]")).toHaveStyle({
      color: "#FF8800",
      fontFamily: "Inter Variable",
      textTransform: "uppercase",
    });

    rerender(
      <CaptionTypography
        {...typography}
        verticalPosition="bottom"
        onStyleChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );
    expect(preview).toHaveTextContent("Clypra");
    expect(preview).toHaveClass("items-center", "justify-center");

    const backgroundToggle = screen.getByTestId(
      "caption-preview-background-toggle",
    );
    expect(backgroundToggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(backgroundToggle);
    expect(backgroundToggle).toHaveAttribute("aria-pressed", "false");
    expect(preview.className).toContain("bg-[length:20px_20px]");
    fireEvent.click(backgroundToggle);
    expect(backgroundToggle).toHaveAttribute("aria-pressed", "true");
    expect(preview.className).toContain("bg-[#10141b]");
  });
});

import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { mergeAdjacentTextRuns } from "@/lib/text/mixedStylePresets";
import type { TextClip } from "@/types";
import { TextMixedStyleSection } from "../TextMixedStyleSection";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

const makeTextClip = (overrides: Partial<TextClip> = {}): TextClip => ({
  id: "text-a3",
  trackId: "track-text",
  mediaId: "",
  kind: "text",
  startTime: 0,
  duration: 5,
  trimIn: 0,
  trimOut: 5,
  x: 200,
  y: 400,
  width: 600,
  height: 120,
  rotation: 0,
  opacity: 1,
  text: "Make THIS word pop",
  fontFamily: "Inter",
  fontSize: 56,
  color: "#ffffff",
  align: "center",
  valign: "middle",
  lineHeight: 1.2,
  paddingX: 16,
  paddingY: 8,
  ...overrides,
});

describe("Phase 1 / A3 — TextMixedStyleSection & run merging", () => {
  it("merges adjacent/overlapping runs with identical style and drops empty ranges", () => {
    const merged = mergeAdjacentTextRuns([
      { start: 0, end: 0, style: { color: "#FACC15" } },
      { start: 5, end: 3, style: { color: "#FACC15" } },
      { start: 0, end: 4, style: { color: "#FACC15", fontWeight: 800 } },
      { start: 4, end: 9, style: { color: "#FACC15", fontWeight: 800 } },
      { start: 9, end: 14, style: { color: "#38BDF8", fontWeight: 800 } },
    ]);

    expect(merged).toEqual([
      { start: 0, end: 9, style: { color: "#FACC15", fontWeight: 800 } },
      { start: 9, end: 14, style: { color: "#38BDF8", fontWeight: 800 } },
    ]);
  });

  it("shows localized empty hint when text is blank", () => {
    const { rerender } = render(
      <TextMixedStyleSection
        textClip={makeTextClip({ text: "" })}
        handleUpdate={vi.fn()}
      />,
    );
    expect(
      screen.getByText("properties.mixedStyle.emptyHint"),
    ).toBeInTheDocument();
  });

  it("toggles word chips, applies emphasis presets, and clears runs", () => {
    const handleUpdate = vi.fn();
    const handleUpdateMultiple = vi.fn();
    const { rerender } = render(
      <TextMixedStyleSection
        textClip={makeTextClip()}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "THIS" }));
    expect(handleUpdateMultiple).toHaveBeenCalledTimes(1);
    const firstPatch = handleUpdateMultiple.mock.calls[0][0];
    expect(firstPatch.textRuns).toHaveLength(1);
    expect(firstPatch.textRuns[0]).toMatchObject({ start: 5, end: 9 });

    rerender(
      <TextMixedStyleSection
        textClip={makeTextClip({ textRuns: firstPatch.textRuns })}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "properties.mixedStyle.clear" }),
    );
    expect(handleUpdate).toHaveBeenCalledWith("textRuns", undefined);
  });

  it("applies the shared highlight-box finishing preset to a selected word", () => {
    const handleUpdateMultiple = vi.fn();
    const { rerender } = render(
      <TextMixedStyleSection
        textClip={makeTextClip()}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "THIS" }));
    const selectedPatch = handleUpdateMultiple.mock.calls[0][0];
    rerender(
      <TextMixedStyleSection
        textClip={makeTextClip({ textRuns: selectedPatch.textRuns })}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Highlight Box" }));

    const calls = handleUpdateMultiple.mock.calls;
    const patch = calls[calls.length - 1]?.[0];
    expect(patch.textRuns[0]).toMatchObject({
      start: 5,
      end: 9,
      style: {
        highlightColor: "#FACC15",
        highlightRadius: 6,
      },
    });
  });
});

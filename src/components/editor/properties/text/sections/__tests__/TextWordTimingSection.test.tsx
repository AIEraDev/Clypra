import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { TextClip } from "@/types";
import { WORD_TIMING_PRESETS } from "@/core/render/wordTimedText";
import { TextWordTimingSection } from "../TextWordTimingSection";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

const makeTextClip = (overrides: Partial<TextClip> = {}): TextClip => ({
  id: "text-a4",
  trackId: "track-text",
  mediaId: "",
  kind: "text",
  startTime: 0,
  duration: 4,
  trimIn: 0,
  trimOut: 4,
  x: 200,
  y: 400,
  width: 600,
  height: 120,
  rotation: 0,
  opacity: 1,
  text: "one two three four",
  fontFamily: "Inter",
  fontSize: 48,
  color: "#ffffff",
  align: "center",
  valign: "middle",
  lineHeight: 1.2,
  paddingX: 16,
  paddingY: 8,
  ...overrides,
});

describe("Phase 1 / A4 — TextWordTimingSection", () => {
  it("shows localized estimated fallback status when transcript word timing is missing", () => {
    render(
      <TextWordTimingSection
        textClip={makeTextClip({ wordTiming: { ...WORD_TIMING_PRESETS[0].config } })}
        handleUpdate={vi.fn()}
      />,
    );

    expect(screen.getByTestId("word-timing-status")).toHaveTextContent(
      "properties.wordTiming.statusEstimated",
    );
  });

  it("shows transcript timing status when caption word timestamps exist", () => {
    render(
      <TextWordTimingSection
        textClip={makeTextClip({
          wordTiming: { ...WORD_TIMING_PRESETS[0].config },
          words: [
            { word: "one", start: 0, end: 0.5 },
            { word: "two", start: 0.5, end: 1.0 },
          ],
        })}
        handleUpdate={vi.fn()}
      />,
    );

    expect(screen.getByTestId("word-timing-status")).toHaveTextContent(
      "properties.wordTiming.statusTranscript",
    );
  });

  it("toggles reduce-motion and disables stacked lines while active", () => {
    const handleUpdate = vi.fn();
    const { rerender } = render(
      <TextWordTimingSection
        textClip={makeTextClip({
          wordTiming: { ...WORD_TIMING_PRESETS[1].config },
        })}
        handleUpdate={handleUpdate}
      />,
    );

    const reduceToggle = screen.getByRole("checkbox", {
      name: "properties.wordTiming.reduceMotion",
    });
    fireEvent.click(reduceToggle);
    expect(handleUpdate).toHaveBeenCalledWith(
      "wordTiming",
      expect.objectContaining({ enabled: true, reduceMotion: true }),
    );

    rerender(
      <TextWordTimingSection
        textClip={makeTextClip({
          wordTiming: { ...WORD_TIMING_PRESETS[1].config, reduceMotion: true },
        })}
        handleUpdate={handleUpdate}
      />,
    );

    const stackedToggle = screen.getByRole("checkbox", {
      name: "properties.wordTiming.stackedLines",
    });
    expect(stackedToggle).toBeDisabled();
  });

  it("preserves reduceMotion when switching presets and clears on reset", () => {
    const handleUpdate = vi.fn();
    render(
      <TextWordTimingSection
        textClip={makeTextClip({
          wordTiming: { ...WORD_TIMING_PRESETS[0].config, reduceMotion: true },
        })}
        handleUpdate={handleUpdate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Focus Trail" }));
    expect(handleUpdate).toHaveBeenCalledWith(
      "wordTiming",
      expect.objectContaining({
        presetId: "soft-focus-trail",
        enabled: true,
        reduceMotion: true,
      }),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "properties.wordTiming.reset" }),
    );
    expect(handleUpdate).toHaveBeenCalledWith("wordTiming", undefined);
  });
});

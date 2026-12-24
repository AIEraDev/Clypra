import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Clip } from "@/types";
import {
  VideoAdjustTab,
  resetCopiedColorLookForTest,
} from "../VideoAdjustTab";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

vi.mock("@/features/filters/cache/filterCache", () => ({
  filterCacheManager: { getCached: () => undefined },
}));

vi.mock("../../sections/LUTSection", () => ({
  LUTSection: () => <div data-testid="lut-section" />,
}));

vi.mock("../../sections/HSLSection", () => ({
  HSLSection: () => <div data-testid="hsl-section" />,
}));

const makeVideoClip = (overrides: Partial<Clip> = {}): Clip =>
  ({
    id: "video-1",
    kind: "video",
    trackId: "track-1",
    mediaId: "media-1",
    startTime: 0,
    duration: 5,
    trimIn: 0,
    trimOut: 5,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    opacity: 1,
    rotation: 0,
    adjustments: { exposure: 0.4, contrast: 0.2 },
    colorGrade: {
      lutId: "lut-teal-orange",
      hasLut: 1,
      lutIntensity: 0.8,
      lutSize: 33,
    },
    ...overrides,
  }) as Clip;

describe("Phase 3 / C5 — VideoAdjustTab Shot Matching", () => {
  beforeEach(() => {
    resetCopiedColorLookForTest();
  });

  it("disables Match Shot when empty, copies look reactively, applies atomically, and clears", () => {
    const handleUpdate = vi.fn();
    const handleUpdateMultiple = vi.fn();

    const { rerender } = render(
      <VideoAdjustTab
        selectedClip={makeVideoClip()}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    const matchButton = screen.getByRole("button", {
      name: "properties.adjust.shotMatch.apply",
    });
    expect(matchButton).toBeDisabled();
    expect(
      screen.getByText("properties.adjust.shotMatch.emptyHint"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "properties.adjust.shotMatch.copy" }),
    );
    expect(
      screen.getByRole("button", { name: "properties.adjust.shotMatch.copied" }),
    ).toBeInTheDocument();
    expect(matchButton).not.toBeDisabled();

    // Switch to another clip and apply atomically in 1 call
    const targetClip = makeVideoClip({
      id: "video-2",
      adjustments: {},
      colorGrade: { lift: 0.05 } as any,
    });
    rerender(
      <VideoAdjustTab
        selectedClip={targetClip}
        handleUpdate={handleUpdate}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    fireEvent.click(matchButton);
    expect(handleUpdateMultiple).toHaveBeenCalledTimes(1);
    expect(handleUpdate).not.toHaveBeenCalled();
    expect(handleUpdateMultiple).toHaveBeenCalledWith(
      expect.objectContaining({
        adjustments: { exposure: 0.4, contrast: 0.2 },
        colorGrade: {
          lift: 0.05,
          lutId: "lut-teal-orange",
          hasLut: 1,
          lutIntensity: 0.8,
          lutSize: 33,
        },
      }),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "properties.adjust.shotMatch.clear" }),
    );
    expect(matchButton).toBeDisabled();
  });
});

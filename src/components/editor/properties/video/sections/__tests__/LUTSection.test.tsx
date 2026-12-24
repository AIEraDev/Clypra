import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Clip } from "@/types";
import { useLutStore } from "@/store/lutStore";
import { LUTSection } from "../LUTSection";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => false,
}));

const makeClip = (overrides: Partial<Clip> = {}): Clip =>
  ({
    id: "video-lut",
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
    ...overrides,
  }) as Clip;

describe("Phase 3 / C2 — LUTSection", () => {
  beforeEach(() => {
    useLutStore.setState({ entries: [] });
  });

  it("filters preset packs by category, applies a cinematic look, and shows active state", () => {
    const handleUpdate = vi.fn();
    const { rerender } = render(
      <LUTSection selectedClip={makeClip()} handleUpdate={handleUpdate} />,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "properties.lut.packs.category.cinematic",
      }),
    );
    expect(
      screen.getByRole("button", {
        name: "properties.lut.packs.preset.teal-and-orange",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "properties.lut.packs.preset.golden-film",
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "properties.lut.packs.preset.teal-and-orange",
      }),
    );
    expect(handleUpdate).toHaveBeenCalledTimes(1);
    const [key, nextAdjustments] = handleUpdate.mock.calls[0];
    expect(key).toBe("adjustments");
    expect(nextAdjustments.colorLookId).toBe("teal-and-orange");

    rerender(
      <LUTSection
        selectedClip={makeClip({ adjustments: nextAdjustments })}
        handleUpdate={handleUpdate}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: "properties.lut.packs.preset.teal-and-orange",
      }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("shows missing-LUT warning when clip references an unloaded session LUT", () => {
    render(
      <LUTSection
        selectedClip={makeClip({
          colorGrade: {
            lutId: "lut-missing-demo",
            hasLut: 1,
            lutIntensity: 0.8,
            lutSize: 33,
          } as any,
        })}
        handleUpdate={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "properties.lut.missingWarning",
    );
  });
});

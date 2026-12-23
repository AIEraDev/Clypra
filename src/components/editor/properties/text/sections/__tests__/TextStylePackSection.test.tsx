import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TextStylePackSection } from "../TextStylePackSection";
import type { TextClip } from "@/types";

vi.mock("@/store/projectStore", () => ({
  useProjectStore: (selector: (state: { project: { canvasWidth: number; canvasHeight: number } }) => unknown) =>
    selector({ project: { canvasWidth: 1920, canvasHeight: 1080 } }),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const rehydratedClip: TextClip = {
  id: "text-1",
  kind: "text",
  trackId: "track-1",
  mediaId: "",
  startTime: 0,
  duration: 5,
  trimIn: 0,
  trimOut: 5,
  x: 100,
  y: 100,
  width: 600,
  height: 140,
  opacity: 1,
  rotation: 0,
  text: "so this COULD be the nail?",
  fontFamily: "Inter",
  fontSize: 50,
  fontWeight: 600,
  fontStyle: "normal",
  color: "#ffffff",
  align: "center",
  valign: "middle",
  lineHeight: 1.2,
  paddingX: 16,
  paddingY: 16,
  cinematicStylePackId: "editorial-focus",
};

describe("TextStylePackSection persistence", () => {
  it("selects the persisted pack after the clip is rehydrated", () => {
    render(
      <TextStylePackSection
        textClip={rehydratedClip}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /Editorial Focus/ })).toHaveClass(
      "border-cyan-400",
    );
    expect(screen.getByRole("button", { name: /Interview Pull-Quote/ })).toHaveClass(
      "border-border-default",
    );
  });

  it("writes the newly selected pack id through the update callback", () => {
    const handleUpdateMultiple = vi.fn();
    render(
      <TextStylePackSection
        textClip={rehydratedClip}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Bold Statement/ }));

    expect(handleUpdateMultiple).toHaveBeenCalledWith(
      expect.objectContaining({ cinematicStylePackId: "bold-statement" }),
    );
  });

  it("applies Crown of Thorns as a pinned multi-node template", () => {
    const handleUpdateMultiple = vi.fn();
    render(
      <TextStylePackSection
        textClip={{
          ...rehydratedClip,
          cinematicStylePackId: "crown-of-thorns",
        }}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Crown of Thorns/ }));

    expect(handleUpdateMultiple).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "text-template",
        templateId: "crown-of-thorns",
        cinematicStylePackId: "crown-of-thorns",
        templateSnapshot: expect.objectContaining({
          metadata: expect.objectContaining({ id: "crown-of-thorns" }),
          document: expect.objectContaining({
            nodes: expect.arrayContaining([
              expect.objectContaining({ id: "crown-top-line" }),
              expect.objectContaining({ id: "crown-middle-line" }),
              expect.objectContaining({ id: "crown-accent-line" }),
            ]),
          }),
        }),
      }),
    );
  });
});

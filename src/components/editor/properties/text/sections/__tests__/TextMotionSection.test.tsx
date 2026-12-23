import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TextMotionSection } from "../TextMotionSection";
import type { TextClip } from "@/types";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const clip: TextClip = {
  id: "text-motion-1",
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
  text: "Motion",
  fontFamily: "Inter",
  fontSize: 50,
  color: "#ffffff",
  align: "center",
  valign: "middle",
  lineHeight: 1.2,
  paddingX: 16,
  paddingY: 16,
};

describe("TextMotionSection", () => {
  it("writes speed and transition changes into persisted cinematic motion", () => {
    const handleUpdate = vi.fn();
    render(<TextMotionSection textClip={clip} handleUpdate={handleUpdate} />);

    const sliders = screen.getAllByRole("spinbutton");
    fireEvent.change(sliders[0], { target: { value: "2" } });
    fireEvent.change(sliders[1], { target: { value: "0.12" } });

    expect(handleUpdate).toHaveBeenLastCalledWith("cinematicMotion", {
      speed: 1,
      easing: "ease-out",
      wordTransitionDuration: 0.12,
    });
  });

  it("resets an existing motion override", () => {
    const handleUpdate = vi.fn();
    render(
      <TextMotionSection
        textClip={{
          ...clip,
          cinematicMotion: { speed: 2, easing: "linear", wordTransitionDuration: 0.2 },
        }}
        handleUpdate={handleUpdate}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "properties.text.resetCinematicMotion",
      }),
    );
    expect(handleUpdate).toHaveBeenCalledWith("cinematicMotion", undefined);
  });

  it("exposes enabled finishing duration overrides", () => {
    const handleUpdate = vi.fn();
    render(
      <TextMotionSection
        textClip={{
          ...clip,
          textFinishing: {
            revealWipe: { direction: "left-to-right", duration: 0.6 },
          },
        }}
        handleUpdate={handleUpdate}
      />,
    );

    const sliders = screen.getAllByRole("spinbutton");
    fireEvent.change(sliders[2], { target: { value: "1.2" } });
    expect(handleUpdate).toHaveBeenLastCalledWith("textFinishing", {
      revealWipe: { direction: "left-to-right", duration: 1.2 },
    });
  });

  it("uses the shared stroked chevron for its expanded state", () => {
    render(<TextMotionSection textClip={clip} handleUpdate={vi.fn()} />);

    const header = screen.getByRole("button", {
      name: "properties.text.cinematicMotion",
    });
    expect(header.querySelector("svg path")?.getAttribute("d")).toBe(
      "M18 15l-6-6-6 6",
    );
  });
});

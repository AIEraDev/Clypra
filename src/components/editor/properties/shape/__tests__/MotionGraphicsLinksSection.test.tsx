import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

import { MotionGraphicsLinksSection } from "../MotionGraphicsLinksSection";
import { useTimelineStore } from "@/store/timelineStore";

describe("MotionGraphicsLinksSection (D2 Parenting & D4 Track Matte UI)", () => {
  beforeEach(() => {
    useTimelineStore.setState({
      clips: [
        { id: "parent-1", name: "Parent Box", kind: "drawing" } as any,
        { id: "child-1", name: "Child Label", kind: "text" } as any,
      ],
    });
  });

  it("assigns parentClipId and trackMatte via handleUpdate", () => {
    const handleUpdate = vi.fn();
    render(
      <MotionGraphicsLinksSection
        selectedClip={{ id: "child-1", name: "Child Label", kind: "text" } as any}
        handleUpdate={handleUpdate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /properties\.motionLinks\.title/i }));
    fireEvent.change(screen.getByLabelText("properties.motionLinks.parent"), {
      target: { value: "parent-1" },
    });
    expect(handleUpdate).toHaveBeenCalledWith("parentClipId", "parent-1");

    fireEvent.change(screen.getByLabelText("properties.motionLinks.trackMatte"), {
      target: { value: "parent-1" },
    });
    expect(handleUpdate).toHaveBeenCalledWith("trackMatte", {
      version: 1,
      sourceClipId: "parent-1",
      mode: "alpha",
    });
  });
});

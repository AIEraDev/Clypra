import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SafeOverlay } from "../SafeOverlay";
import { SOCIAL_PLATFORM_PRESETS } from "@/features/social-shorts/platformPresets";

describe("SafeOverlay (B2 Platform Safe Zones)", () => {
  it("renders no platform safe-zone box when platformPreset is omitted", () => {
    render(<SafeOverlay visible displayWidth={540} displayHeight={960} />);
    expect(screen.queryByTestId("platform-safe-zone")).not.toBeInTheDocument();
  });

  it("renders scaled TikTok UI safe-zone insets matching SOCIAL_PLATFORM_PRESETS", () => {
    const tiktok = SOCIAL_PLATFORM_PRESETS.find((p) => p.id === "tiktok")!;
    render(
      <SafeOverlay
        visible
        displayWidth={540}
        displayHeight={960}
        platformPreset={tiktok}
      />,
    );

    const box = screen.getByTestId("platform-safe-zone");
    // TikTok 1080x1920 scaled 0.5x to 540x960: left=0.06*540=32.5, top=0.11*960=105.5
    expect(parseFloat(box.style.left)).toBeCloseTo(32.5, 0);
    expect(parseFloat(box.style.top)).toBeCloseTo(105.5, 0);
    expect(box).toHaveTextContent(tiktok.name);
  });
});

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { VideoStyleSection } from "../video/sections/VideoStyleSection";
import { VideoAdjustTab } from "../video/tabs/VideoAdjustTab";
import { AudioStyleSection } from "../video/sections/AudioStyleSection";
import { SpeedStyleSection } from "../shared/SpeedSection";
import { TextStyleSection } from "../text/sections/TextStyleSection";
import type { Clip, TextClip } from "@/types";

// Mock i18n
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => {
      const dict: Record<string, string> = {
        "properties.tabs.basic": "Basic",
        "properties.tabs.cutout": "Remove BG",
        "properties.tabs.mask": "Mask",
        "properties.tabs.retouch": "Retouch",
        "properties.tabs.speed": "Speed",
        "properties.tabs.voiceChanger": "Voice changer",
        "properties.subtabs.basic": "Basic",
        "properties.subtabs.removeBg": "Remove BG",
        "properties.subtabs.mask": "Mask",
        "properties.subtabs.retouch": "Retouch",
        "properties.mask.shape": "Mask shape",
        "properties.mask.none": "None",
        "properties.mask.rect": "Rect",
        "properties.mask.circle": "Circle",
        "properties.mask.split": "Split",
        "properties.mask.size": "Size",
        "properties.mask.feather": "Feather",
        "properties.mask.invert": "Invert",
        "properties.mask.reset": "Reset",
        "properties.curves.master": "RGB",
        "properties.curves.red": "R",
        "properties.curves.green": "G",
        "properties.curves.blue": "B",
        "properties.curves.presetSCurve": "S-Curve",
        "properties.curves.presetMatte": "Matte Lift",
        "properties.curves.reset": "Reset",
        "properties.curves.hint": "Click to add a point, drag to shape, double-click a point to remove.",
        "properties.retouch.title": "Skin Retouch",
        "properties.retouch.smooth": "Smooth",
        "properties.retouch.brighten": "Brighten",
        "properties.retouch.warmth": "Warmth",
        "properties.retouch.reset": "Reset",
        "properties.retouch.hint": "Applies edge-preserving smoothing and tone balance to detected skin tones.",
        "properties.subtabs.hsl": "HSL",
        "properties.subtabs.curves": "Curves",
        "properties.subtabs.colorWheel": "Color wheel",
        "properties.adjust.basic": "Basic",
        "properties.adjust.hsl": "HSL",
        "properties.adjust.curves": "Curves",
        "properties.adjust.colorWheel": "Color wheel",
        "properties.adjust.mask": "Mask",
        "properties.speed.standard": "Standard",
        "properties.speed.curve": "Curve",
        "properties.speed.velocity": "Velocity effects",
        "properties.transform.title": "Transform",
        "properties.text.basicTab": "Basic",
        "properties.text.bubbleTab": "Bubble",
        "properties.text.plainTextContent": "Plain text content",
        "properties.text.effectTextContent": "Effect text content",
        "common.comingSoon": "Coming soon",
      };
      return dict[key] || key;
    },
  }),
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

// Mock PlaybackClock
vi.mock("@/hooks/usePlaybackClock", () => ({
  getPlaybackClock: () => ({
    time: 0,
    seek: vi.fn(),
  }),
  usePlaybackClock: () => ({
    time: 0,
    isPlaying: false,
    isScrubbing: false,
  }),
}));

vi.mock("@/core/playback/PlaybackClock", () => ({
  getPlaybackClock: () => ({
    time: 0,
    seek: vi.fn(),
  }),
}));

describe("Properties Panel: Locked Tabs Integrity & Invariant Suite", () => {
  const dummyVideoClip: Clip = {
    id: "test-video-clip",
    trackId: "track-1",
    mediaId: "media-1",
    startTime: 0,
    duration: 10,
    trimIn: 0,
    trimOut: 10,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    opacity: 1,
    rotation: 0,
    aspectRatioLocked: true,
  };

  const dummyTextClip: TextClip = {
    ...dummyVideoClip,
    id: "test-text-clip",
    kind: "text",
    text: "Sample Text",
    fontFamily: "Inter Variable",
    fontSize: 32,
    fontWeight: "normal",
    color: "#ffffff",
    align: "center",
    valign: "middle",
    lineHeight: 1.2,
    paddingX: 16,
    paddingY: 16,
  };

  it("SCN-LOCK-VID-01: VideoStyleSection unlocks Remove BG, Mask, and Retouch", () => {
    render(
      <VideoStyleSection
        selectedClip={dummyVideoClip}
        isVisualClip={true}
        canvasWidth={1920}
        canvasHeight={1080}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={vi.fn()}
        handleApplyFit={vi.fn()}
      />,
    );

    // Verify all 4 tabs exist
    const basicTab = screen.getByRole("button", { name: /^Basic$/i });
    const removeBgTab = screen.getByRole("button", { name: /^Remove BG$/i });
    const maskTab = screen.getByRole("button", { name: /^Mask$/i });
    const retouchTab = screen.getByRole("button", { name: /^Retouch$/i });

    expect(basicTab).toBeInTheDocument();
    expect(removeBgTab).toBeInTheDocument();
    expect(maskTab).toBeInTheDocument();
    expect(retouchTab).toBeInTheDocument();

    // Basic, Remove BG, Mask, and Retouch are all unlocked
    expect(basicTab).not.toBeDisabled();
    expect(removeBgTab).not.toBeDisabled();
    expect(maskTab).not.toBeDisabled();
    expect(retouchTab).not.toBeDisabled();

    // Clicking unlocked Mask tab displays mask shape controls
    fireEvent.click(maskTab);
    expect(screen.getByText("Mask shape")).toBeInTheDocument();

    // Clicking unlocked Retouch tab displays skin retouch controls
    fireEvent.click(retouchTab);
    expect(screen.getByText("Skin Retouch")).toBeInTheDocument();

    // Clicking unlocked Remove BG tab renders Auto Removal + Chroma Key controls
    fireEvent.click(removeBgTab);
    expect(screen.queryByText("Remove Background feature coming soon")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/properties\.removeBg\.autoTitle|Auto Removal/i)).toBeInTheDocument();
  });

  it("SCN-LOCK-VID-02: VideoAdjustTab unlocks HSL, Curves, Color wheel, and Mask", () => {
    render(
      <VideoAdjustTab
        selectedClip={dummyVideoClip}
        handleUpdate={vi.fn()}
      />,
    );

    const basicTab = screen.getByRole("button", { name: /^Basic$/i });
    const hslTab = screen.getByRole("button", { name: /^HSL$/i });
    const curvesTab = screen.getByRole("button", { name: /^Curves$/i });
    const colorWheelTab = screen.getByRole("button", { name: /^Color wheel$/i });
    const maskTab = screen.getByRole("button", { name: /^Mask$/i });

    expect(basicTab).toBeInTheDocument();
    expect(hslTab).toBeInTheDocument();
    expect(curvesTab).toBeInTheDocument();
    expect(colorWheelTab).toBeInTheDocument();
    expect(maskTab).toBeInTheDocument();

    // Basic, HSL, and Color wheel are unlocked
    expect(basicTab).not.toBeDisabled();
    expect(hslTab).not.toBeDisabled();
    expect(colorWheelTab).not.toBeDisabled();

    // Curves, Color wheel, HSL, and Mask are all unlocked
    expect(curvesTab).not.toBeDisabled();
    expect(maskTab).not.toBeDisabled();

    // Clicking HSL successfully switches
    fireEvent.click(hslTab);
    // Clicking unlocked Curves displays the interactive spline editor
    fireEvent.click(curvesTab);
    expect(screen.queryByText("Curves feature coming soon")).not.toBeInTheDocument();
    expect(screen.getByText("S-Curve")).toBeInTheDocument();
  });

  it("SCN-LOCK-SPD-01: SpeedSection unlocks both Curve and Velocity effects tabs", () => {
    render(
      <SpeedStyleSection
        selectedClip={dummyVideoClip}
        handleUpdate={vi.fn()}
      />,
    );

    const standardTab = screen.getByRole("button", { name: /^Standard$/i });
    const curveTab = screen.getByRole("button", { name: /^Curve$/i });
    const velocityTab = screen.getByRole("button", { name: /^Velocity effects$/i });

    expect(standardTab).toBeInTheDocument();
    expect(curveTab).toBeInTheDocument();
    expect(velocityTab).toBeInTheDocument();

    expect(standardTab).not.toBeDisabled();
    expect(curveTab).not.toBeDisabled();
    expect(velocityTab).not.toBeDisabled();

    fireEvent.click(velocityTab);
    expect(screen.getByTestId("velocity-presets-panel")).toBeInTheDocument();
  });

  it("SCN-LOCK-AUD-01: AudioStyleSection unlocks Voice changer tab", () => {
    render(
      <AudioStyleSection
        selectedClip={dummyVideoClip}
        handleUpdate={vi.fn()}
      />,
    );

    const basicTab = screen.getByRole("button", { name: /^Basic$/i });
    const voiceChangerTab = screen.getByRole("button", { name: /^Voice changer$/i });

    expect(basicTab).toBeInTheDocument();
    expect(voiceChangerTab).toBeInTheDocument();

    expect(basicTab).not.toBeDisabled();
    expect(voiceChangerTab).not.toBeDisabled();

    fireEvent.click(voiceChangerTab);
    expect(screen.getByTestId("voice-changer-panel")).toBeInTheDocument();
  });

  it("SCN-LOCK-TXT-01: TextStyleSection unlocks Bubble tab and allows switching", () => {
    render(
      <TextStyleSection
        textClip={dummyTextClip}
        presets={[]}
        newPresetName=""
        setNewPresetName={vi.fn()}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={vi.fn()}
        handleUpdateImmediate={vi.fn()}
        handleUpdateMultipleImmediate={vi.fn()}
        handleApplyPreset={vi.fn()}
        savePreset={vi.fn()}
        deletePreset={vi.fn()}
      />,
    );

    const basicTab = screen.getByRole("button", { name: /^Basic$/i });
    const bubbleTab = screen.getByRole("button", { name: /^Bubble$/i });

    expect(basicTab).toBeInTheDocument();
    expect(bubbleTab).toBeInTheDocument();

    expect(basicTab).not.toBeDisabled();
    expect(bubbleTab).not.toBeDisabled();
    expect(bubbleTab).not.toHaveAttribute("title", "Coming soon");

    fireEvent.click(bubbleTab);
    expect(bubbleTab.className).toContain("bg-accent-primary");
  });

  it("shows editable Text controls for a caption that carries a legacy template id", () => {
    const handleUpdateMultiple = vi.fn();
    render(
      <TextStyleSection
        textClip={{
          ...dummyTextClip,
          textRole: "caption",
          templateId: "fire-orange",
          templateDefinition: { id: "fire-orange", name: "Fire Orange" },
        }}
        presets={[]}
        newPresetName=""
        setNewPresetName={vi.fn()}
        handleUpdate={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
        handleUpdateImmediate={vi.fn()}
        handleUpdateMultipleImmediate={vi.fn()}
        handleApplyPreset={vi.fn()}
        savePreset={vi.fn()}
        deletePreset={vi.fn()}
      />,
    );

    const textEditor = screen.getByRole("textbox", { name: "Plain text content" });
    expect(textEditor).toBeInTheDocument();
    expect(screen.getByLabelText("properties.text.font")).toBeInTheDocument();
    expect(screen.getByLabelText("properties.text.fontSize")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Bubble$/i })).not.toBeInTheDocument();
    expect(screen.queryByText("properties.text.pattern")).not.toBeInTheDocument();
    expect(screen.queryByText("properties.text.case")).not.toBeInTheDocument();
    expect(screen.queryByText("properties.text.color")).not.toBeInTheDocument();
    expect(screen.queryByText("properties.text.alignments")).not.toBeInTheDocument();
    expect(screen.queryByText(/Text finishing/i)).not.toBeInTheDocument();
    expect(screen.queryByText("No editable layers found in this template.")).not.toBeInTheDocument();

    fireEvent.change(textEditor, { target: { value: "Edited caption" } });
    expect(handleUpdateMultiple).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Edited caption",
        captionPreset: expect.objectContaining({ id: expect.any(String) }),
      }),
    );
  });
});

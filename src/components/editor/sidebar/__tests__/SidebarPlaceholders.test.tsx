import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { Sidebar } from "../Sidebar";
import { useUIStore } from "@/store/uiStore";
import { useGlobalSelectionDeselect } from "@/hooks/useGlobalSelectionDeselect";

const SelectionAwareSidebar: React.FC = () => {
  useGlobalSelectionDeselect();
  return <Sidebar initialTab="media" />;
};

// Mock heavier tabs to keep tests focused on placeholder routing
vi.mock("../tabs/MediaTab", () => ({
  MediaTab: () => <div data-testid="real-media-tab">Real Media Tab</div>,
}));

vi.mock("../tabs/AudioTab", () => ({
  AudioTab: () => <div data-testid="real-audio-tab">Real Audio Tab</div>,
}));

vi.mock("../tabs/TextTab", () => ({
  TextTab: () => <div data-testid="real-text-tab">Real Text Tab</div>,
}));

vi.mock("../tabs/CaptionsTab", () => ({
  CaptionsTab: () => <div data-testid="real-captions-tab">Real Captions Tab</div>,
}));

vi.mock("../tabs/SmartOverlaysTab", () => ({
  SmartOverlaysTab: () => <div data-testid="real-smart-overlays-tab">Real Smart Overlays Tab</div>,
}));

vi.mock("../tabs/StickersTab", () => ({
  StickersTab: () => <div data-testid="real-stickers-tab">Real Stickers Tab</div>,
}));

vi.mock("@/features/clips/components/ClipsTab", () => ({
  ClipsTab: () => <div data-testid="real-clips-tab">Real Clips Tab</div>,
}));

describe("Sidebar FeaturePlaceholders Integration", () => {
  it("renders real MediaTab when initial tab is media", () => {
    render(<Sidebar initialTab="media" />);
    expect(screen.getByTestId("real-media-tab")).toBeDefined();
    expect(screen.queryByText("Stickers are on the way")).toBeNull();
  });

  it("renders real StickersTab when Stickers tab is clicked", () => {
    render(<Sidebar initialTab="media" />);
    const stickersTabButton = screen.getByRole("button", { name: /stickers/i });
    fireEvent.click(stickersTabButton);

    expect(screen.getByTestId("real-stickers-tab")).toBeDefined();
    expect(screen.queryByText("Stickers are on the way")).toBeNull();
    expect(screen.queryByTestId("real-media-tab")).toBeNull();
  });

  it("renders effects placeholder when Effects tab is clicked", () => {
    render(<Sidebar initialTab="media" />);
    const effectsTabButton = screen.getByRole("button", { name: /effects/i });
    fireEvent.click(effectsTabButton);

    expect(screen.getByText("Effects are in development")).toBeDefined();
    expect(
      screen.getByText("Apply visual effects to clips and tracks."),
    ).toBeDefined();
  });

  it("renders filters placeholder when Filters tab is clicked", () => {
    render(<Sidebar initialTab="media" />);
    const filtersTabButton = screen.getByRole("button", { name: /filters/i });
    fireEvent.click(filtersTabButton);

    expect(screen.getByText("Filters are in development")).toBeDefined();
    expect(
      screen.getByText("Colour looks you can apply in one click."),
    ).toBeDefined();
  });

  it("renders transitions placeholder when Transitions tab is clicked", () => {
    render(<Sidebar initialTab="media" />);
    const transitionsTabButton = screen.getByRole("button", { name: /transitions/i });
    fireEvent.click(transitionsTabButton);

    expect(screen.getByText("More transitions are coming")).toBeDefined();
    expect(screen.getByText("Smooth cuts between clips.")).toBeDefined();
  });

  it("renders the implemented captions tab when Captions tab is clicked", () => {
    render(<Sidebar initialTab="media" />);
    const captionsTabButton = screen.getByRole("button", { name: /captions/i });
    fireEvent.click(captionsTabButton);

    expect(screen.getByTestId("real-captions-tab")).toBeDefined();
    expect(screen.queryByText("Captions are planned")).toBeNull();
  });

  it("preserves the selected clip while navigating the sidebar", () => {
    useUIStore.setState({
      selectedClipIds: ["video-1"],
      selectedGapId: null,
      selectedTrackId: null,
      selectedTransitionId: null,
    });

    render(<SelectionAwareSidebar />);
    const sidebar = screen
      .getByRole("button", { name: /captions/i })
      .closest('[data-preserve-selection="true"]');

    expect(sidebar).not.toBeNull();
    fireEvent.pointerDown(sidebar!, { button: 0, pointerType: "mouse" });
    fireEvent.click(screen.getByRole("button", { name: /captions/i }));

    expect(useUIStore.getState().selectedClipIds).toEqual(["video-1"]);
  });

  it("keeps functional tabs active (Media, Audio, Text)", () => {
    render(<Sidebar initialTab="media" />);

    // Audio
    const audioTabButton = screen.getByRole("button", { name: /audio/i });
    fireEvent.click(audioTabButton);
    expect(screen.getByTestId("real-audio-tab")).toBeDefined();

    // Text
    const textTabButton = screen.getByRole("button", { name: /text/i });
    fireEvent.click(textTabButton);
    expect(screen.getByTestId("real-text-tab")).toBeDefined();

    // Clips is gated behind VITE_CLYPRA_CLIPS_TAB_ENABLED=1 by default
    expect(screen.queryByRole("button", { name: /clips/i })).toBeNull();
  });

  it("renders Clips tab when VITE_CLYPRA_CLIPS_TAB_ENABLED=1", () => {
    vi.stubEnv("VITE_CLYPRA_CLIPS_TAB_ENABLED", "1");
    try {
      render(<Sidebar initialTab="media" />);
      const clipsTabButton = screen.getByRole("button", { name: /clips/i });
      fireEvent.click(clipsTabButton);
      expect(screen.getByTestId("real-clips-tab")).toBeDefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

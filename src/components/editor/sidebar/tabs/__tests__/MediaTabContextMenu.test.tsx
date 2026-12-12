import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { DndProvider } from "react-dnd";
import { HTML5Backend } from "react-dnd-html5-backend";
import { MediaTab } from "../MediaTab";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import type { MediaAsset } from "@/types";

vi.mock("@/hooks/useMediaImport", () => ({
  useMediaImport: () => ({
    importMedia: vi.fn(),
    isLoading: false,
  }),
}));

vi.mock("@/hooks/useFileDrop", () => ({
  useFileDrop: () => ({
    isDragging: false,
    handleDragEnter: vi.fn(),
    handleDragLeave: vi.fn(),
    handleDragOver: vi.fn(),
    handleDrop: vi.fn(),
  }),
}));

const sampleAsset: MediaAsset = {
  id: "media-1",
  name: "Echoing Zen.mp4",
  type: "video",
  path: "/tmp/echoing-zen.mp4",
  duration: 37,
  width: 1920,
  height: 1080,
  size: 1024,
};

function renderMediaTab() {
  return render(
    <DndProvider backend={HTML5Backend}>
      <MediaTab onAddToTimeline={vi.fn()} />
    </DndProvider>,
  );
}

describe("MediaTab Context Menu", () => {
  beforeEach(() => {
    useTimelineStore.setState({ clips: [] });
    useProjectStore.setState({
      mediaAssets: [sampleAsset],
      removeMediaAsset: vi.fn(),
      updateMediaAsset: vi.fn(),
    });
  });

  it("opens context menu on right-click with Rename, Add to Track, Open File Location, Relink, and Delete", () => {
    renderMediaTab();

    const card = screen.getByText("Echoing Zen.mp4").closest("div");
    expect(card).toBeTruthy();
    fireEvent.contextMenu(card!, { clientX: 120, clientY: 160 });

    const menu = screen.getByRole("menu");
    expect(menu).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Add to Track" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Open File Location" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Relink Media..." })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
  });

  it("renames a media asset from the context menu modal", () => {
    const updateMediaAsset = vi.fn();
    useProjectStore.setState({ updateMediaAsset });

    renderMediaTab();

    const card = screen.getByText("Echoing Zen.mp4").closest("div");
    fireEvent.contextMenu(card!, { clientX: 120, clientY: 160 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    const input = screen.getByDisplayValue("Echoing Zen.mp4");
    fireEvent.change(input, { target: { value: "Renamed Clip.mp4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(updateMediaAsset).toHaveBeenCalledWith("media-1", {
      name: "Renamed Clip.mp4",
    });
  });

  it("deletes a media asset when Delete is clicked", () => {
    const removeMediaAsset = vi.fn();
    useProjectStore.setState({ removeMediaAsset });

    renderMediaTab();

    const card = screen.getByText("Echoing Zen.mp4").closest("div");
    fireEvent.contextMenu(card!, { clientX: 120, clientY: 160 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    expect(removeMediaAsset).toHaveBeenCalledWith("media-1");
  });
});

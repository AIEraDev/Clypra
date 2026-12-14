import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SelectCoverModal } from "../SelectCoverModal";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";

vi.mock("@/features/creator-thumbnails/thumbnailExport", () => ({
  renderTimelineFrameAt: vi.fn(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    canvas.toDataURL = vi.fn(() => "data:image/jpeg;base64,MOCK_FRAME");
    return canvas;
  }),
}));

vi.mock("@/core/runtime/nativeSurfaceLifecycle", () => ({
  hideNativeSurfaceWhenIdle: vi.fn(async () => {}),
}));

describe("SelectCoverModal", () => {
  beforeEach(() => {
    useProjectStore.setState({
      project: {
        id: "proj-1",
        name: "Test Project",
        canvasWidth: 1920,
        canvasHeight: 1080,
        fps: 30,
        duration: 10,
        mediaAssets: [],
        thumbnail: "",
      } as any,
    });
    useTimelineStore.setState({
      tracks: [],
      clips: [
        {
          id: "c1",
          kind: "video",
          trackId: "t1",
          mediaId: "m1",
          startTime: 0,
          duration: 10,
          trimIn: 0,
          trimOut: 10,
        } as any,
      ],
      transitions: [],
    });
  });

  it("renders video frame preview, locks Create new cover, and saves selected frame", async () => {
    const onClose = vi.fn();
    render(<SelectCoverModal isOpen={true} onClose={onClose} />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Select from video/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("button", { name: /Create new cover/i })).toBeDisabled();

    await screen.findByAltText(/Select a cover/i);
    const saveBtn = screen.getByRole("button", { name: /^Save$/i });
    await waitFor(() => expect(saveBtn).not.toBeDisabled());

    fireEvent.click(saveBtn);
    await waitFor(() =>
      expect(useProjectStore.getState().project?.thumbnail).toBe(
        "data:image/jpeg;base64,MOCK_FRAME",
      ),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("switches to Local tab and lets user upload an image cover", async () => {
    const onClose = vi.fn();
    render(<SelectCoverModal isOpen={true} onClose={onClose} />);

    fireEvent.click(screen.getByRole("tab", { name: /^Local$/i }));
    expect(screen.getByRole("button", { name: /Choose image/i })).toBeInTheDocument();

    const fileInput = screen.getByTestId("cover-local-file-input") as HTMLInputElement;
    const mockFile = new File(["img"], "cover.png", { type: "image/png" });
    const origFileReader = globalThis.FileReader;
    class MockFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      readAsDataURL() {
        this.result = "data:image/png;base64,LOCAL_IMG";
        this.onload?.();
      }
    }
    globalThis.FileReader = MockFileReader as any;

    try {
      fireEvent.change(fileInput, { target: { files: [mockFile] } });
      const saveBtn = screen.getByRole("button", { name: /^Save$/i });
      await waitFor(() => expect(saveBtn).not.toBeDisabled());
      fireEvent.click(saveBtn);

      expect(useProjectStore.getState().project?.thumbnail).toBe(
        "data:image/png;base64,LOCAL_IMG",
      );
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.FileReader = origFileReader;
    }
  });
});

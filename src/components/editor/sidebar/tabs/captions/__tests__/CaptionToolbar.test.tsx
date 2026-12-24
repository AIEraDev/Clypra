import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const { mockExecute, mockBegin, mockCommit, mockRollback } = vi.hoisted(() => ({
  mockExecute: vi.fn(),
  mockBegin: vi.fn(),
  mockCommit: vi.fn(),
  mockRollback: vi.fn(),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));

vi.mock("@/store/historyStore", () => ({
  useHistoryStore: {
    getState: () => ({
      execute: mockExecute,
      beginTransaction: mockBegin,
      commitTransaction: mockCommit,
      rollbackTransaction: mockRollback,
    }),
  },
}));

import { CaptionToolbar } from "../CaptionToolbar";
import { useTimelineStore } from "@/store/timelineStore";

describe("CaptionToolbar (B3 Transcript Editing)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useTimelineStore.setState({ clips: [] });
  });

  it("reports no filler words and skips transaction when none exist", () => {
    render(
      <CaptionToolbar
        canImport
        canExport
        errorMsg={null}
        onExportSrt={vi.fn()}
        onFileChange={vi.fn()}
        onAddCue={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "captions.toolbar.removeFillers" }),
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "captions.toolbar.noFillers",
    );
    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it("wraps multi-clip filler removal in one atomic undo transaction with merged cut count", () => {
    useTimelineStore.setState({
      clips: [
        {
          id: "cap-1",
          kind: "text",
          textRole: "caption",
          text: "um hello uh world",
          words: [
            { word: "um", start: 0, end: 0.2 },
            { word: "hello", start: 0.3, end: 0.6 },
            { word: "uh", start: 0.7, end: 0.9 },
            { word: "world", start: 1.0, end: 1.3 },
          ],
        } as any,
        {
          id: "cap-2",
          kind: "text",
          textRole: "caption",
          text: "you know great",
          words: [
            { word: "you", start: 2.0, end: 2.15 },
            { word: "know", start: 2.16, end: 2.3 },
            { word: "great", start: 2.4, end: 2.8 },
          ],
        } as any,
      ],
    });

    render(
      <CaptionToolbar
        canImport
        canExport
        errorMsg={null}
        onExportSrt={vi.fn()}
        onFileChange={vi.fn()}
        onAddCue={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "captions.toolbar.removeFillers" }),
    );

    expect(mockBegin).toHaveBeenCalledTimes(1);
    expect(mockExecute).toHaveBeenCalledTimes(2);
    expect(mockCommit).toHaveBeenCalledTimes(1);
    expect(mockRollback).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(
      'captions.toolbar.removedFillers:{"count":"4","ranges":"3"}',
    );
  });

  it("splits and ripple-deletes linked media clips for filler ranges in the same transaction", () => {
    useTimelineStore.setState({
      tracks: [
        { id: "t-vid", type: "video", name: "Video", order: 0, locked: false, muted: false, hidden: false } as any,
        { id: "t-text", type: "text", name: "Text", order: 1, locked: false, muted: false, hidden: false } as any,
      ],
      clips: [
        {
          id: "vid-1",
          kind: "video",
          trackId: "t-vid",
          startTime: 0,
          duration: 5,
          trimIn: 0,
          trimOut: 5,
        } as any,
        {
          id: "cap-1",
          kind: "text",
          trackId: "t-text",
          textRole: "caption",
          linkedClipId: "vid-1",
          startTime: 0,
          duration: 3,
          text: "hello um world",
          words: [
            { word: "hello", start: 0.5, end: 0.8 },
            { word: "um", start: 1.0, end: 1.4 },
            { word: "world", start: 1.6, end: 2.0 },
          ],
        } as any,
      ],
      gaps: [],
      epoch: 1,
    });

    // Apply commands against the real timeline store so splits/ripples take effect.
    mockExecute.mockImplementation((cmd: any) => {
      const next = cmd.apply(useTimelineStore.getState());
      useTimelineStore.setState(next);
    });

    render(
      <CaptionToolbar
        canImport
        canExport
        errorMsg={null}
        onExportSrt={vi.fn()}
        onFileChange={vi.fn()}
        onAddCue={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "captions.toolbar.removeFillers" }),
    );

    expect(mockBegin).toHaveBeenCalledTimes(1);
    const executedLabels = mockExecute.mock.calls.map(([cmd]) => cmd.label);
    expect(executedLabels).toContain("Split Clip");
    expect(executedLabels).toContain("Ripple Delete Clips");
    expect(mockCommit).toHaveBeenCalledTimes(1);

    // Total remaining video duration should shrink from 5.0s by ~0.4s ("um": 1.0..1.4)
    const remainingVideoDuration = useTimelineStore
      .getState()
      .clips.filter((c) => c.kind === "video")
      .reduce((sum, c) => sum + c.duration, 0);
    expect(remainingVideoDuration).toBeCloseTo(4.6, 1);
  });
});

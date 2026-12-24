import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Clip } from "@/types";

const { mockDetectSubjects, mockCancelDetection, mockExecute, mockInvoke, mockIsTauri } =
  vi.hoisted(() => ({
    mockDetectSubjects: vi.fn(),
    mockCancelDetection: vi.fn(() => Promise.resolve()),
    mockExecute: vi.fn(),
    mockInvoke: vi.fn(),
    mockIsTauri: vi.fn(() => false),
  }));

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tauri-apps/api/core")>();
  return { ...actual, invoke: mockInvoke };
});

vi.mock("@/lib/platform/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform/tauri")>();
  return { ...actual, isTauriRuntime: mockIsTauri };
});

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
      beginTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
    }),
  },
}));

vi.mock("@/features/social-shorts/subjectDetection", () => ({
  detectSubjectsInClipRange: mockDetectSubjects,
  cancelSubjectDetection: mockCancelDetection,
}));

import { VideoCinematicZoomSection } from "../VideoCinematicZoomSection";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";

const makeVideoClip = (): Clip =>
  ({
    id: "vid-1",
    kind: "video",
    trackId: "t-vid",
    mediaId: "asset-1",
    startTime: 0,
    duration: 4,
    width: 1920,
    height: 1080,
  }) as Clip;

describe("VideoCinematicZoomSection (B1 Auto-Reframe)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useProjectStore.setState({
      project: { id: "p-1", frameRate: 30, canvasWidth: 1920, canvasHeight: 1080 } as any,
      mediaAssets: [],
    });
    useTimelineStore.setState({
      tracks: [],
      clips: [makeVideoClip()],
      transitions: [],
      epoch: 1,
    });
  });

  it("feeds detected subject samples through Rust calculate_auto_reframe and commits one undoable command", async () => {
    mockIsTauri.mockReturnValue(true);
    mockDetectSubjects.mockResolvedValue({
      status: "detected",
      samples: [
        { time: 0, centerX: 0.25, centerY: 0.45 },
        { time: 2, centerX: 0.75, centerY: 0.45 },
      ],
    });
    mockInvoke.mockResolvedValue({
      target_aspect: "9:16",
      keyframes: [
        { timestamp: 0, pan_x: 0.5, pan_y: 0, scale: 3.16 },
        { timestamp: 2, pan_x: -0.5, pan_y: 0, scale: 3.16 },
      ],
    });

    render(
      <VideoCinematicZoomSection
        selectedClip={makeVideoClip()}
        handleUpdate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "9:16" }));

    await waitFor(() => {
      expect(mockDetectSubjects).toHaveBeenCalledTimes(1);
      expect(mockInvoke).toHaveBeenCalledWith(
        "calculate_auto_reframe",
        expect.objectContaining({
          duration: 4,
          detections: expect.arrayContaining([
            expect.objectContaining({ timestamp: 0, center_x: 0.25, center_y: 0.45 }),
          ]),
        }),
      );
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      'properties.autoReframe.appliedTracked:{"aspect":"9:16","count":"2"}',
    );
  });

  it("reports honest center fallback when tracking model is missing", async () => {
    mockDetectSubjects.mockResolvedValue({
      status: "no-model",
      samples: [],
    });

    render(
      <VideoCinematicZoomSection
        selectedClip={makeVideoClip()}
        handleUpdate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "1:1" }));

    await waitFor(() => {
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      'properties.autoReframe.fallbackNoModel:{"aspect":"1:1","count":"0"}',
    );
  });
});

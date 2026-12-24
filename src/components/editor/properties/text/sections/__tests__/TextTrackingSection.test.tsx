import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { TextClip } from "@/types";

const { mockInvoke, mockExecute, mockIsTauri, mockRenderNativeFrame, mockBuildNativeFrameRequest } =
  vi.hoisted(() => ({
    mockInvoke: vi.fn(),
    mockExecute: vi.fn(),
    mockIsTauri: vi.fn(() => false),
    mockRenderNativeFrame: vi.fn(),
    mockBuildNativeFrameRequest: vi.fn(),
  }));

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...actual,
    invoke: mockInvoke,
    convertFileSrc: (path: string) => `asset://localhost/${path}`,
  };
});

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));

vi.mock("@/store/historyStore", () => ({
  useHistoryStore: {
    getState: () => ({ execute: mockExecute }),
  },
}));

vi.mock("@/lib/platform/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform/tauri")>();
  return {
    ...actual,
    isTauriRuntime: mockIsTauri,
    renderNativeFrame: mockRenderNativeFrame,
  };
});

vi.mock("@/components/editor/preview/nativeVideoPreview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/editor/preview/nativeVideoPreview")>();
  return {
    ...actual,
    buildNativeFrameRequest: mockBuildNativeFrameRequest,
  };
});

import {
  TextTrackingSection,
  rgbaToChwNormalizedRgb,
  computeTrackingSampleTimes,
} from "../TextTrackingSection";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";

const makeTextClip = (overrides: Partial<TextClip> = {}): TextClip =>
  ({
    id: "text-1",
    kind: "text",
    trackId: "t-text",
    mediaId: "text-media-1",
    startTime: 1,
    duration: 2,
    text: "Hello",
    x: 100,
    y: 100,
    width: 200,
    height: 60,
    ...overrides,
  }) as TextClip;

describe("TextTrackingSection helpers", () => {
  it("converts RGBA8 pixels to planar CHW RGB floats normalized to [0, 1]", () => {
    // 2x1 image: pixel0=(255, 0, 127, 255), pixel1=(0, 255, 0, 128)
    const rgba = new Uint8Array([255, 0, 127, 255, 0, 255, 0, 128]);
    const chw = rgbaToChwNormalizedRgb(rgba, 2, 1);
    expect(chw).toHaveLength(6);
    expect(chw[0]).toBeCloseTo(1, 5); // R0
    expect(chw[1]).toBeCloseTo(0, 5); // R1
    expect(chw[2]).toBeCloseTo(0, 5); // G0
    expect(chw[3]).toBeCloseTo(1, 5); // G1
    expect(chw[4]).toBeCloseTo(127 / 255, 5); // B0
    expect(chw[5]).toBeCloseTo(0, 5); // B1
  });

  it("computes sample times respecting forward, backward, and both directions", () => {
    const fwd = computeTrackingSampleTimes(1, 4, 3, "forward");
    expect(fwd[0]).toBe(2);
    expect(fwd[fwd.length - 1]).toBe(4);

    const bwd = computeTrackingSampleTimes(1, 4, 3, "backward");
    expect(bwd[0]).toBe(0);
    expect(bwd[bwd.length - 1]).toBe(2);

    const both = computeTrackingSampleTimes(1, 4, 3, "both");
    expect(both[0]).toBe(0);
    expect(both[both.length - 1]).toBe(4);
  });
});

describe("TextTrackingSection behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsTauri.mockReturnValue(false);
    useTimelineStore.setState({ clips: [], tracks: [], transitions: [], gaps: [], markers: [], epoch: 1 });
    useProjectStore.setState({
      project: { id: "proj-1", frameRate: 30 } as any,
      mediaAssets: [],
    });
  });

  it("shows localized error and never writes dummy keyframes when no overlapping video exists", async () => {
    render(<TextTrackingSection textClip={makeTextClip()} />);
    fireEvent.click(screen.getByRole("button", { name: /properties\.tracking\.startTracking/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "properties.tracking.noVideo",
    );
    expect(mockExecute).not.toHaveBeenCalled();
  });

  it("calls real Rust run_face_tracking and commits smoothed keyframes on success", async () => {
    mockIsTauri.mockReturnValue(true);
    useProjectStore.setState({
      project: { id: "proj-1", frameRate: 30, canvasWidth: 1920, canvasHeight: 1080 } as any,
      mediaAssets: [
        { id: "asset-1", name: "video.mp4", type: "video", path: "/tmp/video.mp4", duration: 5, width: 1920, height: 1080 } as any,
      ],
    });
    useTimelineStore.setState({
      tracks: [
        { id: "t-vid", type: "video", name: "Video", order: 0, isHidden: false, isMuted: false, isLocked: false } as any,
        { id: "t-text", type: "text", name: "Text", order: 1, isHidden: false, isMuted: false, isLocked: false } as any,
      ],
      clips: [
        {
          id: "video-1",
          kind: "video",
          trackId: "t-vid",
          mediaId: "asset-1",
          mediaAssetId: "asset-1",
          startTime: 0,
          duration: 5,
          trimIn: 0,
          trimOut: 5,
        } as any,
        makeTextClip(),
      ],
    });
    mockBuildNativeFrameRequest.mockReturnValue({
      project: { videoLayers: [{ id: "video-1" }], textLayers: [], rasterLayers: [] },
    });
    mockRenderNativeFrame.mockResolvedValue(new Uint8Array(128 * 128 * 4).buffer);
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "verify_mediapipe_model") return true;
      if (cmd === "run_face_tracking") {
        return [
          {
            timestamp_ms: 0,
            bounding_box: { x: 0.2, y: 0.3, width: 0.2, height: 0.2, confidence: 0.95 },
          },
          {
            timestamp_ms: 1000,
            bounding_box: { x: 0.4, y: 0.3, width: 0.2, height: 0.2, confidence: 0.94 },
          },
        ];
      }
      return undefined;
    });

    render(<TextTrackingSection textClip={makeTextClip()} canvasWidth={1920} canvasHeight={1080} />);
    fireEvent.click(screen.getByRole("button", { name: /properties\.tracking\.startTracking/i }));

    await waitFor(() => {
      const alertText = screen.queryByRole("alert")?.textContent;
      if (alertText) {
        throw new Error(`Unexpected alert: ${alertText}`);
      }
      expect(mockInvoke).toHaveBeenCalledWith(
        "run_face_tracking",
        expect.objectContaining({
          clipId: "text-1",
          modelName: "face-detector-short-range",
        }),
      );
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.getByRole("button", { name: /properties\.tracking\.trackingComplete/i }),
    ).toBeInTheDocument();
  });

  it("uses model-free Rust run_object_tracking when Object mode is selected", async () => {
    mockIsTauri.mockReturnValue(true);
    useProjectStore.setState({
      project: { id: "proj-1", frameRate: 30, canvasWidth: 1920, canvasHeight: 1080 } as any,
      mediaAssets: [
        { id: "asset-1", name: "video.mp4", type: "video", path: "/tmp/video.mp4", duration: 5, width: 1920, height: 1080 } as any,
      ],
    });
    useTimelineStore.setState({
      tracks: [
        { id: "t-vid", type: "video", name: "Video", order: 0, isHidden: false, isMuted: false, isLocked: false } as any,
        { id: "t-text", type: "text", name: "Text", order: 1, isHidden: false, isMuted: false, isLocked: false } as any,
      ],
      clips: [
        {
          id: "video-1",
          kind: "video",
          trackId: "t-vid",
          mediaId: "asset-1",
          mediaAssetId: "asset-1",
          startTime: 0,
          duration: 5,
          trimIn: 0,
          trimOut: 5,
        } as any,
        makeTextClip(),
      ],
    });
    mockBuildNativeFrameRequest.mockReturnValue({
      project: { videoLayers: [{ id: "video-1" }], textLayers: [], rasterLayers: [] },
    });
    mockRenderNativeFrame.mockResolvedValue(new Uint8Array(128 * 128 * 4).buffer);
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "run_object_tracking") {
        return [
          {
            timestamp_ms: 0,
            bounding_box: { x: 0.1, y: 0.2, width: 0.2, height: 0.2, confidence: 1.0 },
          },
          {
            timestamp_ms: 1000,
            bounding_box: { x: 0.25, y: 0.2, width: 0.2, height: 0.2, confidence: 0.96 },
          },
        ];
      }
      return undefined;
    });

    render(<TextTrackingSection textClip={makeTextClip()} canvasWidth={1920} canvasHeight={1080} />);
    fireEvent.click(screen.getByRole("button", { name: "properties.tracking.object" }));
    fireEvent.click(screen.getByRole("button", { name: /properties\.tracking\.startTracking/i }));

    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "run_object_tracking",
        expect.objectContaining({
          clipId: "text-1",
        }),
      );
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "verify_mediapipe_model",
      expect.anything(),
    );
  });
});

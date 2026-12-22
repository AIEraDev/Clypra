import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SourcePreview } from "../SourcePreview";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";

const {
  configureNativePlaybackMock,
  configureNativePlaybackRenderMock,
  submitNativePlaybackDemandMock,
  replaceNativeAudioClipsMock,
  startNativeAudioMock,
  setNativeAudioSpeedMock,
  seekNativeAudioMock,
  getOrCreatePreviewVideoMock,
  configureNativeSurfaceMock,
  hideNativeSurfaceWhenIdleMock,
} = vi.hoisted(() => ({
  configureNativePlaybackMock: vi.fn().mockResolvedValue({}),
  configureNativePlaybackRenderMock: vi.fn().mockResolvedValue(undefined),
  submitNativePlaybackDemandMock: vi.fn().mockResolvedValue(undefined),
  replaceNativeAudioClipsMock: vi.fn().mockResolvedValue([]),
  startNativeAudioMock: vi.fn().mockResolvedValue({}),
  setNativeAudioSpeedMock: vi.fn().mockResolvedValue(undefined),
  seekNativeAudioMock: vi.fn().mockResolvedValue(undefined),
  getOrCreatePreviewVideoMock: vi.fn().mockResolvedValue("/tmp/proxy.mp4"),
  configureNativeSurfaceMock: vi.fn().mockResolvedValue({
    ownerProjectId: "source-monitor:mkv-1",
    revision: 1,
    geometryKey: "0:0:924:500:1",
    probe: { available: true },
  }),
  hideNativeSurfaceWhenIdleMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/platform/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform/tauri")>();
  return {
    ...actual,
    isTauriRuntime: () => true,
    getOrCreatePreviewVideo: getOrCreatePreviewVideoMock,
    configureNativePlayback: configureNativePlaybackMock,
    configureNativePlaybackRender: configureNativePlaybackRenderMock,
    submitNativePlaybackDemand: submitNativePlaybackDemandMock,
    replaceNativeAudioClips: replaceNativeAudioClipsMock,
    startNativeAudio: startNativeAudioMock,
    setNativeAudioSpeed: setNativeAudioSpeedMock,
    seekNativeAudio: seekNativeAudioMock,
    setNativeAudioOutput: vi.fn().mockResolvedValue(undefined),
    nativePlayFromAudio: vi.fn().mockResolvedValue({}),
    nativePauseFromAudio: vi.fn().mockResolvedValue({}),
    pauseNativeAudio: vi.fn().mockResolvedValue({}),
    getNativePreviewSurfaceGeometry: vi.fn().mockResolvedValue({
      xPhysical: 0,
      yPhysical: 0,
      widthPhysical: 924,
      heightPhysical: 500,
      devicePixelRatio: 1,
    }),
    getNativeGpuStatus: vi.fn().mockResolvedValue({
      state: "ready",
      available: true,
      surfaceAvailable: true,
    }),
    listenForGpuReady: vi.fn().mockResolvedValue(() => undefined),
    listenForGpuFailed: vi.fn().mockResolvedValue(() => undefined),
    markGpuAwaited: vi.fn().mockResolvedValue(undefined),
    onNativePreviewWindowMoved: vi.fn().mockResolvedValue(() => undefined),
    convertFileSrc: (value: string) => value,
  };
});

vi.mock("@/core/runtime/nativeSurfaceLifecycle", () => ({
  configureNativeSurface: configureNativeSurfaceMock,
  hideNativeSurfaceWhenIdle: hideNativeSurfaceWhenIdleMock,
  claimNativeSurfaceReadiness: vi.fn(() => ({ projectId: "source-monitor:mkv-1", generation: 1 })),
  releaseNativeSurfaceReadiness: vi.fn(),
  markNativeSurfaceReady: vi.fn(),
  failNativeSurfaceReadiness: vi.fn(),
  releaseNativeSurface: vi.fn().mockResolvedValue(undefined),
  isNativeSurfaceConfigured: vi.fn(() => true),
  isNativeSurfaceRequestSuperseded: vi.fn(() => false),
  onNativeSurfaceCoordinatorReset: vi.fn(() => () => undefined),
}));

vi.mock("@/core/runtime/ProjectSession", () => ({
  getActiveSessionOrNull: () => ({
    sourceContext: {
      setMediaElement: vi.fn(),
      setExternalDelegate: vi.fn(),
      notifyExternalState: vi.fn(),
      subscribe: () => () => undefined,
      setSpeed: vi.fn(),
      seek: vi.fn(),
      play: vi.fn(),
      pause: vi.fn(),
      getTime: () => 0,
      getState: () => "paused",
      playMarkedRegion: vi.fn(),
      setInPoint: vi.fn(),
      setOutPoint: vi.fn(),
      clearMarks: vi.fn(),
    },
    transportAuthority: {
      setActiveContext: vi.fn(),
    },
  }),
}));

describe("SourceNativeVideoPreview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver =
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    useProjectStore.setState({
      project: {
        id: "proj-1",
        name: "Test Project",
        createdAt: 0,
        updatedAt: 0,
        aspectRatio: "16:9",
        canvasWidth: 1920,
        canvasHeight: 1080,
        frameRate: 30,
        duration: 60,
      },
      mediaAssets: [],
      recentProjects: [],
    });
    useUIStore.setState({
      previewMode: "source",
      sourceAsset: {
        id: "mkv-1",
        name: "Nine_to_Six.mkv",
        type: "video",
        path: "/Users/test/Nine_to_Six.mkv",
        duration: 3776.565,
        width: 924,
        height: 500,
        size: 500_000_000,
        posterFrame: "data:image/png;base64,selected-asset-poster",
      },
      sourceInPoint: null,
      sourceOutPoint: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders native surface without HTML <video> or proxy transcode and loads a 60s audio window", async () => {
    const { container } = render(<SourcePreview />);

    expect(screen.getByTestId("source-native-surface")).toBeTruthy();
    expect(
      container.querySelector('img[aria-hidden="true"]'),
    ).toHaveAttribute("src", "data:image/png;base64,selected-asset-poster");
    expect(screen.getByTestId("source-native-surface")).not.toHaveClass("bg-black");
    expect(container.querySelector("video")).toBeNull();
    expect(getOrCreatePreviewVideoMock).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(configureNativePlaybackRenderMock).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(submitNativePlaybackDemandMock).toHaveBeenCalled();
    });
    expect(
      submitNativePlaybackDemandMock.mock.calls[0][0].videoLayers[0].layerId,
    ).toBe("source-layer-mkv-1");

    const renderReq = configureNativePlaybackRenderMock.mock.calls[0][0];
    expect(renderReq.project.videoLayers[0].videoPath).toBe(
      "/Users/test/Nine_to_Six.mkv",
    );

    await waitFor(() => {
      expect(replaceNativeAudioClipsMock).toHaveBeenCalledTimes(1);
    });
    expect(replaceNativeAudioClipsMock.mock.calls[0][0][0]).toMatchObject({
      path: "/Users/test/Nine_to_Six.mkv",
      timelineStartTicks: 0,
      sourceStartTicks: 0,
      durationTicks: 60_000_000,
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle("Playback speed"));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "2x" }));
    });
    expect(setNativeAudioSpeedMock).toHaveBeenCalledWith(2);
  });
});

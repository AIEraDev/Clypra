import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  checkClymatteStatus,
  registerActiveMatte,
  unregisterActiveMatte,
  writeClymatteFrames,
  bakeClymatteClip,
  cancelClymatteBake,
  verifySubjectMatteModel,
  downloadSubjectMatteModel,
  resolveSubjectMatteEngine,
  invalidateSubjectMatteModelVerification,
  readClymatteFrame,
  decodeClymatteFrameResponse,
  resetClymatteFrameCache,
  invalidateClymatteFrames,
} from "../bake/clymatteClient";
import { useClymatteStore } from "../bake/clymatteStore";
import { clipCommands } from "@/core/commands/clipCommands";
import { useTimelineStore } from "@/store/timelineStore";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: any[]) => mockInvoke(...args),
}));

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
}));

describe("clymatteClient and Store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetClymatteFrameCache();
    invalidateSubjectMatteModelVerification();
    useClymatteStore.setState({
      bakingClips: {},
      bakedClips: {},
    });
  });

  it("checks .clymatte status through IPC", async () => {
    mockInvoke.mockResolvedValueOnce({
      exists: true,
      path: "/cache/mattes/clip123.clymatte",
      frameCount: 120,
      width: 512,
      height: 288,
      fpsNum: 30000,
      fpsDen: 1000,
      fileSizeBytes: 1048576,
    });

    const status = await checkClymatteStatus("clip-1", "clip123");
    expect(mockInvoke).toHaveBeenCalledWith("clymatte_check_status", {
      clipId: "clip-1",
      clipHash: "clip123",
    });
    expect(status.exists).toBe(true);
    expect(status.frameCount).toBe(120);
    expect(status.fileSizeBytes).toBe(1048576);
  });

  it("registers active matte prefetcher into preview session", async () => {
    mockInvoke.mockResolvedValueOnce({
      exists: true,
      path: "/cache/mattes/clip123.clymatte",
      frameCount: 60,
      width: 512,
      height: 288,
      fpsNum: 30000,
      fpsDen: 1000,
      fileSizeBytes: 524288,
    });

    const result = await registerActiveMatte("clip-1", undefined, "clip123");
    expect(mockInvoke).toHaveBeenCalledWith("clymatte_register_active_matte", {
      clipId: "clip-1",
      filePath: undefined,
      clipHash: "clip123",
    });
    expect(result.exists).toBe(true);
  });

  it("unregisters active matte prefetcher", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);
    await unregisterActiveMatte("clip-1");
    expect(mockInvoke).toHaveBeenCalledWith("clymatte_unregister_active_matte", {
      clipId: "clip-1",
    });
  });

  it("reads and caches the nearest baked R8 frame, then invalidates it by generation", async () => {
    mockInvoke.mockResolvedValueOnce({
      timestampUs: 33333,
      width: 2,
      height: 2,
      r8Data: [255, 128, 64, 0],
    });

    const first = await readClymatteFrame("clip-1", 30_000, {
      clipHash: "hash-1",
      generation: 4,
    });
    const cached = await readClymatteFrame("clip-1", 30_000, {
      clipHash: "hash-1",
      generation: 4,
    });
    expect(first?.timestampUs).toBe(33333);
    expect(first?.r8Data).toEqual(new Uint8Array([255, 128, 64, 0]));
    expect(cached).toBe(first);
    expect(mockInvoke).toHaveBeenCalledTimes(1);

    mockInvoke.mockResolvedValueOnce({
      timestampUs: 66666,
      width: 2,
      height: 2,
      r8Data: [0, 64, 128, 255],
    });
    const nextGeneration = await readClymatteFrame("clip-1", 60_000, {
      clipHash: "hash-1",
      generation: 5,
    });
    expect(nextGeneration?.timestampUs).toBe(66666);
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });

  it("drops cached frames immediately when a replacement bake starts", async () => {
    mockInvoke.mockResolvedValue({
      timestampUs: 33333,
      width: 1,
      height: 1,
      r8Data: [255],
    });

    await readClymatteFrame("clip-1", 30_000, {
      clipHash: "old-hash",
      generation: 1,
    });
    invalidateClymatteFrames("clip-1");
    await readClymatteFrame("clip-1", 30_000, {
      clipHash: "old-hash",
      generation: 1,
    });

    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });

  it("serializes and streams frames to writeClymatteFrames", async () => {
    mockInvoke.mockResolvedValueOnce({
      exists: true,
      frameCount: 2,
    });

    const uint8Frame = new Uint8Array([255, 128, 0, 64]);
    await writeClymatteFrames({
      clipId: "clip-1",
      clipHash: "clip123",
      width: 2,
      height: 2,
      fpsNum: 30,
      fpsDen: 1,
      frames: [
        { timestampUs: 0, r8Data: uint8Frame },
        { timestampUs: 33333, r8Data: [255, 255, 255, 255] },
      ],
    });

    expect(mockInvoke).toHaveBeenCalledWith("clymatte_write_frames", {
      request: {
        clipId: "clip-1",
        clipHash: "clip123",
        width: 2,
        height: 2,
        fpsNum: 30,
        fpsDen: 1,
        frames: [
          { timestampUs: 0, r8Data: [255, 128, 0, 64] },
          { timestampUs: 33333, r8Data: [255, 255, 255, 255] },
        ],
      },
    });
  });

  it("dispatches bake and cancellation commands", async () => {
    mockInvoke.mockResolvedValueOnce("job-1");
    const bakeRes = await bakeClymatteClip({
      jobId: "job-1",
      clipId: "clip-1",
      videoPath: "/media/source.mp4",
      engine: "mediapipe",
      fps: 30,
    });
    expect(bakeRes).toBe("job-1");
    expect(mockInvoke).toHaveBeenCalledWith("clymatte_bake_clip", {
      request: {
        jobId: "job-1",
        clipId: "clip-1",
        videoPath: "/media/source.mp4",
        engine: "mediapipe",
        fps: 30,
      },
    });

    mockInvoke.mockResolvedValueOnce(true);
    const cancelRes = await cancelClymatteBake("clip-1");
    expect(cancelRes).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("clymatte_cancel_bake", {
      clipId: "clip-1",
    });
  });

  it("tracks reactive bake progress and completion in useClymatteStore", () => {
    const store = useClymatteStore.getState();

    // Start progress
    store.startBake("clip-1", "job-1");
    store.setBakeProgress({
      jobId: "job-1",
      clipId: "clip-1",
      progress: 0.35,
      stage: "segmenting",
      elapsedMs: 0,
    });
    expect(useClymatteStore.getState().bakingClips["clip-1"]).toEqual({
      jobId: "job-1",
      progress: 0.35,
      stage: "segmenting",
      status: "running",
    });
    expect(useClymatteStore.getState().bakedClips["clip-1"]).toBeUndefined();

    // Complete bake
    store.setBakeComplete({
      jobId: "job-1",
      clipId: "clip-1",
      progress: 1,
      stage: "complete",
      elapsedMs: 0,
    });
    expect(useClymatteStore.getState().bakingClips["clip-1"]).toBeUndefined();
    expect(useClymatteStore.getState().bakedClips["clip-1"]).toBe(true);
  });

  it("clears the active bake when a terminal error is received", () => {
    const store = useClymatteStore.getState();
    store.startBake("clip-1", "job-1", "source.mp4");
    expect(useClymatteStore.getState().bakingClips["clip-1"]).toBeDefined();

    store.setBakeError({
      jobId: "job-1",
      clipId: "clip-1",
      progress: 0,
      stage: "error:test",
      elapsedMs: 0,
    });

    expect(useClymatteStore.getState().bakingClips["clip-1"]).toBeUndefined();
    expect(useClymatteStore.getState().bakedClips["clip-1"]).toBeUndefined();
  });

  it("ignores stale completion and progress events from an older job", () => {
    const store = useClymatteStore.getState();
    store.startBake("clip-1", "job-new", "source.mp4", "hash-new");

    expect(
      store.setBakeProgress({
        jobId: "job-old",
        clipId: "clip-1",
        progress: 1,
        elapsedMs: 0,
        stage: "complete",
        clipHash: "hash-old",
      }),
    ).toBe(false);
    expect(useClymatteStore.getState().bakingClips["clip-1"]?.jobId).toBe(
      "job-new",
    );
    expect(
      store.setBakeComplete({
        jobId: "job-new",
        clipId: "clip-1",
        progress: 1,
        elapsedMs: 0,
        stage: "complete",
        clipHash: "hash-old",
      }),
    ).toBe(false);
    expect(useClymatteStore.getState().bakingClips["clip-1"]).toBeUndefined();
    expect(useClymatteStore.getState().bakedClips["clip-1"]).toBeUndefined();
  });

  it("ignores a completion that arrives after the user cancelled the job", () => {
    const store = useClymatteStore.getState();
    store.startBake("clip-1", "job-cancelled", "source.mp4", "hash-1");
    store.cancelBake("clip-1", "job-cancelled");

    expect(
      store.setBakeComplete({
        jobId: "job-cancelled",
        clipId: "clip-1",
        progress: 1,
        elapsedMs: 0,
        stage: "complete",
        clipHash: "hash-1",
      }),
    ).toBe(false);
    expect(useClymatteStore.getState().bakedClips["clip-1"]).toBeUndefined();
  });

  it("keeps clip.bakeSubjectMask removed from clipCommands", () => {
    const cmd = clipCommands.find((c) => c.id === "clip.bakeSubjectMask");
    expect(cmd).toBeUndefined();
  });

  it("checks and downloads the verified MODNet model through IPC", async () => {
    mockInvoke.mockResolvedValueOnce(true).mockResolvedValueOnce(undefined);

    await expect(verifySubjectMatteModel()).resolves.toBe(true);
    await downloadSubjectMatteModel();

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "verify_subject_matte_model", {
      modelName: "modnet-photographic",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "download_subject_matte_model", {
      modelName: "modnet-photographic",
    });
  });

  it("resolves Auto to MODNet only when the verified model is available", async () => {
    mockInvoke.mockResolvedValueOnce(true);
    await expect(resolveSubjectMatteEngine("auto")).resolves.toBe("modnet");

    invalidateSubjectMatteModelVerification();
    mockInvoke.mockResolvedValueOnce(false);
    await expect(resolveSubjectMatteEngine("auto")).resolves.toBe("mediapipe");
  });

  it("decodes binary clymatte_read_frame responses with zero-copy R8 payload", async () => {
    const buf = new ArrayBuffer(12 + 4);
    const view = new DataView(buf);
    view.setUint32(0, 500_000, true);
    view.setUint32(4, 0, true);
    view.setUint16(8, 2, true);
    view.setUint16(10, 2, true);
    new Uint8Array(buf, 12).set([10, 20, 30, 40]);

    mockInvoke.mockResolvedValueOnce(buf);
    const frame = await readClymatteFrame("clip-bin", 500_000, {
      clipHash: "bin-hash",
      generation: null,
    });
    expect(frame).not.toBeNull();
    expect(frame?.timestampUs).toBe(500_000);
    expect(frame?.width).toBe(2);
    expect(frame?.height).toBe(2);
    expect(Array.from(frame?.r8Data ?? [])).toEqual([10, 20, 30, 40]);

    expect(decodeClymatteFrameResponse(new ArrayBuffer(0))).toBeNull();
    expect(() => decodeClymatteFrameResponse(new ArrayBuffer(4))).toThrow(
      /Truncated clymatte binary response/,
    );
  });

  it("skips obsolete matte reads before IPC and before conversion", async () => {
    const skipped = await readClymatteFrame("clip-stale", 100_000, {
      clipHash: "hash-1",
      generation: null,
      isStale: () => true,
    });
    expect(skipped).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();

    let stale = false;
    mockInvoke.mockImplementationOnce(async () => {
      stale = true;
      return { timestampUs: 100_000, width: 1, height: 1, r8Data: [255] };
    });
    const droppedAfterIpc = await readClymatteFrame("clip-stale", 100_000, {
      clipHash: "hash-1",
      generation: null,
      isStale: () => stale,
    });
    expect(droppedAfterIpc).toBeNull();
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("commits completed bake to target text clip at the project level without mounted panels", () => {
    const previousClips = useTimelineStore.getState().clips;
    try {
      useTimelineStore.setState({
        clips: [
          {
            id: "text-target",
            kind: "text",
            trackId: "track-text",
            mediaId: "",
            startTime: 0,
            duration: 4,
            trimIn: 0,
            trimOut: 4,
            x: 0,
            y: 0,
            width: 400,
            height: 100,
            opacity: 1,
            rotation: 0,
            text: "Behind",
            fontFamily: "Inter",
            fontSize: 48,
            color: "#ffffff",
            align: "center",
            valign: "middle",
            lineHeight: 1.2,
            paddingX: 8,
            paddingY: 8,
            behindSubject: true,
            subjectMatteSourceClipId: "video-src",
            subjectMatteArtifact: {
              version: 1,
              clipHash: "hash-abc",
              modelSignature: "modnet",
              startUs: 0,
              endUs: 4_000_000,
              fpsNum: 30,
              fpsDen: 1,
              width: 512,
              height: 288,
              status: "missing",
            },
          } as any,
        ],
      });

      const store = useClymatteStore.getState();
      const artifact = {
        version: 1,
        clipHash: "hash-abc",
        modelSignature: "modnet",
        startUs: 0,
        endUs: 4_000_000,
        fpsNum: 30,
        fpsDen: 1,
        width: 512,
        height: 288,
        status: "missing" as const,
      };
      store.startBake("video-src", "job-proj", "clip.mp4", "hash-abc", {
        targetTextClipId: "text-target",
        artifact,
      });
      store.setBakeComplete({
        jobId: "job-proj",
        clipId: "video-src",
        progress: 1,
        elapsedMs: 1200,
        stage: "complete",
        clipHash: "hash-abc",
      });

      const updated = useTimelineStore
        .getState()
        .clips.find((c) => c.id === "text-target");
      expect(updated?.subjectMatteSourceClipId).toBe("video-src");
      expect(updated?.subjectMatteArtifact?.status).toBe("ready");
      expect(updated?.subjectMatteArtifact?.clipHash).toBe("hash-abc");
    } finally {
      useTimelineStore.setState({ clips: previousClips });
    }
  });
});

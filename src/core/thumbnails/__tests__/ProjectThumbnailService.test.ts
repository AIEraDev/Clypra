import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockIsTauriRuntime } = vi.hoisted(() => ({
  mockIsTauriRuntime: vi.fn(() => false),
}));

vi.mock("@/lib/platform/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform/tauri")>();
  return {
    ...actual,
    isTauriRuntime: mockIsTauriRuntime,
  };
});

import { projectThumbnailService } from "../ProjectThumbnailService";
import type { Clip, Project } from "@/types";

describe("ProjectThumbnailService", () => {
  beforeEach(() => {
    projectThumbnailService.reset();
    vi.clearAllMocks();
    mockIsTauriRuntime.mockReturnValue(false);
    if (typeof window !== "undefined") {
      delete (window as { __clypraFirstFramePainted?: boolean }).__clypraFirstFramePainted;
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    if (typeof window !== "undefined") {
      delete (window as { __clypraFirstFramePainted?: boolean }).__clypraFirstFramePainted;
    }
  });

  describe("resolvePosterTimestamp", () => {
    it("returns 0.0 when clips array is empty", () => {
      expect(projectThumbnailService.resolvePosterTimestamp([])).toBe(0.0);
    });

    it("returns 0.0 when a visual clip starts at 0.0", () => {
      const clips = [
        { id: "c1", kind: "video", startTime: 0.0, duration: 5.0 } as Clip,
      ];
      expect(projectThumbnailService.resolvePosterTimestamp(clips)).toBe(0.0);
    });

    it("returns the earliest visual clip start time when leading gap exists", () => {
      const clips = [
        { id: "c1", kind: "video", startTime: 4.5, duration: 3.0 } as Clip,
        { id: "c2", kind: "image", startTime: 8.0, duration: 2.0 } as Clip,
      ];
      expect(projectThumbnailService.resolvePosterTimestamp(clips)).toBe(4.5);
    });

    it("ignores audio-only clips when finding the earliest visual frame", () => {
      const clips = [
        { id: "a1", kind: "audio", startTime: 1.0, duration: 10.0 } as Clip,
        { id: "v1", kind: "video", startTime: 6.2, duration: 4.0 } as Clip,
      ];
      expect(projectThumbnailService.resolvePosterTimestamp(clips)).toBe(6.2);
    });

    it("returns 0.0 if there are only audio clips", () => {
      const clips = [
        { id: "a1", kind: "audio", startTime: 2.0, duration: 10.0 } as Clip,
      ];
      expect(projectThumbnailService.resolvePosterTimestamp(clips)).toBe(0.0);
    });
  });

  describe("requestThumbnailUpdate revision and throttling", () => {
    const mockProject: Project = {
      id: "project-123",
      name: "Test Project",
      createdAt: 1000,
      updatedAt: 1000,
      aspectRatio: "16:9",
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: 10,
      timelineSchemaVersion: 1,
    };

    it("skips generation when revision key (projectId:epoch) matches", () => {
      const generateSpy = vi.spyOn(projectThumbnailService, "generateThumbnail").mockResolvedValue("data:image/jpeg;base64,mock");

      // First request at epoch 1
      projectThumbnailService.requestThumbnailUpdate(mockProject, { tracks: [], clips: [], epoch: 1 });
      expect(generateSpy).toHaveBeenCalledTimes(1);

      // Second request with same epoch 1 -> skipped
      projectThumbnailService.requestThumbnailUpdate(mockProject, { tracks: [], clips: [], epoch: 1 });
      expect(generateSpy).toHaveBeenCalledTimes(1);

      // Third request with epoch 2 (force=true to bypass autoSave throttle if needed)
      projectThumbnailService.requestThumbnailUpdate(mockProject, { tracks: [], clips: [], epoch: 2 }, { force: true });
      expect(generateSpy).toHaveBeenCalledTimes(2);
    });

    it("throttles rapid auto-save thumbnail requests within the 10s window", () => {
      const generateSpy = vi.spyOn(projectThumbnailService, "generateThumbnail").mockResolvedValue("data:image/jpeg;base64,mock");

      // First auto-save request
      projectThumbnailService.requestThumbnailUpdate(mockProject, { tracks: [], clips: [], epoch: 1 }, { isAutoSave: true });
      expect(generateSpy).toHaveBeenCalledTimes(1);

      // Rapid subsequent auto-save request with changed epoch -> throttled
      projectThumbnailService.requestThumbnailUpdate(mockProject, { tracks: [], clips: [], epoch: 2 }, { isAutoSave: true });
      expect(generateSpy).toHaveBeenCalledTimes(1);

      // Explicit non-autosave / forced request -> bypasses throttle
      projectThumbnailService.requestThumbnailUpdate(mockProject, { tracks: [], clips: [], epoch: 3 }, { force: true });
      expect(generateSpy).toHaveBeenCalledTimes(2);
    });
  });

  it("invalidates an in-flight thumbnail result without forcing an unchanged rerender", async () => {
    const mockProject = { id: "project-1", thumbnail: "old" } as any;
    const generateSpy = vi
      .spyOn(projectThumbnailService, "generateThumbnail")
      .mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve("new"), 0)),
      );

    projectThumbnailService.requestThumbnailUpdate(
      mockProject,
      { tracks: [], clips: [], epoch: 1 },
      { force: true },
    );
    projectThumbnailService.invalidateView();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(mockProject.thumbnail).toBe("old");
  });

  it("defers non-forced native thumbnails until first preview frame paints", async () => {
    vi.useFakeTimers();
    mockIsTauriRuntime.mockReturnValue(true);
    (window as { __clypraFirstFramePainted?: boolean }).__clypraFirstFramePainted = false;

    const mockProject = {
      id: "project-native-defer",
      name: "Native Defer Test",
      createdAt: 1000,
      updatedAt: 1000,
      aspectRatio: "16:9",
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: 10,
      timelineSchemaVersion: 1,
    } as Project;
    const generateSpy = vi
      .spyOn(projectThumbnailService, "generateThumbnail")
      .mockResolvedValue("data:image/jpeg;base64,deferred");

    projectThumbnailService.requestThumbnailUpdate(mockProject, {
      tracks: [],
      clips: [],
      epoch: 1,
    });

    await vi.advanceTimersByTimeAsync(150);
    expect(generateSpy).not.toHaveBeenCalled();

    (window as { __clypraFirstFramePainted?: boolean }).__clypraFirstFramePainted = true;
    await vi.advanceTimersByTimeAsync(150);
    expect(generateSpy).toHaveBeenCalledTimes(1);
  });

  it("cancels a deferred native thumbnail if invalidated before first paint", async () => {
    vi.useFakeTimers();
    mockIsTauriRuntime.mockReturnValue(true);
    (window as { __clypraFirstFramePainted?: boolean }).__clypraFirstFramePainted = false;

    const mockProject = {
      id: "project-native-cancel",
      name: "Native Cancel Test",
      createdAt: 1000,
      updatedAt: 1000,
      aspectRatio: "16:9",
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: 10,
      timelineSchemaVersion: 1,
    } as Project;
    const generateSpy = vi
      .spyOn(projectThumbnailService, "generateThumbnail")
      .mockResolvedValue("data:image/jpeg;base64,cancelled");

    projectThumbnailService.requestThumbnailUpdate(mockProject, {
      tracks: [],
      clips: [],
      epoch: 1,
    });
    projectThumbnailService.invalidateView();

    await vi.advanceTimersByTimeAsync(500);
    expect(generateSpy).not.toHaveBeenCalled();
  });
});

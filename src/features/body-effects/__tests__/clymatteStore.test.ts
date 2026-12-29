import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PersistedSubjectMatteArtifact, TextClip } from "@/types";
import { useTimelineStore } from "@/store/timelineStore";
import {
  reconcileSubjectMatteOnSplit,
  useClymatteStore,
} from "../bake/clymatteStore";

const artifact: PersistedSubjectMatteArtifact = {
  version: 1,
  clipHash: "clip-hash",
  modelSignature: "model-signature",
  startUs: 0,
  endUs: 1_000_000,
  fpsNum: 30,
  fpsDen: 1,
  width: 512,
  height: 288,
  status: "missing",
};

function makeTextClip(overrides: Partial<TextClip> = {}): TextClip {
  return {
    id: "text-1",
    kind: "text",
    trackId: "text-track",
    mediaId: "text-media",
    startTime: 0,
    duration: 1,
    trimIn: 0,
    trimOut: 1,
    x: 0,
    y: 0,
    width: 512,
    height: 128,
    opacity: 1,
    rotation: 0,
    text: "Subject",
    fontFamily: "Inter",
    fontSize: 64,
    color: "#ffffff",
    align: "center",
    valign: "middle",
    lineHeight: 1,
    paddingX: 0,
    paddingY: 0,
    behindSubject: true,
    subjectMatteSourceClipId: "video-1",
    subjectMatteArtifact: artifact,
    ...overrides,
  };
}

function complete(jobId: string, coverage?: { noPersonFound: boolean }) {
  return useClymatteStore.getState().setBakeComplete({
    jobId,
    clipId: "video-1",
    clipHash: artifact.clipHash,
    artifactPath: "/tmp/video-1.clymatte",
    progress: 1,
    elapsedMs: 10,
    stage: "complete",
    ...(coverage
      ? {
          coverage: {
            frameCount: 30,
            nonEmptyFrameCount: coverage.noPersonFound ? 0 : 30,
            emptyFrameCount: coverage.noPersonFound ? 30 : 0,
            minForegroundRatio: coverage.noPersonFound ? 0 : 0.1,
            maxForegroundRatio: coverage.noPersonFound ? 0 : 0.2,
            meanForegroundRatio: coverage.noPersonFound ? 0 : 0.15,
            noPersonFound: coverage.noPersonFound,
          },
        }
      : {}),
  });
}

describe("subject matte bake application contract", () => {
  beforeEach(() => {
    useTimelineStore.setState({ clips: [], tracks: [] });
    useClymatteStore.setState({ bakingClips: {}, bakedClips: {} });
  });

  it("applies a successful bake only to the still-enabled matching text target", () => {
    useTimelineStore.setState({ clips: [makeTextClip()] });
    useClymatteStore.getState().startBake("video-1", "job-1", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });

    expect(complete("job-1")).toBe(true);
    expect(useTimelineStore.getState().clips[0].subjectMatteArtifact?.status).toBe("ready");
  });

  it("records no-person instead of claiming a usable matte", () => {
    useTimelineStore.setState({ clips: [makeTextClip()] });
    useClymatteStore.getState().startBake("video-1", "job-1", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });

    expect(complete("job-1", { noPersonFound: true })).toBe(true);
    const result = useTimelineStore.getState().clips[0].subjectMatteArtifact;
    expect(result?.status).toBe("no-person");
    expect(result?.coverage?.noPersonFound).toBe(true);
  });

  it("turns a missing-model event into a failed artifact and keeps text in front", () => {
    useTimelineStore.setState({ clips: [makeTextClip()] });
    useClymatteStore.getState().startBake("video-1", "job-1", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });

    expect(
      useClymatteStore.getState().setBakeError({
        jobId: "job-1",
        clipId: "video-1",
        progress: 0,
        elapsedMs: 10,
        stage: "error:model",
      }),
    ).toBe(true);
    expect(useTimelineStore.getState().clips[0].subjectMatteArtifact?.status).toBe("failed");
  });

  it("turns a decoder failure into a failed artifact without applying a partial bake", () => {
    useTimelineStore.setState({ clips: [makeTextClip()] });
    useClymatteStore.getState().startBake("video-1", "job-1", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });

    expect(
      useClymatteStore.getState().setBakeError({
        jobId: "job-1",
        clipId: "video-1",
        progress: 0.4,
        elapsedMs: 20,
        stage: "error:decoder",
      }),
    ).toBe(true);
    expect(useTimelineStore.getState().clips[0].subjectMatteArtifact?.status).toBe("failed");
  });

  it("rejects an old completion after a rebuild replaces its job", () => {
    useTimelineStore.setState({ clips: [makeTextClip()] });
    useClymatteStore.getState().startBake("video-1", "job-old", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });
    useClymatteStore.getState().startBake("video-1", "job-new", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });

    expect(complete("job-old")).toBe(false);
    expect(useTimelineStore.getState().clips[0].subjectMatteArtifact?.status).toBe("missing");
    expect(complete("job-new")).toBe(true);
    expect(useTimelineStore.getState().clips[0].subjectMatteArtifact?.status).toBe("ready");
  });

  it("does not apply a completion after the user disables behind-subject", () => {
    useTimelineStore.setState({ clips: [makeTextClip()] });
    useClymatteStore.getState().startBake("video-1", "job-1", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });
    useTimelineStore.getState().updateClip("text-1", { behindSubject: false });

    expect(complete("job-1")).toBe(true);
    expect(useTimelineStore.getState().clips[0].subjectMatteArtifact?.status).toBe("missing");
  });

  it("cancels orphaned bake and clears dangling source ref when baking video clip is split", () => {
    const cancelSpy = vi.fn().mockResolvedValue(true);
    useTimelineStore.setState({ clips: [makeTextClip({ id: "text-1", subjectMatteSourceClipId: "video-1" })] });
    useClymatteStore.getState().startBake("video-1", "job-split-v", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });

    const outcome = reconcileSubjectMatteOnSplit("video-1", "video-left", "video-right", cancelSpy);
    expect(outcome.cancelledSourceClipIds).toEqual(["video-1"]);
    expect(outcome.clearedTextClipIds).toEqual(["text-1"]);
    expect(cancelSpy).toHaveBeenCalledWith("video-1");
    expect(useClymatteStore.getState().bakingClips["video-1"]).toBeUndefined();
    expect(useTimelineStore.getState().clips[0].subjectMatteSourceClipId).toBeUndefined();
    expect(useTimelineStore.getState().clips[0].subjectMatteArtifact?.status).toBe("missing");
    // A late completion event for the cancelled job must be rejected.
    expect(complete("job-split-v")).toBe(false);
  });

  it("cancels active bake when its target text clip is split", () => {
    const cancelSpy = vi.fn().mockResolvedValue(true);
    useTimelineStore.setState({
      clips: [
        makeTextClip({ id: "text-left", subjectMatteArtifact: { ...artifact, status: "missing" } }),
        makeTextClip({ id: "text-right", subjectMatteArtifact: { ...artifact, status: "missing" } }),
      ],
    });
    useClymatteStore.getState().startBake("video-1", "job-split-t", "video", artifact.clipHash, {
      targetTextClipId: "text-1",
      artifact,
    });

    const outcome = reconcileSubjectMatteOnSplit("text-1", "text-left", "text-right", cancelSpy);
    expect(outcome.cancelledSourceClipIds).toEqual(["video-1"]);
    expect(cancelSpy).toHaveBeenCalledWith("video-1");
    expect(useClymatteStore.getState().bakingClips["video-1"]).toBeUndefined();
    expect(complete("job-split-t")).toBe(false);
  });

  it("clears dangling text-behind source ref even when no bake is active, without touching unrelated bakes", () => {
    const cancelSpy = vi.fn().mockResolvedValue(true);
    useTimelineStore.setState({
      clips: [makeTextClip({ id: "text-1", subjectMatteSourceClipId: "video-old" })],
    });
    useClymatteStore.getState().startBake("video-other", "job-other", "other", artifact.clipHash, {
      artifact,
    });

    const outcome = reconcileSubjectMatteOnSplit("video-old", "video-l", "video-r", cancelSpy);
    expect(outcome.cancelledSourceClipIds).toEqual([]);
    expect(outcome.clearedTextClipIds).toEqual(["text-1"]);
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(useClymatteStore.getState().bakingClips["video-other"]?.jobId).toBe("job-other");
    expect(useTimelineStore.getState().clips[0].subjectMatteSourceClipId).toBeUndefined();
  });

  it("commits ready and failed matte status onto target body-effect clips without an open inspector", () => {
    const fxClip = {
      id: "fx-body-1",
      kind: "body-effect",
      trackId: "track-fx",
      mediaId: "bfx-body-glow",
      name: "Body Glow (v2)",
      startTime: 0,
      duration: 5,
      trimIn: 0,
      trimOut: 5,
      renderer: "body_glow",
      intensity: 0.8,
      params: {
        matteSourceClipId: "video-1",
        matteArtifact: { ...artifact, status: "missing" },
      },
    } as any;

    useTimelineStore.setState({ clips: [fxClip] });
    useClymatteStore.getState().startBake("video-1", "job-fx-ready", "video", artifact.clipHash, {
      targetEffectClipId: "fx-body-1",
      artifact,
    });
    expect(complete("job-fx-ready")).toBe(true);
    expect((useTimelineStore.getState().clips[0] as any).params.matteArtifact.status).toBe("ready");

    useClymatteStore.getState().startBake("video-1", "job-fx-fail", "video", artifact.clipHash, {
      targetEffectClipId: "fx-body-1",
      artifact,
    });
    expect(
      useClymatteStore.getState().setBakeError({
        jobId: "job-fx-fail",
        clipId: "video-1",
        progress: 0,
        elapsedMs: 10,
        stage: "error:invoke",
      }),
    ).toBe(true);
    expect((useTimelineStore.getState().clips[0] as any).params.matteArtifact.status).toBe("failed");
  });

  it("cancels an active auto-bake when its target body-effect clip is split", () => {
    const cancelSpy = vi.fn().mockResolvedValue(true);
    useTimelineStore.setState({ clips: [] });
    useClymatteStore.getState().startBake("video-1", "job-split-fx", "video", artifact.clipHash, {
      targetEffectClipId: "fx-body-1",
      artifact,
    });
    const outcome = reconcileSubjectMatteOnSplit("fx-body-1", "fx-l", "fx-r", cancelSpy);
    expect(outcome.cancelledSourceClipIds).toEqual(["video-1"]);
    expect(cancelSpy).toHaveBeenCalledWith("video-1");
    expect(useClymatteStore.getState().bakingClips["video-1"]).toBeUndefined();
  });
});

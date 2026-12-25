import { beforeEach, describe, expect, it } from "vitest";
import type { PersistedSubjectMatteArtifact, TextClip } from "@/types";
import { useTimelineStore } from "@/store/timelineStore";
import { useClymatteStore } from "../bake/clymatteStore";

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
});

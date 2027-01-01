import { describe, expect, it, vi } from "vitest";
import type { Clip, MediaAsset, Project, Track } from "@/types";
import {
  evaluateTimelineScene,
} from "@/core/evaluation/evaluator";
import {
  buildNativeFrameRequest,
  getNativeFrameRequestKey,
  getNativePreviewBlockers,
} from "../nativeVideoPreview";
import { buildNativePlaybackSnapshotKey } from "@/core/playback/nativePlaybackSnapshot";
import { createNativePlaybackFrameDemand } from "@/lib/platform/nativeCore";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://localhost/${path}`,
}));

const project: Project = {
  id: "effect-pack-native-contract",
  name: "Effect Pack Native Contract",
  createdAt: 1,
  updatedAt: 1,
  aspectRatio: "16:9",
  canvasWidth: 640,
  canvasHeight: 360,
  frameRate: 30,
  duration: 5,
};

const tracks: Track[] = [
  {
    id: "video-track",
    type: "video",
    name: "Video",
    locked: false,
    muted: false,
    visible: true,
    height: 64,
  },
  {
    id: "effect-track",
    type: "video-effect",
    name: "Pixel Dissolve",
    locked: false,
    muted: false,
    visible: true,
    height: 64,
  },
  {
    id: "text-track",
    type: "text",
    name: "Text",
    locked: false,
    muted: false,
    visible: true,
    height: 64,
  },
];

const assets: MediaAsset[] = [
  {
    id: "video-asset",
    name: "video.mp4",
    type: "video",
    path: "/tmp/effect-pack-video.mp4",
    duration: 5,
    width: 640,
    height: 360,
    size: 1,
  },
];

function makeProjectClips(): Clip[] {
  return [
    {
      id: "video-clip",
      trackId: "video-track",
      kind: "video",
      mediaId: "video-asset",
      name: "Video",
      startTime: 0,
      duration: 5,
      trimIn: 0,
      trimOut: 5,
      x: 0,
      y: 0,
      width: 640,
      height: 360,
      opacity: 1,
      rotation: 0,
    },
    {
      id: "pixel-dissolve-clip",
      trackId: "effect-track",
      kind: "video-effect",
      mediaId: "pixel-dissolve",
      name: "Pixel Dissolve",
      renderer: "pixel-dissolve",
      intensity: 1,
      params: { intensity: 1, speed: 0.5, blockSize: 24 },
      startTime: 0.5,
      duration: 2,
      trimIn: 0,
      trimOut: 2,
      x: 0,
      y: 0,
      width: 640,
      height: 360,
      opacity: 1,
      rotation: 0,
    } as Clip,
    {
      id: "text-clip",
      trackId: "text-track",
      kind: "text",
      mediaId: "",
      name: "Text",
      text: "Native effect pack test",
      fontFamily: "Inter",
      fontSize: 32,
      color: "#ffffff",
      startTime: 0,
      duration: 5,
      trimIn: 0,
      trimOut: 5,
      x: 80,
      y: 120,
      width: 480,
      height: 80,
      opacity: 1,
      rotation: 0,
    } as Clip,
  ];
}

function evaluateNativeProject(time: number) {
  return evaluateTimelineScene(
    time,
    makeProjectClips(),
    tracks,
    assets,
    project, [],
  );
}

describe("native effect-pack contract", () => {
  it("accepts an overlapping pixel-dissolve media effect in the real native request path", () => {
    const scene = evaluateNativeProject(1);
    const blockers = getNativePreviewBlockers(scene);
    const contractMessage = blockers.find((blocker) =>
      blocker.includes(
        "uses a source, transform, blend mode, or effect outside the native contract",
      ),
    );

    expect(
      contractMessage,
      `native contract blocker: ${contractMessage ?? blockers.join(" | ")}`,
    ).toBeUndefined();

    const request = buildNativeFrameRequest(
      scene,
      "effect-pack-native-contract:1",
      30,
      30,
      640,
      360,
      [],
      { mode: "seek", isScrubbing: false },
    );

    expect(request).not.toBeNull();
    expect(request?.project.videoLayers).toHaveLength(1);
    expect(request?.project.textLayers).toHaveLength(1);
    expect(request?.project.effectPacks).toHaveLength(1);
  });

  it("includes pack identity in final-frame and playback demand cache identities", () => {
    const scene = evaluateNativeProject(1);
    const first = buildNativeFrameRequest(
      scene,
      "effect-pack-native-contract:1",
      30,
      30,
      640,
      360,
      [],
      { mode: "playback" },
    );
    expect(first).not.toBeNull();
    const edited = {
      ...first!,
      project: {
        ...first!.project,
        effectPacks: first!.project.effectPacks?.map((pack) => ({
          ...pack,
          time: pack.time + 0.25,
          params: pack.params.map((value, index) =>
            index === 0 ? value * 0.5 : value,
          ),
        })),
      },
    };

    expect(getNativeFrameRequestKey(edited)).not.toBe(
      getNativeFrameRequestKey(first!),
    );
    expect(buildNativePlaybackSnapshotKey(edited)).not.toBe(
      buildNativePlaybackSnapshotKey(first!),
    );
    expect(createNativePlaybackFrameDemand(edited).effectPacks).toEqual(
      edited.project.effectPacks,
    );
  });

  it("keeps the intentional filmstrip/thumbnail source-frame path pack-free", () => {
    const request = buildNativeFrameRequest(
      evaluateNativeProject(1),
      "effect-pack-native-contract:thumbnail",
      30,
      30,
      640,
      360,
      [],
      { mode: "frameStep", applyEffectPacks: false },
    );

    expect(request?.project.effectPacks).toBeUndefined();
  });

  it.each([
    "seek",
    "frameStep",
    "scrub",
    "playback",
    "playback-lookahead",
  ] as const)("carries pack state for the %s request path and clears it outside the range", (mode) => {
    const inside = buildNativeFrameRequest(
      evaluateNativeProject(1),
      `effect-pack-native-contract:${mode}:inside`,
      30,
      30,
      640,
      360,
      [],
      { mode },
    );
    const outside = buildNativeFrameRequest(
      evaluateNativeProject(3),
      `effect-pack-native-contract:${mode}:outside`,
      90,
      30,
      640,
      360,
      [],
      { mode },
    );

    expect(inside?.project.effectPacks).toHaveLength(1);
    expect(outside?.project.effectPacks).toBeUndefined();
    expect(createNativePlaybackFrameDemand(inside!).effectPacks).toHaveLength(1);
    expect(createNativePlaybackFrameDemand(outside!).effectPacks).toEqual([]);
  });
});

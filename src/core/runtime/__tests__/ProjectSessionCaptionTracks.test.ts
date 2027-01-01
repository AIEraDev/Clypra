import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, Track, TextClip } from "@/types";
import type { CaptionTrack } from "@/types/captions";
import type { NativeRasterBridge, TextRenderTracePhase } from "@/core/render/nativeRasterBridge";
import type { EvaluatedScene } from "@/core/evaluation/types";
import { createTextClip } from "@/lib/text/textClip";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { ProjectSession } from "../ProjectSession";

vi.mock("@/core/fonts/nativeFontRegistry", () => ({
  ensureNativeFontsRegistered: vi.fn(async () => undefined),
}));

describe("ProjectSession caption evaluation", () => {
  afterEach(() => {
    delete (window as Window & { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__;
  });

  it("passes canonical caption tracks to the session prewarm evaluator", async () => {
    const oldProjectState = useProjectStore.getState();
    const oldTimelineState = useTimelineStore.getState();
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {} });
    const project: Project = {
      id: "session-caption-project", name: "Session caption test", createdAt: 1, updatedAt: 1,
      aspectRatio: "9:16", canvasWidth: 1080, canvasHeight: 1920, frameRate: 30, duration: 2,
    };
    const lane: Track = { id: "caption-lane", type: "text", name: "Captions", visible: true,
      locked: false, muted: false, height: 40 };
    const clip: TextClip = {
      ...createTextClip({ trackId: lane.id, startTime: 0, duration: 1,
        text: "stale projection", canvasWidth: 1080, canvasHeight: 1920, textRole: "caption", position: "bottom" }),
      id: "caption-projection", captionCueId: "canonical-cue",
    };
    const captions: CaptionTrack[] = [{
      id: "canonical-track", timelineTrackId: lane.id, name: "Captions", captionModelVersion: 2,
      visible: true, locked: false,
      defaultStyle: { text: "", fontFamily: "Outfit", fontSize: 40, color: "#ffffff", align: "center",
        verticalAlign: "middle", fontWeight: 700, fontStyle: "normal", lineHeight: 1.2, letterSpacing: 0 },
      cues: [{ id: "canonical-cue", startTicks: 0, endTicks: 1_000_000, text: "canonical track text", styleVersion: 1 }],
    }];
    useProjectStore.setState({ project, mediaAssets: [] });
    useTimelineStore.setState({ clips: [clip], tracks: [lane], captionTracks: captions, transitions: [] });
    const prewarmTextAssets = vi.fn(async (_scene: EvaluatedScene, _phase?: TextRenderTracePhase) => undefined);
    const bridge = {
      prewarmTextAssets,
      prewarmImageAssets: vi.fn(async () => undefined),
      rasterize: vi.fn(async () => undefined),
    } as unknown as NativeRasterBridge;
    const session = new ProjectSession(project.id);
    Reflect.set(session, "_state", "active");
    Reflect.set(session, "_nativeRasterBridge", bridge);

    try {
      await session.prewarmClip(clip);
      expect(prewarmTextAssets).toHaveBeenCalledTimes(1);
      const scene = prewarmTextAssets.mock.calls[0][0];
      const textLayer = scene.visualLayers.find((layer) => layer.layerType === "text");
      expect(textLayer?.text).toBe("canonical track text");
    } finally {
      useProjectStore.setState(oldProjectState, true);
      useTimelineStore.setState(oldTimelineState, true);
    }
  });
});

import { describe, expect, it } from "vitest";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";
import {
  CAPTION_REVEAL_PRESETS,
  type KineticCaptionStyle,
} from "@/features/subtitles/kineticCaptions";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { createKineticBeatTextLayer } from "../kineticCaptionBeatLayer";
import {
  clearRetainedKineticCache,
  resolveKineticBeatLayersAt,
  type RetainedKineticBeatEntry,
} from "../kineticBeatLayers";

const BUILD_STYLE = CAPTION_REVEAL_PRESETS.find((style) => (style as KineticCaptionStyle).revealModel === "build")!;
const FPS = 30;
const WORDS = ["Make", "every", "frame", "count"];
const STARTS = [66_667, 300_000, 533_333, 733_333];

function solveBuild() {
  const cueId = "cue";
  const track: CaptionTrack = {
    id: "track", timelineTrackId: "lane", captionModelVersion: 2, name: "Captions",
    visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: [{ id: cueId, text: WORDS.join(" "), startTicks: 0, endTicks: 2_200_000,
      styleVersion: 1, timingSource: "typed" }],
  };
  const speech = WORDS.map((word, i) => ({
    id: `w${i}`, text: word, startTicks: STARTS[i], endTicks: STARTS[i] + 150_000, cueIds: [cueId],
  }));
  return createKineticCaptionRun(track, [cueId], BUILD_STYLE, 1920, 1080, FPS, undefined, speech)
    .group.resolvedChoreography;
}

async function rasterize(_beat: unknown, spec: { cacheKey: string; padPx: number }) {
  return { assetId: spec.cacheKey, widthPx: 560, heightPx: 116, padPx: spec.padPx };
}

describe("Word Build retained beat layers", () => {
  it("suppresses stroke on hidden runs and keeps every variant at the same raster metrics", () => {
    const plan = solveBuild();
    const layers = plan.beats.map((beat) => createKineticBeatTextLayer(
      { layerType: "text", layerId: "layer", textRole: "caption" } as EvaluatedTextLayer,
      beat, 1920, 1080, 0,
    ));
    expect(new Set(layers.map((layer) => `${layer.width}x${layer.height}@${layer.fontSize}`)).size).toBe(1);
    expect(layers.every((layer) => layer.preserveRasterBounds === true)).toBe(true);
    for (const layer of layers) {
      expect(layer.textRuns!.every((run) => run.style.fontWeight === undefined
        && run.style.fontSizeScale === undefined)).toBe(true);
      for (const run of layer.textRuns!) {
        if (run.style.color === "rgba(0,0,0,0)") {
          expect(run.style.suppressStroke).toBe(true);
        } else {
          expect(run.style.suppressStroke).toBeUndefined();
        }
      }
    }
  });

  it("returns only the active handoff beats at an entrance frame with shared raster bounds", async () => {
    const plan = solveBuild();
    const cache = new Map<string, RetainedKineticBeatEntry>();
    const result = await resolveKineticBeatLayersAt({
      plan, tTicks: 466_667, fps: FPS, outputWidthPx: 1920, outputHeightPx: 1080,
      hasBakedMatte: false, cache, rasterizeBeat: rasterize,
    });
    expect(result.snapshots.map((snapshot) => snapshot.beatId).sort())
      .toEqual(["reveal:cue:0:base", "reveal:cue:1:in"]);
    expect(new Set(result.snapshots.map((snapshot) => `${snapshot.widthPx}x${snapshot.heightPx}`)).size).toBe(1);
    expect(result.snapshots.every((snapshot) => snapshot.rasterKey.startsWith("rw_"))).toBe(true);
    const held = await resolveKineticBeatLayersAt({
      plan, tTicks: 1_400_000, fps: FPS, outputWidthPx: 1920, outputHeightPx: 1080,
      hasBakedMatte: false, cache, rasterizeBeat: rasterize,
    });
    expect(held.snapshots.map((snapshot) => snapshot.beatId)).toEqual(["reveal:cue:3:base"]);
    expect(held.snapshots[0].opacity).toBe(1);
    clearRetainedKineticCache(cache);
  });

  it("bounds retained rw_ rasters with its own eviction bucket", async () => {
    const base = solveBuild();
    const beat = base.beats[0];
    const plan = { ...base, beats: Array.from({ length: 20 }, (_, i) => ({
      ...beat, beatId: `reveal:cue:${i}:base`, rasterKey: `rw_${i}`,
      startTicks: i * 100_000, endTicks: (i + 1) * 100_000,
    })) };
    const cache = new Map<string, RetainedKineticBeatEntry>();
    cache.set("legacy", { cacheKey: "legacy", rasterKey: "legacy", assetId: "legacy",
      rasterScale: 1, widthPx: 10, heightPx: 10, padPx: 0 });
    const evicted: string[] = [];
    for (let i = 0; i < 20; i++) {
      await resolveKineticBeatLayersAt({ plan, tTicks: i * 100_000, fps: 10, outputWidthPx: 1920,
        outputHeightPx: 1080, hasBakedMatte: false, cache,
        onEvict: (entry) => evicted.push(entry.rasterKey), rasterizeBeat: rasterize });
    }
    expect(evicted).toEqual(["rw_0", "rw_1", "rw_2", "rw_3"]);
    expect(cache.size).toBe(17);
    expect(cache.has("legacy")).toBe(true);
    clearRetainedKineticCache(cache);
  });
});

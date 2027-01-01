import { describe, expect, it } from "vitest";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";
import { evaluateKineticCaptionPlanAt } from "@/core/render/evaluateKineticCaptionPlan";
import { createKineticBeatTextLayer } from "@/core/render/kineticCaptionBeatLayer";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { createKineticCaptionRun } from "../kineticCaptionGroups";
import {
  CAPTION_REVEAL_PRESETS,
  applyReduceMotionToCaptionStyle,
  findCaptionMotionStyle,
} from "../kineticCaptions";
import { scheduleRevealBuildPage } from "../revealBuildPlan";
import { planKineticSelection } from "../kineticCaptionSelection";
import { rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import type { CaptionSpeechWord } from "../captionSpeechWords";

const STYLE = CAPTION_REVEAL_PRESETS.find((style) => style.revealModel === "build")!;
const FPS = 30;

function trackWith(text: string, startTicks = 0, endTicks = 2_200_000): CaptionTrack {
  return {
    id: "track", timelineTrackId: "lane", captionModelVersion: 2, name: "Captions",
    visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: [{ id: "cue", text, startTicks, endTicks, styleVersion: 1, timingSource: "typed" }],
  };
}

function speechFor(text: string, startsTicks: readonly number[]): CaptionSpeechWord[] {
  return text.split(/\s+/u).map((word, i) => ({
    id: `w${i}`, text: word, startTicks: startsTicks[i],
    endTicks: startsTicks[i] + 150_000, cueIds: ["cue"],
  }));
}

const SAMPLE_WORDS = ["Make", "every", "frame", "count"];
const SAMPLE_STARTS = [66_667, 300_000, 533_333, 733_333];

function solveSample(text = SAMPLE_WORDS.join(" "), durationTicks = 2_200_000) {
  const starts = text.split(/\s+/u).map((_, i) => SAMPLE_STARTS[i] ?? 66_667 + i * 150_000);
  return createKineticCaptionRun(
    trackWith(text, 0, durationTicks), ["cue"], STYLE, 1920, 1080, FPS,
    undefined, starts.length === text.split(/\s+/u).length ? speechFor(text, starts) : undefined,
  );
}

function isTransparentColor(color: string): boolean {
  const m = /^rgba?\(([^)]+)\)$/u.exec(color.trim());
  if (!m) return false;
  const parts = m[1].split(/[\s,/]+/u).filter(Boolean);
  return parts.length === 4 && Number.parseFloat(parts[3]) === 0;
}

function tokenClaims(beat: { text: string; spans: { start: number; end: number; color?: string }[] }) {
  const chars = [...beat.text];
  const tokens = [...beat.text.matchAll(/\S+/gu)].map((match) => {
    const start = [...beat.text.slice(0, match.index)].length;
    return { start, end: start + [...match[0]].length };
  });
  return tokens.map((token) => {
    const span = beat.spans.find((candidate) => candidate.start <= token.start && candidate.end >= token.end);
    return Boolean(span && span.color && !isTransparentColor(span.color));
  }).map((visible, index) => ({ index, visible, chars: chars.length }));
}

describe("Word Build reveal preset (caption-reveal-word-step replacement)", () => {
  it("resolves the new cumulative preset and keeps legacy reveal presets resolvable", () => {
    expect(STYLE).toBeDefined();
    expect(STYLE.revealModel).toBe("build");
    expect(STYLE.name).toBe("Word Build");
    expect(findCaptionMotionStyle("caption-reveal-word-build-v1")).toBe(STYLE);
    expect(findCaptionMotionStyle("caption-reveal-word-step-v1")).toMatchObject({
      name: "Word Reveal", category: "caption-reveal",
    });
    expect(CAPTION_REVEAL_PRESETS.map((style) => style.id)).toEqual([
      "caption-reveal-word-build-v1",
      "caption-reveal-soft-fade-v1",
      "caption-reveal-line-wipe-v1",
    ]);
  });

  it("accumulates words without replacing or moving earlier ones", () => {
    const run = solveSample();
    const plan = run.group.resolvedChoreography;
    const beatsById = new Map(plan.beats.map((beat) => [beat.beatId, beat]));
    const frames = Math.floor(2_200_000 / (1_000_000 / FPS));
    let lastOpaque: boolean[] = [false, false, false, false];
    for (let frame = 0; frame <= frames; frame++) {
      const tick = Math.round((frame * 1_000_000) / FPS);
      const states = evaluateKineticCaptionPlanAt(plan, tick, FPS);
      const claims = [0, 0, 0, 0];
      const opaque = [false, false, false, false];
      for (const state of states) {
        const beat = beatsById.get(state.beatId)!;
        tokenClaims(beat).forEach(({ index, visible }) => {
          if (!visible) return;
          claims[index] += 1;
          if (state.opacity >= 0.999) opaque[index] = true;
          // A revealed word is always drawn at full opacity while it is held.
          if (state.phase === "hold") expect(state.opacity).toBeGreaterThan(0.999);
        });
      }
      for (let i = 0; i < 4; i++) {
        expect(claims[i]).toBeLessThanOrEqual(1);
        // Opaque words never disappear before the page ends.
        if (lastOpaque[i]) expect(opaque[i] || tick > 2_200_000 - 240_000).toBe(true);
        if (opaque[i]) lastOpaque[i] = true;
      }
    }
    expect(lastOpaque).toEqual([true, true, true, true]);
  });

  it("keeps a fixed page layout across every beat variant", () => {
    const plan = solveSample().group.resolvedChoreography;
    expect(plan.beats).toHaveLength(8);
    // The first entrance and first held base share identical spans, so they share one raster.
    expect(new Set(plan.beats.map((beat) => beat.rasterKey)).size).toBe(7);
    expect(plan.beats.find((beat) => beat.beatId === "reveal:cue:0:in")!.rasterKey)
      .toBe(plan.beats.find((beat) => beat.beatId === "reveal:cue:0:base")!.rasterKey);
    const signatures = new Set(plan.beats.map((beat) =>
      JSON.stringify(beat.spans.map((span) => [span.start, span.end, span.color]))));
    expect(signatures.size).toBe(7);
    expect(plan.beats.every((beat) => beat.rasterKey.startsWith("rw_"))).toBe(true);
    const text = SAMPLE_WORDS.join(" ");
    for (const beat of plan.beats) {
      expect(beat.text).toBe(text);
      expect(beat.placement).toEqual(plan.beats[0].placement);
      expect(beat.style).toEqual(plan.beats[0].style);
      expect(beat.fitPolicy).toBe("shrink");
      for (const span of beat.spans) {
        expect(span.fontWeight).toBeUndefined();
        expect(span.fontSizeScale).toBeUndefined();
        expect(span.fontFamily).toBeUndefined();
        expect(span.trackingEm).toBeUndefined();
        expect(span.color).toBeDefined();
      }
    }
    const layers = plan.beats.map((beat) => createKineticBeatTextLayer(
      { layerType: "text", layerId: "test", textRole: "caption" } as EvaluatedTextLayer, beat, 1920, 1080, 0));
    expect(new Set(layers.map((layer) => layer.fontSize)).size).toBe(1);
    expect(new Set(layers.map((layer) => layer.width)).size).toBe(1);
    expect(new Set(layers.map((layer) => layer.height)).size).toBe(1);
    expect(layers.every((layer) => layer.preserveRasterBounds === true)).toBe(true);
    const hiddenRuns = layers.flatMap((layer) => layer.textRuns!.filter((run) => run.style.color?.includes(",0)")));
    expect(hiddenRuns.length).toBeGreaterThan(0);
    expect(hiddenRuns.every((run) => run.style.suppressStroke === true)).toBe(true);
    expect(layers.every((layer) => layer.textRuns!.every((run) =>
      run.style.fontWeight === undefined && run.style.fontSizeScale === undefined))).toBe(true);
  });

  it("hands off from the entrance beat to the held base beat on the same frame", () => {
    const plan = solveSample().group.resolvedChoreography;
    const frame = 1_000_000 / FPS;
    for (let i = 0; i < 4; i++) {
      const incoming = plan.beats.find((beat) => beat.beatId === `reveal:cue:${i}:in`)!;
      const base = plan.beats.find((beat) => beat.beatId === `reveal:cue:${i}:base`)!;
      expect(incoming.endTicks).toBe(base.startTicks);
      expect(incoming.inDurationTicks).toBe(incoming.endTicks - incoming.startTicks - Math.ceil(frame));
      expect(incoming.motion.inStyle).toBe("rise-settle");
      expect(base.inDurationTicks).toBe(0);
      const lastEntranceFrame = Math.ceil(((incoming.endTicks - incoming.startTicks) * FPS) / 1_000_000) - 1;
      const probe = Math.round(incoming.startTicks + (lastEntranceFrame * 1_000_000) / FPS);
      if (probe < incoming.endTicks) {
        const state = evaluateKineticCaptionPlanAt(plan, probe, FPS).find((entry) => entry.beatId === incoming.beatId);
        if (state) {
          expect(state.phase).toBe("hold");
          expect(state.opacity).toBe(1);
          expect(state.transform.translateY).toBeCloseTo(incoming.placement.y, 9);
          expect(state.blurFractionOfOutputWidth).toBe(0);
          expect(state.transform.scaleX).toBe(incoming.placement.scaleX);
        }
      }
    }
  });

  it("follows the storyboard cadence, holds the phrase, and exits on the final beat", () => {
    const cadenceSchedule = scheduleRevealBuildPage({ durationTicks: 2_200_000, wordCount: 4, fps: FPS });
    expect(cadenceSchedule.starts).toEqual([66_667, 333_333, 566_667, 800_000]);
    expect(cadenceSchedule.settles).toEqual([400_000, 666_667, 900_000, 1_133_333]);
    const speechSchedule = scheduleRevealBuildPage({
      durationTicks: 2_200_000, wordCount: 4, fps: FPS, wordStarts: SAMPLE_STARTS,
    });
    expect(speechSchedule.starts).toEqual([66_667, 300_000, 533_333, 733_333]);
    expect(speechSchedule.settles).toEqual([400_000, 633_333, 866_667, 1_066_667]);
    expect(speechSchedule.exitStart).toBeGreaterThanOrEqual(1_960_000 - 33_334);
    expect(speechSchedule.holdTicks).toBeGreaterThanOrEqual(600_000 - 40_000);
    expect(speechSchedule.exitTicks).toBeGreaterThanOrEqual(200_000);

    const plan = solveSample().group.resolvedChoreography;
    const finalBase = plan.beats.find((beat) => beat.beatId === "reveal:cue:3:base")!;
    expect(finalBase.outDurationTicks).toBeGreaterThan(0);
    expect(finalBase.endTicks).toBe(2_200_000);
    expect(plan.beats.filter((beat) => beat.outDurationTicks > 0)).toEqual([finalBase]);
    const exitEnd = evaluateKineticCaptionPlanAt(plan, finalBase.endTicks - 20_000, FPS)
      .find((state) => state.beatId === finalBase.beatId)!;
    expect(exitEnd.phase).toBe("out");
    // The final rendered frame is already fading out; nothing is drawn past the cue end.
    expect(exitEnd.opacity).toBeLessThan(0.3);
    expect(evaluateKineticCaptionPlanAt(plan, finalBase.endTicks, FPS)
      .some((state) => state.beatId === finalBase.beatId)).toBe(false);
    // Cadence without speech timings is deterministic and identical.
    const cadence = createKineticCaptionRun(trackWith(SAMPLE_WORDS.join(" "), 0, 2_200_000), ["cue"],
      STYLE, 1920, 1080, FPS).group.resolvedChoreography;
    expect(cadence.beats.map((beat) => [beat.startTicks, beat.endTicks]))
      .toEqual(createKineticCaptionRun(trackWith(SAMPLE_WORDS.join(" "), 0, 2_200_000), ["cue"],
        STYLE, 1920, 1080, FPS).group.resolvedChoreography.beats.map((beat) => [beat.startTicks, beat.endTicks]));
  });

  it("tracks speech starts, clamps late words to protect the hold, and falls back to cadence", () => {
    const speech = speechFor(SAMPLE_WORDS.join(" "), [0, 100_000, 4_000_000, 200_000]);
    const run = createKineticCaptionRun(trackWith(SAMPLE_WORDS.join(" "), 0, 2_200_000), ["cue"],
      STYLE, 1920, 1080, FPS, undefined, speech);
    const starts = run.group.resolvedChoreography.beats
      .filter((beat) => beat.beatId.endsWith(":in"))
      .map((beat) => beat.startTicks);
    expect(starts[0]).toBeGreaterThanOrEqual(66_667);
    expect(starts[1]).toBeGreaterThanOrEqual(300_000);
    // A very late spoken word is pulled in so the phrase still holds.
    expect(starts[2]).toBeLessThan(1_200_000);
    expect(starts.every((value, i) => i === 0 || value >= starts[i - 1])).toBe(true);
    const holdStart = run.group.resolvedChoreography.beats.find((beat) => beat.beatId === "reveal:cue:3:base")!.startTicks;
    const exitStart = run.group.resolvedChoreography.beats.find((beat) => beat.beatId === "reveal:cue:3:base")!.endTicks -
      run.group.resolvedChoreography.beats.find((beat) => beat.beatId === "reveal:cue:3:base")!.outDurationTicks;
    expect(exitStart - holdStart).toBeGreaterThanOrEqual(600_000 - 34_000);
  });

  it("degrades gracefully across short, long, single-word and many-word pages", () => {
    const cases = [
      { text: "Make every frame count", duration: 900_000 },
      { text: "Make every frame count", duration: 4_000_000 },
      { text: "Boom", duration: 1_200_000 },
      { text: "Make every single frame count now", duration: 1_500_000 },
    ];
    for (const scenario of cases) {
      const tokens = scenario.text.split(/\s+/u);
      const plan = createKineticCaptionRun(trackWith(scenario.text, 0, scenario.duration), ["cue"],
        STYLE, 1920, 1080, FPS).group.resolvedChoreography;
      expect(plan.beats.length).toBeGreaterThanOrEqual(tokens.length * 2 - 2);
      const beatById = new Map(plan.beats.map((beat) => [beat.beatId, beat]));
      const frames = Math.floor(scenario.duration / (1_000_000 / FPS));
      for (let frame = 0; frame <= frames; frame += 2) {
        const tick = Math.round((frame * 1_000_000) / FPS);
        const claims = plan.beats.map(() => 0);
        for (const state of evaluateKineticCaptionPlanAt(plan, tick, FPS)) {
          const beat = beatById.get(state.beatId)!;
          tokenClaims(beat).forEach(({ index, visible }) => {
            if (visible) claims[index] += 1;
          });
        }
        expect(claims.every((count) => count <= 1)).toBe(true);
      }
      const finite = plan.beats.every((beat) =>
        Number.isFinite(beat.startTicks) && Number.isFinite(beat.endTicks) &&
        beat.endTicks > beat.startTicks && beat.startTicks >= 0 && beat.endTicks <= scenario.duration);
      expect(finite).toBe(true);
    }
  });

  it("reduces to a single static full-page beat when motion is reduced", () => {
    const reduced = applyReduceMotionToCaptionStyle(STYLE, true);
    const run = createKineticCaptionRun(trackWith(SAMPLE_WORDS.join(" "), 0, 2_200_000), ["cue"],
      reduced, 1920, 1080, FPS);
    const beats = run.group.resolvedChoreography.beats;
    expect(beats).toHaveLength(1);
    expect(beats[0].inDurationTicks).toBe(0);
    expect(beats[0].outDurationTicks).toBe(0);
    expect(tokenClaims(beats[0]).every((token) => token.visible)).toBe(true);
    expect(run.group.revealReducedMotion).toBe(true);
    // Re-solving from the saved reduced flag stays static.
    const again = createKineticCaptionRun(run.track, ["cue"], STYLE, 1920, 1080, FPS, run.group);
    expect(again.group.resolvedChoreography.beats).toHaveLength(1);
  });

  it("builds sequential pages for multi-cue runs and leaves Soft Fade / Line Wipe untouched", () => {
    const track: CaptionTrack = {
      ...trackWith(SAMPLE_WORDS.join(" "), 0, 1_600_000),
      cues: [
        { id: "cue", text: SAMPLE_WORDS.join(" "), startTicks: 0, endTicks: 1_600_000, styleVersion: 1 },
        { id: "cue2", text: "Two more words", startTicks: 1_700_000, endTicks: 3_000_000, styleVersion: 1 },
      ],
    };
    const multi = createKineticCaptionRun(track, ["cue", "cue2"], STYLE, 1920, 1080, FPS);
    const beats = multi.group.resolvedChoreography.beats;
    const pageOne = beats.filter((beat) => beat.beatId.startsWith("reveal:cue:"));
    const pageTwo = beats.filter((beat) => beat.beatId.startsWith("reveal:cue2:"));
    expect(pageOne.length).toBeGreaterThan(0);
    expect(pageTwo.length).toBeGreaterThan(0);
    expect(Math.max(...pageOne.map((beat) => beat.endTicks))).toBeLessThanOrEqual(1_600_000);
    expect(Math.min(...pageTwo.map((beat) => beat.startTicks))).toBeGreaterThanOrEqual(1_700_000);
    expect(pageTwo.every((beat) => beat.text === "Two more words")).toBe(true);

    for (const [id, minimumBeats] of [
      ["caption-reveal-soft-fade-v1", 3],
      ["caption-reveal-line-wipe-v1", 1],
    ] as const) {
      const style = findCaptionMotionStyle(id)!;
      const plan = createKineticCaptionRun(trackWith("Make every word count", 0, 1_600_000), ["cue"],
        style, 1920, 1080, FPS).group.resolvedChoreography;
      expect(plan.beats.length).toBeGreaterThanOrEqual(minimumBeats);
      expect(plan.beats.every((beat) => !beat.rasterKey.startsWith("rw_"))).toBe(true);
      expect(plan.beats.some((beat) => beat.inDurationTicks > 0)).toBe(true);
    }
  });

  it("survives style re-application from a word highlight and preserves stable beat IDs", () => {
    const run = solveSample();
    const clips = rebuildCaptionProjections([], [run.track]);
    const highlight = findCaptionMotionStyle("caption-word-highlight-v1")!;
    const [highlighted] = planKineticSelection({ tracks: [run.track], clips, selectedIds: new Set([clips[0].id]),
      style: highlight, width: 1920, height: 1080, fps: FPS });
    const highlightClip = rebuildCaptionProjections([], [highlighted]);
    const [back] = planKineticSelection({ tracks: [highlighted], clips: highlightClip,
      selectedIds: new Set([highlightClip[0].id]), style: STYLE, width: 1920, height: 1080, fps: FPS });
    const group = back.kineticGroups![0];
    expect(group.presetId).toBe(STYLE.id);
    expect(group.highlightStyleId).toBeUndefined();
    expect(group.resolvedChoreography.beats.filter((beat) => beat.rasterKey.startsWith("rw_"))).toHaveLength(8);
    expect(group.resolvedChoreography.optionalCapabilities).toContain("text.motion.riseSettle");
  });
});

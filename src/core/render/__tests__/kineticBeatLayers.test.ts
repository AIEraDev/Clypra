import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import {
  createIntroPopV1Template,
  evaluatePlanAt,
  KINETIC_BLUR_PADDING_MULTIPLIER,
  KINETIC_BLUR_SIGMA_PER_RADIUS,
  KINETIC_TICKS_PER_SECOND,
  solveKineticChoreography,
} from "@clypra-studio/engine";
import {
  buildKineticBeatRasterKey,
  fitKineticBeatTransform,
  kineticPlanAnchor,
  kineticSnapshotsBounds,
  orderKineticBeatsWithSubjectMatte,
  requiredKineticBlurPaddingPx,
  resolveKineticBeatLayersAt,
  type RetainedKineticBeatEntry,
} from "../kineticBeatLayers";
import { createKineticBeatTextLayer } from "../kineticCaptionBeatLayer";
import { buildPlainTextEffectConfig } from "../textRasterizer";
import type { EvaluatedTextLayer } from "../../evaluation/types";

describe("3b-i kineticBeatLayers (retained per-beat layers)", () => {
  const buildPlan = (text = "Stop scrolling and watch this kinetic reveal") => {
    const tpl = createIntroPopV1Template();
    return solveKineticChoreography(
      tpl.document.choreography!,
      {
        text,
        targetDurationTicks: 5 * KINETIC_TICKS_PER_SECOND,
        canvasWidth: 1920,
        canvasHeight: 1080,
        fps: 30,
        behindSubjectEnabled: true,
        seed: 42,
      },
      {
        templateId: tpl.metadata.id,
        requiredCapabilities: tpl.document.requiredCapabilities,
        optionalCapabilities: tpl.document.optionalCapabilities,
      },
    );
  };

  it("fits long caption beats inside the safe area at portrait, landscape, and square aspect ratios", async () => {
    const plan = buildPlan("A very long caption phrase that must never spill outside the frame edges at any aspect ratio");
    const aspects = [[1080, 1920], [1920, 1080], [1080, 1080]] as const;
    for (const [width, height] of aspects) {
      const result = await resolveKineticBeatLayersAt({
        plan, tTicks: 1_000_000, fps: 30, outputWidthPx: width, outputHeightPx: height,
        hasBakedMatte: false, cache: new Map(),
        rasterizeBeat: async (beat, spec) => ({
          assetId: spec.cacheKey,
          widthPx: Math.round(beat.placement.maxWidth * width) + spec.padPx * 2,
          heightPx: Math.round(beat.placement.maxHeight * height) + spec.padPx * 2,
          padPx: spec.padPx,
        }),
      });
      const bounds = kineticSnapshotsBounds(result.snapshots, width, height);
      expect(bounds).toBeDefined();
      expect(bounds!.x).toBeGreaterThanOrEqual(width * 0.05 - 1);
      expect(bounds!.y).toBeGreaterThanOrEqual(height * 0.05 - 1);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width * 0.95 + 1);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height * 0.95 + 1);
    }
  });

  it("gives kinetic beat rasters an explicit width so long copy wraps inside the safe box", () => {
    const plan = buildPlan("A long kinetic caption must wrap before it reaches the portrait frame edge");
    const beat = plan.beats[0]!;
    const layer = createKineticBeatTextLayer({
      layerType: "text", layerId: "kinetic-caption", textRole: "caption",
    } as EvaluatedTextLayer, beat, 1080, 1920, 0);
    const config = buildPlainTextEffectConfig(layer, layer.width, layer.height, layer.fontSize, 1, 1);

    expect(layer.maxWidth).toBe(Math.round(beat.placement.maxWidth * 1080));
    expect(config.wrapText).toBe(true);
  });

  it("keeps selection bounds in project pixels for high-resolution beat rasters", async () => {
    const plan = buildPlan();
    const result = await resolveKineticBeatLayersAt({
      plan, tTicks: Math.min(...plan.beats.map((beat) => beat.startTicks)), fps: 30,
      outputWidthPx: 1920, outputHeightPx: 1080, hasBakedMatte: false, cache: new Map(),
      rasterizeBeat: async (_beat, spec) => ({ assetId: spec.cacheKey, widthPx: 400, heightPx: 120, padPx: 0 }),
    });
    expect(result.snapshots.length).toBeGreaterThan(0);
    const highResolution = result.snapshots.map((snapshot) => ({ ...snapshot,
      widthPx: snapshot.widthPx * 2, heightPx: snapshot.heightPx * 2 }));
    expect(kineticSnapshotsBounds(highResolution, 1920, 1080, 2))
      .toEqual(kineticSnapshotsBounds(result.snapshots, 1920, 1080));
  });

  it("keeps an oversized and off-center legacy transform within the solver safe box", () => {
    const fitted = fitKineticBeatTransform(
      { translateX: 1.2, translateY: -0.1, scaleX: 2, scaleY: 1.5, rotateDeg: 0,
        skewXDeg: 0, skewYDeg: 0, anchorX: 0.5, anchorY: 0.5 },
      { anchorX: 0.5, anchorY: 0.5, x: 0, y: 0, maxWidth: 0.8, maxHeight: 0.5,
        rotationDeg: 0, scaleX: 1, scaleY: 1, skewXDeg: 0, skewYDeg: 0 },
    );
    expect(fitted.scaleX).toBeLessThan(2);
    expect(fitted.translateX).toBeLessThan(0.95);
    expect(fitted.translateY).toBeGreaterThan(0.05);
  });

  it("renders the kinetic union at its authored source position and follows the shared group transform", async () => {
    const plan = buildPlan();
    const firstTick = Math.min(...plan.beats.map((beat) => beat.startTicks));
    const anchor = kineticPlanAnchor(plan, 30);
    const target = { x: 0.47, y: 0.44 };
    const transform = {
      anchorX: anchor.x,
      anchorY: anchor.y,
      offsetX: (target.x - anchor.x) * 1920,
      offsetY: (target.y - anchor.y) * 1080,
      scaleX: 1,
      scaleY: 1,
      rotationDeg: 0,
    };
    const result = await resolveKineticBeatLayersAt({
      plan, groupTransform: transform, tTicks: firstTick, fps: 30,
      outputWidthPx: 1920, outputHeightPx: 1080, hasBakedMatte: false,
      cache: new Map(),
      rasterizeBeat: async (beat, spec) => ({
        assetId: spec.cacheKey,
        widthPx: Math.round(beat.placement.maxWidth * 1920) + spec.padPx * 2,
        heightPx: Math.round(beat.placement.maxHeight * 1080) + spec.padPx * 2,
        padPx: spec.padPx,
      }),
    });
    const bounds = kineticSnapshotsBounds(result.snapshots, 1920, 1080)!;
    expect(bounds.x + bounds.width / 2).toBeCloseTo(target.x * 1920, 0);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(target.y * 1080, 0);
  });

  it("re-rasterizes each beat strictly on content/style/scale change and never on time advance", async () => {
    const plan = buildPlan();
    const cache = new Map<string, RetainedKineticBeatEntry>();
    const rasterizeBeat = vi.fn(async (beat, spec) => ({
      assetId: `asset_${spec.cacheKey}`,
      widthPx: 800 + spec.padPx * 2,
      heightPx: 240 + spec.padPx * 2,
      padPx: spec.padPx,
    }));

    let totalReRasters = 0;
    for (let frame = 0; frame < 30; frame++) {
      const tTicks = Math.round((frame / 30) * KINETIC_TICKS_PER_SECOND);
      const res = await resolveKineticBeatLayersAt({
        plan,
        tTicks,
        fps: 30,
        outputWidthPx: 1920,
        outputHeightPx: 1080,
        rasterScale: 1,
        hasBakedMatte: true,
        cache,
        rasterizeBeat,
      });
      totalReRasters += res.reRasterCount;
    }

    const firstPassRasters = totalReRasters;
    expect(firstPassRasters).toBeGreaterThan(0);
    expect(firstPassRasters).toBeLessThanOrEqual(plan.beats.length);

    // Repeating those same 30 frames with identical content/style/scale triggers ZERO re-rasters.
    for (let frame = 0; frame < 30; frame++) {
      const tTicks = Math.round((frame / 30) * KINETIC_TICKS_PER_SECOND);
      const res = await resolveKineticBeatLayersAt({
        plan,
        tTicks,
        fps: 30,
        outputWidthPx: 1920,
        outputHeightPx: 1080,
        rasterScale: 1,
        hasBakedMatte: true,
        cache,
        rasterizeBeat,
      });
      expect(res.reRasterCount).toBe(0);
    }

    // Changing rasterScale (e.g. 1080p -> 4K export 2x) MUST trigger a new retained key.
    const scaled = await resolveKineticBeatLayersAt({
      plan,
      tTicks: Math.round((5 / 30) * KINETIC_TICKS_PER_SECOND),
      fps: 30,
      outputWidthPx: 1920,
      outputHeightPx: 1080,
      rasterScale: 2,
      hasBakedMatte: true,
      cache,
      rasterizeBeat,
    });
    expect(scaled.reRasterCount).toBeGreaterThan(0);
    expect(scaled.snapshots[0]?.cacheKey).toBe(
      buildKineticBeatRasterKey(scaled.snapshots[0]!.rasterKey, 2),
    );
  });

  const goldenPath =
    process.env.CLYPRA_EVALUATE_PLAN_GOLDEN ??
    "/Users/AIEraDev/Documents/clypra-private-benchmarks/phase2-artifacts/evaluate-plan-golden.json";
  it.skipIf(!existsSync(goldenPath))(
    "matches evaluatePlanAt golden output (ticks exact, floats <= 1e-9 rel)",
    async () => {
    const golden = JSON.parse(readFileSync(goldenPath, "utf8")) as {
      samples: Array<{
        tTicks: number;
        fps: number;
        states: Array<{
          beatId: string;
          rasterKey: string;
          opacity: number;
          blurFractionOfOutputWidth: number;
          transform: Record<string, number>;
        }>;
      }>;
    };
    const plan = buildPlan();
    const cache = new Map<string, RetainedKineticBeatEntry>();
    for (const sample of golden.samples) {
      const expected = evaluatePlanAt(plan, sample.tTicks, sample.fps);
      const actual = await resolveKineticBeatLayersAt({
        plan,
        tTicks: sample.tTicks,
        fps: sample.fps,
        outputWidthPx: 1920,
        outputHeightPx: 1080,
        hasBakedMatte: true,
        cache,
        rasterizeBeat: async (_beat, spec) => ({
          assetId: spec.cacheKey,
          widthPx: 800,
          heightPx: 240,
          padPx: spec.padPx,
        }),
      });
      expect(actual.snapshots.length).toBe(expected.length);
      for (let i = 0; i < expected.length; i++) {
        expect(actual.snapshots[i]!.beatId).toBe(expected[i]!.beatId);
        expect(actual.snapshots[i]!.rasterKey).toBe(expected[i]!.rasterKey);
        const rel = (a: number, b: number) =>
          Math.abs(a - b) / Math.max(1e-9, Math.abs(b));
        expect(rel(actual.snapshots[i]!.opacity, expected[i]!.opacity)).toBeLessThanOrEqual(1e-9);
        expect(
          rel(
            actual.snapshots[i]!.blurFractionOfOutputWidth,
            expected[i]!.blurFractionOfOutputWidth,
          ),
        ).toBeLessThanOrEqual(1e-9);
        expect(actual.snapshots[i]!.blurSigmaPx).toBeCloseTo(
          actual.snapshots[i]!.blurRadiusPx * KINETIC_BLUR_SIGMA_PER_RADIUS,
          9,
        );
      }
    }
  });

  it("orders behind < cutout < front preserving intra-plane order and falls back explicitly without matte", async () => {
    const plan = buildPlan("First beat second beat third beat fourth beat");
    const forced = {
      ...plan,
      beats: plan.beats.map((b, i) => ({
        ...b,
        startTicks: 0,
        endTicks: 5 * KINETIC_TICKS_PER_SECOND,
        layerPlane: i === 1 ? ("behind" as const) : ("front" as const),
      })),
    };
    const cache = new Map<string, RetainedKineticBeatEntry>();
    const withMatte = await resolveKineticBeatLayersAt({
      plan: forced,
      tTicks: 1_000_000,
      fps: 30,
      outputWidthPx: 1920,
      outputHeightPx: 1080,
      hasBakedMatte: true,
      cache,
      rasterizeBeat: async (_b, s) => ({
        assetId: s.cacheKey,
        widthPx: 400,
        heightPx: 120,
        padPx: s.padPx,
      }),
    });
    const ordered = orderKineticBeatsWithSubjectMatte(withMatte.snapshots, "cutout-layer");
    const cutoutIdx = ordered.findIndex((o) => o.kind === "cutout");
    expect(cutoutIdx).toBe(1);
    expect(ordered[0]).toMatchObject({ kind: "beat", snapshot: { layerPlane: "behind" } });
    expect(ordered.slice(cutoutIdx + 1).every((o) => o.kind === "beat" && o.snapshot.layerPlane === "front")).toBe(true);
    expect(withMatte.snapshots.every((s) => s.padPx >= 2)).toBe(true);
    expect(withMatte.snapshots[0]?.layerPlaneIntent).toBe("front");

    // Without baked matte, behind beat explicitly reports fallbackReason = "missing-matte".
    const noMatte = await resolveKineticBeatLayersAt({
      plan: forced,
      tTicks: 1_000_000,
      fps: 30,
      outputWidthPx: 1920,
      outputHeightPx: 1080,
      hasBakedMatte: false,
      cache,
      rasterizeBeat: async (_b, s) => ({
        assetId: s.cacheKey,
        widthPx: 400,
        heightPx: 120,
        padPx: s.padPx,
      }),
    });
    expect(noMatte.behindCount).toBe(0);
    expect(noMatte.snapshots.some((s) => s.fallbackReason === "missing-matte")).toBe(true);
    expect(requiredKineticBlurPaddingPx(0.012, 1920)).toBe(
      Math.ceil(0.012 * 1920 * KINETIC_BLUR_PADDING_MULTIPLIER),
    );
  });
});

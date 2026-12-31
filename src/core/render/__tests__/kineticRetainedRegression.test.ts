import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  KINETIC_TICKS_PER_SECOND,
  createIntroPopV1Template,
  solveKineticChoreography,
} from "@clypra-studio/engine";
import type { EvaluatedScene } from "@/core/evaluation/types";

const mocks = vi.hoisted(() => ({
  rasterizeText: vi.fn(),
  registerNativeRasterAsset: vi.fn().mockResolvedValue(undefined),
  unregisterNativeRasterAsset: vi.fn().mockResolvedValue(undefined),
  invoke: vi.fn(),
  dlogWrite: vi.fn(),
}));

vi.mock("@/lib/devLog", () => ({
  dlog: {
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    __write: mocks.dlogWrite,
    span: () => ({ end: vi.fn() }),
    enabled: () => true,
  },
}));

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
  registerNativeImageAsset: vi.fn().mockResolvedValue(undefined),
  registerNativeRasterAsset: mocks.registerNativeRasterAsset,
  unregisterNativeRasterAsset: mocks.unregisterNativeRasterAsset,
  invoke: mocks.invoke,
}));

vi.mock("@/components/editor/preview/nativeTextPreview", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/editor/preview/nativeTextPreview")
  >("@/components/editor/preview/nativeTextPreview");
  return {
    ...actual,
    rasterizeTextLayerForNative: mocks.rasterizeText,
  };
});

import { NativeRasterBridge } from "../nativeRasterBridge";

function makeTwoBeatScene(timeSec: number) {
  const artifact = createIntroPopV1Template();
  const plan = solveKineticChoreography(
    artifact.document.choreography!,
    {
      text: "FIRST BEAT alpha bravo charlie delta SECOND BEAT echo foxtrot",
      targetDurationTicks: 4 * KINETIC_TICKS_PER_SECOND,
      canvasWidth: 1920,
      canvasHeight: 1080,
      fps: 30,
    },
    {
      templateId: artifact.metadata.id,
      requiredCapabilities: artifact.document.requiredCapabilities,
      optionalCapabilities: artifact.document.optionalCapabilities,
    },
  );
  expect(plan.beats.length).toBeGreaterThanOrEqual(2);

  return {
    plan,
    scene: {
      visualLayers: [
        {
          layerType: "text",
          layerId: "kinetic-clip-1",
          clipKind: "text-template",
          templateId: artifact.metadata.id,
          templateSnapshot: artifact,
          templateControlValues: { headline: "DEFAULT TEMPLATE TEXT" },
          text: "FIRST BEAT alpha bravo charlie delta SECOND BEAT echo foxtrot",
          time: timeSec,
          duration: 4,
          x: 0,
          y: 0,
          width: 1536,
          height: 320,
          rotation: 0,
          opacity: 1,
          zIndex: 1,
          blendMode: "normal",
          resolvedChoreography: plan,
        },
      ],
      metadata: { canvasWidth: 1920, canvasHeight: 1080, frameRate: 30 },
    } as unknown as EvaluatedScene,
  };
}

describe("Phase 3g follow-up: retained-path telemetry parity & identity-leak regression", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as { __CLYPRA_KINETIC_V1?: boolean }).__CLYPRA_KINETIC_V1 = true;
    (globalThis as { __devlogEnabled?: (c: number, l: number) => boolean }).__devlogEnabled = () => true;
  });

  it("strips template identity on retained beat layers and produces distinct bitmaps for distinct beat texts", async () => {
    const { plan, scene: sceneBeat0 } = makeTwoBeatScene(
      (planMidTicks(0) ?? 0) / KINETIC_TICKS_PER_SECOND,
    );
    const beat0 = plan.beats[0]!;
    const beat1 = plan.beats[1]!;
    const t0 = (beat0.startTicks + beat0.endTicks) / 2 / KINETIC_TICKS_PER_SECOND;
    const t1 = (beat1.startTicks + beat1.endTicks) / 2 / KINETIC_TICKS_PER_SECOND;

    const capturedLayers: Array<Record<string, unknown>> = [];
    mocks.rasterizeText.mockImplementation(async (beatLayer: Record<string, unknown>) => {
      capturedLayers.push({ ...beatLayer });
      // Simulate real renderer behavior: if templateSnapshot or clipKind==="text-template"
      // leaks through, the worker ignores beat.text and emits identical default-node pixels.
      const leaked =
        beatLayer.clipKind === "text-template" ||
        beatLayer.templateSnapshot !== undefined ||
        beatLayer.templateControlValues !== undefined;
      const seedByte = leaked
        ? 0xdd
        : String(beatLayer.text ?? "")
            .split("")
            .reduce((acc, ch) => (acc + ch.charCodeAt(0)) & 0xff, 0);
      return {
        assetId: `mock:${beatLayer.layerId}`,
        rgba: new Uint8ClampedArray([seedByte, 20, 30, 255]),
        width: 100,
        height: 40,
        x: 0,
        y: 0,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        blendMode: "normal",
        isText: true,
        fontResolved: true,
      };
    });

    const bridge = new NativeRasterBridge();
    const s0 = {
      ...sceneBeat0,
      visualLayers: [{ ...(sceneBeat0.visualLayers[0] as object), time: t0 }],
    } as unknown as EvaluatedScene;
    const s1 = {
      ...sceneBeat0,
      visualLayers: [{ ...(sceneBeat0.visualLayers[0] as object), time: t1 }],
    } as unknown as EvaluatedScene;

    await bridge.rasterize(s0, { frameKey: 1, phase: "interactive-preview" });
    await bridge.rasterize(s1, { frameKey: 2, phase: "interactive-preview" });

    expect(capturedLayers.length).toBeGreaterThanOrEqual(2);
    for (const layer of capturedLayers) {
      expect(layer.clipKind).not.toBe("text-template");
      expect(layer.templateSnapshot).toBeUndefined();
      expect(layer.templateControlValues).toBeUndefined();
    }
    expect(capturedLayers[0]!.text).toBe(beat0.text);
    expect(capturedLayers[1]!.text).toBe(beat1.text);
    expect(capturedLayers[0]!.text).not.toBe(capturedLayers[1]!.text);

    const uploads = mocks.registerNativeRasterAsset.mock.calls.map((c) => c[0]);
    expect(uploads.length).toBeGreaterThanOrEqual(2);
    expect(Array.from(uploads[0].rgba)).not.toEqual(Array.from(uploads[1].rgba));

    bridge.dispose();
  });

  it("emits text.raster.job, text.upload, and text.freshness.window on retained path with path='retained' and beatKey", async () => {
    const { plan, scene } = makeTwoBeatScene(0.5);
    const beat0 = plan.beats[0]!;
    const t0 = (beat0.startTicks + beat0.endTicks) / 2 / KINETIC_TICKS_PER_SECOND;
    const s0 = {
      ...scene,
      visualLayers: [{ ...(scene.visualLayers[0] as object), time: t0 }],
    } as unknown as EvaluatedScene;

    mocks.rasterizeText.mockResolvedValue({
      assetId: "mock:beat0",
      rgba: new Uint8ClampedArray([1, 2, 3, 255]),
      width: 64,
      height: 32,
      x: 0,
      y: 0,
      rotation: 0,
      opacity: 1,
      zIndex: 1,
      blendMode: "normal",
      isText: true,
      fontResolved: true,
    });

    const bridge = new NativeRasterBridge();
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1_000_000);
    await bridge.rasterize(s0, { frameKey: 1, phase: "visible-playback" });
    // Advance past 1s telemetry window to flush text.freshness.window
    nowSpy.mockReturnValue(1_001_500);
    await bridge.rasterize(s0, { frameKey: 2, phase: "visible-playback" });

    const callsByMsg = (msg: string) =>
      mocks.dlogWrite.mock.calls
        .filter((c) => c[2] === msg)
        .map((c) => c[3] as Record<string, unknown>);

    const rasterJobs = callsByMsg("text.raster.job");
    expect(mocks.rasterizeText.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(rasterJobs.length).toBeGreaterThanOrEqual(1);
    expect(rasterJobs[0]).toMatchObject({
      path: "retained",
      outcome: "miss",
      fontResolved: true,
      rasterScale: 1,
    });
    expect(String(rasterJobs[0]!.beatKey)).toContain("kbeat:");

    const uploads = callsByMsg("text.upload");
    expect(uploads.length).toBeGreaterThanOrEqual(1);
    expect(uploads[0]).toMatchObject({
      path: "retained",
      width: 64,
      height: 32,
      uploadBytes: 4,
    });
    expect(String(uploads[0]!.beatKey)).toContain("kbeat:");

    const freshness = callsByMsg("text.freshness.window");
    expect(freshness.length).toBeGreaterThanOrEqual(1);
    expect(freshness[0]).toMatchObject({
      path: "retained",
      cacheHits: 1,
      cacheMisses: 1,
      uploadJobs: 1,
      uploadBytes: 4,
      ageMsP50: 0,
      ageMsP95: 0,
      ageMsMax: 0,
    });
    expect(String(freshness[0]!.beatKey)).toContain("kbeat:");

    nowSpy.mockRestore();
    bridge.dispose();
  });
});

function planMidTicks(_idx: number): number | undefined {
  return 500_000;
}

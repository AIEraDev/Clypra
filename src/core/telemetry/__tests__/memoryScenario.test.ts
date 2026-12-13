import { describe, expect, it } from "vitest";
import { CacheCoordinator } from "@/core/cache/cacheCoordinator";
import {
  isMemoryLeveledOff,
  runMemoryScenarioCycle,
  type MemoryScenarioPhase,
  type MemoryTierSnapshot,
} from "../memoryScenario";

describe("memoryScenario", () => {
  it("runs import -> edit -> scrub -> export -> closeProject and resets session caches", async () => {
    const coordinator = new CacheCoordinator(64 * 1024 * 1024);
    let sessionBytes = 0;
    let rustBytes = 10_000_000;
    let gpuBytes = 0;

    coordinator.register({
      name: "test-session-textures",
      lifespan: "session",
      getBytesUsed: () => sessionBytes,
      trimTo: (targetBytes: number) => {
        const freed = Math.max(0, sessionBytes - targetBytes);
        sessionBytes = Math.min(sessionBytes, targetBytes);
        return freed;
      },
      clear: () => {
        sessionBytes = 0;
        gpuBytes = 0;
      },
    });

    const result = await runMemoryScenarioCycle(
      {
        onImport: () => {
          sessionBytes += 4_000_000;
          rustBytes += 2_000_000;
        },
        onEdit: () => {
          sessionBytes += 1_000_000;
        },
        onScrub: () => {
          gpuBytes += 8_000_000;
        },
        onExport: () => {
          rustBytes += 4_000_000;
        },
        onCloseProject: async () => {
          await coordinator.resetSessionCaches();
          rustBytes = 10_000_000;
        },
      },
      (phase: MemoryScenarioPhase): MemoryTierSnapshot => ({
        phase,
        timestampMs: Date.now(),
        jsHeapBytes: sessionBytes,
        rustMemoryBytes: rustBytes,
        gpuTextureBytes: gpuBytes,
      }),
      {
        phase: "closeProject",
        timestampMs: 0,
        jsHeapBytes: 0,
        rustMemoryBytes: 10_000_000,
        gpuTextureBytes: 0,
      },
    );

    expect(result.snapshots.map((s) => s.phase)).toEqual([
      "import",
      "edit",
      "scrub",
      "export",
      "closeProject",
    ]);
    expect(result.retainedDelta).toEqual({
      jsHeapBytes: 0,
      rustMemoryBytes: 0,
      gpuTextureBytes: 0,
    });
  });

  it("detects when memory levels off vs when a tier leaks", () => {
    const leveled: MemoryTierSnapshot[] = [
      {
        phase: "closeProject",
        timestampMs: 1,
        jsHeapBytes: 20_000_000,
        rustMemoryBytes: 50_000_000,
        gpuTextureBytes: 10_000_000,
      },
      {
        phase: "closeProject",
        timestampMs: 2,
        jsHeapBytes: 20_500_000,
        rustMemoryBytes: 50_000_000,
        gpuTextureBytes: 10_000_000,
      },
    ];
    expect(
      isMemoryLeveledOff(leveled, {
        jsHeapBytes: 1_000_000,
        rustMemoryBytes: 1_000_000,
        gpuTextureBytes: 1_000_000,
      }),
    ).toBe(true);

    const leakingGpu: MemoryTierSnapshot[] = [
      leveled[0],
      {
        ...leveled[1],
        gpuTextureBytes: 25_000_000,
      },
    ];
    expect(
      isMemoryLeveledOff(leakingGpu, {
        jsHeapBytes: 1_000_000,
        rustMemoryBytes: 1_000_000,
        gpuTextureBytes: 1_000_000,
      }),
    ).toBe(false);
  });
});

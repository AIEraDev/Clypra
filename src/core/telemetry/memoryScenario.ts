export type MemoryScenarioPhase =
  | "import"
  | "edit"
  | "scrub"
  | "export"
  | "closeProject";

/**
 * Separate memory measurements across Clypra's three runtime tiers.
 */
export interface MemoryTierSnapshot {
  phase: MemoryScenarioPhase;
  timestampMs: number;
  /** JavaScript heap used in bytes (e.g. performance.memory.usedJSHeapSize or process.memoryUsage().heapUsed). */
  jsHeapBytes: number;
  /** Rust native process / allocator memory in bytes. */
  rustMemoryBytes: number;
  /** GPU texture / VRAM allocation in bytes. */
  gpuTextureBytes: number;
}

export interface MemoryScenarioHandlers {
  onImport: () => Promise<void> | void;
  onEdit: () => Promise<void> | void;
  onScrub: () => Promise<void> | void;
  onExport: () => Promise<void> | void;
  onCloseProject: () => Promise<void> | void;
}

export interface MemoryScenarioCycleResult {
  snapshots: MemoryTierSnapshot[];
  /** Delta between pre-import baseline and post-closeProject for each tier. */
  retainedDelta: {
    jsHeapBytes: number;
    rustMemoryBytes: number;
    gpuTextureBytes: number;
  };
}

/**
 * Run one repeatable Release 1 memory scenario cycle:
 * import -> edit -> scrub -> export -> closeProject
 * sampling JS heap, Rust memory, and GPU textures separately at each phase.
 */
export async function runMemoryScenarioCycle(
  handlers: MemoryScenarioHandlers,
  sampleSnapshot: (phase: MemoryScenarioPhase) => Promise<MemoryTierSnapshot> | MemoryTierSnapshot,
  baseline?: MemoryTierSnapshot,
): Promise<MemoryScenarioCycleResult> {
  const snapshots: MemoryTierSnapshot[] = [];

  await handlers.onImport();
  snapshots.push(await sampleSnapshot("import"));

  await handlers.onEdit();
  snapshots.push(await sampleSnapshot("edit"));

  await handlers.onScrub();
  snapshots.push(await sampleSnapshot("scrub"));

  await handlers.onExport();
  snapshots.push(await sampleSnapshot("export"));

  await handlers.onCloseProject();
  const closed = await sampleSnapshot("closeProject");
  snapshots.push(closed);

  const ref = baseline ?? snapshots[0];
  return {
    snapshots,
    retainedDelta: {
      jsHeapBytes: closed.jsHeapBytes - ref.jsHeapBytes,
      rustMemoryBytes: closed.rustMemoryBytes - ref.rustMemoryBytes,
      gpuTextureBytes: closed.gpuTextureBytes - ref.gpuTextureBytes,
    },
  };
}

/**
 * Verify that retained memory across repeated closeProject snapshots levels off
 * within the specified per-tier byte tolerances.
 */
export function isMemoryLeveledOff(
  closedSnapshots: MemoryTierSnapshot[],
  tolerance: {
    jsHeapBytes: number;
    rustMemoryBytes: number;
    gpuTextureBytes: number;
  },
): boolean {
  if (closedSnapshots.length < 2) return true;
  const first = closedSnapshots[0];
  const last = closedSnapshots[closedSnapshots.length - 1];
  return (
    last.jsHeapBytes - first.jsHeapBytes <= tolerance.jsHeapBytes &&
    last.rustMemoryBytes - first.rustMemoryBytes <= tolerance.rustMemoryBytes &&
    last.gpuTextureBytes - first.gpuTextureBytes <= tolerance.gpuTextureBytes
  );
}

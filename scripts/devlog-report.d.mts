export interface DevlogRecord {
  type?: string;
  t?: number;
  src?: string;
  cat?: string;
  lvl?: string;
  msg?: string;
  fields?: Record<string, unknown>;
  gitSha?: string;
  commit?: string;
  branch?: string | null;
  dirty?: boolean;
}

export interface DevlogSpanSummary {
  count: number;
  min: number;
  p50: number;
  p95: number;
  max: number;
}

export interface DevlogAnomaly {
  code:
    | "ROGUE_NATIVE_SURFACE_SHOW"
    | "CANVAS_PAINT_SELF_ABORT"
    | "INVALIDATION_STORM"
    | "HANDOVER_SAFETY_TIMEOUT";
  severity: "P0" | "P1";
  count: number;
  detail: string;
}

export interface DevlogAnalysis {
  header: DevlogRecord;
  seeks: DevlogRecord[];
  seekGroups: Array<{
    intentId: string | null;
    source: string | null;
    reason: string | null;
    count: number;
    targets: Array<number | null>;
  }>;
  counts: {
    events: number;
    handoffs: number;
    surfaceShows: number;
    surfaceHides: number;
    invalidations: number;
    maxInvalidationsPerSec: number;
    canvasPaints: number;
    abortedCanvasPaints: number;
  };
  latencies: {
    rustRenderNativeFrame: DevlogSpanSummary | null;
    ipcRenderNativeFrame: DevlogSpanSummary | null;
    previewFrameTotal: DevlogSpanSummary | null;
    rustPresentNativeFrame: DevlogSpanSummary | null;
  };
  anomalies: DevlogAnomaly[];
  passed: boolean;
}

export function analyzeDevlogRecords(records: DevlogRecord[]): DevlogAnalysis;
export function formatDevlogReport(
  sessionName: string,
  analysis: DevlogAnalysis,
): string;

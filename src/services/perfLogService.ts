/**
 * Lightweight on-demand diagnostic snapshot service.
 *
 * Background 5 s polling, NDJSON disk streaming, gzip compression, and
 * continuous session uploads have been retired to eliminate runtime overhead.
 * Cheap atomic counters and `get_sync_metrics_snapshot` remain available
 * strictly on demand when the user clicks "Generate diagnostic report" in
 * Settings → Diagnostics or attaches diagnostics to user feedback.
 */

import { getAppVersionSync } from "@/lib/app/appVersion";
import { getSyncMetricsSnapshot } from "@/lib/playback/syncMetrics";
import { dlog } from "@/lib/devLog";
import type { PreviewContextRecord } from "./perfSchema";

export type PerfLogKind =
  | "session-header"
  | "session-footer"
  | "preview-context"
  | "frontend-rollup"
  | "native-sync"
  | "native-diagnostic"
  | "playback-trace"
  | "fallback-event"
  | "audio-snapshot"
  | "text-rollup"
  | "sticker-rollup"
  | "composition-rollup"
  | "export-span"
  | "seek-span"
  | "ai-inference"
  | "filmstrip-rollup"
  | "timeline-zoom-rollup"
  | "property-edit-rollup"
  | "frontend-av-sync"
  | "timeline-edit"
  | "timecode-jump"
  | "shuttle-transition"
  | "otio-interchange"
  | "worker-rollup"
  | "animation-eval"
  | "worker-error"
  | "media-preview-diagnostic"
  | "project-session-load"
  | "project-session-close"
  | "engine-telemetry"
  | "windows-video-path"
  | "engine-frame-telemetry"
  | "engine-qos-decision"
  | "engine-seek-telemetry"
  | "zero-copy-violation"
  | "preview-quality-benchmark"
  | "preview-benchmark-report"
  | "diagnostic-run"
  | "media-animation-rollup"
  | "media-animation-catalog-fetch"
  | "media-animation-download"
  | "media-animation-cache-hydration";

export interface PerfLogEntry {
  kind: PerfLogKind;
  sessionId: string;
  timestampEpochMs: number;
  payload: unknown;
}

export interface DiagnosticReport {
  generatedAtIso: string;
  appVersion: string;
  peakRamMb: number;
  presenter: string | null;
  hwDecodeActive: boolean | null;
  transferPath: string | null;
  decoderName: string | null;
  dxgiLatchedOff: boolean | null;
  previewContext: PreviewContextRecord | null;
  syncMetrics: unknown;
}

export function sanitizeTelemetryValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    return value
      .replace(/file:\/\/\/[^\s"'`]+/gi, "[redacted-path]")
      .replace(/(?:\/(?:Users|home)\/[^\s"'`,}]+|[A-Za-z]:\\[^\s"'`,}]+)/g, "[redacted-path]");
  }
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeTelemetryValue(item));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = sanitizeTelemetryValue(v);
      }
    }
    return out;
  }
  return String(value);
}

export class PerfLogService {
  private previewContext: PreviewContextRecord | null = null;

  getPeakMemoryMb(): number {
    if (typeof performance !== "undefined") {
      const mem = (performance as Performance & {
        memory?: { usedJSHeapSize?: number };
      }).memory;
      if (mem?.usedJSHeapSize) {
        return Math.round(mem.usedJSHeapSize / (1024 * 1024));
      }
    }
    return 0;
  }

  async openSession(sessionId: string): Promise<void> {
    void sessionId;
  }

  enqueue(entry: PerfLogEntry): void {
    // Compatibility front door: all diagnostic events go directly to the
    // local dev-log pipeline. There is no session buffer, upload, or consent
    // state in the frontend.
    dlog.info("general", "frontend.diagnostic_event", {
      kind: entry.kind,
      payload: sanitizeTelemetryValue(entry.payload),
    });
  }

  recordPreviewContext(context: PreviewContextRecord): void {
    this.previewContext = context;
  }

  async closeAndUpload(): Promise<void> {
    // Retained as a no-op for older callers; no upload exists.
  }

  getSessionId(): string | null {
    return null;
  }

  flushToDisk(): void {
    void dlog.flush();
  }

  async generateDiagnosticReport(): Promise<DiagnosticReport> {
    const syncMetrics = getSyncMetricsSnapshot();
    const ctx = this.previewContext as (PreviewContextRecord & Record<string, unknown>) | null;
    return {
      generatedAtIso: new Date().toISOString(),
      appVersion: getAppVersionSync(),
      peakRamMb: this.getPeakMemoryMb(),
      presenter: (ctx?.presenter as string | undefined) ?? null,
      hwDecodeActive: (ctx?.hwDecodeActive as boolean | undefined) ?? null,
      transferPath: (ctx?.transferPath as string | undefined) ?? null,
      decoderName: (ctx?.decoderName as string | undefined) ?? null,
      dxgiLatchedOff: (ctx?.dxgiLatchedOff as boolean | undefined) ?? null,
      previewContext: this.previewContext,
      syncMetrics: sanitizeTelemetryValue(syncMetrics),
    };
  }

}

export const perfLogService = new PerfLogService();

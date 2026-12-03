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
import { getOrCreateHashedInstallId } from "./telemetryCollector";
import type { PreviewContextRecord } from "./perfSchema";
import {
  TELEMETRY_UPLOAD_KEY,
  resolveTelemetryUploadFromStorage,
} from "./telemetryConsent";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export type PerfLogKind =
  | "session-header"
  | "session-footer"
  | "preview-context"
  | "frontend-rollup"
  | "native-sync"
  | "native-session-telemetry"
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
  sessionId: string | null;
  installId: string | null;
  appVersion: string;
  peakRamMb: number;
  presenter: string | null;
  hwDecodeActive: boolean | null;
  transferPath: string | null;
  decoderName: string | null;
  dxgiLatchedOff: boolean | null;
  previewContext: PreviewContextRecord | null;
  syncMetrics: unknown;
  nativeSessionTelemetry: unknown;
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
  private sessionId: string | null = null;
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
    this.sessionId = sessionId;
  }

  enqueue(_entry: PerfLogEntry): void {
    // Intentionally a no-op: continuous NDJSON streaming & polling removed.
  }

  recordPreviewContext(context: PreviewContextRecord): void {
    this.previewContext = context;
  }

  async closeAndUpload(): Promise<void> {
    this.sessionId = null;
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  flushToDisk(): void {
    // Intentionally a no-op: continuous NDJSON streaming removed.
  }

  async generateDiagnosticReport(): Promise<DiagnosticReport> {
    let nativeSessionTelemetry: Record<string, unknown> | null = null;
    if (isTauriRuntime()) {
      nativeSessionTelemetry = await tauriInvoke<Record<string, unknown>>(
        "get_native_session_telemetry",
      ).catch(() => null);
    }
    const syncMetrics = getSyncMetricsSnapshot();
    const ctx = this.previewContext as (PreviewContextRecord & Record<string, unknown>) | null;
    const installId = getOrCreateHashedInstallId();
    return {
      generatedAtIso: new Date().toISOString(),
      sessionId: this.sessionId,
      installId: installId ?? null,
      appVersion: getAppVersionSync(),
      peakRamMb: this.getPeakMemoryMb(),
      presenter: (ctx?.presenter as string | undefined) ?? (nativeSessionTelemetry?.presenter as string | undefined) ?? null,
      hwDecodeActive: (ctx?.hwDecodeActive as boolean | undefined) ?? (nativeSessionTelemetry?.hwDecodeActive as boolean | undefined) ?? null,
      transferPath: (ctx?.transferPath as string | undefined) ?? (nativeSessionTelemetry?.transferPath as string | undefined) ?? null,
      decoderName: (ctx?.decoderName as string | undefined) ?? (nativeSessionTelemetry?.decoderName as string | undefined) ?? null,
      dxgiLatchedOff: (ctx?.dxgiLatchedOff as boolean | undefined) ?? (nativeSessionTelemetry?.dxgiLatchedOff as boolean | undefined) ?? null,
      previewContext: this.previewContext,
      syncMetrics: sanitizeTelemetryValue(syncMetrics),
      nativeSessionTelemetry: sanitizeTelemetryValue(nativeSessionTelemetry),
    };
  }

  static setTelemetryUploadEnabled(enabled: boolean): void {
    try {
      localStorage.setItem(TELEMETRY_UPLOAD_KEY, enabled ? "true" : "false");
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  static async disableTelemetryUpload(): Promise<void> {
    PerfLogService.setTelemetryUploadEnabled(false);
  }

  static isTelemetryUploadEnabledStatic(): boolean {
    return resolveTelemetryUploadFromStorage({
      isDev: Boolean(import.meta.env.DEV),
      envKill: import.meta.env.VITE_CLYPRA_DISABLE_TELEMETRY_UPLOAD === "true",
    }).enabled;
  }
}

export const perfLogService = new PerfLogService();

/**
 * Local crash diagnostics.
 *
 * Crash data is redacted and written to the dev-log pipeline only. There is no
 * network transport, IndexedDB spool, session upload, or consent gate here.
 */

import { getAppVersionSync } from "@/lib/app/appVersion";
import { lifecycleMonitor, type LifecycleEvent } from "@/core/monitoring/LifecycleMonitor";
import { dlog } from "@/lib/devLog";
import { generateId } from "@/lib/utils/id";

export type CrashType =
  | "RUST_PANIC"
  | "JS_UNCAUGHT"
  | "UNHANDLED_PROMISE"
  | "WEBGL_LOST"
  | "GPU_INIT_FAILURE"
  | "AUDIO_DEVICE_LOST"
  | "EXPORT_FAILURE"
  | "SUBSYSTEM_ERROR";

export interface SystemInfo {
  os: string;
  userAgent: string;
  screenResolution: string;
  devicePixelRatio: number;
  gpuRenderer?: string;
  language: string;
  memory?: {
    jsHeapSizeLimit?: number;
    totalJSHeapSize?: number;
    usedJSHeapSize?: number;
  };
}

export interface CrashErrorPayload {
  name: string;
  message: string;
  stack?: string;
  componentStack?: string;
  code?: string;
}

export interface CrashEnvelope {
  schemaVersion: 1;
  id: string;
  timestamp: string;
  timestampEpochMs: number;
  crashType: CrashType;
  subsystem?: string;
  error: CrashErrorPayload;
  system: SystemInfo;
  app: {
    version: string;
    buildMode: string;
    uptimeSeconds: number;
  };
  breadcrumbs: readonly LifecycleEvent[];
}

const APP_START_TIME = Date.now();
const USER_PATH_REGEXES = [
  /([A-Za-z]:\\Users\\[^\\]+)/gi,
  /(\/Users\/[^\/]+)/gi,
  /(\/home\/[^\/]+)/gi,
];
const SECRET_PATTERNS = [
  /((?:api[_-]?key|bearer|token|auth|password|secret)[=:\s]+)([A-Za-z0-9_\-.]{8,})/gi,
];

export function scrubPII(text: string): string {
  if (!text) return "";
  let result = text;
  for (const regex of USER_PATH_REGEXES) {
    result = result.replace(regex, (match) => {
      if (match.startsWith("/")) {
        const parts = match.split("/");
        return `/${parts[1]}/[REDACTED]`;
      }
      const parts = match.split("\\");
      return `${parts[0]}\\${parts[1]}\\[REDACTED]`;
    });
  }
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, "$1[REDACTED_SECRET]");
  }
  return result;
}

function scrubBreadcrumbs(events: readonly LifecycleEvent[]): LifecycleEvent[] {
  return events.slice(-50).map((event) => ({
    seq: event.seq,
    timestamp: event.timestamp,
    type: event.type,
    ...(event.sessionId ? { sessionId: scrubPII(event.sessionId) } : {}),
    ...(event.detail
      ? {
          detail: Object.fromEntries(
            Object.entries(event.detail).map(([key, value]) => [
              key,
              typeof value === "string" ? scrubPII(value) : value,
            ]),
          ),
        }
      : {}),
  }));
}

export class CrashReportingService {
  private enabled = true;

  public setTelemetryEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isTelemetryEnabled(): boolean {
    return this.enabled;
  }

  public setEndpointOverride(_endpoint: string | null): void {
    // Retained for source compatibility. No endpoint is used.
  }

  public async clearOfflineQueue(): Promise<void> {
    // There is no offline queue.
  }

  public getSystemInfo(): SystemInfo {
    if (typeof window === "undefined") {
      return {
        os: "unknown",
        userAgent: "unknown",
        screenResolution: "0x0",
        devicePixelRatio: 1,
        language: "en",
      };
    }
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const os = ua.includes("Windows")
      ? "windows"
      : ua.includes("Mac")
        ? "macos"
        : ua.includes("Linux")
          ? "linux"
          : "web";
    return {
      os,
      userAgent: scrubPII(ua),
      screenResolution: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
      devicePixelRatio: window.devicePixelRatio || 1,
      language: typeof navigator !== "undefined" ? navigator.language : "en",
    };
  }

  public createEnvelope(params: {
    crashType: CrashType;
    error: Error | string | { name?: string; message: string; stack?: string; code?: string };
    subsystem?: string;
    componentStack?: string;
    activeProjectId?: string;
  }): CrashEnvelope {
    const errorObj =
      typeof params.error === "string"
        ? { name: "Error", message: params.error }
        : params.error instanceof Error
          ? { name: params.error.name, message: params.error.message, stack: params.error.stack }
          : params.error;
    const now = Date.now();
    return {
      schemaVersion: 1,
      id: generateId("crash"),
      timestamp: new Date(now).toISOString(),
      timestampEpochMs: now,
      crashType: params.crashType,
      subsystem: params.subsystem,
      error: {
        name: scrubPII(errorObj.name || "Error"),
        message: scrubPII(errorObj.message),
        stack: errorObj.stack ? scrubPII(errorObj.stack) : undefined,
        componentStack: params.componentStack ? scrubPII(params.componentStack) : undefined,
        code: "code" in errorObj ? errorObj.code : undefined,
      },
      system: this.getSystemInfo(),
      app: {
        version: getAppVersionSync(),
        buildMode: import.meta.env.MODE || "production",
        uptimeSeconds: Math.floor((now - APP_START_TIME) / 1000),
      },
      breadcrumbs: scrubBreadcrumbs(lifecycleMonitor.getLog()),
    };
  }

  public async reportCrash(params: {
    crashType: CrashType;
    error: Error | string | { name?: string; message: string; stack?: string; code?: string };
    subsystem?: string;
    componentStack?: string;
    activeProjectId?: string;
  }): Promise<CrashEnvelope | null> {
    if (!this.enabled) return null;
    const envelope = this.createEnvelope(params);
    dlog.error("general", "frontend.crash", {
      crashType: envelope.crashType,
      subsystem: envelope.subsystem,
      error: envelope.error,
    });
    return envelope;
  }

  public async flushOfflineQueue(): Promise<number> {
    return 0;
  }
}

export const crashReporter = new CrashReportingService();

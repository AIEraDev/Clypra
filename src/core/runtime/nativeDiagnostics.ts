import { listen } from "@tauri-apps/api/event";
import { crashReporter } from "@/core/telemetry";

export interface NativeDiagnostic {
  level: "error" | "warning";
  source: string;
  code: string;
  message: string;
  timestampEpochMs: number;
}

const MAX_DIAGNOSTICS = 100;
const diagnostics: NativeDiagnostic[] = [];

export function getNativeDiagnostics(): NativeDiagnostic[] {
  return diagnostics.map((entry) => ({ ...entry }));
}

export function clearNativeDiagnostics(): void {
  diagnostics.length = 0;
}

/**
 * Determine whether a native diagnostic event represents a fatal crash that
 * should be escalated to `crashReporter` as `GPU_INIT_FAILURE`.
 *
 * Benign FFmpeg HEVC open-GOP seek notices (`decode-reference-error` from
 * `ffmpeg-decoder`, e.g. missing POC/RPS on CRA leading RASL frames during
 * reverse/scrub seeks) recover automatically and must not be misclassified as
 * fatal GPU initialization crashes.
 */
export function shouldReportNativeDiagnosticAsCrash(
  payload: NativeDiagnostic,
): boolean {
  if (payload.level !== "error") return false;
  if (
    payload.source === "ffmpeg-decoder" &&
    payload.code === "decode-reference-error"
  ) {
    return false;
  }
  return true;
}

/**
 * Returns true if the payload is a structured Rust native diagnostic with
 * `source`, `code`, or `message` fields (as opposed to an internal marker
 * event such as `sched.decision` emitted on the same Tauri event channel).
 */
export function isFormattedNativeDiagnostic(
  payload: Partial<NativeDiagnostic> | null | undefined,
): payload is NativeDiagnostic {
  return Boolean(
    payload &&
      (typeof payload.source === "string" ||
        typeof payload.code === "string" ||
        typeof payload.message === "string"),
  );
}

/**
 * Installs the native error bridge.
 * - Logs native errors to the in-memory ring buffer.
 * - Forwards fatal error-level diagnostics to the crash reporting pipeline.
 * - DevTools can inspect `window.__CLYPRA_NATIVE_DIAGNOSTICS__` when needed.
 */
export async function installNativeDiagnostics(): Promise<() => void> {
  const unlisten = await listen<NativeDiagnostic>(
    "clypra://native-diagnostic",
    (event) => {
      if (!isFormattedNativeDiagnostic(event.payload)) {
        return;
      }
      diagnostics.push(event.payload);
      if (diagnostics.length > MAX_DIAGNOSTICS) diagnostics.shift();

      if (shouldReportNativeDiagnosticAsCrash(event.payload)) {
        console.error(`[native-diagnostic] ${event.payload.source}: ${event.payload.code} - ${event.payload.message}`, event.payload);

        // Forward fatal error-level native diagnostics to crash telemetry pipeline.
        void crashReporter.reportCrash({
          crashType: "GPU_INIT_FAILURE",
          error: {
            name: `NativeError:${event.payload.code}`,
            message: event.payload.message,
            code: event.payload.code,
          },
          subsystem: event.payload.source,
        });
      } else {
        console.warn(`[native-diagnostic] ${event.payload.source}: ${event.payload.code} - ${event.payload.message}`, event.payload);
      }
    },
  );

  if (import.meta.env.DEV && typeof window !== "undefined") {
    (window as Window & {
      __CLYPRA_NATIVE_DIAGNOSTICS__?: {
        getRecent: () => NativeDiagnostic[];
        clear: () => void;
      };
    }).__CLYPRA_NATIVE_DIAGNOSTICS__ = {
      getRecent: getNativeDiagnostics,
      clear: clearNativeDiagnostics,
    };
  }

  return unlisten;
}

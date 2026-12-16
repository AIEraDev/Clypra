import { describe, expect, it } from "vitest";
import {
  isFormattedNativeDiagnostic,
  shouldReportNativeDiagnosticAsCrash,
  type NativeDiagnostic,
} from "../nativeDiagnostics";

function makeDiagnostic(
  overrides: Partial<NativeDiagnostic>,
): NativeDiagnostic {
  return {
    level: "error",
    source: "native-surface",
    code: "wgpu-device-lost",
    message: "GPU device lost",
    timestampEpochMs: 1_700_000_000_000,
    ...overrides,
  };
}

describe("shouldReportNativeDiagnosticAsCrash", () => {
  it("reports fatal native GPU/surface errors as crashes", () => {
    expect(shouldReportNativeDiagnosticAsCrash(makeDiagnostic({}))).toBe(true);
  });

  it("does not escalate warnings to crash reports", () => {
    expect(
      shouldReportNativeDiagnosticAsCrash(makeDiagnostic({ level: "warning" })),
    ).toBe(false);
  });

  it("downgrades recoverable FFmpeg HEVC open-GOP decode-reference-error notices", () => {
    expect(
      shouldReportNativeDiagnosticAsCrash(
        makeDiagnostic({
          level: "error",
          source: "ffmpeg-decoder",
          code: "decode-reference-error",
          message: "FFmpeg HEVC reference error: missing picture reference (POC)",
        }),
      ),
    ).toBe(false);
  });

  it("ignores marker-only diagnostic payloads that lack source/code/message", () => {
    expect(
      isFormattedNativeDiagnostic({
        marker: "sched.decision",
        action: "start",
      } as unknown as Partial<NativeDiagnostic>),
    ).toBe(false);
    expect(isFormattedNativeDiagnostic(makeDiagnostic({}))).toBe(true);
  });
});

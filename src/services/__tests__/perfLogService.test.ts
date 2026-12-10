import { describe, it, expect, vi } from "vitest";
import { perfLogService, sanitizeTelemetryValue } from "../perfLogService";

describe("PerfLogService local dev-log integration", () => {
  it("accepts diagnostic events without a session or upload sink", () => {
    expect(() => {
      perfLogService.enqueue({
        kind: "worker-error",
        sessionId: "ignored",
        timestampEpochMs: Date.now(),
        payload: { error: "Simulated worker error" },
      });
    }).not.toThrow();
    expect(perfLogService.getSessionId()).toBeNull();
  });

  it("redacts local paths in nested diagnostics", () => {
    const sanitized = sanitizeTelemetryValue({
      videoPath: "/Users/example/clip.mov",
      fileUrl: "file:///Users/example/clip.mov",
      safe: "native-video-path",
    }) as Record<string, unknown>;
    const encoded = JSON.stringify(sanitized);
    expect(encoded).not.toContain("/Users/example");
    expect(encoded).not.toContain("file:///Users/example");
    expect(encoded).toContain("[redacted-path]");
    expect(sanitized.safe).toBe("native-video-path");
  });

  it("never performs a network write when generating a report", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const report = await perfLogService.generateDiagnosticReport();
    expect(report).not.toHaveProperty("sessionId");
    expect(report).not.toHaveProperty("installId");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

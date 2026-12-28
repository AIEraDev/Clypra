import { describe, expect, it } from "vitest";
import {
  buildDesktopDiagnosticsBundle,
  scrubDiagnosticsText,
} from "../diagnosticsBundle";

describe("diagnosticsBundle", () => {
  it("redacts personal paths, emails, and bearer tokens", () => {
    const raw =
      "Failed loading /Users/alice/Movies/secret.mp4 and C:\\Users\\bob\\clip.mov for alice@example.com with Bearer eyJhbGciOiJIUzI1NiJ9.abcdef";
    const scrubbed = scrubDiagnosticsText(raw);
    expect(scrubbed).not.toContain("/Users/alice");
    expect(scrubbed).not.toContain("C:\\Users\\bob");
    expect(scrubbed).not.toContain("alice@example.com");
    expect(scrubbed).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(scrubbed).toContain("<path>");
    expect(scrubbed).toContain("<email>");
    expect(scrubbed).toContain("<redacted>");
  });

  it("caps included log lines at the most recent 200 entries", () => {
    const logs = Array.from({ length: 240 }, (_, i) => `log-line-${i}`);
    const report = buildDesktopDiagnosticsBundle({
      appVersion: "1.9.4",
      osLabel: "macOS 15",
      presenterMode: "native-metal",
      projectCount: 3,
      recentLogs: logs,
    });
    expect(report).toContain("log-line-239");
    expect(report).toContain("log-line-40");
    expect(report).not.toContain("log-line-39\n");
  });
});

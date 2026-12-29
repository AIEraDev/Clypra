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

  it("redacts quoted paths with spaces, forward-slash Windows, tilde, file://, secrets, and IPv4", () => {
    const raw = [
      'open "/Users/Jane Doe/Movies/private clip.mp4"',
      "win C:/Users/bob/Videos/take1.mov",
      "home ~/Desktop/draft.clypra",
      "uri file:///Users/alice/test.mp4",
      'api_key="sk_test_123456" secret=abcdef12 password=hunter2 lan 192.168.1.42',
    ].join(" | ");
    const scrubbed = scrubDiagnosticsText(raw);
    expect(scrubbed).not.toContain("Jane Doe");
    expect(scrubbed).not.toContain("private clip.mp4");
    expect(scrubbed).not.toContain("C:/Users/bob");
    expect(scrubbed).not.toContain("~/Desktop/draft.clypra");
    expect(scrubbed).not.toContain("file:///Users/alice");
    expect(scrubbed).not.toContain("sk_test_123456");
    expect(scrubbed).not.toContain("abcdef12");
    expect(scrubbed).not.toContain("hunter2");
    expect(scrubbed).not.toContain("192.168.1.42");
    expect(scrubbed).toContain("<ip>");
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

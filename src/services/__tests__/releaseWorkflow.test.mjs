import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  resolve(process.cwd(), ".github/workflows/release.yml"),
  "utf8",
);

describe("release workflow", () => {
  it("runs the POSIX devlog guard with Bash on every runner", () => {
    const step = workflow.match(
      /- name: Verify devlog is disabled in release builds([\s\S]*?)(?=\n      - name:|\n  sync-updater-manifests:)/,
    )?.[1];

    expect(step).toContain("shell: bash");
    expect(step).toContain("CLYPRA_DEVLOG_BUILD");
  });
});

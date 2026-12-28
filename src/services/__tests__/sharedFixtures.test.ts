import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const FIXTURES_DIR = path.resolve(process.cwd(), "mobile/shared/fixtures");

describe("shared cross-platform golden fixtures", () => {
  it("contains valid export-preflight, timeline-rules, and state-migration fixtures", () => {
    for (const file of [
      "export-preflight.json",
      "timeline-rules.json",
      "state-migration.json",
    ]) {
      const fullPath = path.join(FIXTURES_DIR, file);
      expect(fs.existsSync(fullPath), `${file} should exist`).toBe(true);
      const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8")) as {
        schemaVersion: number;
      };
      expect(parsed.schemaVersion).toBe(1);
    }
  });

  it("matches mobile/VERSION semver format", () => {
    const versionPath = path.resolve(process.cwd(), "mobile/VERSION");
    expect(fs.existsSync(versionPath)).toBe(true);
    const version = fs.readFileSync(versionPath, "utf8").trim();
    expect(version).toMatch(/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/);
  });

  it("keeps legacy state-migration defaults safe", () => {
    const data = JSON.parse(
      fs.readFileSync(path.join(FIXTURES_DIR, "state-migration.json"), "utf8"),
    ) as {
      legacyV2: { version: number; projects: unknown[] };
      expectedDefaults: Record<string, boolean>;
    };
    expect(data.legacyV2.version).toBe(2);
    expect(data.expectedDefaults.magneticSnapEnabled).toBe(true);
    expect(data.expectedDefaults.hapticsEnabled).toBe(true);
    expect(data.expectedDefaults.reduceMotion).toBe(false);
    expect(data.expectedDefaults.isOnline).toBe(true);
  });
});

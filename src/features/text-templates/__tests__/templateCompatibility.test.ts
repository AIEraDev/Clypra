import { describe, expect, it } from "vitest";
import { checkTemplateRendererCompatibility } from "../templateCompatibility";

function artifact(rendererVersion: string) {
  return {
    kind: "text-template",
    schemaVersion: 4,
    metadata: { id: "compat", label: "Compat", category: "title-card", tags: [] },
    document: { id: "compat", kind: "text-template", schemaVersion: 4, templateVersion: 1, canvas: { width: 100, height: 100 }, nodes: [] },
    controls: [],
    timing: { duration: 1, fps: 30, durationPolicy: "fixed" },
    dependencies: { assets: [], fonts: [], textEffects: [] },
    revision: { revisionId: "r1", contentHash: "h1", schemaVersion: 4, rendererVersion, createdAt: "2026-01-01" },
  };
}

describe("template renderer compatibility", () => {
  it("refuses templates requiring a newer renderer", () => {
    const result = checkTemplateRendererCompatibility(artifact("1.6.0"), "1.5.0");
    expect(result.compatible).toBe(false);
    expect(result.message).toContain("1.6.0");
    expect(checkTemplateRendererCompatibility(artifact("1.10.0"), "1.6.0").compatible).toBe(false);
  });

  it("accepts older and equal renderer revisions", () => {
    expect(checkTemplateRendererCompatibility(artifact("1.5.0"), "1.6.0").compatible).toBe(true);
    expect(checkTemplateRendererCompatibility(artifact("1.6.0"), "1.6.0").compatible).toBe(true);
  });
});

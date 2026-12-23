import { describe, expect, it } from "vitest";
import { getStaticTemplateFallback, mergeCategoryTemplates } from "../TemplateGrid";

describe("TemplateGrid local catalog fallback", () => {
  it("exposes the bundled Crown template when the title-card API is unavailable", () => {
    const fallback = getStaticTemplateFallback("title-card");

    expect(fallback.map((template) => template.id)).toContain("crown-of-thorns");
    expect(fallback[0]?.templateData).toBeTruthy();
  });

  it("does not put a title-card fallback into another category", () => {
    expect(getStaticTemplateFallback("lower-third")).toEqual([]);
  });

  it("keeps remote ordering and fills only missing bundled templates", () => {
    const remote = [{ id: "remote-title" } as any];
    const merged = mergeCategoryTemplates(remote, "title-card");

    expect(merged[0]).toBe(remote[0]);
    expect(merged.filter((template) => template.id === "crown-of-thorns")).toHaveLength(1);
  });
});

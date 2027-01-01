import { describe, expect, it } from "vitest";
import { getStaticTemplateFallback, mergeCategoryTemplates } from "../TemplateGrid";

describe("TemplateGrid API-only catalog behavior", () => {
  it("returns no bundled static template fallback now that templates are served from R2", () => {
    expect(getStaticTemplateFallback("title-card")).toEqual([]);
    expect(getStaticTemplateFallback("lower-third")).toEqual([]);
  });

  it("preserves remote API templates without appending bundled fallbacks", () => {
    const remote = [{ id: "remote-title" } as any];
    const merged = mergeCategoryTemplates(remote, "title-card");

    expect(merged).toEqual(remote);
  });

  it("keeps kinetic caption presets out of the Text template picker", () => {
    const remote = [{ id: "remote-kinetic" } as any];
    expect(mergeCategoryTemplates(remote, "kinetic-type")).toEqual([]);
    expect(mergeCategoryTemplates(remote, "title-card")).toEqual(remote);
  });
});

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

  it("adds the local Intro Pop v1 only to the kinetic category when the dev flag is on", () => {
    (globalThis as { __CLYPRA_KINETIC_V1?: boolean }).__CLYPRA_KINETIC_V1 = true;
    try {
      const remote = [{ id: "remote-kinetic" } as any];
      const merged = mergeCategoryTemplates(remote, "kinetic-type");
      expect(merged.map((template) => template.id)).toEqual([
        "remote-kinetic",
        "kinetic-intro-pop-v1",
      ]);
      expect(mergeCategoryTemplates(remote, "title-card")).toEqual(remote);
    } finally {
      delete (globalThis as { __CLYPRA_KINETIC_V1?: boolean })
        .__CLYPRA_KINETIC_V1;
    }
  });

  it("leaves the kinetic category API-only when the dev flag is off", () => {
    (globalThis as { __CLYPRA_KINETIC_V1?: boolean }).__CLYPRA_KINETIC_V1 = false;
    try {
      const remote = [{ id: "remote-kinetic" } as any];
      expect(mergeCategoryTemplates(remote, "kinetic-type")).toEqual(remote);
    } finally {
      delete (globalThis as { __CLYPRA_KINETIC_V1?: boolean })
        .__CLYPRA_KINETIC_V1;
    }
  });
});

import { describe, expect, it } from "vitest";
import { EDITORIAL_FOCUS_TEMPLATE } from "../editorialFocus";
import { ALL_TEMPLATES } from "../index";

describe("Editorial Focus template", () => {
  it("uses a distinct three-node editorial composition", () => {
    const nodes = EDITORIAL_FOCUS_TEMPLATE.document.nodes;

    expect(EDITORIAL_FOCUS_TEMPLATE.metadata.id).toBe("editorial-focus");
    expect(nodes.map((node) => node.id)).toEqual([
      "editorial-focus-kicker",
      "editorial-focus-headline",
      "editorial-focus-support",
    ]);
    expect(nodes.filter((node) => node.type === "text").map((node) => node.text)).toEqual([
      "A CLOSER LOOK",
      "THE QUIET TURN",
      "CHANGES EVERYTHING",
    ]);
  });

  it("keeps the support line inside a safe right margin", () => {
    const support = EDITORIAL_FOCUS_TEMPLATE.document.nodes.find(
      (node) => node.id === "editorial-focus-support",
    );

    expect(support).toBeDefined();
    expect(Number(support?.x ?? 0) + Number(support?.width ?? 0)).toBeLessThanOrEqual(1740);
    expect(support?.animation?.in).toBe("slide-right");
    expect(support?.type === "text" ? support.style.textColor : undefined).toBe("#D8A35D");
  });

  it("is registered as an editable catalog template", () => {
    const catalogEntry = ALL_TEMPLATES.find(
      (template) => template.id === "editorial-focus",
    );

    expect(catalogEntry?.templateData).toBe(EDITORIAL_FOCUS_TEMPLATE);
    expect(EDITORIAL_FOCUS_TEMPLATE.controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "editorial-focus-headline-text" }),
        expect.objectContaining({ id: "editorial-focus-accent-color" }),
      ]),
    );
  });
});

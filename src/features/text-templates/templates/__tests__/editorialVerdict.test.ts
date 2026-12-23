import { describe, expect, it } from "vitest";
import { EDITORIAL_VERDICT_TEMPLATE } from "../editorialVerdict";
import { ALL_TEMPLATES } from "../index";
import { instantiateTextTemplateArtifact } from "../../instantiateTemplate";

describe("Editorial Verdict template", () => {
  it("uses a distinct three-node editorial composition", () => {
    const nodes = EDITORIAL_VERDICT_TEMPLATE.document.nodes.filter(
      (node) => node.type === "text",
    );

    expect(EDITORIAL_VERDICT_TEMPLATE.metadata.id).toBe("editorial-verdict");
    expect(nodes.map((node) => node.id)).toEqual([
      "editorial-kicker",
      "editorial-headline",
      "editorial-accent",
    ]);
    expect(nodes.map((node) => node.text)).toEqual([
      "FIELD NOTE",
      "THE VERDICT",
      "IS IN",
    ]);
    expect(nodes.every((node) => node.animation?.propertyKeyframes === undefined)).toBe(true);
  });

  it("uses opacity-led relative entrances without scale animation", () => {
    const nodes = EDITORIAL_VERDICT_TEMPLATE.document.nodes.filter(
      (node) => node.type === "text",
    );

    expect(nodes.map((node) => node.animation?.in)).toEqual([
      "slide-down",
      "slide-right",
      "slide-right",
    ]);
    expect(nodes.map((node) => node.animation?.inDuration)).toEqual([
      0.35,
      0.6,
      0.8,
    ]);
    expect(nodes.every((node) => !node.animation?.propertyKeyframes?.fontSize)).toBe(true);
  });

  it("is available in the offline catalog and instantiates as one template clip", () => {
    const catalogEntry = ALL_TEMPLATES.find(
      (template) => template.id === "editorial-verdict",
    );
    expect(catalogEntry?.templateData).toBe(EDITORIAL_VERDICT_TEMPLATE);

    const clip = instantiateTextTemplateArtifact(EDITORIAL_VERDICT_TEMPLATE, {
      trackId: "text-track-1",
      startTime: 2,
    });
    expect(clip).toMatchObject({
      kind: "text-template",
      templateId: "editorial-verdict",
      trackId: "text-track-1",
      startTime: 2,
      duration: 3,
    });
    expect(clip.templateControlValues).toMatchObject({
      "editorial-kicker-text": "FIELD NOTE",
      "editorial-headline-text": "THE VERDICT",
      "editorial-accent-text": "IS IN",
      "editorial-accent-color": "#E7B75E",
      "editorial-reveal-duration": 0.8,
    });
  });
});

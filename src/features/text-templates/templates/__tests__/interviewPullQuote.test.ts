import { describe, expect, it } from "vitest";
import { INTERVIEW_PULL_QUOTE_TEMPLATE } from "../interviewPullQuote";
import { ALL_TEMPLATES } from "../index";
import { instantiateTextTemplateArtifact } from "../../instantiateTemplate";

describe("Interview Pull-Quote template", () => {
  it("uses a distinct rule-led quote composition", () => {
    const nodes = INTERVIEW_PULL_QUOTE_TEMPLATE.document.nodes;

    expect(INTERVIEW_PULL_QUOTE_TEMPLATE.metadata.id).toBe("interview-pull-quote");
    expect(nodes.map((node) => node.id)).toEqual([
      "pull-quote-rule",
      "pull-quote-kicker",
      "pull-quote-hero",
      "pull-quote-support",
      "pull-quote-attribution",
    ]);
    expect(nodes[0]?.type).toBe("shape");
    expect(nodes.filter((node) => node.type === "text").map((node) => node.text)).toEqual([
      "ON THE RECORD",
      "THE MOMENT",
      "CHANGED EVERYTHING",
      "FIELD NOTES / 2026",
    ]);
  });

  it("uses constant geometry with relative, non-scaling entrances", () => {
    const textNodes = INTERVIEW_PULL_QUOTE_TEMPLATE.document.nodes.filter(
      (node) => node.type === "text",
    );

    expect(textNodes.map((node) => node.animation?.in)).toEqual([
      "slide-right",
      "slide-right",
      "slide-right",
      "fade",
    ]);
    expect(textNodes.every((node) => !node.animation?.propertyKeyframes?.fontSize)).toBe(true);
    expect(textNodes.every((node) => node.width !== "auto" && node.height !== "auto")).toBe(true);
  });

  it("gives the long support line safe right-side clearance", () => {
    const support = INTERVIEW_PULL_QUOTE_TEMPLATE.document.nodes.find(
      (node) => node.id === "pull-quote-support",
    );

    expect(support?.type).toBe("text");
    expect(support && support.type === "text" ? support.x + Number(support.width) : 0).toBe(1815);
    expect(support && support.type === "text" ? support.style.fontSize : 0).toBe(104);
    expect(support && support.type === "text" ? support.style.textColor : "").toBe("#D8A35D");
  });

  it("is registered and instantiates with stable editable defaults", () => {
    const catalogEntry = ALL_TEMPLATES.find(
      (template) => template.id === "interview-pull-quote",
    );
    expect(catalogEntry?.templateData).toBe(INTERVIEW_PULL_QUOTE_TEMPLATE);

    const clip = instantiateTextTemplateArtifact(INTERVIEW_PULL_QUOTE_TEMPLATE, {
      trackId: "text-track-1",
      startTime: 4,
    });
    expect(clip).toMatchObject({
      kind: "text-template",
      templateId: "interview-pull-quote",
      trackId: "text-track-1",
      startTime: 4,
      duration: 3.2,
    });
    expect(clip.templateControlValues).toMatchObject({
      "pull-quote-kicker-text": "ON THE RECORD",
      "pull-quote-hero-text": "THE MOMENT",
      "pull-quote-support-text": "CHANGED EVERYTHING",
      "pull-quote-attribution-text": "FIELD NOTES / 2026",
      "pull-quote-accent-color": "#D8A35D",
      "pull-quote-reveal-duration": 0.9,
    });
  });
});

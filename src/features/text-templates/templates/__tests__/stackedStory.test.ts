import { describe, expect, it } from "vitest";
import { STACKED_STORY_TEMPLATE } from "../stackedStory";
import { ALL_TEMPLATES } from "../index";

describe("Stacked Story template", () => {
  it("keeps each story beat as an independently editable node", () => {
    const textNodes = STACKED_STORY_TEMPLATE.document.nodes.filter(
      (node) => node.type === "text",
    );

    expect(textNodes.map((node) => node.id)).toEqual([
      "stacked-story-line-one",
      "stacked-story-line-two",
      "stacked-story-line-three",
    ]);
    expect(textNodes.map((node) => node.text)).toEqual([
      "EVERY STORY",
      "HAS A TURN",
      "THIS IS YOURS",
    ]);
    expect(textNodes.every((node) => node.editable)).toBe(true);
  });

  it("uses staggered entrances and preserves safe bounds", () => {
    const nodes = STACKED_STORY_TEMPLATE.document.nodes.filter(
      (node) => node.type === "text",
    );
    const durations = nodes.map((node) => node.animation?.inDuration ?? 0);

    expect(durations).toEqual([0.45, 0.7, 0.95]);
    expect(nodes.every((node) => Number(node.x) + Number(node.width) <= 1740)).toBe(true);
  });

  it("is registered in the template catalog", () => {
    const catalogEntry = ALL_TEMPLATES.find(
      (template) => template.id === "stacked-story",
    );

    expect(catalogEntry?.templateData).toBe(STACKED_STORY_TEMPLATE);
    expect(STACKED_STORY_TEMPLATE.controls).toHaveLength(5);
  });
});

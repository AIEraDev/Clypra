import { describe, expect, it } from "vitest";
import { CROWN_OF_THORNS_TEMPLATE } from "../crownOfThorns";
import { ALL_TEMPLATES } from "../index";
import { instantiateTextTemplateArtifact } from "../../instantiateTemplate";
import { resolveTemplateControlValues } from "@clypra-studio/engine";
import { resolveTemplateRenderInputs } from "@/lib/text/templateControls";

describe("Crown of Thorns template", () => {
  it("uses three independent editable text nodes instead of a split text clip", () => {
    const nodes = CROWN_OF_THORNS_TEMPLATE.document.nodes;
    const textNodes = nodes.filter((node) => node.type === "text");

    expect(CROWN_OF_THORNS_TEMPLATE.metadata.id).toBe("crown-of-thorns");
    expect(textNodes.map((node) => node.id)).toEqual([
      "crown-top-line",
      "crown-middle-line",
      "crown-accent-line",
    ]);
    expect(textNodes.map((node) => node.text)).toEqual([
      "IS THE",
      "CROWN OF",
      "THORNS",
    ]);
    expect(textNodes.every((node) => node.width !== "auto" && node.height !== "auto")).toBe(true);
    expect(textNodes.map((node) => node.style.textColor)).toEqual([
      "#FFFFFF",
      "#FFFFFF",
      "#EF1111",
    ]);
  });

  it("exposes stable controls for line text and accent color", () => {
    expect(CROWN_OF_THORNS_TEMPLATE.controls.map((control) => control.id)).toEqual([
      "crown-top-text",
      "crown-middle-text",
      "crown-accent-text",
      "crown-accent-color",
      "crown-reveal-duration",
      "crown-line-spacing",
    ]);
    expect(CROWN_OF_THORNS_TEMPLATE.controls[3]).toMatchObject({
      type: "color",
      defaultValue: "#EF1111",
      target: {
        nodeId: "crown-accent-line",
        propertyPath: "style.textColor",
      },
    });
  });

  it("encodes a deterministic sequential reveal in node data", () => {
    const nodes = CROWN_OF_THORNS_TEMPLATE.document.nodes.filter(
      (node) => node.type === "text",
    );
    expect(nodes[2]?.animation?.in).toBe("none");
    expect(nodes[2]?.animation?.inDuration).toBe(1);
    expect(nodes[2]?.style.fontSize).toBe(480);
    expect(nodes[2]?.animation?.propertyKeyframes?.x?.keyframes).toEqual([
      { time: 0, value: -40 },
      { time: 0.3, value: -40 },
      { time: 1, value: 120, easing: "ease-out" },
    ]);
    expect(nodes[1]?.animation?.in).toBe("slide-down");
    expect(nodes[1]?.animation?.propertyKeyframes?.y).toBeUndefined();
    expect(nodes.every((node) => !node.animation?.propertyKeyframes?.fontSize)).toBe(true);
    const opacityFrames = nodes.map((node) =>
      node.type === "text"
        ? node.animation?.propertyKeyframes?.opacity?.keyframes
        : undefined,
    );

    expect(CROWN_OF_THORNS_TEMPLATE.timing.duration).toBe(3);
    expect(
      CROWN_OF_THORNS_TEMPLATE.controls.find(
        (control) => control.id === "crown-reveal-duration",
      )?.defaultValue,
    ).toBe(1);
    expect(CROWN_OF_THORNS_TEMPLATE.timing.durationPolicy).toBe("stretch");
    expect(opacityFrames[0]?.[0]).toMatchObject({ time: 0, value: 1 });
    expect(opacityFrames[1]?.[0]).toMatchObject({ time: 0, value: 0 });
    expect(opacityFrames[1]?.[2]).toMatchObject({ time: 0.24, value: 1 });
    expect(opacityFrames[2]?.[0]).toMatchObject({ time: 0, value: 0 });
    expect(opacityFrames[2]?.[2]).toMatchObject({ time: 1, value: 1 });
  });

  it("is available through the existing offline template catalog and instantiates as one clip", () => {
    const catalogEntry = ALL_TEMPLATES.find(
      (template) => template.id === "crown-of-thorns",
    );
    expect(catalogEntry?.templateData).toBe(CROWN_OF_THORNS_TEMPLATE);

    const clip = instantiateTextTemplateArtifact(CROWN_OF_THORNS_TEMPLATE, {
      trackId: "text-track-1",
      startTime: 2,
    });
    expect(clip).toMatchObject({
      kind: "text-template",
      templateId: "crown-of-thorns",
      trackId: "text-track-1",
      startTime: 2,
      duration: 3,
    });
    expect(clip.templateControlValues).toMatchObject({
      "crown-top-text": "IS THE",
      "crown-middle-text": "CROWN OF",
      "crown-accent-text": "THORNS",
      "crown-accent-color": "#EF1111",
      "crown-reveal-duration": 1,
      "crown-line-spacing": -64,
    });
    expect(() =>
      resolveTemplateControlValues(CROWN_OF_THORNS_TEMPLATE, {
        templateControlValues: clip.templateControlValues,
      }),
    ).not.toThrow();

    const defaultRenderInputs = resolveTemplateRenderInputs(CROWN_OF_THORNS_TEMPLATE, {});
    expect(defaultRenderInputs.controlValues["crown-line-spacing"]).toBe(-64);
    expect((defaultRenderInputs.artifact.document.nodes[1] as any).y).toBe(356);
    expect((defaultRenderInputs.artifact.document.nodes[2] as any).y).toBe(497);
  });
});

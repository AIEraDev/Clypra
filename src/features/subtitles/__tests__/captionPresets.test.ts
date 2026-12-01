import { describe, expect, it } from "vitest";
import { getUnifiedCaptionTemplates, textEffectToCaptionTemplate } from "../captionStyles";
import type { TemplateDefinition } from "@/features/text-templates/types";

describe("API-only caption catalog", () => {
  it("does not inject local presets", () => {
    expect(getUnifiedCaptionTemplates()).toEqual([]);
    const cloud: TemplateDefinition[] = [{ id: "published-caption", category: "caption", name: "Published Caption", canvasWidth: 1920, canvasHeight: 1080, layers: [] }];
    expect(getUnifiedCaptionTemplates(cloud)).toEqual(cloud);
  });

  it("converts a published effect to a versioned renderer-native style", () => {
    const result = textEffectToCaptionTemplate({ id: "published-caption", name: "Published Caption", category: "caption", fillColor: "#FFFFFF", strokeEnabled: true, strokeColor: "#000000", strokeWidth: 2, panelEnabled: true, panelColor: "#111111", tags: ["kinetic"] });
    expect(result.schemaVersion).toBe(1);
    expect((result as any).previewText).toBe("Aa");
    expect((result as any).patch.captionPreset.activeScale).toBe(1.06);
  });
});

import { describe, expect, it } from "vitest";
import {
  captionPresetToTextClipPatch,
  getUnifiedCaptionTemplates,
  resolveCaptionPreset,
  textEffectToCaptionTemplate,
  updateCaptionPresetFromTextClipPatch,
} from "../captionStyles";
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

  it("maps a selected published caption style into the renderer and editable text controls", () => {
    const template: TemplateDefinition = {
      id: "fire-orange",
      name: "Fire Orange",
      category: "caption",
      canvasWidth: 1920,
      canvasHeight: 1080,
      stylePreview: {
        textColor: "#ff6a00",
        strokeColor: "#170800",
        strokeWidth: 3,
        fontWeight: 700,
        fontFamily: "Outfit Variable",
      },
      patch: {
        color: "#ff6a00",
        fontSize: 42,
        stroke: { color: "#170800", width: 3 },
      },
    };

    const preset = resolveCaptionPreset(template);
    const editable = captionPresetToTextClipPatch(preset);

    expect(preset.id).toBe("fire-orange");
    expect(preset.inactiveColor).toBe("#ff6a00");
    expect(preset.strokeEnabled).toBe(true);
    expect(preset.strokeColor).toBe("#170800");
    expect(editable.color).toBe("#ff6a00");
    expect(editable.fontSize).toBe(42);
  });

  it("keeps kinetic preset behavior when Text controls are edited", () => {
    const template = textEffectToCaptionTemplate({
      id: "kinetic-cyan",
      name: "Kinetic Cyan",
      category: "caption",
      fillColor: "#00ddff",
      strokeEnabled: true,
      strokeColor: "#00111a",
      strokeWidth: 2,
      tags: ["kinetic"],
    });
    const original = resolveCaptionPreset(template);
    const edited = updateCaptionPresetFromTextClipPatch(original, {
      fontSize: 48,
      color: "#ffffff",
    });

    expect(edited.fontSize).toBe(48);
    expect(edited.inactiveColor).toBe("#ffffff");
    expect(edited.strokeEnabled).toBe(true);
    expect(edited.id).toBe("kinetic-cyan");
  });
});

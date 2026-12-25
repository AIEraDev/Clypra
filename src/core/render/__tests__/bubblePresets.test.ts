import { describe, it, expect } from "vitest";
import { BUBBLE_PRESETS } from "@/components/editor/properties/data/bubblePresets";
import { renderBubbleBackground } from "@/core/render/bubbleRenderer";

const SIGNATURE_IDS = [
  "bubble-paper-torn",
  "bubble-paper-kraft",
  "bubble-speech-round",
  "bubble-speech-chalk-rose",
  "bubble-cloud-dotted",
  "bubble-comic-bam",
  "bubble-ribbon-sunny",
];

function createMockCtx() {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "globalAlpha") return 1;
        if (prop === "createLinearGradient" || prop === "createRadialGradient") {
          return () => ({ addColorStop: () => undefined });
        }
        return () => undefined;
      },
      set() {
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
}

describe("Text Bubble Presets (end-to-end engine parity)", () => {
  it("ships 7 unique signature bubble presets matching real engine renderers", () => {
    const ctx = createMockCtx();
    for (const id of SIGNATURE_IDS) {
      const preset = BUBBLE_PRESETS.find((p) => p.id === id);
      expect(preset, `missing preset ${id}`).toBeDefined();
      expect(preset?.background?.bubblePresetId).toBe(id);
      expect(
        renderBubbleBackground(ctx, id, 0, 0, 200, 80, {
          color: preset!.background!.color,
          opacity: preset!.background!.opacity,
          borderRadius: preset!.background!.borderRadius,
        }),
      ).toBe(true);
    }
  });

  it("contains zero profanity in bubble sample text", () => {
    for (const preset of BUBBLE_PRESETS) {
      expect(preset.sampleText.toLowerCase()).not.toContain("fuck");
    }
  });
});

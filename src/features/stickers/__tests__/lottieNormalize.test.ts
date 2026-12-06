import { describe, it, expect } from "vitest";
import { normalizeLottieAnimationData } from "../lottieNormalize";
import { STARTER_STICKERS } from "../starterStickers";

describe("normalizeLottieAnimationData", () => {
  it("fills missing layer ip/op/st and keyframe o/i/e bounds for starter stickers", () => {
    for (const sticker of STARTER_STICKERS) {
      const normalized = normalizeLottieAnimationData<{
        ip: number;
        op: number;
        layers: Array<{
          ip?: number;
          op?: number;
          st?: number;
          ks?: Record<string, { a?: number; k?: Array<Record<string, unknown>> }>;
        }>;
      }>(sticker.lottieData);

      for (const layer of normalized.layers) {
        expect(typeof layer.ip).toBe("number");
        expect(typeof layer.op).toBe("number");
        expect(typeof layer.st).toBe("number");

        for (const prop of Object.values(layer.ks ?? {})) {
          if (prop?.a === 1 && Array.isArray(prop.k)) {
            for (let i = 0; i < prop.k.length - 1; i++) {
              const kf = prop.k[i];
              if (kf.h === 1) continue;
              expect(kf.o).toBeDefined();
              expect(kf.i).toBeDefined();
              expect(kf.e).toBeDefined();
            }
          }
        }
      }
    }
  });
});

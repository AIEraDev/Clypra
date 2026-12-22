import { describe, expect, it } from "vitest";
import {
  createTextClip,
  resolveTextClipStyleUpdate,
  shouldRecalculateTextClipBounds,
  hasTextClipContentTransformDrift,
  resolveTextClipContentTransform,
} from "@/lib/text/textClip";
import { resolveCanonicalFamily } from "@/core/fonts/fontRegistry";
import { buildClipPropertyTransform } from "../properties/core/PropertiesPanel";
import type { TextClip } from "@/types";

describe("Text Bounds Recalculation & Font Stack Resolution", () => {
  describe("resolveCanonicalFamily CSS Font Stacks", () => {
    it("resolves default fallback font stack 'Inter, system-ui, sans-serif' to 'Inter Variable'", () => {
      expect(resolveCanonicalFamily("Inter, system-ui, sans-serif")).toBe(
        "Inter Variable",
      );
    });

    it("resolves quoted variable font stack \"'Inter Variable', sans-serif\" to 'Inter Variable'", () => {
      expect(resolveCanonicalFamily("'Inter Variable', sans-serif")).toBe(
        "Inter Variable",
      );
    });

    it("resolves Roboto fallback stack to 'Roboto Variable'", () => {
      expect(resolveCanonicalFamily("Roboto, Arial, sans-serif")).toBe(
        "Roboto Variable",
      );
    });

    it("resolves Roboto Condensed stack to 'Roboto Condensed Variable'", () => {
      expect(resolveCanonicalFamily("'Roboto Condensed', sans-serif")).toBe(
        "Roboto Condensed Variable",
      );
    });

    it("preserves system fonts with generic fallbacks", () => {
      expect(resolveCanonicalFamily("Times New Roman, serif")).toBe(
        "Times New Roman",
      );
      expect(resolveCanonicalFamily("Arial, sans-serif")).toBe("Arial");
    });
  });

  describe("resolveTextClipStyleUpdate on Font Size & Content Change", () => {
    it("marks transform, role, and width constraint edits as layout changes", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "A long title that needs a layout contract",
        fontSize: 48,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });

      expect(
        shouldRecalculateTextClipBounds(clip, { textTransform: "uppercase" }),
      ).toBe(true);
      expect(shouldRecalculateTextClipBounds(clip, { maxWidth: 320 })).toBe(
        true,
      );
      expect(shouldRecalculateTextClipBounds(clip, { textRole: "caption" })).toBe(
        true,
      );
    });

    it("allows a template-to-plain transition to refit the authored bounds", () => {
      const clip = {
        ...createTextClip({
          trackId: "track-1",
          startTime: 0,
          text: "Template text",
          fontSize: 48,
          canvasWidth: 1920,
          canvasHeight: 1080,
        }),
        templateId: "template-1",
      } as TextClip;

      expect(
        shouldRecalculateTextClipBounds(clip, {
          templateId: undefined,
          text: "A much longer plain text title",
        }),
      ).toBe(true);
    });

    it("recalculates bounds when font size increases to 400px while keeping center stationary", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Abdulkabir",
        fontSize: 48,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });

      const initialCenterX = clip.x + clip.width / 2;
      const initialCenterY = clip.y + clip.height / 2;

      const updated = resolveTextClipStyleUpdate(
        clip,
        { fontSize: 400 },
        1920,
        1080,
      ) as Partial<TextClip>;

      expect(updated.fontSize).toBe(400);
      expect(updated.width).toBeDefined();
      expect(updated.height).toBeDefined();

      // At 400px, width and height must be much larger than at 48px
      expect(updated.width!).toBeGreaterThan(clip.width * 3);
      expect(updated.height!).toBeGreaterThan(clip.height * 3);

      // Center must remain stationary
      const newCenterX = updated.x! + updated.width! / 2;
      const newCenterY = updated.y! + updated.height! / 2;
      expect(newCenterX).toBeCloseTo(initialCenterX, 1);
      expect(newCenterY).toBeCloseTo(initialCenterY, 1);

      // Aspect ratio must match new width / height
      expect(updated.sourceAspectRatio).toBeCloseTo(
        updated.width! / updated.height!,
        2,
      );
    });

    it("recalculates bounds when text content expands from short to long", () => {
      const shortClip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Hi",
        fontSize: 100,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });

      const updated = resolveTextClipStyleUpdate(
        shortClip,
        { text: "Abdulkabir with a much longer headline" },
        1920,
        1080,
      ) as Partial<TextClip>;

      expect(updated.width!).toBeGreaterThan(shortClip.width * 3);
    });

    it("CLY-TEXT-034: refreshes transformed base bounds when a multiline background changes", () => {
      const clip = {
        ...createTextClip({
          trackId: "track-1",
          startTime: 0,
          text: "HEY GUYS,\nABDULKABIR",
          fontSize: 96,
          canvasWidth: 1920,
          canvasHeight: 1080,
        }),
        // These are persisted after a transform drag and are used by the
        // native preview as the unscaled geometry contract.
        baseWidth: 320,
        baseHeight: 120,
      } as TextClip;
      const transformedClip: TextClip = {
        ...clip,
        width: clip.baseWidth! * 3.88,
        height: clip.baseHeight! * 3.88,
      };

      const updated = resolveTextClipStyleUpdate(
        transformedClip,
        {
          background: {
            color: "#007aff",
            padding: 8,
            borderRadius: 0,
            width: 18,
            height: 12,
            style: "split",
          },
        },
        1920,
        1080,
      ) as Partial<TextClip>;

      expect(updated.baseWidth).toBeDefined();
      expect(updated.baseHeight).toBeDefined();
      expect(updated.width! / updated.baseWidth!).toBeCloseTo(3.88, 5);
      expect(updated.height! / updated.baseHeight!).toBeCloseTo(3.88, 5);
      expect(updated.width).toBeGreaterThan(updated.baseWidth!);
      expect(updated.height).toBeGreaterThan(updated.baseHeight!);
    });

    it("skips bounds recalculation when _skipTextBoundsRecalculation is set during live preview drag", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Abdulkabir",
        fontSize: 48,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });

      const updated = resolveTextClipStyleUpdate(
        clip,
        {
          fontSize: 400,
          _skipTextBoundsRecalculation: true,
        } as any,
        1920,
        1080,
      ) as Partial<TextClip>;

      // Bounds keys should NOT be present in preview-only draft update
      expect(updated.fontSize).toBe(400);
      expect(updated.width).toBeUndefined();
      expect(updated.height).toBeUndefined();
    });

    it("recalculates bounds around the preserved center when textRuns (Cinematic Word Emphasis) changes size/style", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Abdulkabir",
        fontSize: 100,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });
      const oldCenterX = clip.x + clip.width / 2;
      const oldCenterY = clip.y + clip.height / 2;

      const updated = resolveTextClipStyleUpdate(
        clip,
        {
          textRuns: [
            {
              start: 0,
              end: 10,
              style: {
                fontFamily: "Playfair Display",
                fontStyle: "italic",
                fontWeight: 600,
                fontSizeScale: 1.24,
              },
            },
          ],
        },
        1920,
        1080,
      );

      expect(updated.width).toBeDefined();
      expect(updated.height).toBeDefined();
      expect(updated.width!).toBeGreaterThan(clip.width * 1.1);
      expect(updated.height!).toBeGreaterThan(clip.height * 1.1);
      expect(updated.x! + updated.width! / 2).toBeCloseTo(oldCenterX, 1);
      expect(updated.y! + updated.height! / 2).toBeCloseTo(oldCenterY, 1);
    });

    it("recalculates bounds around the preserved center when wordTiming (Reveal & Fade) scales/bolds active words", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Abdulkabir",
        fontSize: 100,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });
      const oldCenterX = clip.x + clip.width / 2;
      const oldCenterY = clip.y + clip.height / 2;

      const updated = resolveTextClipStyleUpdate(
        clip,
        {
          wordTiming: {
            enabled: true,
            presetId: "reveal-fade-past",
            coming: { opacity: 0 },
            active: { opacity: 1, scale: 1.06, fontWeight: 700 },
            past: { opacity: 0.55, scale: 1 },
            maxWordsPerLine: 4,
            stackedLines: false,
          },
        },
        1920,
        1080,
      );

      expect(updated.width).toBeDefined();
      expect(updated.height).toBeDefined();
      expect(updated.width!).toBeGreaterThan(clip.width * 1.03);
      expect(updated.x! + updated.width! / 2).toBeCloseTo(oldCenterX, 1);
      expect(updated.y! + updated.height! / 2).toBeCloseTo(oldCenterY, 1);
    });

    it("recalculates bounds when textFinishing.animatedTracking widens letter spacing", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Abdulkabir",
        fontSize: 100,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });

      const updated = resolveTextClipStyleUpdate(
        clip,
        {
          textFinishing: {
            animatedTracking: { from: 0, to: 18, duration: 1 },
          },
        },
        1920,
        1080,
      );

      expect(updated.width).toBeDefined();
      expect(updated.width!).toBeGreaterThan(clip.width + 80);
    });

    it("recalculates width/height for combined style + placement patches (e.g. Cinematic Style Pack with x/y)", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Abdulkabir",
        fontSize: 270,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });

      // Simulate Cinematic Style Pack setting fontSize: 72 + textRuns + wordTiming + placement x/y
      const updated = resolveTextClipStyleUpdate(
        clip,
        {
          fontFamily: "Inter",
          fontSize: 72,
          fontWeight: 500,
          x: 200,
          y: 780,
          textRuns: [
            {
              start: 0,
              end: 10,
              style: { fontFamily: "Playfair Display", fontStyle: "italic", fontSizeScale: 1.24 },
            },
          ],
          wordTiming: {
            enabled: true,
            presetId: "reveal-fade-past",
            coming: { opacity: 0 },
            active: { opacity: 1, scale: 1.06, fontWeight: 700 },
            past: { opacity: 0.55, scale: 1 },
            maxWordsPerLine: 4,
            stackedLines: false,
          },
        },
        1920,
        1080,
      );

      expect(updated.width).toBeDefined();
      expect(updated.height).toBeDefined();
      // Must shrink dramatically from 270px-font box to fit 72px-font box
      expect(updated.width!).toBeLessThan(clip.width * 0.6);
      expect(updated.height!).toBeLessThan(clip.height * 0.6);
    });
  });

  describe("buildClipPropertyTransform on Text Properties Commit", () => {
    it("computes complete old and new transforms including recalculated bounds for fontSize", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Abdulkabir",
        fontSize: 48,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });

      const { oldTransform, newTransform } = buildClipPropertyTransform(
        clip,
        { fontSize: 400 },
        1920,
        1080,
      );

      expect(oldTransform.fontSize).toBe(48);
      expect(newTransform.fontSize).toBe(400);

      expect(oldTransform.width).toBe(clip.width);
      expect(oldTransform.height).toBe(clip.height);
      expect(oldTransform.x).toBe(clip.x);
      expect(oldTransform.y).toBe(clip.y);

      expect(newTransform.width).toBeGreaterThan(clip.width * 3);
      expect(newTransform.height).toBeGreaterThan(clip.height * 3);
      expect(newTransform.x).toBeDefined();
      expect(newTransform.y).toBeDefined();
      expect(newTransform.sourceAspectRatio).toBeDefined();
    });
  });

  describe("Plain Text Drift Normalization", () => {
    it("detects drift when plain text clip has mismatch between fontSize and bounds", () => {
      const clip = createTextClip({
        trackId: "track-1",
        startTime: 0,
        text: "Abdulkabir",
        fontSize: 48,
        canvasWidth: 1920,
        canvasHeight: 1080,
      });

      // Simulate a clip where fontSize was updated to 400 without updating bounds
      const staleClip: TextClip = {
        ...clip,
        fontSize: 400,
      };

      expect(hasTextClipContentTransformDrift(staleClip, 1920, 1080)).toBe(
        true,
      );

      const normalized = resolveTextClipContentTransform(
        staleClip,
        1920,
        1080,
        "selection-normalize",
      );

      expect(normalized.width).toBeGreaterThan(clip.width * 3);
      expect(normalized.height).toBeGreaterThan(clip.height * 3);

      const reconciledClip: TextClip = {
        ...staleClip,
        ...normalized,
      };

      expect(hasTextClipContentTransformDrift(reconciledClip, 1920, 1080)).toBe(
        false,
      );
    });
  });
});

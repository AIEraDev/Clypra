import { describe, it, expect } from "vitest";
import {
  KINETIC_CAPTION_PACK,
  applyReduceMotionToCaptionStyle,
  validateCaptionReadability,
} from "../kineticCaptions";
import { buildWordTimedRuns } from "@/core/render/wordTimedText";
import {
  CATALOG_TARGETS,
  RELEASE_12_NEW_CATEGORIES,
  validateCatalogItemQualityGate,
  checkCatalogAuthorization,
  createCapabilityGapReport,
} from "@/features/catalog/release12Catalog";

describe("Release 12k/12l/12m: Kinetic captions first", () => {
  it("ships 12 original kinetic caption styles covering all 8 techniques", () => {
    expect(KINETIC_CAPTION_PACK).toHaveLength(12);
    const ids = new Set(KINETIC_CAPTION_PACK.map((s) => s.id));
    expect(ids.size).toBe(12);

    const techniques = new Set(KINETIC_CAPTION_PACK.flatMap((s) => s.techniques));
    expect(techniques.size).toBe(8);

    for (const style of KINETIC_CAPTION_PACK) {
      expect(style.inMotion).toBeTruthy();
      expect(style.activeWordMotion).toBeTruthy();
      expect(style.outMotion).toBeTruthy();
      expect(style.fontLicense).toBeTruthy();
      expect(style.readableOnLightAndDark).toBe(true);
    }
  });

  it("applies reduce-motion cleanly and enforces readability rules (12l)", () => {
    const reduced = applyReduceMotionToCaptionStyle(KINETIC_CAPTION_PACK[0], true);
    expect(reduced.inMotion).toBe("none");
    expect(reduced.activeWordMotion).toBe("plain-highlight");
    expect(reduced.wordTiming.active?.scale).toBe(1);
    expect(reduced.wordTiming.active?.blur).toBe(0);

    const good = validateCaptionReadability({
      wordCount: 12,
      durationSeconds: 4,
      captionRect: { x: 400, y: 800, width: 1120, height: 120 },
      canvasWidth: 1920,
      canvasHeight: 1080,
      keyWordsInLine: 1,
    });
    expect(good.readable).toBe(true);

    const bad = validateCaptionReadability({
      wordCount: 30,
      durationSeconds: 3,
      captionRect: { x: 10, y: 1000, width: 1000, height: 120 },
      canvasWidth: 1920,
      canvasHeight: 1080,
      keyWordsInLine: 4,
    });
    expect(bad.readable).toBe(false);
    expect(bad.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("evaluates 60 seconds of word-timed kinetic captions at 30fps well within frame budget (12m)", () => {
    const style = KINETIC_CAPTION_PACK[3]; // Stacked Rise
    const samplePhrase = "so this could be the nail in the coffin for the match";
    const totalFrames = 60 * 30; // 1800 frames = 60s @ 30fps

    const start = performance.now();
    for (let f = 0; f < totalFrames; f++) {
      buildWordTimedRuns(samplePhrase, (f % 90) / 30, style.wordTiming, {
        clipDuration: 3.0,
      });
    }
    const elapsedMs = performance.now() - start;
    const avgMsPerFrame = elapsedMs / totalFrames;
    expect(avgMsPerFrame).toBeLessThan(2.0);
  });
});

describe("Release 12a/12c/12d/12i/12j: Catalog quality gate, auth & gap reports", () => {
  it("defines 12 new categories and enforces the 12c quality gate", () => {
    expect(RELEASE_12_NEW_CATEGORIES).toHaveLength(12);
    expect(CATALOG_TARGETS.captionStylesTotal).toBe(24);

    expect(
      validateCatalogItemQualityGate({
        id: "kinetic-spring-pop",
        previewMatchesExport: true,
        measuredFrameMs: 4.2,
        readableOnLightAndDark: true,
        hasThumbnail: true,
        hasLoopingPreview: true,
        fontLicense: "SIL OFL 1.1",
      }).passed,
    ).toBe(true);

    const failed = validateCatalogItemQualityGate({
      id: "bad-item",
      previewMatchesExport: false,
      measuredFrameMs: 25,
      readableOnLightAndDark: false,
      hasThumbnail: false,
      hasLoopingPreview: false,
    });
    expect(failed.passed).toBe(false);
    expect(failed.failures.length).toBe(6);
  });

  it("enforces 3-tier authorization (12i) and builds structured gap reports (12j)", () => {
    expect(checkCatalogAuthorization({ action: "save-private", actor: "claude" }).allowed).toBe(false);
    expect(
      checkCatalogAuthorization({ action: "save-private", actor: "user", userApproved: true }).allowed,
    ).toBe(true);
    expect(
      checkCatalogAuthorization({
        action: "publish-shared",
        actor: "maintainer",
        hasAdminToken: true,
        fromApp: true,
      }).allowed,
    ).toBe(false);
    expect(
      checkCatalogAuthorization({
        action: "publish-shared",
        actor: "maintainer",
        hasAdminToken: true,
        fromApp: false,
      }).allowed,
    ).toBe(true);

    const gap = createCapabilityGapReport("renderer", "liquid-chrome", "metallic-bevel");
    expect(gap.requiredOrder[0]).toBe("generator-validation-rules");
    expect(gap.nearestSupportedFallback).toBe("metallic-bevel");
  });
});

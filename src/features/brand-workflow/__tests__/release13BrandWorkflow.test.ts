import { describe, it, expect, beforeEach } from "vitest";
import {
  saveBrandKit,
  loadBrandKits,
  applyBrandKitToTextClip,
  createStandardProjectTemplate,
} from "../brandKit";
import { planMultiFormatExport } from "../multiFormatExport";
import { runDeliveryChecks } from "../deliveryChecks";
import {
  validateReviewLinkOptIn,
  sortReviewCommentsByTimecode,
} from "../reviewComments";
import type { TextClip } from "@/types";

describe("Release 13: Brand and team workflow (13a-13e)", () => {
  beforeEach(() => {
    if (typeof localStorage !== "undefined") localStorage.clear();
  });

  it("13a & 13b: saves brand kits, applies them to text, and builds project templates", () => {
    const kit = {
      id: "acme-brand",
      name: "Acme Studio",
      primaryFont: "Inter",
      accentFont: "Playfair Display",
      primaryColor: "#FFFFFF",
      accentColor: "#FACC15",
      backgroundColor: "#0F172A",
      defaultCaptionStyleId: "kinetic-spring-pop",
      updatedAt: new Date().toISOString(),
    };
    saveBrandKit(kit);
    expect(loadBrandKits()).toHaveLength(1);

    const textPatch = applyBrandKitToTextClip(kit);
    expect(textPatch.fontFamily).toBe("Inter");
    expect(textPatch.presetId).toBe("kinetic-spring-pop");

    const tpl = createStandardProjectTemplate({
      id: "weekly-show",
      name: "Weekly Interview",
      brandKitId: kit.id,
    });
    expect(tpl.placeholders.map((p) => p.role)).toEqual([
      "intro",
      "footage",
      "captions",
      "outro",
    ]);
  });

  it("13c: plans 16:9, 9:16, and 1:1 exports in one run using Release 9a reframe", () => {
    const jobs = planMultiFormatExport([
      { id: "v1", kind: "video", width: 1920, height: 1080, duration: 10 },
    ]);
    expect(jobs.map((j) => `${j.aspect}:${j.width}x${j.height}`)).toEqual([
      "16:9:1920x1080",
      "9:16:1080x1920",
      "1:1:1080x1080",
    ]);
    expect(jobs[1].reframedClips[0].visualKeyframes?.height?.[0].value).toBe(1920);
  });

  it("13d: flags loudness, safe-zone violations, missing captions, and missing media", () => {
    const offscreenText: TextClip = {
      id: "t1",
      kind: "text",
      trackId: "tr1",
      mediaId: "",
      startTime: 0,
      duration: 3,
      trimIn: 0,
      trimOut: 3,
      x: 10,
      y: 10,
      width: 400,
      height: 100,
      opacity: 1,
      rotation: 0,
      text: "Too close to edge",
      fontSize: 48,
      fontFamily: "Inter",
      color: "#fff",
      align: "center",
      valign: "middle",
      lineHeight: 1.2,
      paddingX: 16,
      paddingY: 16,
    };

    const report = runDeliveryChecks({
      clips: [offscreenText],
      assets: [{ id: "m1", name: "missing.mp4", path: "/gone/missing.mp4" }],
      existingMediaPaths: new Set(),
      canvasWidth: 1920,
      canvasHeight: 1080,
      measuredLoudnessLufs: -9.5,
      targetLoudnessLufs: -14,
    });

    expect(report.ready).toBe(false);
    expect(report.issues.map((i) => i.code)).toEqual([
      "MISSING_MEDIA",
      "LOUDNESS_OFF_TARGET",
      "TEXT_OUTSIDE_SAFE_ZONE",
      "MISSING_CAPTIONS",
    ]);
  });

  it("13e: requires explicit opt-in consent for review links and sorts comments by timecode", () => {
    expect(validateReviewLinkOptIn({ projectId: "p1", optInCloudUpload: false }).allowed).toBe(false);
    expect(validateReviewLinkOptIn({ projectId: "p1", optInCloudUpload: true }).allowed).toBe(true);

    const sorted = sortReviewCommentsByTimecode([
      { id: "2", author: "Sam", timecodeSeconds: 12.5, text: "Trim pause", resolved: false, createdAt: "" },
      { id: "1", author: "Alex", timecodeSeconds: 3.0, text: "Bigger title", resolved: false, createdAt: "" },
    ]);
    expect(sorted.map((c) => c.id)).toEqual(["1", "2"]);
  });
});

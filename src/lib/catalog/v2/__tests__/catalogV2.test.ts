import { describe, expect, it } from "vitest";
import trCrossDissolve from "../entries/tr-cross-dissolve.json";
import {
  checkPublishAdmissionV2,
  resolveBodyEffectPreviewFallbackV2,
  validateCatalogEntryV2,
  validateEntryParamsV2,
  type CatalogEntryV2,
  type ReliabilityCardV2,
} from "../catalogV2";
import fxPixelate from "../entries/fx-pixelate.json";
import bfxBodyGlow from "../entries/bfx-body-glow.json";
import { LOCAL_V2_BODY_EFFECTS } from "../../localCatalogSlice";

const entry = trCrossDissolve as CatalogEntryV2;

function makePassingTransitionCard(): ReliabilityCardV2 {
  return {
    schemaVersion: 2,
    entryId: "tr-cross-dissolve",
    entryVersion: 1,
    kind: "transition",
    appCommit: "21c9f5034de6b3f8774a1cd1c4a0c72c25d1de22",
    validatedAt: "2026-12-29",
    contract: {
      passed: true,
      unknownParamsRejected: true,
      neutralParamVerified: true,
    },
    seekIndependence: { passed: true, maxAbsDiff: 0 },
    resolutionFpsIndependence: {
      passed: true,
      resolutions: ["720p", "1080p", "4K"],
      frameRates: [24, 25, 30, 60],
    },
    performance: {
      passed: true,
      meanFrameMs: 1.2,
      budgetFrameMs: 16.6,
      stackedPlaybackDroppedFrames: 0,
    },
    goldenFrames: {
      paths: ["golden/tr-cross-dissolve-t0.png", "golden/tr-cross-dissolve-t05.png", "golden/tr-cross-dissolve-t1.png"],
      humanApproval: {
        approved: true,
        reviewer: "abdulkabir",
        approvedAt: "2026-12-29",
      },
    },
    transitionChecks: {
      passed: true,
      endpointStartMatchesOutgoing: true,
      endpointEndMatchesIncoming: true,
      noFlashMidpoint: true,
      mismatchedAspectPassed: true,
      reversePassed: true,
    },
    compositorStage: { passed: true, p999MaxAbsError: 0, psnrDb: "inf" },
    encodeStage: { passed: true, psnrDb: 46.2, maxConstOffset: 1.0 },
    passed: true,
  };
}

describe("Catalog v2 validator & admission rule", () => {
  it("validates tr-cross-dissolve@v1 schema cleanly", () => {
    expect(validateCatalogEntryV2(entry)).toEqual([]);
  });

  it("rejects unknown params and throws in dev mode (no silent drops)", () => {
    const res = validateEntryParamsV2(entry, { durationSeconds: 0.6, bogusKey: 123 });
    expect(res.valid).toBe(false);
    expect(res.errors[0]).toContain("Unknown param");
    expect(() =>
      validateEntryParamsV2(entry, { bogusKey: 123 }, { isDev: true }),
    ).toThrow(/Unknown param/);
  });

  it("accepts valid params and applies defaults", () => {
    const res = validateEntryParamsV2(entry, {});
    expect(res.valid).toBe(true);
    expect(res.params).toEqual({ durationSeconds: 0.6, easing: "easeInOut" });
  });

  it("blocks publishing without a full card and human approval, allows once complete", () => {
    const pubEntry: CatalogEntryV2 = {
      ...entry,
      status: "published",
      conformance: {
        caseId: "tr-cross-dissolve@v1",
        cardSha256: "a".repeat(64),
        appCommit: "21c9f5034de6b3f8774a1cd1c4a0c72c25d1de22",
        validatedAt: "2026-12-29",
      },
    };
    expect(checkPublishAdmissionV2(pubEntry, null).allowed).toBe(false);

    const noHumanApproval = makePassingTransitionCard();
    noHumanApproval.goldenFrames.humanApproval.approved = false;
    expect(checkPublishAdmissionV2(pubEntry, noHumanApproval).allowed).toBe(false);

    const missing4k = makePassingTransitionCard();
    missing4k.resolutionFpsIndependence.resolutions = ["720p", "1080p"];
    expect(checkPublishAdmissionV2(pubEntry, missing4k).allowed).toBe(false);

    expect(checkPublishAdmissionV2(pubEntry, makePassingTransitionCard())).toEqual({
      allowed: true,
      violations: [],
    });
  });

  it("requires noRemoteUrls: true for body-effect publish admission", () => {
    const bodyEntry: CatalogEntryV2 = {
      ...entry,
      id: "bfx-body-glow",
      kind: "body-effect",
      category: "glow",
      status: "published",
      matteNeed: "silhouette",
      conformance: {
        caseId: "bfx-body-glow@v1",
        cardSha256: "b".repeat(64),
        appCommit: "21c9f5034de6b3f8774a1cd1c4a0c72c25d1de22",
        validatedAt: "2026-12-29",
      },
    };
    const card: ReliabilityCardV2 = {
      ...makePassingTransitionCard(),
      entryId: "bfx-body-glow",
      kind: "body-effect",
      transitionChecks: undefined,
      matteChecks: {
        passed: true,
        bakedExportEffectPresent: true,
        unbakedExportBlocked: true,
        edgeCoordsVerified: true,
        noRemoteUrls: false,
      },
    };
    const blocked = checkPublishAdmissionV2(bodyEntry, card);
    expect(blocked.allowed).toBe(false);
    expect(blocked.violations.join(" ")).toContain("no-remote-URLs");

    card.matteChecks!.noRemoteUrls = true;
    expect(checkPublishAdmissionV2(bodyEntry, card)).toEqual({
      allowed: true,
      violations: [],
    });
  });

  it("defaults body-effect previewFallback to baked-only in release builds", () => {
    expect(
      resolveBodyEffectPreviewFallbackV2(
        { kind: "body-effect", previewFallback: "live-worker" },
        true,
      ),
    ).toBe("baked-only");
    expect(resolveBodyEffectPreviewFallbackV2({ kind: "body-effect" }, false)).toBe(
      "baked-only",
    );
    expect(
      resolveBodyEffectPreviewFallbackV2(
        { kind: "body-effect", previewFallback: "live-worker" },
        false,
      ),
    ).toBe("live-worker");
  });

  it("validates fx-pixelate@v1 schema and rejects unknown params", () => {
    const px = fxPixelate as CatalogEntryV2;
    expect(validateCatalogEntryV2(px)).toEqual([]);
    expect(validateEntryParamsV2(px, { pixelateSize: 16, pixelSize: 16 }).valid).toBe(false);
    expect(() =>
      validateEntryParamsV2(px, { pixelSize: 16 }, { isDev: true }),
    ).toThrow(/Unknown param/);
    expect(validateEntryParamsV2(px, { intensity: 0, pixelateSize: 1 }).valid).toBe(true);
  });

  it("validates bfx-body-glow@v1 schema and keeps baked-only preview fallback", () => {
    const bg = bfxBodyGlow as CatalogEntryV2;
    expect(validateCatalogEntryV2(bg)).toEqual([]);
    expect(resolveBodyEffectPreviewFallbackV2(bg, true)).toBe("baked-only");
    expect(
      validateEntryParamsV2(bg, {
        glowColor: "#00ffff",
        glowIntensity: 0.8,
        glowRadius: 22,
      }).valid,
    ).toBe(true);
    expect(validateEntryParamsV2(bg, { glowColor: "red" }).valid).toBe(false);
    expect(validateEntryParamsV2(bg, { bogus: 1 }).valid).toBe(false);
    // PlacementEngine expects 0-100 intensity scale (divides by 100 -> 0.8).
    const bodyPreset = LOCAL_V2_BODY_EFFECTS.find((e) => e.id === "bfx-body-glow");
    expect(bodyPreset?.intensity.default).toBe(80);
  });

  it("enforces per-cell colour bias and relative-to-baseline encode-stage rule (40 dB informational)", () => {
    const pubEntry: CatalogEntryV2 = {
      ...entry,
      status: "published",
      conformance: {
        caseId: "tr-cross-dissolve@v1",
        cardSha256: "c".repeat(64),
        appCommit: "21c9f5034de6b3f8774a1cd1c4a0c72c25d1de22",
        validatedAt: "2026-12-29",
      },
    };
    const sub40Card = makePassingTransitionCard();
    sub40Card.encodeStage = {
      passed: true,
      psnrDb: 32.9, // below 40 dB (informational only)
      baselinePsnrDb: 32.37,
      greysMaxAbsBias: 1,
      saturatedMaxAbsBias: 4,
    };
    expect(checkPublishAdmissionV2(pubEntry, sub40Card)).toEqual({
      allowed: true,
      violations: [],
    });

    const badGrey = makePassingTransitionCard();
    badGrey.encodeStage = { passed: true, greysMaxAbsBias: 2, saturatedMaxAbsBias: 3 };
    expect(checkPublishAdmissionV2(pubEntry, badGrey).allowed).toBe(false);

    const badSat = makePassingTransitionCard();
    badSat.encodeStage = { passed: true, greysMaxAbsBias: 0, saturatedMaxAbsBias: 5 };
    expect(checkPublishAdmissionV2(pubEntry, badSat).allowed).toBe(false);

    const badRel = makePassingTransitionCard();
    badRel.encodeStage = { passed: true, psnrDb: 31.2, baselinePsnrDb: 32.37 };
    expect(checkPublishAdmissionV2(pubEntry, badRel).allowed).toBe(false);
  });
});

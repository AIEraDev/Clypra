import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { Clip } from "@/types";
import {
  findUnavailableProjectEffects,
  isCatalogItemVisibleInEditor,
  isEffectUnavailable,
  normalizeCatalogArray,
} from "../catalogAvailability";
import { verifyExportDependencies } from "@/lib/export/exportPreflight";
import {
  LOCAL_FILTER_PRESETS,
  deriveLocalFilterStatus,
} from "../localCatalogSlice";
import { FiltersApi } from "@/features/filters/api/filtersApi";
import { TransitionsApi } from "@/features/transitions/api/transitionsApi";
import { VideoEffectsApi } from "@/features/video-effects/api/videoEffectsApi";

function makeClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: "clip-1",
    kind: "video",
    trackId: "track-1",
    mediaId: "media-1",
    name: "Sample Clip",
    startTime: 0,
    duration: 3,
    trimIn: 0,
    trimOut: 3,
    ...overrides,
  } as Clip;
}

describe("catalogAvailability (Phase A)", () => {
  describe("normalizeCatalogArray", () => {
    it("survives empty, null, undefined, and malformed responses for every kind", () => {
      expect(normalizeCatalogArray([])).toEqual([]);
      expect(normalizeCatalogArray({})).toEqual([]);
      expect(normalizeCatalogArray(null)).toEqual([]);
      expect(normalizeCatalogArray(undefined)).toEqual([]);
      expect(normalizeCatalogArray("bad")).toEqual([]);
      expect(normalizeCatalogArray({ items: [{ id: "a" }] }, "items")).toEqual([{ id: "a" }]);
      expect(normalizeCatalogArray({ items: "bad" }, "items")).toEqual([]);
    });
  });

  describe("isCatalogItemVisibleInEditor", () => {
    it("shows only validated/published items by default", () => {
      expect(isCatalogItemVisibleInEditor({ id: "a", status: "validated" })).toBe(true);
      expect(isCatalogItemVisibleInEditor({ id: "b", validated: true })).toBe(true);
      expect(isCatalogItemVisibleInEditor({ id: "c", status: "published", published: true })).toBe(true);
      expect(isCatalogItemVisibleInEditor({ id: "d", status: "published", published: false })).toBe(false);
      expect(isCatalogItemVisibleInEditor({ id: "e", status: "local-validated" })).toBe(false);
      expect(isCatalogItemVisibleInEditor({ id: "f", status: "draft" })).toBe(false);
      expect(isCatalogItemVisibleInEditor({ id: "g" })).toBe(false);
      // All 15 local built-in filter presets stay visible in release builds
      // ONLY because their committed real-WGPU conformance card passes.
      const vividPreset = LOCAL_FILTER_PRESETS.find((p) => p.id === "filter-vivid")!;
      expect(vividPreset.status).toBe("local-validated");
      expect(vividPreset.validated).toBe(true);
      expect(
        isCatalogItemVisibleInEditor(vividPreset, { isDev: false, allowUnvalidated: false }),
      ).toBe(true);
      // A local filter preset missing from or failing the card falls back to draft and is hidden in release.
      const missingCard = deriveLocalFilterStatus("filter-vivid", new Map());
      expect(missingCard).toEqual({ status: "draft", validated: false, published: false });
      expect(
        isCatalogItemVisibleInEditor(
          { id: "filter-vivid", ...missingCard },
          { isDev: false, allowUnvalidated: false },
        ),
      ).toBe(false);
      expect(
        isCatalogItemVisibleInEditor(
          { id: "filter-vivid", ...missingCard },
          { isDev: true, allowUnvalidated: true },
        ),
      ).toBe(true);
      const failingCard = deriveLocalFilterStatus(
        "filter-vivid",
        new Map([["filter-vivid", { id: "filter-vivid", passed: false }]]),
      );
      expect(failingCard).toEqual({ status: "draft", validated: false, published: false });
      expect(LOCAL_FILTER_PRESETS).toHaveLength(15);
      expect(LOCAL_FILTER_PRESETS.every((p) => p.status === "local-validated" && p.validated)).toBe(true);
      // Draft v2 slice items stay hidden in release builds.
      expect(
        isCatalogItemVisibleInEditor(
          { id: "fx-pixelate", status: "draft" },
          { isDev: false, allowUnvalidated: true },
        ),
      ).toBe(false);
      expect(
        isCatalogItemVisibleInEditor(
          { id: "tr-cross-dissolve", status: "draft" },
          { isDev: false, allowUnvalidated: true },
        ),
      ).toBe(false);
    });

    it("reveals local-validated and draft items only in dev builds with experimental flag", () => {
      expect(
        isCatalogItemVisibleInEditor(
          { id: "draft-1", status: "draft" },
          { isDev: true, allowUnvalidated: true },
        ),
      ).toBe(true);
      expect(
        isCatalogItemVisibleInEditor(
          { id: "local-1", status: "local-validated" },
          { isDev: true, allowUnvalidated: true },
        ),
      ).toBe(true);
      // Production ignores allowUnvalidated.
      expect(
        isCatalogItemVisibleInEditor(
          { id: "draft-1", status: "draft" },
          { isDev: false, allowUnvalidated: true },
        ),
      ).toBe(false);
    });
  });

  describe("findUnavailableProjectEffects & non-blocking export warning", () => {
    it("flags unknown/removed effect and transition IDs without blocking project export", async () => {
      const clips: Clip[] = [
        makeClip({
          effects: [
            {
              id: "fx-1",
              effectId: "legacy-removed-fx",
              renderer: "legacy_unknown_shader",
              type: "effect",
              name: "Old FX",
              startTime: 0,
              duration: 3,
              intensity: 1,
              params: {},
            },
          ],
        }),
      ];

      const missing = findUnavailableProjectEffects(clips, [
        {
          id: "tr-1",
          transitionId: "old-transition",
          renderer: "old_unknown_transition",
        } as any,
      ]);

      expect(missing).toEqual([
        expect.objectContaining({ kind: "video-effect", id: "legacy-removed-fx" }),
        expect.objectContaining({ kind: "transition", id: "old-transition" }),
      ]);

      // Export stays ready (non-blocking) with clear warning metadata.
      const preflight = await verifyExportDependencies(clips, { isOnline: true });
      expect(preflight.ready).toBe(true);
      expect(preflight.unavailableEffects).toEqual([
        expect.objectContaining({ kind: "video-effect", id: "legacy-removed-fx" }),
      ]);
    });

    it("protects only subject_cutout; treats body_glow and other body effects as catalog-governed", () => {
      const clips: Clip[] = [
        makeClip({
          effects: [
            {
              id: "fx-cutout",
              effectId: "subject_cutout",
              renderer: "subject_cutout",
              type: "effect",
              name: "Subject Cutout",
              startTime: 0,
              duration: 3,
              intensity: 1,
              params: {},
            },
            {
              id: "fx-body-glow",
              effectId: "body_glow",
              renderer: "body_glow",
              type: "effect",
              name: "Body Glow",
              startTime: 0,
              duration: 3,
              intensity: 1,
              params: {},
            },
          ],
        }),
      ];

      expect(
        findUnavailableProjectEffects(clips, [], {
          availableCatalogIds: {
            filters: new Set(),
            transitions: new Set(),
            videoEffects: new Set(),
            bodyEffects: new Set(),
          },
        }),
      ).toEqual([
        expect.objectContaining({
          kind: "video-effect",
          id: "body_glow",
          reason: "missing-from-catalog",
        }),
      ]);

      // When no restricting catalog map is passed, supported native body renderers are available.
      expect(
        isEffectUnavailable({
          effectId: "bfx-body-glow",
          renderer: "body_glow",
          type: "effect",
        }),
      ).toBe(false);
    });

    it("keeps all 15 local filter presets available in release builds even with empty remote catalog", () => {
      const localIds = [
        "filter-sepia",
        "filter-retro",
        "filter-aged",
        "filter-crisp",
        "filter-vivid",
        "filter-cool",
        "filter-cinematic-teal",
        "filter-bleach",
        "filter-moody",
        "filter-bw-classic",
        "filter-high-contrast",
        "filter-soft-bw",
        "filter-warm",
        "filter-cool-blue",
        "filter-purple-haze",
      ];
      const clips = localIds.map((id, i) =>
        makeClip({
          id: `clip-${i}`,
          filter: { id, name: id, intensity: 0.8 },
        }),
      );
      expect(
        findUnavailableProjectEffects(clips, [], {
          availableCatalogIds: { filters: new Set() },
        }),
      ).toEqual([]);
    });
  });

  describe("API clients survive empty catalog responses", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({}),
        }),
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("returns [] for empty/object payloads on filters, transitions, and video effects", async () => {
      expect(await FiltersApi.getCategories()).toEqual([]);
      expect(await FiltersApi.getByCategory("cinematic")).toEqual([]);
      expect(await FiltersApi.search("warm")).toEqual([]);

      expect(await TransitionsApi.getCategories()).toEqual([]);
      expect(await TransitionsApi.getByCategory("geometric")).toEqual([]);
      expect(await TransitionsApi.search("dissolve")).toEqual([]);

      expect(await VideoEffectsApi.getRendererEffects()).toEqual([]);
      expect(await VideoEffectsApi.getRendererEffectsByCategory("light")).toEqual([]);
    });
  });
});

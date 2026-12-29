/**
 * Catalog v1 transition helpers for safe unpublish, empty-catalog survival,
 * validated-only editor listing, and "effect unavailable" placeholders.
 *
 * Text-behind-subject, the synthesized `subject_cutout` layer, and the
 * subject matte pipeline are explicitly excluded so saved projects using
 * them are never misclassified as unavailable catalog effects.
 */

import type { Clip, TransitionTimelineItem } from "@/types";
import { NATIVE_SUPPORTED_EFFECT_RENDERERS } from "@/features/video-effects/components/RendererEffectsBrowser";
import { BAKED_BODY_EFFECT_RENDERERS } from "@/core/render/subjectMatteLayering";

export type CatalogKind = "filter" | "transition" | "video-effect" | "body-effect";

export type CatalogValidationStatus =
  | "draft"
  | "local-validated"
  | "validated"
  | "published";

export interface CatalogItemLike {
  id?: string;
  renderer?: string;
  status?: string;
  validationStatus?: string;
  validated?: boolean;
  published?: boolean;
}

export interface UnavailableProjectEffect {
  kind: CatalogKind;
  id: string;
  clipId: string;
  clipName: string;
  reason: "missing-from-catalog" | "unsupported-renderer";
}

/**
 * Protected internal renderer needed exclusively by text-behind-subject.
 * All other body effects (`body_outline`, `body_glow`, `body_segmentation_glow`,
 * `body_particles`, `body_cutout`) are ordinary catalog-governed effects.
 */
export const PROTECTED_MATTE_RENDERERS = new Set<string>([
  "subject_cutout",
]);

/**
 * The 15 built-in local filter presets defined in `src/core/render/filterIR.ts`.
 * These remain available in release builds for local validation before any
 * remote publishing occurs.
 */
export const LOCAL_FILTER_PRESET_IDS = new Set<string>([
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
]);

/** Supported transition renderers kept intact during catalog reset. */
export const SUPPORTED_TRANSITION_RENDERERS = new Set<string>([
  "cross-dissolve",
  "cross_dissolve",
  "dissolve",
  "fade",
  "dip-to-black",
  "dip-to-white",
  "wipe",
  "slide",
  "zoom",
  "glitch",
  "whip-pan",
  "iris",
  "blinds",
  "flip",
]);

export function isEffectUnavailable(
  effect: { id?: string; effectId?: string; renderer?: string; type?: string },
  options: FindUnavailableOptions = {},
): boolean {
  const renderer = String(effect.renderer || effect.effectId || "").trim();
  const id = String(effect.effectId || renderer || effect.id || "").trim();
  if (!id) return false;
  if (PROTECTED_MATTE_RENDERERS.has(renderer) || PROTECTED_MATTE_RENDERERS.has(id)) {
    return false;
  }
  const supportedEffects =
    options.supportedEffectRenderers ?? NATIVE_SUPPORTED_EFFECT_RENDERERS;
  if (effect.type === "filter") {
    return isFilterUnavailable({ id }, options);
  }
  if (
    options.availableCatalogIds?.videoEffects &&
    !options.availableCatalogIds.videoEffects.has(id) &&
    !options.availableCatalogIds.bodyEffects?.has(id)
  ) {
    return true;
  }
  if (
    renderer &&
    !supportedEffects.has(renderer) &&
    !(
      !options.supportedEffectRenderers &&
      BAKED_BODY_EFFECT_RENDERERS.has(renderer)
    )
  ) {
    return true;
  }
  return false;
}

export function isFilterUnavailable(
  filter: { id?: string } | null | undefined,
  options: FindUnavailableOptions = {},
): boolean {
  const id = String(filter?.id ?? "").trim();
  if (!id) return false;
  if (LOCAL_FILTER_PRESET_IDS.has(id)) return false;
  if (
    options.availableCatalogIds?.filters &&
    !options.availableCatalogIds.filters.has(id)
  ) {
    return true;
  }
  return false;
}

export function isTransitionUnavailable(
  transition: { id?: string; transitionId?: string; renderer?: string; type?: string },
  options: FindUnavailableOptions = {},
): boolean {
  const renderer = String(transition.renderer ?? transition.type ?? "").trim();
  const id = String(transition.transitionId ?? transition.id ?? renderer).trim();
  if (!id) return false;
  const supportedTransitions =
    options.supportedTransitionRenderers ?? SUPPORTED_TRANSITION_RENDERERS;
  if (
    options.availableCatalogIds?.transitions &&
    !options.availableCatalogIds.transitions.has(id)
  ) {
    return true;
  }
  if (renderer && !supportedTransitions.has(renderer)) {
    return true;
  }
  return false;
}

/**
 * Normalize an API catalog response to a safe array so empty (`[]`, `{}`,
 * `null`, `undefined`) or malformed payloads never throw inside sidebar tabs.
 */
export function normalizeCatalogArray<T>(
  data: unknown,
  nestedKey?: string,
): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && nestedKey) {
    const nested = (data as Record<string, unknown>)[nestedKey];
    if (Array.isArray(nested)) return nested as T[];
  }
  return [];
}

/**
 * Determine whether a catalog item is eligible to appear in the editor list.
 *
 * - Default / production: only items explicitly marked `validated: true` or
 *   `status/validationStatus` in `{"validated", "published"}` with
 *   `published !== false`.
 * - Dev builds with `Settings -> Experimental -> showUnvalidatedCatalogItems`:
 *   also show `local-validated` and `draft` items for local verification.
 */
export function isCatalogItemVisibleInEditor(
  item: CatalogItemLike | null | undefined,
  options: { isDev?: boolean; allowUnvalidated?: boolean } = {},
): boolean {
  if (!item || typeof item !== "object" || !item.id) return false;
  const isDev = Boolean(options.isDev);
  const allowUnvalidated = isDev && Boolean(options.allowUnvalidated);
  const status = String(item.validationStatus ?? item.status ?? "").toLowerCase();

  if (LOCAL_FILTER_PRESET_IDS.has(item.id)) return true;
  if (item.validated === true) return true;
  if (status === "validated") return true;
  if (status === "published" && item.published !== false) return true;

  if (allowUnvalidated) {
    if (status === "draft" || status === "local-validated" || status === "") {
      return true;
    }
    if (item.published === false) return true;
  }

  return false;
}

export interface FindUnavailableOptions {
  /** Active catalog IDs per kind; when provided, IDs absent from the set are reported. */
  availableCatalogIds?: {
    filters?: Set<string>;
    transitions?: Set<string>;
    videoEffects?: Set<string>;
    bodyEffects?: Set<string>;
  };
  /** Known supported video-effect renderers (defaults to native set). */
  supportedEffectRenderers?: Set<string>;
  /** Known supported transition renderers. */
  supportedTransitionRenderers?: Set<string>;
}

/**
 * Inspect saved project clips & transitions and return non-fatal warnings for
 * any effect/filter/transition whose catalog entry or renderer is unavailable.
 * Never classifies protected subject-matte / text-behind-subject renderers
 * as unavailable.
 */
export function findUnavailableProjectEffects(
  clips: Clip[],
  transitions: TransitionTimelineItem[] = [],
  options: FindUnavailableOptions = {},
): UnavailableProjectEffect[] {
  const missing: UnavailableProjectEffect[] = [];

  for (const clip of clips) {
    const clipName = clip.name || clip.id;
    if (clip.filter && isFilterUnavailable(clip.filter, options)) {
      missing.push({
        kind: "filter",
        id: clip.filter.id,
        clipId: clip.id,
        clipName,
        reason: "missing-from-catalog",
      });
    }
    const effects = clip.effects ?? [];
    for (const effect of effects) {
      const renderer = String(effect.renderer || effect.effectId || "").trim();
      const id = String(effect.effectId || renderer || effect.id || "").trim();
      if (!id) continue;

      if (isEffectUnavailable(effect, options)) {
        const isFilterType = (effect.type as string) === "filter";
        missing.push({
          kind: isFilterType ? "filter" : "video-effect",
          id,
          clipId: clip.id,
          clipName,
          reason:
            isFilterType ||
            (options.availableCatalogIds?.videoEffects &&
              !options.availableCatalogIds.videoEffects.has(id) &&
              !options.availableCatalogIds.bodyEffects?.has(id))
              ? "missing-from-catalog"
              : "unsupported-renderer",
        });
      }
    }
  }

  for (const transition of transitions) {
    const renderer = String(
      (transition as { renderer?: string; type?: string }).renderer ??
        (transition as { type?: string }).type ??
        "",
    ).trim();
    const id = String(
      (transition as { transitionId?: string; id?: string }).transitionId ??
        transition.id ??
        renderer,
    ).trim();
    if (!id) continue;

    if (
      isTransitionUnavailable(
        {
          id: transition.id,
          transitionId: (transition as { transitionId?: string }).transitionId,
          renderer,
          type: (transition as { type?: string }).type,
        },
        options,
      )
    ) {
      missing.push({
        kind: "transition",
        id,
        clipId: transition.id,
        clipName: id,
        reason:
          options.availableCatalogIds?.transitions &&
          !options.availableCatalogIds.transitions.has(id)
            ? "missing-from-catalog"
            : "unsupported-renderer",
      });
    }
  }

  return missing;
}

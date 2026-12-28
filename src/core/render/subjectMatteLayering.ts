/**
 * subjectMatteLayering.ts
 *
 * Release 8e: Text behind the subject, composited using Clypra's existing
 * baked subject-matte format (.clymatte), strictly behind a feature flag that
 * falls back cleanly to text in front.
 */

export interface SubjectMatteResolution {
  mode: "behind-subject" | "in-front";
  mattePath?: string;
  featherPx: number;
  fallbackReason?:
    | "flag-disabled"
    | "not-requested"
    | "missing-matte"
    | "source-unavailable";
}

export type SubjectMattePreviewSource =
  | "baked-clymatte"
  | "awaiting-baked-matte"
  | "live-segmentation-fallback";

export const BAKED_BODY_EFFECT_RENDERERS = new Set([
  "body_outline",
  "body_glow",
  "body_segmentation_glow",
  "body_particles",
  "body_cutout",
  "subject_cutout",
]);

export function normalizeBodyEffectRenderer(rendererOrId: string | undefined): string {
  return String(rendererOrId ?? "")
    .replace(/^fx-/, "")
    .replace(/-/g, "_")
    .toLowerCase();
}

export function isBakedBodyEffectRenderer(rendererOrId: string | undefined): boolean {
  return BAKED_BODY_EFFECT_RENDERERS.has(normalizeBodyEffectRenderer(rendererOrId));
}

export function isUsableSubjectMatteStatus(status: unknown): boolean {
  return status === "ready" || status === "legacy";
}

/**
 * Keep the text-behind-subject preview contract explicit at the render
 * boundary. Only non-text body effects may use the live worker fallback.
 */
export function resolveSubjectMattePreviewSource(options: {
  requiresBakedMatte: boolean;
  hasBakedArtifact: boolean;
}): SubjectMattePreviewSource {
  if (options.hasBakedArtifact) return "baked-clymatte";
  if (options.requiresBakedMatte) return "awaiting-baked-matte";
  return "live-segmentation-fallback";
}

export interface SubjectMatteSourceCandidate {
  clipId: string;
  layerId: string;
  zIndex: number;
  layerType: "media";
  mediaType: "video" | "image";
}

export interface SubjectMatteSourceResolution<
  T extends SubjectMatteSourceCandidate = SubjectMatteSourceCandidate,
> {
  source?: T;
  fallbackReason?: "source-unavailable" | "no-underlying-media";
}

/**
 * Select the one visual layer that owns the foreground subject matte.
 * Explicit source selection is strict: if the requested clip is absent or is
 * above the text, evaluation returns no source so callers can keep text in
 * front rather than silently masking the wrong media.
 */
export function resolveSubjectMatteSource<
  T extends SubjectMatteSourceCandidate,
>(options: {
  explicitSourceClipId?: string;
  overlayZIndex: number;
  mediaLayers: T[];
}): SubjectMatteSourceResolution<T> {
  const underlyingMedia = options.mediaLayers.filter(
    (media) => media.zIndex < options.overlayZIndex,
  );

  if (options.explicitSourceClipId) {
    const explicitSource = underlyingMedia.find(
      (media) => media.clipId === options.explicitSourceClipId,
    );
    return explicitSource
      ? { source: explicitSource }
      : { fallbackReason: "source-unavailable" };
  }

  const nearestSource = underlyingMedia.reduce<T | undefined>(
    (nearest, media) =>
      !nearest || media.zIndex > nearest.zIndex ? media : nearest,
    undefined,
  );

  return nearestSource
    ? { source: nearestSource }
    : { fallbackReason: "no-underlying-media" };
}

let _textBehindSubjectFlag = false;

export function isTextBehindSubjectEnabled(): boolean {
  return _textBehindSubjectFlag;
}

export function setTextBehindSubjectEnabled(enabled: boolean): void {
  _textBehindSubjectFlag = Boolean(enabled);
}

/**
 * Return whether the behind-subject request is currently renderable.
 * The timeline badge must use the same readiness contract as the body-mask
 * pipeline so it never claims an effect is active while the matte is pending.
 */
export function isBehindSubjectEffectivelyActive(options: {
  behindSubject?: boolean;
  matteArtifact?: { status?: unknown } | null;
}): boolean {
  return Boolean(
    options.behindSubject && isUsableSubjectMatteStatus(options.matteArtifact?.status),
  );
}

/**
 * Resolve whether a text layer should composite behind the subject using a
 * baked `.clymatte` matte or fall back to standard in-front rendering.
 */
export function resolveTextSubjectLayering(options: {
  behindSubject?: boolean;
  subjectFeather?: number;
  mattePath?: string | null;
  flagOverride?: boolean;
}): SubjectMatteResolution {
  const featherPx = Math.max(0, Math.min(20, options.subjectFeather ?? 4));
  const enabled =
    options.flagOverride !== undefined
      ? options.flagOverride
      : _textBehindSubjectFlag;

  if (!enabled) {
    return { mode: "in-front", featherPx, fallbackReason: "flag-disabled" };
  }
  if (!options.behindSubject) {
    return { mode: "in-front", featherPx, fallbackReason: "not-requested" };
  }
  if (!options.mattePath || !options.mattePath.endsWith(".clymatte")) {
    return { mode: "in-front", featherPx, fallbackReason: "missing-matte" };
  }

  return {
    mode: "behind-subject",
    mattePath: options.mattePath,
    featherPx,
  };
}

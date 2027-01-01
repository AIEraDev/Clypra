/**
 * kineticBeatLayers.ts
 *
 * Step 3b-i: Retained per-beat-group layer adapter for desktop `NativeRasterBridge`.
 *
 * Rules:
 * - Single evaluation authority: calls `evaluatePlanAt` from `@clypra-studio/engine`
 *   exclusively (NO second easing/spring/stagger evaluator).
 * - Content/style/scale retention: a beat raster is keyed by `beat.rasterKey` and
 *   `rasterScale`. Time advances mutate GPU transform/opacity/blur/clipRect only,
 *   triggering ZERO re-rasterisation.
 * - Plane ordering: beats with `layerPlane === "behind"` are ordered below the
 *   existing subject matte cutout layer (`behind < cutout < front`), preserving
 *   intra-plane beat order. If no baked matte layer is present, behind beats
 *   fall back explicitly to `front` with `fallbackReason = "missing-matte"`.
 * - No global singletons: cache state lives on the owning `NativeRasterBridge` instance.
 */

import {
  KINETIC_BLUR_PADDING_MULTIPLIER,
  KINETIC_BLUR_SIGMA_PER_RADIUS,
  type EvaluatedBeatState,
  type ResolvedBeat,
  type ResolvedChoreographyPlan,
} from "@clypra-studio/engine";
import { evaluateKineticCaptionPlanAt } from "./evaluateKineticCaptionPlan";
import type { KineticCaptionTransform } from "@/types/captions";
import { getFontLoader } from "@/core/fonts/FontLoader";
import { preloadCaptionFont } from "@/core/fonts/captionFontPreload";

export interface RetainedKineticBeatEntry {
  cacheKey: string;
  assetId: string;
  rasterKey: string;
  rasterScale: number;
  widthPx: number;
  heightPx: number;
  padPx: number;
  fontResolved?: boolean;
}

export interface KineticBeatLayerSnapshot {
  beatId: string;
  assetId: string;
  cacheKey: string;
  rasterKey: string;
  cacheStatus: "hit" | "miss";
  layerPlane: "front" | "behind";
  layerPlaneIntent: "front" | "behind";
  requestedLayerPlane: "front" | "behind";
  fallbackReason?: "missing-matte";
  phase: EvaluatedBeatState["phase"];
  phaseProgress: number;
  transform: EvaluatedBeatState["transform"];
  opacity: number;
  blurFractionOfOutputWidth: number;
  blurRadiusPx: number;
  blurSigmaPx: number;
  clipRect: EvaluatedBeatState["clipRect"];
  widthPx: number;
  heightPx: number;
  padPx: number;
}

export interface KineticBounds { x: number; y: number; width: number; height: number }

const planAnchors = new WeakMap<ResolvedChoreographyPlan, { x: number; y: number }>();

/** Resolve the choreography's initial visual center for anchoring user placement. */
export function kineticPlanAnchor(plan: ResolvedChoreographyPlan, fps: number): { x: number; y: number } {
  const cached = planAnchors.get(plan);
  if (cached) return cached;
  if (plan.beats.length === 0) return { x: 0.5, y: 0.8 };
  const firstTick = Math.min(...plan.beats.map((beat) => beat.startTicks));
  const states = evaluateKineticCaptionPlanAt(plan, firstTick, fps);
  const beatById = new Map(plan.beats.map((beat) => [beat.beatId, beat]));
  const bounds = states.flatMap((state) => {
    const beat = beatById.get(state.beatId);
    if (!beat) return [];
    const width = beat.placement.maxWidth * Math.abs(state.transform.scaleX);
    const height = beat.placement.maxHeight * Math.abs(state.transform.scaleY);
    const radians = (state.transform.rotateDeg * Math.PI) / 180;
    const rotatedWidth = Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians));
    const rotatedHeight = Math.abs(width * Math.sin(radians)) + Math.abs(height * Math.cos(radians));
    return [{
      left: state.transform.translateX - rotatedWidth / 2,
      right: state.transform.translateX + rotatedWidth / 2,
      top: state.transform.translateY - rotatedHeight / 2,
      bottom: state.transform.translateY + rotatedHeight / 2,
    }];
  });
  if (bounds.length === 0) return { x: 0.5, y: 0.8 };
  const anchor = {
    x: (Math.min(...bounds.map((item) => item.left)) + Math.max(...bounds.map((item) => item.right))) / 2,
    y: (Math.min(...bounds.map((item) => item.top)) + Math.max(...bounds.map((item) => item.bottom))) / 2,
  };
  planAnchors.set(plan, anchor);
  return anchor;
}

function applyGroupTransform(
  transform: EvaluatedBeatState["transform"],
  groupTransform: KineticCaptionTransform | undefined,
  outputWidthPx: number,
  outputHeightPx: number,
): EvaluatedBeatState["transform"] {
  if (!groupTransform) return transform;
  const angle = (groupTransform.rotationDeg * Math.PI) / 180;
  const width = Math.max(1, outputWidthPx);
  const height = Math.max(1, outputHeightPx);
  const relativeX = (transform.translateX - groupTransform.anchorX) * width * groupTransform.scaleX;
  const relativeY = (transform.translateY - groupTransform.anchorY) * height * groupTransform.scaleY;
  return {
    ...transform,
    translateX: groupTransform.anchorX + (relativeX * Math.cos(angle) - relativeY * Math.sin(angle) + groupTransform.offsetX) / width,
    translateY: groupTransform.anchorY + (relativeX * Math.sin(angle) + relativeY * Math.cos(angle) + groupTransform.offsetY) / height,
    scaleX: transform.scaleX * groupTransform.scaleX,
    scaleY: transform.scaleY * groupTransform.scaleY,
    rotateDeg: transform.rotateDeg + groupTransform.rotationDeg,
  };
}

/** Project-space union used by the caption proxy's selection and hit-test geometry. */
export function kineticSnapshotsBounds(
  snapshots: readonly KineticBeatLayerSnapshot[],
  outputWidthPx: number,
  outputHeightPx: number,
  rasterScale = 1,
): KineticBounds | undefined {
  if (!snapshots.length) return undefined;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const snapshot of snapshots) {
    const width = snapshot.widthPx / Math.max(1, rasterScale) * Math.abs(snapshot.transform.scaleX);
    const height = snapshot.heightPx / Math.max(1, rasterScale) * Math.abs(snapshot.transform.scaleY);
    const radians = (snapshot.transform.rotateDeg * Math.PI) / 180;
    const rotatedWidth = Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians));
    const rotatedHeight = Math.abs(width * Math.sin(radians)) + Math.abs(height * Math.cos(radians));
    const centerX = snapshot.transform.translateX * outputWidthPx;
    const centerY = snapshot.transform.translateY * outputHeightPx;
    minX = Math.min(minX, centerX - rotatedWidth / 2);
    maxX = Math.max(maxX, centerX + rotatedWidth / 2);
    minY = Math.min(minY, centerY - rotatedHeight / 2);
    maxY = Math.max(maxY, centerY + rotatedHeight / 2);
  }
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

export interface EvaluateKineticBeatLayersOptions {
  plan: ResolvedChoreographyPlan;
  groupTransform?: KineticCaptionTransform;
  tTicks: number;
  fps: number;
  outputWidthPx: number;
  outputHeightPx: number;
  rasterScale?: number;
  hasBakedMatte: boolean;
  cache: Map<string, RetainedKineticBeatEntry>;
  onEvict?: (entry: RetainedKineticBeatEntry) => void;
  prefetchHighlight?: boolean;
  rasterizeBeat: (
    beat: ResolvedBeat,
    spec: {
      cacheKey: string;
      outputWidthPx: number;
      outputHeightPx: number;
      rasterScale: number;
      padPx: number;
    },
  ) => Promise<{ assetId: string; widthPx: number; heightPx: number; padPx: number; fontResolved?: boolean }>;
}

const RETAINED_HIGHLIGHT_LIMIT = 64;
const RETAINED_REVEAL_LIMIT = 16;
interface BeatCacheWork {
  pending: Map<string, Promise<RetainedKineticBeatEntry>>;
  timer?: ReturnType<typeof setTimeout>;
  disposed: boolean;
}
const cacheWork = new WeakMap<Map<string, RetainedKineticBeatEntry>, BeatCacheWork>();
function workFor(cache: Map<string, RetainedKineticBeatEntry>): BeatCacheWork {
  let work = cacheWork.get(cache);
  if (!work) {
    work = { pending: new Map(), disposed: false };
    cacheWork.set(cache, work);
  }
  return work;
}

/** Cancel queued prefetch when the owning renderer closes or resets. */
export function clearRetainedKineticCache(cache: Map<string, RetainedKineticBeatEntry>): void {
  const work = cacheWork.get(cache);
  if (work) {
    work.disposed = true;
    if (work.timer) clearTimeout(work.timer);
    cacheWork.delete(cache);
  }
  cache.clear();
}

async function getRetainedBeat(
  options: EvaluateKineticBeatLayersOptions, beat: ResolvedBeat, work: BeatCacheWork,
): Promise<{ entry: RetainedKineticBeatEntry; hit: boolean }> {
  const scale = normalizeKineticRasterScale(options.rasterScale);
  const key = buildKineticBeatRasterKey(beat.rasterKey, scale);
  const cached = options.cache.get(key);
  const fonts = [
    { family: beat.style.fontFamily, weight: beat.style.fontWeight, style: "normal" as const },
    ...beat.spans.map((span) => ({ family: span.fontFamily || beat.style.fontFamily,
      weight: span.fontWeight ?? beat.style.fontWeight, style: span.fontStyle ?? "normal" as const })),
  ];
  if (cached?.fontResolved === false && fonts.every((font) => getFontLoader().isLoaded(font))) {
    options.cache.delete(key);
    options.onEvict?.(cached);
  } else if (cached) {
    options.cache.delete(key);
    options.cache.set(key, cached);
    return { entry: cached, hit: true };
  }
  const pending = work.pending.get(key);
  if (pending) return { entry: await pending, hit: true };
  const promise = (async () => {
    const width = Math.max(1, Math.round(options.outputWidthPx * scale));
    const height = Math.max(1, Math.round(options.outputHeightPx * scale));
    const padPx = requiredKineticBlurPaddingPx(beat.motion.blurInFraction ?? 0, width);
    const rendered = await options.rasterizeBeat(beat, {
      cacheKey: key, outputWidthPx: width, outputHeightPx: height, rasterScale: scale, padPx,
    });
    if (rendered.fontResolved === false) fonts.forEach(preloadCaptionFont);
    const entry: RetainedKineticBeatEntry = { cacheKey: key, rasterKey: beat.rasterKey,
      rasterScale: scale, ...rendered };
    if (!work.disposed) {
      options.cache.set(key, entry);
      for (const [prefix, limit] of [["wh_", RETAINED_HIGHLIGHT_LIMIT], ["rw_", RETAINED_REVEAL_LIMIT]] as const) {
        if (!beat.rasterKey.startsWith(prefix)) continue;
        const entries = [...options.cache.entries()].filter(([, item]) => item.rasterKey.startsWith(prefix));
        if (entries.length > limit) {
          const [oldestKey, oldest] = entries[0];
          options.cache.delete(oldestKey);
          options.onEvict?.(oldest);
        }
      }
    }
    return entry;
  })();
  work.pending.set(key, promise);
  try { return { entry: await promise, hit: false }; }
  finally { work.pending.delete(key); }
}

/** Warm only the next two page-variant states, outside the foreground render pass. */
function scheduleHighlightPrefetch(options: EvaluateKineticBeatLayersOptions, work: BeatCacheWork): void {
  if (work.timer || work.disposed) return;
  const next = options.plan.beats.filter((beat) => (beat.beatId.startsWith("highlight:") || beat.beatId.includes(":highlight:") ||
      beat.rasterKey.startsWith("rw_")) &&
    beat.startTicks > options.tTicks && beat.startTicks <= options.tTicks + 1_500_000 &&
    !options.cache.has(buildKineticBeatRasterKey(beat.rasterKey, options.rasterScale)) &&
    !work.pending.has(buildKineticBeatRasterKey(beat.rasterKey, options.rasterScale)))
    .slice(0, 2);
  if (!next.length) return;
  work.timer = setTimeout(() => {
    void (async () => {
      for (const beat of next) {
        if (work.disposed) break;
        try { await getRetainedBeat(options, beat, work); }
        catch { /* Prefetch is best effort; foreground rendering retries and reports errors. */ }
      }
    })().finally(() => { work.timer = undefined; });
  }, 0);
}

export function normalizeKineticRasterScale(rasterScale?: number): number {
  if (typeof rasterScale === "number" && Number.isFinite(rasterScale) && rasterScale > 0) {
    return Math.min(4, Math.max(1, rasterScale));
  }
  return 1;
}

export function buildKineticBeatRasterKey(rasterKey: string, rasterScale?: number): string {
  const safeScale = normalizeKineticRasterScale(rasterScale);
  return `kbeat:${rasterKey}:s=${safeScale.toFixed(3)}`;
}

export const KINETIC_MIN_TRANSPARENT_PAD_PX = 2 as const;

/** Keep evaluated text inside the project-safe area even when a stored plan was solved for another aspect. */
export function fitKineticBeatTransform(
  transform: EvaluatedBeatState["transform"],
  placement: ResolvedBeat["placement"],
  safeInset = 0.05,
): EvaluatedBeatState["transform"] {
  const inset = Math.min(0.2, Math.max(0, safeInset));
  const safeWidth = 1 - inset * 2;
  const safeHeight = 1 - inset * 2;
  const boxWidth = Math.max(0, Number.isFinite(placement.maxWidth) ? placement.maxWidth : 0);
  const boxHeight = Math.max(0, Number.isFinite(placement.maxHeight) ? placement.maxHeight : 0);
  const scaleX = Math.max(0.001, Math.abs(transform.scaleX));
  const scaleY = Math.max(0.001, Math.abs(transform.scaleY));
  const angle = (transform.rotateDeg * Math.PI) / 180;
  const rotatedWidth = Math.abs(boxWidth * scaleX * Math.cos(angle)) + Math.abs(boxHeight * scaleY * Math.sin(angle));
  const rotatedHeight = Math.abs(boxWidth * scaleX * Math.sin(angle)) + Math.abs(boxHeight * scaleY * Math.cos(angle));
  const fit = Math.min(1, rotatedWidth > 0 ? safeWidth / rotatedWidth : 1,
    rotatedHeight > 0 ? safeHeight / rotatedHeight : 1);
  const fittedScaleX = transform.scaleX * fit;
  const fittedScaleY = transform.scaleY * fit;
  const halfWidth = Math.min(safeWidth / 2,
    (Math.abs(boxWidth * fittedScaleX * Math.cos(angle)) + Math.abs(boxHeight * fittedScaleY * Math.sin(angle))) / 2);
  const halfHeight = Math.min(safeHeight / 2,
    (Math.abs(boxWidth * fittedScaleX * Math.sin(angle)) + Math.abs(boxHeight * fittedScaleY * Math.cos(angle))) / 2);
  return {
    ...transform,
    scaleX: fittedScaleX,
    scaleY: fittedScaleY,
    translateX: Math.min(1 - inset - halfWidth, Math.max(inset + halfWidth, transform.translateX)),
    translateY: Math.min(1 - inset - halfHeight, Math.max(inset + halfHeight, transform.translateY)),
  };
}

export function requiredKineticBlurPaddingPx(
  maxBlurFractionOfOutputWidth: number,
  outputWidthPx: number,
): number {
  const frac = Math.max(0, maxBlurFractionOfOutputWidth);
  const w = Math.max(1, outputWidthPx);
  return Math.max(
    KINETIC_MIN_TRANSPARENT_PAD_PX,
    Math.ceil(frac * w * KINETIC_BLUR_PADDING_MULTIPLIER),
  );
}

/**
 * Evaluates a `ResolvedChoreographyPlan` at `tTicks` using the single shared
 * engine authority (`evaluatePlanAt`), re-rasterising each unique beat strictly
 * when its content/style `rasterKey` or `rasterScale` is absent from `cache`.
 */
export async function resolveKineticBeatLayersAt(
  options: EvaluateKineticBeatLayersOptions,
): Promise<{
  snapshots: KineticBeatLayerSnapshot[];
  reRasterCount: number;
  cacheHitCount: number;
  behindCount: number;
  frontCount: number;
}> {
  const {
    plan,
    groupTransform,
    tTicks,
    fps,
    outputWidthPx,
    outputHeightPx,
    hasBakedMatte,
    cache,
    rasterizeBeat,
  } = options;
  const safeScale = normalizeKineticRasterScale(options.rasterScale);
  const work = workFor(cache);

  const states = evaluateKineticCaptionPlanAt(plan, tTicks, fps);
  const beatById = new Map<string, ResolvedBeat>();
  for (const beat of plan.beats) {
    beatById.set(beat.beatId, beat);
  }

  let reRasterCount = 0;
  let cacheHitCount = 0;
  let behindCount = 0;
  let frontCount = 0;
  const snapshots: KineticBeatLayerSnapshot[] = [];

  for (const state of states) {
    const beat = beatById.get(state.beatId);
    if (!beat) continue;

    const cacheKey = buildKineticBeatRasterKey(state.rasterKey, safeScale);
    const { entry, hit } = await getRetainedBeat(options, beat, work);
    const cacheStatus = hit ? "hit" : "miss";
    if (hit) cacheHitCount += 1;
    else reRasterCount += 1;

    const requestedPlane: "front" | "behind" =
      state.layerPlane === "behind" ? "behind" : "front";
    const resolvedPlane: "front" | "behind" =
      requestedPlane === "behind" && hasBakedMatte ? "behind" : "front";
    const fallbackReason =
      requestedPlane === "behind" && !hasBakedMatte ? "missing-matte" : undefined;

    if (resolvedPlane === "behind") behindCount += 1;
    else frontCount += 1;

    const blurRadiusPx = Math.max(0, state.blurFractionOfOutputWidth) * Math.max(1, outputWidthPx);
    const blurSigmaPx = blurRadiusPx * KINETIC_BLUR_SIGMA_PER_RADIUS;

    snapshots.push({
      beatId: state.beatId,
      assetId: entry.assetId,
      cacheKey,
      rasterKey: state.rasterKey,
      cacheStatus,
      layerPlane: resolvedPlane,
      layerPlaneIntent: state.layerPlaneIntent ?? beat.layerPlaneIntent ?? requestedPlane,
      requestedLayerPlane: requestedPlane,
      fallbackReason,
      phase: state.phase,
      phaseProgress: state.phaseProgress,
      transform: fitKineticBeatTransform(
        applyGroupTransform(state.transform, groupTransform, outputWidthPx, outputHeightPx),
        beat.placement,
      ),
      opacity: state.opacity,
      blurFractionOfOutputWidth: state.blurFractionOfOutputWidth,
      blurRadiusPx,
      blurSigmaPx,
      clipRect: state.clipRect,
      widthPx: entry.widthPx,
      heightPx: entry.heightPx,
      padPx: entry.padPx,
    });
  }

  if (options.prefetchHighlight) scheduleHighlightPrefetch(options, work);
  return { snapshots, reRasterCount, cacheHitCount, behindCount, frontCount };
}

/**
 * Splits kinetic beat snapshots around a subject matte cutout layer while
 * preserving exact intra-plane order: `behind beats -> cutout -> front beats`.
 */
export function orderKineticBeatsWithSubjectMatte<TCutout>(
  beats: KineticBeatLayerSnapshot[],
  cutoutLayer: TCutout | null,
): Array<
  | { kind: "beat"; snapshot: KineticBeatLayerSnapshot }
  | { kind: "cutout"; layer: TCutout }
> {
  const behind = beats.filter((b) => b.layerPlane === "behind");
  const front = beats.filter((b) => b.layerPlane !== "behind");
  const ordered: Array<
    | { kind: "beat"; snapshot: KineticBeatLayerSnapshot }
    | { kind: "cutout"; layer: TCutout }
  > = [];
  for (const snapshot of behind) {
    ordered.push({ kind: "beat", snapshot });
  }
  if (cutoutLayer !== null) {
    ordered.push({ kind: "cutout", layer: cutoutLayer });
  }
  for (const snapshot of front) {
    ordered.push({ kind: "beat", snapshot });
  }
  return ordered;
}

/** Apply independent clip transforms around the original conversion bounds. */
export function transformConvertedKineticBeat(
  layer: { x: number; y: number; width: number; height: number; rotation: number;
    convertedKineticBounds?: { x: number; y: number; width: number; height: number; rotation: number } },
  centerX: number, centerY: number, width: number, height: number, rotation: number,
) {
  const base = layer.convertedKineticBounds;
  if (!base) return { centerX, centerY, width, height, rotation };
  const sx = layer.width / Math.max(1, base.width);
  const sy = layer.height / Math.max(1, base.height);
  const angle = (layer.rotation - base.rotation) * Math.PI / 180;
  const dx = (centerX - (base.x + base.width / 2)) * sx;
  const dy = (centerY - (base.y + base.height / 2)) * sy;
  return {
    centerX: layer.x + layer.width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
    centerY: layer.y + layer.height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
    width: width * sx, height: height * sy,
    rotation: rotation + layer.rotation - base.rotation,
  };
}

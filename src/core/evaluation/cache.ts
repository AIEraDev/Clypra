/**
 * Evaluation Cache - LRU Cache for EvaluatedScene + Interval Tree Index
 *
 * Caches evaluated scenes to avoid re-evaluation.
 * Caches spatial TimelineIntervalTree indexed by clipVersion+epoch for O(1) reuse.
 * Invalidates on epoch changes.
 *
 * Cache Key: time + epoch + clipVersion + effectsStoreVersion
 * Cache Strategy: LRU (Least Recently Used)
 */

import type { CanvasBackgroundConfig, MediaAsset } from "@/types";
import type { CompositorClip } from "@/core/compositor/types";
import type { EvaluatedScene } from "./types";
import { getCacheCoordinator } from "@/core/cache/cacheCoordinator";
import { TimelineIntervalTree } from "./spatialIndex";

/**
 * Cache key for evaluated scenes.
 */
interface CacheKey {
  /** Timeline time (rounded to frame precision) */
  time: number;

  /** Timeline epoch (invalidates on timeline changes) */
  epoch: number;

  /** Clip version (hash of clip IDs and properties) */
  clipVersion: string;

  /** Media assets version (hash of media asset properties) */
  assetsVersion?: string;

  /** Canvas width in pixels */
  canvasWidth?: number;

  /** Canvas height in pixels */
  canvasHeight?: number;

  /** Project canvas background version */
  backgroundVersion?: string;

  /**
   * Effects store version — hash of text style definitions.
   * Invalidates the cache when a style definition is edited so the evaluator
   * picks up the updated definition on the next call.
   */
  effectsStoreVersion?: string;
}

/**
 * Cache entry with metadata.
 */
interface CacheEntry {
  key: CacheKey;
  scene: EvaluatedScene;
  /** Estimated memory footprint in MB */
  memoryMB: number;
  timestamp: number;
  hits: number;
}

/**
 * LRU Cache for evaluated scenes.
 */
export class EvaluationCache {
  private cache = new Map<string, CacheEntry>();
  private maxSize: number;
  private maxMemoryMB: number;
  private currentMemoryMB = 0;
  private hits = 0;
  private misses = 0;

  constructor(maxSize: number = 100, maxMemoryMB: number = 64) {
    this.maxSize = maxSize;
    this.maxMemoryMB = maxMemoryMB;
  }

  /**
   * Get cached scene if available.
   */
  get(key: CacheKey): EvaluatedScene | null {
    const cacheKey = this.serializeKey(key);
    const entry = this.cache.get(cacheKey);

    if (!entry) {
      this.misses++;
      return null;
    }

    // Update access time and hit count
    entry.timestamp = Date.now();
    entry.hits++;
    this.hits++;

    // Move to end (most recently used)
    this.cache.delete(cacheKey);
    this.cache.set(cacheKey, entry);

    return entry.scene;
  }

  /**
   * Store scene in cache.
   */
  set(key: CacheKey, scene: EvaluatedScene): void {
    const cacheKey = this.serializeKey(key);
    const memoryMB = this.estimateSceneMemory(scene);

    // If updating an existing entry, subtract its old memory first
    const existing = this.cache.get(cacheKey);
    if (existing) {
      this.currentMemoryMB -= existing.memoryMB;
      this.cache.delete(cacheKey);
    }

    // Evict LRU entries until within memory budget
    while (this.currentMemoryMB + memoryMB > this.maxMemoryMB && this.cache.size > 0) {
      this.evictLRU();
    }

    // Evict LRU entries until within count budget
    while (this.cache.size >= this.maxSize) {
      this.evictLRU();
    }

    // Add new entry
    this.cache.set(cacheKey, {
      key,
      scene,
      memoryMB,
      timestamp: Date.now(),
      hits: 0,
    });
    this.currentMemoryMB += memoryMB;
  }

  /**
   * Invalidate all entries for a specific epoch.
   */
  invalidateEpoch(epoch: number): void {
    const toDelete: string[] = [];

    for (const [key, entry] of this.cache.entries()) {
      if (entry.key.epoch !== epoch) {
        toDelete.push(key);
      }
    }

    for (const key of toDelete) {
      const entry = this.cache.get(key);
      if (entry) {
        this.currentMemoryMB -= entry.memoryMB;
      }
      this.cache.delete(key);
    }
  }

  /**
   * Clear entire cache.
   */
  clear(): void {
    this.cache.clear();
    this.currentMemoryMB = 0;
    this.hits = 0;
    this.misses = 0;
  }

  /**
   * Get cache statistics.
   */
  getStats() {
    const total = this.hits + this.misses;
    const hitRate = total > 0 ? (this.hits / total) * 100 : 0;

    return {
      size: this.cache.size,
      maxSize: this.maxSize,
      memoryMB: Math.round(this.currentMemoryMB * 1e6) / 1e6,
      maxMemoryMB: this.maxMemoryMB,
      hits: this.hits,
      misses: this.misses,
      hitRate: hitRate.toFixed(2) + "%",
    };
  }

  /**
   * Estimate memory footprint of a scene in MB.
   * ~1 KB per visual layer, ~0.5 KB per audio layer, + base overhead.
   */
  private estimateSceneMemory(scene: EvaluatedScene): number {
    const visualBytes = scene.visualLayers.length * 1024;
    const audioBytes = scene.audioLayers.length * 512;
    const transitionBytes = scene.transitions.length * 256;
    const baseOverhead = 1024; // metadata + object overhead
    return (visualBytes + audioBytes + transitionBytes + baseOverhead) / (1024 * 1024);
  }

  /**
   * Evict the least recently used entry.
   */
  private evictLRU(): void {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;

    for (const [key, entry] of this.cache.entries()) {
      if (entry.timestamp < oldestTime) {
        oldestTime = entry.timestamp;
        oldestKey = key;
      }
    }

    if (oldestKey) {
      const entry = this.cache.get(oldestKey);
      if (entry) {
        this.currentMemoryMB -= entry.memoryMB;
      }
      this.cache.delete(oldestKey);
    }
  }

  getBytesUsed(): number {
    return this.currentMemoryMB * 1024 * 1024;
  }

  trimTo(targetBytes: number): number {
    const startBytes = this.getBytesUsed();
    const targetMB = targetBytes / (1024 * 1024);
    while (this.currentMemoryMB > targetMB && this.cache.size > 0) {
      this.evictLRU();
    }
    return Math.max(0, startBytes - this.getBytesUsed());
  }

  private serializeKey(key: CacheKey): string {
    // Round time to 3 decimal places (millisecond precision)
    const roundedTime = Math.round(key.time * 1000) / 1000;
    const w = key.canvasWidth ?? 1920;
    const h = key.canvasHeight ?? 1080;
    const assetsVer = key.assetsVersion ?? "";
    const bgVer = key.backgroundVersion ?? "";
    const effectsVer = key.effectsStoreVersion ?? "";
    return `${roundedTime}:${key.epoch}:${w}x${h}:${key.clipVersion}:${assetsVer}:${bgVer}:${effectsVer}`;
  }
}

/**
 * Global evaluation cache instance.
 */
let globalCache: EvaluationCache | null = null;

/**
 * Get or create global evaluation cache.
 */
export function getEvaluationCache(): EvaluationCache {
  if (!globalCache) {
    globalCache = new EvaluationCache(100);
    getCacheCoordinator().register({
      name: "evaluated-scene",
      getBytesUsed: () => globalCache?.getBytesUsed() ?? 0,
      trimTo: (t) => globalCache?.trimTo(t) ?? 0,
      clear: () => globalCache?.clear(),
    });
  }
  return globalCache;
}

/**
 * Reset global cache (for testing).
 */
export function resetEvaluationCache(): void {
  globalCache = null;
}

// ─── Interval Tree Cache ───────────────────────────────────────────────────────

/**
 * Epoch-keyed cache entry for the CompositorClip interval tree.
 * The tree is built ONCE per distinct (clipVersion, epoch) pair and reused
 * across all playback frames within that epoch, making RAF-loop queries O(log N + K)
 * with zero per-frame object allocations.
 */
interface IntervalTreeCacheEntry {
  tree: TimelineIntervalTree<CompositorClip>;
  compositorClips: CompositorClip[];
  /** clipVersion hash used to detect clip mutations */
  clipVersion: string;
  epoch: number;
  builtAt: number;
}

let intervalTreeEntry: IntervalTreeCacheEntry | null = null;

/**
 * Get (or rebuild) the compositor clip interval tree.
 *
 * Returns a stable tree reference when `clipVersion` and `epoch` match the
 * cached entry, so playback frames within the same epoch share the same tree
 * without re-building it.
 *
 * @param compositorClips All compositor clips after `toCompositorClips` and
 *   `expandCompoundClips` have run.
 * @param clipVersion FNV-1a hash string from `computeClipVersion()`.
 * @param epoch Timeline mutation counter.
 */
export function getOrBuildIntervalTree(
  compositorClips: CompositorClip[],
  clipVersion: string,
  epoch: number,
): TimelineIntervalTree<CompositorClip> {
  if (
    intervalTreeEntry !== null &&
    intervalTreeEntry.clipVersion === clipVersion &&
    intervalTreeEntry.epoch === epoch
  ) {
    return intervalTreeEntry.tree;
  }

  const tree = new TimelineIntervalTree<CompositorClip>(compositorClips);
  intervalTreeEntry = {
    tree,
    compositorClips,
    clipVersion,
    epoch,
    builtAt: Date.now(),
  };
  return tree;
}

/**
 * Lazy-builder variant of `getOrBuildIntervalTree` that avoids calling
 * `expandCompoundClips` and `toCompositorClips` on every frame when the
 * `(clipVersion, epoch)` entry is already cached.
 */
export function getOrBuildIntervalTreeBundle(
  buildCompositorClips: () => CompositorClip[],
  clipVersion: string,
  epoch: number,
): { tree: TimelineIntervalTree<CompositorClip>; compositorClips: CompositorClip[] } {
  if (
    intervalTreeEntry !== null &&
    intervalTreeEntry.clipVersion === clipVersion &&
    intervalTreeEntry.epoch === epoch
  ) {
    return {
      tree: intervalTreeEntry.tree,
      compositorClips: intervalTreeEntry.compositorClips,
    };
  }

  const compositorClips = buildCompositorClips();
  const tree = new TimelineIntervalTree<CompositorClip>(compositorClips);
  intervalTreeEntry = {
    tree,
    compositorClips,
    clipVersion,
    epoch,
    builtAt: Date.now(),
  };
  return { tree, compositorClips };
}

/**
 * Invalidate the interval tree when the timeline epoch advances.
 * Called alongside `invalidateEpoch()` on timeline mutations.
 */
export function invalidateIntervalTree(): void {
  intervalTreeEntry = null;
}

/** Expose for cache-coordinator's `resetSessionCaches` integration (Invariant 2). */
export function resetIntervalTreeCache(): void {
  intervalTreeEntry = null;
}

// ─── Invariant 2 Wiring ───────────────────────────────────────────────────────
// Register the interval tree as a session-scoped ephemeral cache with the
// CacheCoordinator so it is cleared on project close / `resetSessionCaches()`.
// Registration is deferred to the first module-load tick to avoid a circular
// import between cache.ts → cacheCoordinator.ts that may occur during test
// hot-reloading. The coordinator already exists by the time any evaluation runs.
(function registerIntervalTreeWithCoordinator() {
  getCacheCoordinator().register({
    name: "interval-tree",
    lifespan: "session",
    getBytesUsed: () => (intervalTreeEntry ? 8 * 1024 : 0), // structural estimate
    trimTo: (_targetBytes: number) => {
      // Not size-trimmable — reset the whole entry on eviction pressure
      intervalTreeEntry = null;
      return 0;
    },
    clear: () => {
      intervalTreeEntry = null;
    },
  });
})();

function fastPropSig(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

/**
 * Compute clip version hash.
 * This is a simple hash of clip IDs and key properties.
 * Changes when clips are added/removed/modified.
 */
export function computeClipVersion(clips: Array<Record<string, any>>, transitions: Array<Record<string, any>> = []): string {
  // Stable sort with deterministic tie-breaker, then hash
  const clipSignature = clips
    .slice()
    .sort((a, b) => {
      if (a.startTime !== b.startTime) return a.startTime - b.startTime;
      if (a.trackId !== b.trackId) return a.trackId.localeCompare(b.trackId);
      return a.id.localeCompare(b.id);
    })
    .map((c) =>
      [
        c.id,
        c.kind === "text-template" ? "text-template" : "text" in c ? "text" : c.mediaId ? "media" : "unknown",
        c.trackId,
        c.mediaId ?? "",
        Number(c.startTime ?? 0).toFixed(3),
        Number(c.duration ?? 0).toFixed(3),
        Number(c.trimIn ?? 0).toFixed(3),
        Number(c.trimOut ?? 0).toFixed(3),
        Number(c.x ?? 0).toFixed(3),
        Number(c.y ?? 0).toFixed(3),
        Number(c.width ?? 0).toFixed(3),
        Number(c.height ?? 0).toFixed(3),
        Number(c.opacity ?? 1).toFixed(3),
        Number(c.rotation ?? 0).toFixed(3),
        c.text ?? "",
        c.styleId ?? "",
        c.styleRevisionId ?? "",
        c.styleContentHash ?? "",
        c.templateId ?? "",
        c.templateRevisionId ?? "",
        c.templateContentHash ?? "",
        fastPropSig(c.templateControlValues),
        fastPropSig(c.templateDependencySnapshot),
        fastPropSig(c.templateSnapshot?.revision),
        c.styleDefinition?.id ?? "",
        c.fontId ?? "",
        c.fontFamily ?? "",
        c.fontSize ?? "",
        c.fontWeight ?? "",
        c.fontStyle ?? "",
        c.textDecoration ?? "",
        c.textTransform ?? "",
        c.textRole ?? "",
        c.maxWidth ?? "",
        c.paddingX ?? "",
        c.paddingY ?? "",
        c.color ?? "",
        c.letterSpacing ?? "",
        c.lineHeight ?? "",
        c.align ?? "",
        c.valign ?? "",
        fastPropSig(c.stroke),
        fastPropSig(c.shadow),
        fastPropSig(c.background),
        fastPropSig(c.customization),
        fastPropSig(c.parameterOverrides),
        c.captionPreset?.id ?? c.presetId ?? "",
        fastPropSig(c.captionPreset),
        fastPropSig(c.presetOverrides),
        fastPropSig(c.motion),
        fastPropSig(c.visualKeyframes),
        fastPropSig(c.keyframes),
        fastPropSig(c.effects),
        fastPropSig(c.filter),
        fastPropSig(c.adjustments),
        fastPropSig(c.colorGrade),
        fastPropSig(c.chromaKey),
        fastPropSig(c.entranceAnimation),
        fastPropSig(c.exitAnimation),
        fastPropSig(c.conform),
        c.effectStackVersion ?? "",
      ].join(":"),
    )
    .join("|");

  const transitionSignature = transitions
    .slice()
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map((t) =>
      [
        t.id,
        t.type,
        t.renderer ?? "",
        t.fromItemId,
        t.toItemId,
        t.alignment,
        t.easing,
        t.placement?.trackId,
        Number(t.placement?.startTime ?? 0).toFixed(3),
        Number(t.placement?.duration ?? 0).toFixed(3),
        t.effects?.version ?? 0,
        fastPropSig(t.metadata),
      ].join(":")
    )
    .join("|");

  const signature = `${clipSignature}::transitions::${transitionSignature}`;

  // Use a simple hash function
  return hashString(signature);
}

/**
 * Compute media assets version hash.
 * Changes when media asset properties (e.g. path, rotation) are modified.
 */
export function computeAssetsVersion(assets: MediaAsset[]): string {
  const signature = assets
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((a) =>
      [
        a.id,
        a.path,
        a.type,
        a.duration ?? 0,
        a.width ?? 0,
        a.height ?? 0,
        a.rotation ?? 0,
        Boolean(a.isMissing),
      ].join(":"),
    )
    .join("|");

  return hashString(signature);
}

export function computeCanvasBackgroundVersion(background?: CanvasBackgroundConfig): string {
  return hashString(JSON.stringify(background ?? null));
}

/**
 * Compute a version hash for the text effects store's definitions map.
 * Pass `definitions` from `useEffectsStore.getState().definitions`.
 * Any edit to any style definition changes this hash and busts the LRU cache
 * so the evaluator never returns a stale EvaluatedScene for text clips.
 */
export function computeEffectsStoreVersion(definitions: Record<string, unknown>): string {
  // Stable sort by key to avoid insertion-order differences between calls.
  const sig = Object.keys(definitions)
    .sort()
    .map((k) => `${k}:${JSON.stringify(definitions[k])}`)
    .join("|");
  return hashString(sig);
}

/**
 * Simple string hash function (FNV-1a).
 */
function hashString(str: string): string {
  let hash = 2166136261; // FNV offset basis

  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619); // FNV prime
  }

  // Convert to hex string
  return (hash >>> 0).toString(16).padStart(8, "0");
}

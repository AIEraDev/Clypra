/**
 * textPerfBudget.ts
 *
 * Release 8j: Text performance budget (30 fps with 3 animated text layers on
 * screen) and bounded LRU raster cache between frames.
 */

export const TEXT_PERF_BUDGET = {
  targetFps: 30,
  frameBudgetMs: 1000 / 30, // 33.33ms
  maxTextRasterBudgetMs: 12.0,
  concurrentAnimatedLayers: 3,
  maxCacheEntries: 128,
} as const;

export interface CachedTextRaster<T = unknown> {
  key: string;
  value: T;
  byteSize: number;
  lastUsedFrame: number;
}

/**
 * Bounded LRU cache for rendered text bitmaps/rasters between frames.
 */
export class TextFrameCache<T = unknown> {
  private readonly entries = new Map<string, CachedTextRaster<T>>();
  private readonly maxEntries: number;
  private frameCounter = 0;
  public hits = 0;
  public misses = 0;

  constructor(maxEntries: number = TEXT_PERF_BUDGET.maxCacheEntries) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    entry.lastUsedFrame = ++this.frameCounter;
    // Refresh insertion order for O(1) LRU eviction
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, byteSize = 0): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {
      key,
      value,
      byteSize,
      lastUsedFrame: ++this.frameCounter,
    });
  }

  get size(): number {
    return this.entries.size;
  }

  get hitRate(): number {
    const total = this.hits + this.misses;
    return total > 0 ? this.hits / total : 0;
  }

  clear(): void {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
  }
}

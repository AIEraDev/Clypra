import { getCacheCoordinator } from "@/core/cache/cacheCoordinator";

const DEFAULT_MAX_ENTRIES = 90;
const BODY_MASK_CACHE_BUDGET_RATIO = 0.2;

export class BodyMaskCache {
  private readonly entries = new Map<string, ImageData>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(private readonly maxEntries = DEFAULT_MAX_ENTRIES) {}

  get(key: string): ImageData | null {
    const value = this.entries.get(key);
    if (!value) {
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, mask: ImageData): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }

    const coordinator = getCacheCoordinator();
    const maxBytes = Math.max(
      16 * 1024 * 1024,
      Math.floor(coordinator.getMaxBudgetBytes() * BODY_MASK_CACHE_BUDGET_RATIO),
    );
    const maskBytes = mask.data.byteLength;
    if (maskBytes > maxBytes) return;
    if (!coordinator.ensureCapacity(maskBytes)) return;

    this.entries.set(key, mask);

    while (this.entries.size > this.maxEntries || this.getBytesUsed() > maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (!oldest) break;
      this.entries.delete(oldest);
      this.evictions += 1;
    }
  }

  clear(): void {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  getBytesUsed(): number {
    let bytes = 0;
    for (const mask of this.entries.values()) {
      bytes += mask.data.byteLength;
    }
    return bytes;
  }

  trimTo(targetBytes: number): number {
    const before = this.getBytesUsed();
    let current = before;
    const limit = Math.max(0, targetBytes);
    while (this.entries.size > 0 && current > limit) {
      const oldest = this.entries.keys().next().value;
      if (!oldest) break;
      const mask = this.entries.get(oldest);
      this.entries.delete(oldest);
      current -= mask?.data.byteLength ?? 0;
      this.evictions += 1;
    }
    return before - current;
  }

  getMetrics(): { entryCount: number; hits: number; misses: number; evictions: number } {
    return {
      entryCount: this.entries.size,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}

export const bodyMaskCache = new BodyMaskCache();

getCacheCoordinator().register({
  name: "body-mask-cache",
  tier: "memory",
  lifespan: "session",
  getBytesUsed: () => bodyMaskCache.getBytesUsed(),
  trimTo: (targetBytes) => bodyMaskCache.trimTo(targetBytes),
  clear: () => bodyMaskCache.clear(),
  getMetrics: () => bodyMaskCache.getMetrics(),
});

/**
 * Clypra Video Effects API Client
 *
 * Handles fetching:
 * 1. Video Effects (renderer-based effects)
 * 2. Body Effects (ML-powered effects)
 */

import { VideoEffectManifest, VideoEffectItem, EffectPreset, VideoEffectCategory, EffectCategory } from "../types";
import { getApiHeaders, getApiBaseUrl } from "@/lib/api";
import { getCacheCoordinator } from "@/core/cache/cacheCoordinator";
import { normalizeCatalogArray } from "@/lib/catalog/catalogAvailability";

const BASE = getApiBaseUrl();

export class VideoEffectsApi {
  // In-memory caches
  private static _manifestCache: VideoEffectManifest | null = null;
  private static _categoryCache = new Map<string, VideoEffectItem[]>();
  private static _itemCache = new Map<string, VideoEffectItem>();
  private static _blobCache = new Map<string, Blob>();
  private static _objectUrlCache = new Map<string, string>();

  // ============================================================================
  // VIDEO EFFECTS & BODY EFFECTS API
  // ============================================================================

  /**
   * Fetch the video effects manifest with all available effects
   */
  static async getVideoEffectsManifest(): Promise<any> {
    try {
      const res = await fetch(`${BASE}/video-effects/manifest`, {
        headers: getApiHeaders(),
      });

      if (!res.ok) {
        const errorText = await res.text().catch(() => res.statusText);
        console.error(`[VideoEffectsApi] Failed to fetch video effects manifest:`, {
          status: res.status,
          statusText: res.statusText,
          error: errorText,
        });
        throw new Error(`HTTP ${res.status}: ${errorText || res.statusText}`);
      }

      return res.json();
    } catch (error) {
      console.error(`[VideoEffectsApi] Exception fetching video effects manifest:`, error);
      if (error instanceof Error) {
        throw error;
      }
      throw new Error(`Network error: ${String(error)}`);
    }
  }

  /**
   * Fetch the body effects manifest with all available categories and counts
   */
  static async getBodyEffectsManifest(): Promise<any> {
    try {
      const res = await fetch(`${BASE}/body-effects/manifest`, {
        headers: getApiHeaders(),
      });

      if (!res.ok) {
        const errorText = await res.text().catch(() => res.statusText);
        console.error(`[VideoEffectsApi] Failed to fetch body effects manifest:`, {
          status: res.status,
          statusText: res.statusText,
          error: errorText,
        });
        throw new Error(`HTTP ${res.status}: ${errorText || res.statusText}`);
      }

      return res.json();
    } catch (error) {
      console.error(`[VideoEffectsApi] Exception fetching body effects manifest:`, error);
      if (error instanceof Error) {
        throw error;
      }
      throw new Error(`Network error: ${String(error)}`);
    }
  }

  /**
   * Fetch all renderer-based video effects
   */
  static async getRendererEffects(): Promise<EffectPreset[]> {
    const res = await fetch(`${BASE}/video-effects/manifest`, {
      headers: getApiHeaders(),
    });

    if (!res.ok) {
      throw new Error(`Failed to load renderer effects: ${res.statusText}`);
    }

    const payload = await res.json();
    const list =
      payload && typeof payload === "object" && "video-effects" in payload
        ? (payload as Record<string, unknown>)["video-effects"]
        : payload;
    return normalizeCatalogArray<EffectPreset>(list);
  }

  /**
   * Fetch renderer-based effects by category
   */
  static async getRendererEffectsByCategory(category: string): Promise<EffectPreset[]> {
    try {
      const res = await fetch(`${BASE}/video-effects/${category}`, {
        headers: getApiHeaders(),
      });

      if (!res.ok) {
        const errorText = await res.text().catch(() => res.statusText);
        console.error(`[VideoEffectsApi] Failed to fetch ${category} effects:`, {
          status: res.status,
          statusText: res.statusText,
          error: errorText,
        });
        throw new Error(`HTTP ${res.status}: ${errorText || res.statusText}`);
      }

      return normalizeCatalogArray<EffectPreset>(await res.json());
    } catch (error) {
      console.error(`[VideoEffectsApi] Exception fetching ${category} effects:`, error);
      if (error instanceof Error) {
        throw error;
      }
      throw new Error(`Network error: ${String(error)}`);
    }
  }

  /**
   * Fetch a specific renderer-based effect by ID
   */
  static async getRendererEffectById(id: string): Promise<EffectPreset> {
    const res = await fetch(`${BASE}/body-effects/${id}`, {
      headers: getApiHeaders(),
    });

    if (!res.ok) {
      throw new Error(`Failed to load effect "${id}": ${res.statusText}`);
    }

    return res.json();
  }

  /**
   * Download effect preview video (.webm)
   */
  static async downloadEffectPreview(effectId: string, category: string): Promise<Blob> {
    // Check cache first
    const cacheKey = `effect-preview:${effectId}`;
    if (this._blobCache.has(cacheKey)) {
      return this._blobCache.get(cacheKey)!;
    }

    const res = await fetch(`https://raw.githubusercontent.com/AIEraDev/clypra-api/main/public/effect-previews/${category}/${effectId}.webm`, { headers: getApiHeaders() });

    if (!res.ok) {
      throw new Error(`Failed to download preview for effect "${effectId}": ${res.statusText}`);
    }

    const blob = await res.blob();
    this._blobCache.set(cacheKey, blob);
    return blob;
  }

  /**
   * Get effect preview as Object URL (cached & tracked so clearLocalCache revokes every URL).
   */
  static async getEffectPreviewObjectURL(effectId: string, category: string): Promise<string> {
    const cacheKey = `${category}/${effectId}`;
    const existing = this._objectUrlCache.get(cacheKey);
    if (existing) {
      return existing;
    }
    const blob = await this.downloadEffectPreview(effectId, category);
    const url = URL.createObjectURL(blob);
    this._objectUrlCache.set(cacheKey, url);
    return url;
  }

  /**
   * Search renderer-based effects
   */
  static async searchRendererEffects(query: string): Promise<EffectPreset[]> {
    const res = await fetch(`${BASE}/video-effects/search?q=${encodeURIComponent(query)}`, {
      headers: getApiHeaders(),
    });

    if (!res.ok) {
      throw new Error(`Search failed: ${res.statusText}`);
    }

    return res.json();
  }

  /**
   * Fetch all body effects
   */
  static async getBodyEffects(): Promise<EffectPreset[]> {
    const res = await fetch(`${BASE}/body-effects/manifest`, {
      headers: getApiHeaders(),
    });

    if (!res.ok) {
      throw new Error(`Failed to load body effects: ${res.statusText}`);
    }

    const payload = await res.json();
    const list =
      payload && typeof payload === "object" && "body-effects" in payload
        ? (payload as Record<string, unknown>)["body-effects"]
        : payload;
    return normalizeCatalogArray<EffectPreset>(list);
  }

  /**
   * Fetch a specific effect by ID
   */
  static async getEffectById(id: string): Promise<EffectPreset> {
    const res = await fetch(`${BASE}/body-effects/${id}`, {
      headers: getApiHeaders(),
    });

    if (!res.ok) {
      throw new Error(`Failed to load effect "${id}": ${res.statusText}`);
    }

    return res.json();
  }

  // ============================================================================
  // CACHE MANAGEMENT
  // ============================================================================

  /**
   * Clear all local caches and revoke every tracked Object URL.
   */
  static clearLocalCache(): void {
    this._manifestCache = null;
    this._categoryCache.clear();
    this._itemCache.clear();

    // Revoke all tracked Object URLs before clearing blob cache
    this._objectUrlCache.forEach((url) => {
      URL.revokeObjectURL(url);
    });
    this._objectUrlCache.clear();
    this._blobCache.clear();
  }

  /**
   * Trim cached preview blobs (FIFO) until total bytes <= targetBytes.
   * Returns bytes freed.
   */
  static trimBlobCacheTo(targetBytes: number): number {
    let totalBytes = 0;
    this._blobCache.forEach((blob) => {
      totalBytes += blob.size;
    });
    let freed = 0;
    for (const [key, blob] of this._blobCache.entries()) {
      if (totalBytes - freed <= targetBytes) break;
      const trackedUrl = this._objectUrlCache.get(key);
      if (trackedUrl) {
        URL.revokeObjectURL(trackedUrl);
        this._objectUrlCache.delete(key);
      }
      this._blobCache.delete(key);
      freed += blob.size;
    }
    return freed;
  }

  /**
   * Get cache stats (for debugging)
   */
  static getCacheStats(): {
    manifestCached: boolean;
    categoriesCached: number;
    itemsCached: number;
    blobsCached: number;
    totalBlobSizeMB: number;
  } {
    let totalSize = 0;
    this._blobCache.forEach((blob) => {
      totalSize += blob.size;
    });

    return {
      manifestCached: this._manifestCache !== null,
      categoriesCached: this._categoryCache.size,
      itemsCached: this._itemCache.size,
      blobsCached: this._blobCache.size,
      totalBlobSizeMB: totalSize / (1024 * 1024),
    };
  }
}

// Register preview blob cache with CacheCoordinator so memory pressure trims/revokes cleanly.
getCacheCoordinator().register({
  name: "video-effects-preview-blobs",
  tier: "memory",
  lifespan: "persistent",
  getBytesUsed: () => VideoEffectsApi.getCacheStats().totalBlobSizeMB * 1024 * 1024,
  trimTo: (targetBytes: number) => VideoEffectsApi.trimBlobCacheTo(targetBytes),
  clear: () => VideoEffectsApi.clearLocalCache(),
});

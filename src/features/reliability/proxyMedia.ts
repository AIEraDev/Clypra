/**
 * proxyMedia.ts
 *
 * Release 10a: Proxy media policy for 4K and long timelines.
 * - Editing and playback use lightweight proxy copies when enabled and available.
 * - Export ALWAYS resolves the original source media path.
 */

import type { MediaAsset } from "@/types";

export const PROXY_THRESHOLDS = {
  minWidthForProxy: 2560, // > 1080p (e.g. 2.7K / 4K)
  minHeightForProxy: 1440,
  minDurationSecondsForProxy: 180, // 3+ minutes
  targetProxyHeight: 720,
} as const;

export interface ProxyCapableAsset extends Pick<MediaAsset, "id" | "type" | "path" | "width" | "height" | "duration"> {
  proxyPath?: string;
  proxyStatus?: "none" | "generating" | "ready" | "failed";
}

/**
 * Determine whether a media asset should have a lightweight editing proxy generated.
 */
export function shouldGenerateProxy(asset: ProxyCapableAsset): boolean {
  if (asset.type !== "video") return false;
  const isHighRes =
    (asset.width ?? 0) >= PROXY_THRESHOLDS.minWidthForProxy ||
    (asset.height ?? 0) >= PROXY_THRESHOLDS.minHeightForProxy;
  const isLongClip =
    (asset.duration ?? 0) >= PROXY_THRESHOLDS.minDurationSecondsForProxy;
  return isHighRes || isLongClip;
}

/**
 * Resolve the media path for interactive editing and playback.
 * Uses the proxy when `preferProxies` is enabled and the proxy is ready.
 */
export function resolvePlaybackMediaPath(
  asset: ProxyCapableAsset,
  preferProxies = true,
): string {
  if (preferProxies && asset.proxyStatus === "ready" && asset.proxyPath) {
    return asset.proxyPath;
  }
  return asset.path;
}

/**
 * Resolve the media path for final export.
 * ALWAYS returns the original source file — never a proxy.
 */
export function resolveExportMediaPath(asset: ProxyCapableAsset): string {
  return asset.path;
}

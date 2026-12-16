/**
 * OS-Aware Edit Proxy Policy & Media Categorization
 *
 * Mirrors professional NLE proxy architecture (Premiere / Resolve / Final Cut):
 * isolates OS-specific defaults (Apple Silicon VideoToolbox vs Windows DXVA/iGPU
 * vs Linux CPU/VAAPI) in a single declarative policy module while keeping
 * timeline and export semantics 100% platform-identical (Invariant 11).
 */

import type { MediaAsset } from "../../types";

export type ProxyPlatformOS = "macos" | "windows" | "linux";
export type ProxyResolution = "540p" | "720p";
export type ProxyPolicyMode = "auto" | "always";

export type ProxyMediaCategory =
  | "uhd_4k_plus"
  | "long_form"
  | "standard_hd"
  | "non_video";

export interface ProxyPlatformProfile {
  os: ProxyPlatformOS;
  /** Default all-intra proxy resolution for this OS. */
  defaultResolution: ProxyResolution;
  /** Clips at or above this duration (seconds) qualify as `long_form` in `auto` mode. */
  longClipDurationSecs: number;
  /** Max concurrent background proxy encodes (1 keeps live playback uncontended). */
  maxConcurrentJobs: number;
  /** Preferred hardware encoder label for diagnostics/documentation. */
  preferredHardwareEncoder: string;
}

const PLATFORM_PROFILES: Record<ProxyPlatformOS, ProxyPlatformProfile> = {
  macos: {
    os: "macos",
    defaultResolution: "540p",
    longClipDurationSecs: 60,
    maxConcurrentJobs: 1,
    preferredHardwareEncoder: "h264_videotoolbox",
  },
  windows: {
    os: "windows",
    defaultResolution: "540p",
    longClipDurationSecs: 45,
    maxConcurrentJobs: 1,
    preferredHardwareEncoder: "h264_nvenc/qsv/amf",
  },
  linux: {
    os: "linux",
    defaultResolution: "540p",
    longClipDurationSecs: 45,
    maxConcurrentJobs: 1,
    preferredHardwareEncoder: "libx264",
  },
};

export function detectProxyPlatformOS(): ProxyPlatformOS {
  if (typeof navigator !== "undefined") {
    const ua = (navigator.userAgent || "").toLowerCase();
    const plat = (navigator.platform || "").toLowerCase();
    if (plat.includes("mac") || ua.includes("mac os") || ua.includes("macintosh")) {
      return "macos";
    }
    if (plat.includes("win") || ua.includes("windows")) {
      return "windows";
    }
    if (plat.includes("linux") || ua.includes("linux")) {
      return "linux";
    }
  }
  return "macos";
}

export function getProxyPlatformProfile(
  os: ProxyPlatformOS = detectProxyPlatformOS(),
): ProxyPlatformProfile {
  return PLATFORM_PROFILES[os];
}

export function proxyResolutionToHeight(resolution: ProxyResolution): number {
  return resolution === "720p" ? 720 : 540;
}

/**
 * Classify a media asset into a proxy policy category.
 * - `uhd_4k_plus`: width > 1920 or height > 1080 (or unprobed video dims)
 * - `long_form`: video duration >= OS profile's `longClipDurationSecs`
 * - `standard_hd`: short <= 1080p video
 * - `non_video`: audio, image, or unhydrated (empty path) asset
 */
export function classifyProxyMediaCategory(
  asset: MediaAsset,
  profile: ProxyPlatformProfile = getProxyPlatformProfile(),
): ProxyMediaCategory {
  if (asset.type !== "video") return "non_video";
  if (!asset.path || asset.path.trim().length === 0) return "non_video";

  const w = asset.width ?? 0;
  const h = asset.height ?? 0;
  if (w > 1920 || h > 1080 || (w === 0 && h === 0)) {
    return "uhd_4k_plus";
  }
  if ((asset.duration ?? 0) >= profile.longClipDurationSecs) {
    return "long_form";
  }
  return "standard_hd";
}

/**
 * Determine whether an asset should receive an automatic all-intra edit proxy
 * under the active policy mode and OS profile.
 */
export function shouldGenerateProxyForAsset(
  asset: MediaAsset,
  policy: ProxyPolicyMode,
  profile: ProxyPlatformProfile = getProxyPlatformProfile(),
): boolean {
  const category = classifyProxyMediaCategory(asset, profile);
  if (category === "non_video") return false;
  if (policy === "always") return true;
  return category === "uhd_4k_plus" || category === "long_form";
}

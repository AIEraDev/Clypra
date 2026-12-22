/**
 * platformPresets.ts
 *
 * Release 9b: Social platform export presets (sizes, frame rates, bitrates)
 * and UI safe-zone guides so captions and overlays stay clear of platform UI
 * buttons, handles, and descriptions.
 */

import type { ReframeAspectRatio } from "./autoReframe";

export interface PlatformSafeZoneInsets {
  /** Fraction of canvas height reserved at top (status bar / search). */
  top: number;
  /** Fraction of canvas height reserved at bottom (caption / audio bar). */
  bottom: number;
  /** Fraction of canvas width reserved on left. */
  left: number;
  /** Fraction of canvas width reserved on right (like/comment/share buttons). */
  right: number;
}

export interface SocialPlatformPreset {
  id: string;
  name: string;
  aspectRatio: ReframeAspectRatio;
  width: number;
  height: number;
  frameRate: number;
  maxDurationSeconds: number;
  safeZone: PlatformSafeZoneInsets;
}

export const SOCIAL_PLATFORM_PRESETS: readonly SocialPlatformPreset[] = [
  {
    id: "tiktok",
    name: "TikTok (9:16)",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    frameRate: 30,
    maxDurationSeconds: 600,
    safeZone: { top: 0.11, bottom: 0.22, left: 0.06, right: 0.16 },
  },
  {
    id: "instagram-reels",
    name: "Instagram Reels (9:16)",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    frameRate: 30,
    maxDurationSeconds: 90,
    safeZone: { top: 0.12, bottom: 0.23, left: 0.06, right: 0.15 },
  },
  {
    id: "youtube-shorts",
    name: "YouTube Shorts (9:16)",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    frameRate: 60,
    maxDurationSeconds: 180,
    safeZone: { top: 0.1, bottom: 0.2, left: 0.05, right: 0.15 },
  },
  {
    id: "instagram-feed-portrait",
    name: "Instagram Feed (4:5)",
    aspectRatio: "4:5",
    width: 1080,
    height: 1350,
    frameRate: 30,
    maxDurationSeconds: 60,
    safeZone: { top: 0.06, bottom: 0.08, left: 0.06, right: 0.06 },
  },
  {
    id: "square-feed",
    name: "Square Feed (1:1)",
    aspectRatio: "1:1",
    width: 1080,
    height: 1080,
    frameRate: 30,
    maxDurationSeconds: 60,
    safeZone: { top: 0.06, bottom: 0.06, left: 0.06, right: 0.06 },
  },
];

export function computePlatformSafeRect(preset: SocialPlatformPreset): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const x = Math.round(preset.width * preset.safeZone.left);
  const y = Math.round(preset.height * preset.safeZone.top);
  const right = Math.round(preset.width * (1 - preset.safeZone.right));
  const bottom = Math.round(preset.height * (1 - preset.safeZone.bottom));
  return {
    x,
    y,
    width: Math.max(40, right - x),
    height: Math.max(40, bottom - y),
  };
}

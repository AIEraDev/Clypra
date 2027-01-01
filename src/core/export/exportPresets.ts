/**
 * Export Preset Definitions
 *
 * Single source of truth for all export presets.
 *
 * FIX (BUG-L4): Previously PRESET_CONFIGS lived in ExportDialog.tsx and a
 * separate manual copy lived in videoExport.ts's getExportPresets(). Divergence
 * between the two was silent — UI showed one thing, export ran another. This
 * module is now imported by both to guarantee they stay in sync.
 */

import type { ExportPreset, PresetConfig } from "@/core/export/exportPresetTypes";

export type { ExportPreset, PresetConfig } from "@/core/export/exportPresetTypes";

export const PRESET_CONFIGS: Record<ExportPreset, PresetConfig> = {
  "720p-fast": {
    label: "720p Fast",
    shortLabel: "720p",
    resolution: "1280×720",
    codec: "H.264",
    codecLabel: "H.264",
    tier: "fast",
    tierLabel: "Fast",
    width: 1280,
    height: 720,
    codecValue: "h264",
    preset: "fast",
    crf: 23,
    pixelFormat: "yuv420p",
    estimatedBitrateMbps: 4,
  },
  "1080p-fast": {
    label: "1080p Fast",
    shortLabel: "1080p",
    resolution: "1920×1080",
    codec: "H.264",
    codecLabel: "H.264",
    tier: "fast",
    tierLabel: "Fast",
    width: 1920,
    height: 1080,
    codecValue: "h264",
    preset: "fast",
    crf: 23,
    pixelFormat: "yuv420p",
    estimatedBitrateMbps: 8,
  },
  "1080p-quality": {
    label: "1080p Quality",
    shortLabel: "1080p",
    resolution: "1920×1080",
    codec: "H.264",
    codecLabel: "H.264",
    tier: "quality",
    tierLabel: "Quality",
    width: 1920,
    height: 1080,
    codecValue: "h264",
    preset: "slow",
    crf: 18,
    pixelFormat: "yuv420p",
    estimatedBitrateMbps: 15,
  },
  "2k-fast": {
    label: "2K Fast",
    shortLabel: "2K",
    resolution: "2560×1440",
    codec: "H.264",
    codecLabel: "H.264",
    tier: "fast",
    tierLabel: "Fast",
    width: 2560,
    height: 1440,
    codecValue: "h264",
    preset: "fast",
    crf: 22,
    pixelFormat: "yuv420p",
    estimatedBitrateMbps: 14,
  },
  "2k-quality": {
    label: "2K Quality",
    shortLabel: "2K",
    resolution: "2560×1440",
    codec: "H.264",
    codecLabel: "H.264",
    tier: "quality",
    tierLabel: "Quality",
    width: 2560,
    height: 1440,
    codecValue: "h264",
    preset: "slow",
    crf: 18,
    pixelFormat: "yuv420p",
    estimatedBitrateMbps: 22,
  },
  "4k-fast": {
    label: "4K Fast",
    shortLabel: "4K",
    resolution: "3840×2160",
    codec: "H.264",
    codecLabel: "H.264",
    tier: "fast",
    tierLabel: "Fast",
    width: 3840,
    height: 2160,
    codecValue: "h264",
    preset: "fast",
    crf: 22,
    pixelFormat: "yuv420p",
    estimatedBitrateMbps: 25,
  },
  "4k-quality": {
    label: "4K Quality",
    shortLabel: "4K",
    resolution: "3840×2160",
    codec: "H.265",
    codecLabel: "H.265 / HEVC",
    tier: "quality",
    tierLabel: "Quality",
    width: 3840,
    height: 2160,
    codecValue: "h265",
    preset: "medium",
    crf: 20,
    pixelFormat: "yuv420p",
    estimatedBitrateMbps: 30,
  },
};

export const PRESET_ORDER: ExportPreset[] = [
  "720p-fast",
  "1080p-fast",
  "1080p-quality",
  "2k-fast",
  "2k-quality",
  "4k-fast",
  "4k-quality",
];

export type ExportPreset =
  | "720p-fast"
  | "1080p-fast"
  | "1080p-quality"
  | "2k-fast"
  | "2k-quality"
  | "4k-fast"
  | "4k-quality";

export interface PresetConfig {
  label: string;
  shortLabel: string;
  resolution: string;
  codec: string;
  codecLabel: string;
  tier: "fast" | "quality" | "pro";
  tierLabel: string;
  width: number;
  height: number;
  codecValue: "h264" | "h265";
  preset: "ultrafast" | "fast" | "medium" | "slow" | "veryslow";
  crf: number;
  pixelFormat: "yuv420p" | "yuv444p" | "yuv422p10le" | "rgb24";
  estimatedBitrateMbps: number;
}

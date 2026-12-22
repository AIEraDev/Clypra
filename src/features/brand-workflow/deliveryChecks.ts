/**
 * deliveryChecks.ts
 *
 * Release 13d: Pre-export delivery checks — flags loudness off target,
 * text outside the safe zone, missing captions, and missing media.
 */

import type { Clip, MediaAsset, TextClip } from "@/types";
import { computeSafeMarginBounds } from "@/lib/text/readablePlacement";
import { findMissingMediaAssets } from "@/features/reliability/missingMediaRelink";

export type DeliveryIssueSeverity = "error" | "warning";

export interface DeliveryIssue {
  code:
    | "LOUDNESS_OFF_TARGET"
    | "TEXT_OUTSIDE_SAFE_ZONE"
    | "MISSING_CAPTIONS"
    | "MISSING_MEDIA";
  severity: DeliveryIssueSeverity;
  message: string;
  clipId?: string;
  assetId?: string;
}

export function runDeliveryChecks(options: {
  clips: readonly Clip[];
  assets: readonly Pick<MediaAsset, "id" | "name" | "path">[];
  existingMediaPaths: ReadonlySet<string>;
  canvasWidth: number;
  canvasHeight: number;
  measuredLoudnessLufs?: number;
  targetLoudnessLufs?: number;
  loudnessToleranceDb?: number;
  requireCaptions?: boolean;
}): { ready: boolean; issues: DeliveryIssue[] } {
  const issues: DeliveryIssue[] = [];

  // 1. Missing media
  const missing = findMissingMediaAssets(
    options.assets,
    options.clips,
    options.existingMediaPaths,
  );
  for (const m of missing) {
    issues.push({
      code: "MISSING_MEDIA",
      severity: "error",
      assetId: m.assetId,
      message: `Missing source media "${m.name}" (${m.affectedClipIds.length} clip(s) affected).`,
    });
  }

  // 2. Loudness off target
  const targetLufs = options.targetLoudnessLufs ?? -14;
  const tolDb = options.loudnessToleranceDb ?? 1.5;
  if (
    typeof options.measuredLoudnessLufs === "number" &&
    Math.abs(options.measuredLoudnessLufs - targetLufs) > tolDb
  ) {
    issues.push({
      code: "LOUDNESS_OFF_TARGET",
      severity: "warning",
      message: `Loudness (${options.measuredLoudnessLufs.toFixed(1)} LUFS) is outside target ${targetLufs} LUFS ±${tolDb} dB.`,
    });
  }

  // 3. Text outside safe zone
  const safe = computeSafeMarginBounds(options.canvasWidth, options.canvasHeight);
  const textClips = options.clips.filter((c): c is TextClip => c.kind === "text");
  for (const tc of textClips) {
    if (
      tc.x < safe.x ||
      tc.y < safe.y ||
      tc.x + tc.width > safe.x + safe.width ||
      tc.y + tc.height > safe.y + safe.height
    ) {
      issues.push({
        code: "TEXT_OUTSIDE_SAFE_ZONE",
        severity: "warning",
        clipId: tc.id,
        message: `Text clip "${tc.text.slice(0, 24)}" extends outside the title-safe zone.`,
      });
    }
  }

  // 4. Missing captions
  if (options.requireCaptions !== false) {
    const hasCaptions = textClips.some((tc) => tc.textRole === "caption");
    if (!hasCaptions) {
      issues.push({
        code: "MISSING_CAPTIONS",
        severity: "warning",
        message: "No caption track found in this project.",
      });
    }
  }

  const hasError = issues.some((i) => i.severity === "error");
  return { ready: !hasError && issues.length === 0, issues };
}

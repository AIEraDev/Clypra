/**
 * Pure Smart Export Quality Recommendation helper matching mobile `ExportPreflight`.
 * Detects source video/image resolution tiers and warns when exporting higher than
 * the source clips actually contain (e.g. 1080p source → 4K upscale).
 */

export type ExportResolutionTier = "720p" | "1080p" | "4K";

export interface SourceAssetDimensions {
  type?: string;
  width?: number | null;
  height?: number | null;
}

export interface DesktopExportQualityEvaluation {
  sourceShortSidePx: number;
  sourceTier: ExportResolutionTier | null;
  targetTier: ExportResolutionTier;
  isUpscale: boolean;
  isBestMatch: boolean;
  recommendedTier: ExportResolutionTier;
}

const TIER_RANK: Record<ExportResolutionTier, number> = {
  "720p": 1,
  "1080p": 2,
  "4K": 3,
};

export function getResolutionTier(shortSidePx: number): ExportResolutionTier {
  if (shortSidePx >= 2000) return "4K";
  if (shortSidePx >= 950) return "1080p";
  return "720p";
}

export function computeMaxSourceShortSide(
  assets: readonly SourceAssetDimensions[],
): number {
  let maxShort = 0;
  for (const asset of assets) {
    if (asset.type && asset.type !== "video" && asset.type !== "image") {
      continue;
    }
    const w = asset.width ?? 0;
    const h = asset.height ?? 0;
    if (w <= 0 || h <= 0) continue;
    const shortSide = Math.min(w, h);
    if (shortSide > maxShort) {
      maxShort = shortSide;
    }
  }
  return maxShort;
}

export function evaluateDesktopExportQuality(
  sourceShortSidePx: number,
  targetWidth: number,
  targetHeight: number,
): DesktopExportQualityEvaluation {
  const targetShort =
    targetWidth > 0 && targetHeight > 0
      ? Math.min(targetWidth, targetHeight)
      : 1080;
  const targetTier = getResolutionTier(targetShort);

  if (sourceShortSidePx <= 0) {
    return {
      sourceShortSidePx: 0,
      sourceTier: null,
      targetTier,
      isUpscale: false,
      isBestMatch: false,
      recommendedTier: targetTier,
    };
  }

  const sourceTier = getResolutionTier(sourceShortSidePx);
  const isUpscale = TIER_RANK[targetTier] > TIER_RANK[sourceTier];
  const isBestMatch = sourceTier === targetTier;

  return {
    sourceShortSidePx,
    sourceTier,
    targetTier,
    isUpscale,
    isBestMatch,
    recommendedTier: sourceTier,
  };
}

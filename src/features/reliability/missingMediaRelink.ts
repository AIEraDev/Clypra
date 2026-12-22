/**
 * missingMediaRelink.ts
 *
 * Release 10c: Missing-media detection and one-shot relinking.
 * When a source file moves, pointing to it once updates the asset, every clip
 * referencing it, and optionally auto-relinks sibling missing files in the same folder.
 */

import type { Clip, MediaAsset } from "@/types";

export interface MissingMediaReport {
  assetId: string;
  name: string;
  originalPath: string;
  affectedClipIds: string[];
}

function getBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function getDirname(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(0, idx) : "";
}

/**
 * Find all media assets whose source path is missing from `existingPaths`.
 */
export function findMissingMediaAssets(
  assets: readonly Pick<MediaAsset, "id" | "name" | "path">[],
  clips: readonly Pick<Clip, "id" | "mediaId">[],
  existingPaths: ReadonlySet<string>,
): MissingMediaReport[] {
  const reports: MissingMediaReport[] = [];
  for (const asset of assets) {
    if (!asset.path || existingPaths.has(asset.path)) continue;
    const affectedClipIds = clips
      .filter((c) => c.mediaId === asset.id)
      .map((c) => c.id);
    reports.push({
      assetId: asset.id,
      name: asset.name,
      originalPath: asset.path,
      affectedClipIds,
    });
  }
  return reports;
}

/**
 * Relink a moved media asset to `newPath`, fixing every clip that references it
 * and auto-relinking any other missing assets whose filename exists in the same
 * new directory (`existingPathsInNewDir`).
 */
export function relinkMissingMedia<
  TAsset extends Pick<MediaAsset, "id" | "name" | "path">,
>(
  assets: readonly TAsset[],
  clips: readonly Pick<Clip, "id" | "mediaId">[],
  targetAssetId: string,
  newPath: string,
  existingPathsInNewDir?: ReadonlySet<string>,
): {
  assets: TAsset[];
  relinkedAssetIds: string[];
  fixedClipIds: string[];
} {
  const newDir = getDirname(newPath);
  const relinkedAssetIds: string[] = [];

  const nextAssets = assets.map((asset) => {
    if (asset.id === targetAssetId) {
      relinkedAssetIds.push(asset.id);
      return { ...asset, path: newPath };
    }
    if (existingPathsInNewDir && newDir) {
      const candidatePath = `${newDir}/${getBasename(asset.path)}`;
      if (existingPathsInNewDir.has(candidatePath)) {
        relinkedAssetIds.push(asset.id);
        return { ...asset, path: candidatePath };
      }
    }
    return asset;
  });

  const relinkedSet = new Set(relinkedAssetIds);
  const fixedClipIds = clips
    .filter((c) => relinkedSet.has(c.mediaId))
    .map((c) => c.id);

  return { assets: nextAssets, relinkedAssetIds, fixedClipIds };
}

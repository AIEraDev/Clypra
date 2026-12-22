import type { Clip, ClipEffect, MediaAsset } from "@/types";

export const BODY_MATTE_ARTIFACT_VERSION = 1;
export const BODY_MATTE_MODEL_SIGNATURE = "mediapipe-selfie-segmentation-v1";

export interface PersistedMatteArtifact {
  version: typeof BODY_MATTE_ARTIFACT_VERSION;
  clipHash: string;
  modelSignature: string;
  startUs: number;
  endUs: number;
  fpsNum: number;
  fpsDen: number;
  width: number;
  height: number;
  status: "ready" | "missing" | "stale" | "failed";
}

function stableDigest(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function matteDimensions(asset: MediaAsset | undefined): { width: number; height: number } {
  const sourceWidth = Math.max(1, asset?.width ?? 512);
  const sourceHeight = Math.max(1, asset?.height ?? 288);
  const scale = Math.min(1, 512 / Math.max(sourceWidth, sourceHeight));
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

export function createPersistedMatteArtifact(
  clip: Clip,
  asset: MediaAsset | undefined,
): PersistedMatteArtifact {
  const dimensions = matteDimensions(asset);
  const startUs = Math.max(0, Math.round((clip.trimIn || 0) * 1_000_000));
  const endUs = Math.max(
    startUs + 1,
    Math.round(((clip.trimIn || 0) + Math.max(0, clip.duration)) * 1_000_000),
  );
  const sourceSignature = [
    asset?.id ?? clip.mediaId,
    asset?.size ?? 0,
    asset?.duration ?? 0,
    asset?.width ?? 0,
    asset?.height ?? 0,
    clip.trimIn || 0,
    clip.trimOut || 0,
    clip.duration,
    BODY_MATTE_MODEL_SIGNATURE,
    startUs,
    endUs,
    dimensions.width,
    dimensions.height,
  ].join("|");

  return {
    version: BODY_MATTE_ARTIFACT_VERSION,
    clipHash: stableDigest(sourceSignature),
    modelSignature: BODY_MATTE_MODEL_SIGNATURE,
    startUs,
    endUs,
    fpsNum: 30,
    fpsDen: 1,
    ...dimensions,
    status: "missing",
  };
}

export function getPersistedMatteArtifact(
  effect: ClipEffect | undefined,
): PersistedMatteArtifact | null {
  const artifact = effect?.params?.matteArtifact;
  if (!artifact || typeof artifact !== "object") return null;
  if (
    artifact.version !== BODY_MATTE_ARTIFACT_VERSION ||
    typeof artifact.clipHash !== "string" ||
    typeof artifact.modelSignature !== "string" ||
    !Number.isFinite(artifact.startUs) ||
    !Number.isFinite(artifact.endUs) ||
    !Number.isFinite(artifact.width) ||
    !Number.isFinite(artifact.height)
  ) {
    return null;
  }
  return artifact as PersistedMatteArtifact;
}

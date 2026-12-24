import type {
  Clip,
  ClipEffect,
  MediaAsset,
  PersistedSubjectMatteArtifact,
} from "@/types";
import type { SubjectMatteEngine, SubjectMatteQuality } from "@/store/settingsTypes";

export const BODY_MATTE_ARTIFACT_VERSION = 1;
export const BODY_MATTE_MODEL_SIGNATURE = "mediapipe-selfie-segmentation-v1";
export const MODNET_MATTE_MODEL_SIGNATURE = "modnet-photographic-v1";

export function matteMaxDimensionForQuality(
  quality: SubjectMatteQuality = "balanced",
): number {
  switch (quality) {
    case "fast":
      return 384;
    case "high":
      return 1024;
    case "balanced":
    default:
      return 512;
  }
}

export function matteModelSignatureForEngine(
  engine: SubjectMatteEngine,
): string {
  return engine === "modnet"
    ? MODNET_MATTE_MODEL_SIGNATURE
    : BODY_MATTE_MODEL_SIGNATURE;
}

export type PersistedMatteArtifact = PersistedSubjectMatteArtifact & {
  version: typeof BODY_MATTE_ARTIFACT_VERSION;
};

function stableDigest(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function matteDimensions(
  asset: MediaAsset | undefined,
  maxDimension: number,
): { width: number; height: number } {
  const sourceWidth = Math.max(1, asset?.width ?? 512);
  const sourceHeight = Math.max(1, asset?.height ?? 288);
  const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

export function createPersistedMatteArtifact(
  clip: Clip,
  asset: MediaAsset | undefined,
  modelSignature: string = BODY_MATTE_MODEL_SIGNATURE,
  quality: SubjectMatteQuality = "balanced",
): PersistedMatteArtifact {
  const dimensions = matteDimensions(asset, matteMaxDimensionForQuality(quality));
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
    modelSignature,
    startUs,
    endUs,
    dimensions.width,
    dimensions.height,
  ].join("|");

  return {
    version: BODY_MATTE_ARTIFACT_VERSION,
    clipHash: stableDigest(sourceSignature),
    modelSignature,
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

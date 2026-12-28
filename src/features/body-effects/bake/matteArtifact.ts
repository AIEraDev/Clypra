import type {
  Clip,
  ClipEffect,
  MediaAsset,
  PersistedSubjectMatteArtifact,
  SubjectMatteModelIdentity,
} from "@/types";
import type { SubjectMatteEngine, SubjectMatteQuality } from "@/store/settingsTypes";

export const BODY_MATTE_ARTIFACT_VERSION = 1;
export const SUBJECT_MATTE_IDENTITY_SCHEMA_VERSION = 1 as const;
export const BODY_MATTE_MODEL_SIGNATURE =
  "8c07d7c436ecf95f040bb88aaa07ee0b7a2d9f06353031d73e2c6b1ffe582d36";
export const MODNET_MATTE_MODEL_SIGNATURE =
  "024c2e9eeb7bdeaf66217c51921ea431cff58d911a2e5c32bb1cc3df7441e962";

const MODEL_CHECKPOINTS = {
  mediapipe: "7f4519a63cdcdadeabc085682985e9dd9c55abd15f730d27d68c776414d3e668",
  modnet: "d381d71c0e85f0edc28df99a6dd59544b0c33cc2bf234b1fc22aa417fec127be",
} as const;

const MODEL_PREPROCESSING = {
  mediapipe: "rgb-0-1-nearest-v1-256",
  modnet: "rgb-minus1-1-nearest-v2-quality-sized",
} as const;

export function matteMaxDimensionForQuality(
  quality: SubjectMatteQuality = "balanced",
): number {
  switch (quality) {
    case "fast":
      return 320;
    case "high":
      return 512;
    case "balanced":
    default:
      return 320;
  }
}

export function matteModelSignatureForEngine(
  engine: SubjectMatteEngine,
  quality: SubjectMatteQuality = "balanced",
): string {
  const signatures: Record<"mediapipe" | "modnet", Record<SubjectMatteQuality, string>> = {
    mediapipe: {
      fast: "f24508c02fe7701fe5208d04bf59ca44bc0dd47eaaf2b5020d3537a1ed9f9474",
      balanced: BODY_MATTE_MODEL_SIGNATURE,
      high: "2ae0af2d87f81ef52fcc286369075da6cfe1ad2b141bf87fd4612d7f48e526e1",
    },
    modnet: {
      fast: "9f642ed43178753b8fd63fd8d56c6aed55d4a4e3e5322ecf1734fdc4e7f252cb",
      balanced: MODNET_MATTE_MODEL_SIGNATURE,
      high: "9582574596078c7277a399c74d4baf3446d0adce82063c51c5e248dd2d77f38d",
    },
  };
  return signatures[engine === "modnet" ? "modnet" : "mediapipe"][quality];
}

export function matteModelIdentityForEngine(
  engine: SubjectMatteEngine,
  quality: SubjectMatteQuality = "balanced",
): SubjectMatteModelIdentity {
  const model = engine === "modnet" ? "modnet" : "mediapipe";
  return {
    schemaVersion: SUBJECT_MATTE_IDENTITY_SCHEMA_VERSION,
    modelId: model === "modnet" ? "modnet-photographic" : "mediapipe-selfie-segmentation",
    checkpointSha256: MODEL_CHECKPOINTS[model],
    runtime: "onnxruntime-cpu",
    preprocessing: MODEL_PREPROCESSING[model],
    postProcessVersion: "native-r8-v2-temporal-v3",
    qualityProfile: quality,
  };
}

export type PersistedMatteArtifact = PersistedSubjectMatteArtifact & {
  version: typeof BODY_MATTE_ARTIFACT_VERSION;
};

export interface SubjectMatteConsumerSpan {
  startTime: number;
  duration: number;
}

export interface SubjectMatteSourceRange {
  startUs: number;
  endUs: number;
}

/**
 * Convert timeline consumer spans into source-local coverage for one media
 * clip. The returned range is intentionally conservative: it includes a
 * small margin so a text move does not immediately expose an uncovered edge.
 */
export function subjectMatteNeededRange(
  sourceClip: Pick<Clip, "startTime" | "duration" | "trimIn" | "trimOut">,
  consumers: SubjectMatteConsumerSpan[],
  marginSeconds = 0.5,
): SubjectMatteSourceRange {
  const sourceStart = Math.max(0, Number(sourceClip.trimIn ?? 0));
  const sourceEnd = Math.max(
    sourceStart + 0.000001,
    Math.min(
      Number.isFinite(Number(sourceClip.trimOut)) ? Number(sourceClip.trimOut) : Number.POSITIVE_INFINITY,
      sourceStart + Math.max(0.000001, Number(sourceClip.duration ?? 0)),
    ),
  );
  const safeMargin = Math.max(0, Number.isFinite(marginSeconds) ? marginSeconds : 0);
  const validConsumers = consumers.filter(
    (consumer) => Number.isFinite(consumer.startTime) && Number.isFinite(consumer.duration) && consumer.duration > 0,
  );
  if (validConsumers.length === 0) {
    return { startUs: Math.round(sourceStart * 1_000_000), endUs: Math.round(sourceEnd * 1_000_000) };
  }
  const neededStart = Math.min(...validConsumers.map((consumer) =>
    sourceStart + consumer.startTime - sourceClip.startTime,
  ));
  const neededEnd = Math.max(...validConsumers.map((consumer) =>
    sourceStart + consumer.startTime + consumer.duration - sourceClip.startTime,
  ));
  return {
    startUs: Math.round(Math.max(sourceStart, neededStart - safeMargin) * 1_000_000),
    endUs: Math.round(Math.min(sourceEnd, neededEnd + safeMargin) * 1_000_000),
  };
}

export function isSubjectMatteTimeCovered(
  artifact: Pick<PersistedSubjectMatteArtifact, "startUs" | "endUs">,
  sourceTimeSeconds: number,
): boolean {
  const timestampUs = Math.round(Math.max(0, sourceTimeSeconds) * 1_000_000);
  return timestampUs >= artifact.startUs && timestampUs <= artifact.endUs;
}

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
  rangeOverride?: SubjectMatteSourceRange,
): PersistedMatteArtifact {
  const dimensions = matteDimensions(asset, matteMaxDimensionForQuality(quality));
  const defaultStartUs = Math.max(0, Math.round((clip.trimIn || 0) * 1_000_000));
  const defaultEndUs = Math.max(
    defaultStartUs + 1,
    Math.round(((clip.trimIn || 0) + Math.max(0, clip.duration)) * 1_000_000),
  );
  const startUs = Math.max(0, Math.round(rangeOverride?.startUs ?? defaultStartUs));
  const endUs = Math.max(startUs + 1, Math.round(rangeOverride?.endUs ?? defaultEndUs));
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
    modelIdentity: modelIdentityForSignature(modelSignature, quality),
    startUs,
    endUs,
    fpsNum: 30,
    fpsDen: 1,
    ...dimensions,
    status: "missing",
  };
}

function modelIdentityForSignature(
  signature: string,
  quality: SubjectMatteQuality,
): SubjectMatteModelIdentity | undefined {
  const engine = [
    "mediapipe",
    "modnet",
  ].find((candidate) => matteModelSignatureForEngine(candidate as SubjectMatteEngine, quality) === signature);
  return engine
    ? matteModelIdentityForEngine(engine as SubjectMatteEngine, quality)
    : undefined;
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
  const persisted = artifact as PersistedMatteArtifact;
  if (!persisted.modelIdentity || !/^[a-f0-9]{64}$/.test(persisted.modelSignature)) {
    return { ...persisted, status: "legacy" };
  }
  return persisted;
}

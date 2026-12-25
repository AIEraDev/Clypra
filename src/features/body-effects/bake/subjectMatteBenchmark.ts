import type {
  RunnableSubjectMatteModel,
  SubjectMatteAccuracyRecommendation,
  SubjectMatteModelId,
  SubjectMatteBenchmarkResult,
} from "./subjectMatteModels";

export const SUBJECT_MATTE_BENCHMARK_SCHEMA_VERSION = 1;
const SUBJECT_MATTE_BENCHMARK_STORAGE_KEY = "clypra.subjectMatteBenchmarks.v1";
const SUBJECT_MATTE_ACCURACY_STORAGE_KEY = "clypra.subjectMatteAccuracy.v1";

export interface SubjectMatteBenchmarkRecord extends SubjectMatteBenchmarkResult {
  schemaVersion: typeof SUBJECT_MATTE_BENCHMARK_SCHEMA_VERSION;
  sourceFingerprint: string;
  modelFingerprint: string;
  measuredAt: number;
  sampleCount: number;
}

export interface SubjectMatteBenchmarkStore {
  records: SubjectMatteBenchmarkRecord[];
}

interface SubjectMatteAccuracyStore {
  recommendation: SubjectMatteAccuracyRecommendation | null;
}

export type SubjectMatteBenchmarkModelFingerprints = Partial<
  Record<SubjectMatteModelId, string>
>;

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isModelId(value: unknown): value is SubjectMatteModelId {
  return value === "mediapipe" || value === "modnet" || value === "rvm" || value === "sam2";
}

function normalizeRecord(value: unknown): SubjectMatteBenchmarkRecord | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    record.schemaVersion !== SUBJECT_MATTE_BENCHMARK_SCHEMA_VERSION ||
    !isModelId(record.model) ||
    typeof record.sourceFingerprint !== "string" ||
    typeof record.modelFingerprint !== "string" ||
    !finite(record.measuredAt) ||
    !finite(record.sampleCount) ||
    record.sampleCount < 1 ||
    !finite(record.temporalStabilityScore) ||
    !finite(record.edgeQualityScore) ||
    !finite(record.latencyP95Ms)
  ) {
    return null;
  }
  return {
    schemaVersion: SUBJECT_MATTE_BENCHMARK_SCHEMA_VERSION,
    model: record.model,
    sourceFingerprint: record.sourceFingerprint,
    modelFingerprint: record.modelFingerprint,
    measuredAt: record.measuredAt,
    sampleCount: Math.round(record.sampleCount),
    temporalStabilityScore: clamp(record.temporalStabilityScore, 0, 1),
    edgeQualityScore: clamp(record.edgeQualityScore, 0, 1),
    latencyP95Ms: Math.max(0, record.latencyP95Ms),
  };
}

export function createSubjectMatteBenchmarkRecord(
  input: Omit<SubjectMatteBenchmarkRecord, "schemaVersion">,
): SubjectMatteBenchmarkRecord {
  return {
    schemaVersion: SUBJECT_MATTE_BENCHMARK_SCHEMA_VERSION,
    model: input.model,
    sourceFingerprint: input.sourceFingerprint,
    modelFingerprint: input.modelFingerprint,
    measuredAt: input.measuredAt,
    sampleCount: Math.max(1, Math.round(input.sampleCount)),
    temporalStabilityScore: clamp(input.temporalStabilityScore, 0, 1),
    edgeQualityScore: clamp(input.edgeQualityScore, 0, 1),
    latencyP95Ms: Math.max(0, input.latencyP95Ms),
  };
}

export function loadSubjectMatteBenchmarkStore(
  storage: Pick<Storage, "getItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): SubjectMatteBenchmarkStore {
  if (!storage) return { records: [] };
  try {
    const raw = storage.getItem(SUBJECT_MATTE_BENCHMARK_STORAGE_KEY);
    if (!raw) return { records: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { records: [] };
    const records = (parsed as { records?: unknown }).records;
    if (!Array.isArray(records)) return { records: [] };
    return {
      records: records
        .map(normalizeRecord)
        .filter((record): record is SubjectMatteBenchmarkRecord => record !== null),
    };
  } catch {
    return { records: [] };
  }
}

export function saveSubjectMatteBenchmarkRecord(
  record: SubjectMatteBenchmarkRecord,
  storage: Pick<Storage, "getItem" | "setItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): void {
  if (!storage) return;
  const existing = loadSubjectMatteBenchmarkStore(storage).records;
  const next = existing.filter(
    (candidate) =>
      candidate.sourceFingerprint !== record.sourceFingerprint ||
      candidate.model !== record.model ||
      candidate.modelFingerprint !== record.modelFingerprint,
  );
  next.push(record);
  storage.setItem(
    SUBJECT_MATTE_BENCHMARK_STORAGE_KEY,
    JSON.stringify({ records: next }),
  );
}

export function findSubjectMatteBenchmarkResults(
  sourceFingerprint: string,
  storage?: Pick<Storage, "getItem">,
  modelFingerprints?: SubjectMatteBenchmarkModelFingerprints,
): SubjectMatteBenchmarkResult[] {
  return loadSubjectMatteBenchmarkStore(storage).records
    .filter(
      (record) =>
        record.sourceFingerprint === sourceFingerprint &&
        (!modelFingerprints ||
          modelFingerprints[record.model] === record.modelFingerprint),
    )
    .map(({ model, temporalStabilityScore, edgeQualityScore, latencyP95Ms }) => ({
      model,
      temporalStabilityScore,
      edgeQualityScore,
      latencyP95Ms,
    }));
}

function normalizeAccuracyRecommendation(value: unknown): SubjectMatteAccuracyRecommendation | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const model = record.model;
  if (
    (model !== "mediapipe" && model !== "modnet") ||
    (record.referenceTier !== "keyed" && record.referenceTier !== "hand-made") ||
    (record.status !== "winner" && record.status !== "inconclusive") ||
    typeof record.modelFingerprint !== "string" ||
    typeof record.manifestId !== "string" ||
    typeof record.appCommit !== "string" ||
    !finite(record.measuredAt) ||
    (record.confidenceLowerBound !== null && !finite(record.confidenceLowerBound))
  ) {
    return null;
  }
  return {
    status: record.status,
    referenceTier: record.referenceTier as "keyed" | "hand-made",
    model: model as RunnableSubjectMatteModel,
    modelFingerprint: record.modelFingerprint,
    manifestId: record.manifestId,
    appCommit: record.appCommit,
    confidenceLowerBound: record.confidenceLowerBound as number | null,
    measuredAt: record.measuredAt,
  };
}

export function loadSubjectMatteAccuracyRecommendation(
  storage: Pick<Storage, "getItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): SubjectMatteAccuracyRecommendation | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SUBJECT_MATTE_ACCURACY_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return normalizeAccuracyRecommendation(
      parsed && typeof parsed === "object"
        ? (parsed as SubjectMatteAccuracyStore).recommendation
        : null,
    );
  } catch {
    return null;
  }
}

export function saveSubjectMatteAccuracyRecommendation(
  recommendation: SubjectMatteAccuracyRecommendation,
  storage: Pick<Storage, "setItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): void {
  if (!storage || recommendation.status !== "winner" || !recommendation.model) return;
  storage.setItem(
    SUBJECT_MATTE_ACCURACY_STORAGE_KEY,
    JSON.stringify({ recommendation }),
  );
}

export function clearSubjectMatteAccuracyRecommendation(
  storage: Pick<Storage, "setItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): void {
  storage?.setItem(
    SUBJECT_MATTE_ACCURACY_STORAGE_KEY,
    JSON.stringify({ recommendation: null }),
  );
}

export interface SubjectMatteAccuracyAnalysisImport {
  manifestId: string;
  appCommit: string;
  analyzedAt: number;
  modelFingerprints: Record<string, string>;
  humanPreferenceDisagreement?: boolean;
  recommendation: {
    status: "winner" | "inconclusive";
    referenceTier?: "provisional" | "human-preference" | "keyed" | "hand-made";
    model?: string;
    comparisons?: Array<{ candidate?: string; bootstrap?: { lower?: number | null } }>;
  };
}

export function importSubjectMatteAccuracyAnalysis(
  analysis: SubjectMatteAccuracyAnalysisImport,
  storage?: Pick<Storage, "setItem">,
): SubjectMatteAccuracyRecommendation | null {
  if (analysis.humanPreferenceDisagreement === true) {
    clearSubjectMatteAccuracyRecommendation(storage);
    return null;
  }
  const model = analysis.recommendation?.model;
  if (
    analysis.recommendation?.status !== "winner" ||
    (analysis.recommendation.referenceTier !== "keyed" && analysis.recommendation.referenceTier !== "hand-made") ||
    (model !== "mediapipe" && model !== "modnet") ||
    typeof analysis.modelFingerprints?.[model] !== "string"
  ) {
    return null;
  }
  const lowerBounds = (analysis.recommendation.comparisons ?? [])
    .filter((comparison) => comparison.candidate === model)
    .map((comparison) => comparison.bootstrap?.lower)
    .filter((value): value is number => finite(value));
  const recommendation: SubjectMatteAccuracyRecommendation = {
    status: "winner",
    referenceTier: analysis.recommendation.referenceTier,
    model,
    modelFingerprint: analysis.modelFingerprints[model],
    manifestId: analysis.manifestId,
    appCommit: analysis.appCommit,
    confidenceLowerBound: lowerBounds.length > 0 ? Math.min(...lowerBounds) : null,
    measuredAt: analysis.analyzedAt,
  };
  saveSubjectMatteAccuracyRecommendation(recommendation, storage);
  return recommendation;
}

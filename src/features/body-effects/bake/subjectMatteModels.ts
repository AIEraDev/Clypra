import type {
  SubjectMatteEngine,
  SubjectMatteQuality,
} from "@/store/settingsTypes";

/**
 * A model can be listed before it is runnable. Keeping this registry separate
 * from the renderer prevents settings from advertising an engine that the
 * native bake path cannot execute yet.
 */
export type SubjectMatteModelId = Exclude<SubjectMatteEngine, "auto">;
export type RunnableSubjectMatteModel = Extract<
  SubjectMatteModelId,
  "mediapipe" | "modnet"
>;

export type SubjectMatteModelCapability =
  | "fast-segmentation"
  | "portrait-alpha"
  | "temporal-matting"
  | "prompted-segmentation";

export interface SubjectMatteModelDescriptor {
  id: SubjectMatteModelId;
  capability: SubjectMatteModelCapability;
  license: "Apache-2.0" | "GPL-3.0" | "unknown";
  supportedNow: boolean;
  requiresPrompt: boolean;
}
export const SUBJECT_MATTE_MODELS: readonly SubjectMatteModelDescriptor[] = [
  {
    id: "mediapipe",
    capability: "fast-segmentation",
    license: "Apache-2.0",
    supportedNow: true,
    requiresPrompt: false,
  },
  {
    id: "modnet",
    capability: "portrait-alpha",
    license: "Apache-2.0",
    supportedNow: true,
    requiresPrompt: false,
  },
  {
    id: "rvm",
    capability: "temporal-matting",
    license: "GPL-3.0",
    supportedNow: false,
    requiresPrompt: false,
  },
  {
    id: "sam2",
    capability: "prompted-segmentation",
    license: "Apache-2.0",
    supportedNow: false,
    requiresPrompt: true,
  },
] as const;

export interface SubjectMatteBenchmarkResult {
  model: SubjectMatteModelId;
  /** 0..1, where 1 is the most stable boundary across adjacent frames. */
  temporalStabilityScore: number;
  /** 0..1, where 1 is the strongest measured edge quality. */
  edgeQualityScore: number;
  /** P95 per-frame inference time in milliseconds. */
  latencyP95Ms: number;
}

export interface SubjectMatteAccuracyRecommendation {
  status: "winner" | "inconclusive";
  referenceTier: "keyed" | "hand-made";
  model?: RunnableSubjectMatteModel;
  modelFingerprint: string;
  manifestId: string;
  appCommit: string;
  confidenceLowerBound: number | null;
  measuredAt: number;
}

export interface SubjectMatteModelAvailability {
  mediapipe: boolean;
  modnet: boolean;
  rvm?: boolean;
  sam2?: boolean;
}

export type SubjectMatteSelectionMode = "interactive" | "export";

/** Flagged Auto guard: do not make a background bake longer than 5x real time. */
export const SUBJECT_MATTE_AUTO_MAX_REALTIME_FACTOR = 5;

export function estimateSubjectMatteBakeSeconds(
  durationSeconds: number,
  benchmark: Pick<SubjectMatteBenchmarkResult, "latencyP95Ms"> | undefined,
  assumedFps = 30,
): number | null {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  if (!benchmark || !Number.isFinite(benchmark.latencyP95Ms) || benchmark.latencyP95Ms <= 0) return null;
  if (!Number.isFinite(assumedFps) || assumedFps <= 0) return null;
  return durationSeconds * assumedFps * benchmark.latencyP95Ms / 1000;
}

export function selectFlaggedAutoSubjectMatteEngine(options: {
  modnetAvailable: boolean;
  neededDurationSeconds: number;
  modnetBenchmark?: Pick<SubjectMatteBenchmarkResult, "latencyP95Ms">;
  assumedFps?: number;
}): RunnableSubjectMatteModel {
  if (!options.modnetAvailable) return "mediapipe";
  const estimate = estimateSubjectMatteBakeSeconds(
    options.neededDurationSeconds,
    options.modnetBenchmark,
    options.assumedFps,
  );
  if (
    estimate !== null &&
    estimate > options.neededDurationSeconds * SUBJECT_MATTE_AUTO_MAX_REALTIME_FACTOR
  ) {
    return "mediapipe";
  }
  return "modnet";
}

const SUPPORTED_MODEL_ORDER: readonly RunnableSubjectMatteModel[] = [
  "modnet",
  "mediapipe",
];

function finiteClamped(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function descriptorFor(id: SubjectMatteModelId): SubjectMatteModelDescriptor {
  return SUBJECT_MATTE_MODELS.find((model) => model.id === id) ?? {
    id,
    capability: "fast-segmentation",
    license: "unknown",
    supportedNow: false,
    requiresPrompt: false,
  };
}

function isRunnable(
  id: SubjectMatteModelId,
  availability: SubjectMatteModelAvailability,
): id is RunnableSubjectMatteModel {
  const descriptor = descriptorFor(id);
  return (
    descriptor.supportedNow &&
    (id === "mediapipe" || id === "modnet") &&
    availability[id] === true
  );
}

function scoreBenchmark(
  benchmark: SubjectMatteBenchmarkResult,
  quality: SubjectMatteQuality,
  mode: SubjectMatteSelectionMode,
): number {
  const temporal = finiteClamped(benchmark.temporalStabilityScore, 0, 1);
  const edge = finiteClamped(benchmark.edgeQualityScore, 0, 1);
  const latency = Math.max(0, benchmark.latencyP95Ms);
  const speed = latency === 0 ? 1 : Math.min(1, 100 / latency);

  if (mode === "interactive" || quality === "fast") {
    return speed * 0.55 + temporal * 0.3 + edge * 0.15;
  }
  if (quality === "high" || mode === "export") {
    return edge * 0.5 + temporal * 0.4 + speed * 0.1;
  }
  return edge * 0.4 + temporal * 0.4 + speed * 0.2;
}

/**
 * Select only a model that is both implemented and verified locally.
 * Benchmark results influence Auto, but never make an unsupported engine
 * runnable. The stable order is the no-benchmark fallback.
 */
export function selectSubjectMatteEngine(
  preference: SubjectMatteEngine,
  availability: SubjectMatteModelAvailability,
  options: {
    quality?: SubjectMatteQuality;
    mode?: SubjectMatteSelectionMode;
    benchmarks?: readonly SubjectMatteBenchmarkResult[];
    accuracyRecommendation?: SubjectMatteAccuracyRecommendation;
  } = {},
): "mediapipe" | "modnet" {
  const quality = options.quality ?? "balanced";
  const mode = options.mode ?? "export";
  const benchmarks = options.benchmarks ?? [];

  if (preference !== "auto" && isRunnable(preference, availability)) {
    return preference;
  }

  if (
    preference === "auto" &&
    options.accuracyRecommendation?.status === "winner" &&
    (options.accuracyRecommendation.referenceTier === "keyed" ||
      options.accuracyRecommendation.referenceTier === "hand-made") &&
    options.accuracyRecommendation.model &&
    isRunnable(options.accuracyRecommendation.model, availability)
  ) {
    return options.accuracyRecommendation.model;
  }

  const candidates = SUPPORTED_MODEL_ORDER.filter((id) =>
    isRunnable(id, availability),
  );
  if (candidates.length === 0) {
    // MediaPipe is the only non-download fallback in the current bake path.
    return "mediapipe";
  }

  const benchmarkByModel = new Map(
    benchmarks.map((benchmark) => [benchmark.model, benchmark]),
  );
  const scored = candidates.map((id, order) => {
    const benchmark = benchmarkByModel.get(id);
    return {
      id,
      order,
      score: benchmark
        ? scoreBenchmark(benchmark, quality, mode)
        : Number.NEGATIVE_INFINITY,
    };
  });

  const hasBenchmark = scored.some((candidate) => Number.isFinite(candidate.score));
  if (!hasBenchmark) return candidates[0] ?? "mediapipe";

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored[0]?.id ?? candidates[0] ?? "mediapipe";
}

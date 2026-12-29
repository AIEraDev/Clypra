import type { BodySegmentationRuntime, BodySegmentationRuntimeConfig } from "./types";
import { validateReleaseModelArtifact } from "../bake/releaseModelGate";
import { getApiHeaders, getApiBaseUrl } from "@/lib/api";

const API_BASE = getApiBaseUrl();

const DEFAULT_CONFIG: BodySegmentationRuntimeConfig = {
  runtime: "mediapipe",
  modelUrl: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite",
  runtimeScriptUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.mjs",
  wasmBaseUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm",
  minConfidence: 0.5,
  requestTimeoutMs: 8000,
  cacheMaxEntries: 128,
};

let configPromise: Promise<BodySegmentationRuntimeConfig> | null = null;

function isReleaseBuild(): boolean {
  return Boolean(import.meta.env?.PROD);
}

function getEnvValue(key: string): string | undefined {
  return (import.meta.env[key] as string | undefined) || undefined;
}

function normalizeRuntime(value: unknown): BodySegmentationRuntime | null {
  return value === "heuristic" || value === "onnx" || value === "mediapipe" ? value : null;
}

function envOverrides(): Partial<BodySegmentationRuntimeConfig> {
  const runtime = normalizeRuntime(getEnvValue("VITE_CLYPRA_BODY_SEGMENTATION_RUNTIME"));

  return {
    ...(runtime ? { runtime } : {}),
    ...(getEnvValue("VITE_CLYPRA_BODY_SEGMENTATION_MODEL_URL") ? { modelUrl: getEnvValue("VITE_CLYPRA_BODY_SEGMENTATION_MODEL_URL") } : {}),
    ...(getEnvValue("VITE_CLYPRA_BODY_SEGMENTATION_RUNTIME_SCRIPT_URL") ? { runtimeScriptUrl: getEnvValue("VITE_CLYPRA_BODY_SEGMENTATION_RUNTIME_SCRIPT_URL") } : {}),
    ...(getEnvValue("VITE_CLYPRA_BODY_SEGMENTATION_WASM_BASE_URL") ? { wasmBaseUrl: getEnvValue("VITE_CLYPRA_BODY_SEGMENTATION_WASM_BASE_URL") } : {}),
  };
}

export function applyReleaseGateToSegmentationConfig(
  config: BodySegmentationRuntimeConfig,
  isRelease: boolean = isReleaseBuild(),
): BodySegmentationRuntimeConfig {
  if (!isRelease) {
    return config;
  }

  const hasAnyUrl = Boolean(config.modelUrl || config.runtimeScriptUrl || config.wasmBaseUrl);
  if (config.runtime === "heuristic" && !hasAnyUrl) {
    return {
      ...config,
      modelUrl: undefined,
      runtimeScriptUrl: undefined,
      wasmBaseUrl: undefined,
      releaseGateBlocked: false,
      releaseGateViolations: undefined,
      gateReason: undefined,
    };
  }

  const modelId = config.runtime === "onnx" ? "modnet" : "mediapipe";
  const gate = validateReleaseModelArtifact({
    modelId,
    modelUrl: config.modelUrl,
    runtimeScriptUrl: config.runtimeScriptUrl,
    wasmBaseUrl: config.wasmBaseUrl,
  });

  if (!gate.allowed) {
    return {
      runtime: "heuristic",
      minConfidence: config.minConfidence ?? DEFAULT_CONFIG.minConfidence,
      requestTimeoutMs: config.requestTimeoutMs ?? DEFAULT_CONFIG.requestTimeoutMs,
      cacheMaxEntries: config.cacheMaxEntries ?? DEFAULT_CONFIG.cacheMaxEntries,
      modelUrl: undefined,
      runtimeScriptUrl: undefined,
      wasmBaseUrl: undefined,
      releaseGateBlocked: true,
      releaseGateViolations: gate.violations.map((v) => v.code),
      gateReason: "remote-url-blocked",
    };
  }

  return {
    ...config,
    releaseGateBlocked: false,
    releaseGateViolations: undefined,
    gateReason: undefined,
  };
}

async function fetchRemoteConfig(): Promise<BodySegmentationRuntimeConfig> {
  const response = await fetch(`${API_BASE}/body-effects/segmentation-config`, {
    cache: "reload",
    headers: getApiHeaders(),
  });

  if (!response.ok) {
    throw new Error(`Failed to load body segmentation config: ${response.statusText}`);
  }

  const config = (await response.json()) as Partial<BodySegmentationRuntimeConfig>;
  const runtime = normalizeRuntime(config.runtime) || "mediapipe";

  return {
    runtime,
    modelUrl: config.modelUrl || DEFAULT_CONFIG.modelUrl,
    runtimeScriptUrl: config.runtimeScriptUrl || DEFAULT_CONFIG.runtimeScriptUrl,
    wasmBaseUrl: config.wasmBaseUrl || DEFAULT_CONFIG.wasmBaseUrl,
    minConfidence: config.minConfidence ?? DEFAULT_CONFIG.minConfidence,
    requestTimeoutMs: config.requestTimeoutMs ?? DEFAULT_CONFIG.requestTimeoutMs,
    cacheMaxEntries: config.cacheMaxEntries ?? DEFAULT_CONFIG.cacheMaxEntries,
  };
}

export async function getBodySegmentationConfig(
  options: { isRelease?: boolean } = {},
): Promise<BodySegmentationRuntimeConfig> {
  const isRelease = options.isRelease ?? isReleaseBuild();
  const overrides = envOverrides();

  if (options.isRelease !== undefined) {
    const candidate = { ...DEFAULT_CONFIG, ...overrides };
    return applyReleaseGateToSegmentationConfig(candidate, isRelease);
  }

  if (!configPromise) {
    if (isRelease) {
      // In release builds, never fetch remote model/runtime configs; only allow
      // explicitly bundled local overrides that pass releaseModelGate.
      const candidate: BodySegmentationRuntimeConfig = {
        runtime: overrides.runtime ?? DEFAULT_CONFIG.runtime,
        modelUrl: overrides.modelUrl ?? DEFAULT_CONFIG.modelUrl,
        runtimeScriptUrl: overrides.runtimeScriptUrl ?? DEFAULT_CONFIG.runtimeScriptUrl,
        wasmBaseUrl: overrides.wasmBaseUrl ?? DEFAULT_CONFIG.wasmBaseUrl,
        minConfidence: DEFAULT_CONFIG.minConfidence,
        requestTimeoutMs: DEFAULT_CONFIG.requestTimeoutMs,
        cacheMaxEntries: DEFAULT_CONFIG.cacheMaxEntries,
      };
      configPromise = Promise.resolve(
        applyReleaseGateToSegmentationConfig(candidate, true),
      );
    } else {
      configPromise = fetchRemoteConfig()
        .catch((error) => {
          console.warn("[BodySegmentation] Remote segmentation config unavailable:", error);
          return {
            runtime: "heuristic" as const,
            minConfidence: DEFAULT_CONFIG.minConfidence,
            requestTimeoutMs: DEFAULT_CONFIG.requestTimeoutMs,
            cacheMaxEntries: DEFAULT_CONFIG.cacheMaxEntries,
            gateReason: "offline-unavailable" as const,
          };
        })
        .then((remoteConfig) =>
          applyReleaseGateToSegmentationConfig(
            {
              ...remoteConfig,
              ...overrides,
            },
            false,
          ),
        );
    }
  }

  return configPromise;
}

export function resetBodySegmentationConfigForTests(): void {
  configPromise = null;
}

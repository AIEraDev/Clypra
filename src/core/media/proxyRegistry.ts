/**
 * Runtime Edit-Proxy Registry
 *
 * Manages background generation and O(1) lookup of lightweight all-intra
 * (540p or 720p, -g 1 -bf 0) edit proxies driven by OS-aware `proxyPolicy`.
 *
 * Invariants:
 * - Export NEVER consults this registry (Invariant 8: export always reads original media).
 * - Never dispatches empty paths to Rust IPC (Invariant 4).
 * - Bounded concurrency = 1 so background encoding never starves live playback.
 */

import type { MediaAsset } from "../../types";
import { getOrCreateEditProxy, isTauriRuntime } from "../../lib/platform/tauri";
import { toNativePath } from "../../lib/platform/pathConversion";
import {
  getProxyPlatformProfile,
  proxyResolutionToHeight,
  shouldGenerateProxyForAsset,
  type ProxyPolicyMode,
  type ProxyResolution,
} from "./proxyPolicy";

export interface ProxyStatusSummary {
  total: number;
  ready: number;
  generating: number;
}

export interface ProxyRuntimeConfig {
  enabled: boolean;
  resolution: ProxyResolution;
  policy: ProxyPolicyMode;
}

type ProxyListener = () => void;

const readyProxies = new Map<string, string>();
const generatingKeys = new Set<string>();
const failedKeys = new Set<string>();
const pendingQueue: Array<{ path: string; maxHeight: number; cacheKey: string }> = [];
const listeners = new Set<ProxyListener>();

let activeWorkerGeneration: number | null = null;
let registryGeneration = 0;
let proxyEditingActive = false;
let activeResolution: ProxyResolution = getProxyPlatformProfile().defaultResolution;
let activePolicy: ProxyPolicyMode = "auto";

function normalizePathKey(sourcePath: string): string {
  return toNativePath(sourcePath).trim();
}

function makeVariantKey(normalizedPath: string, height: number): string {
  return `${normalizedPath}@${height}p`;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Listeners must never break registry notifications
    }
  }
}

export function setProxyConfig(config: Partial<ProxyRuntimeConfig>): void {
  let changed = false;
  if (config.enabled !== undefined && config.enabled !== proxyEditingActive) {
    proxyEditingActive = config.enabled;
    changed = true;
  }
  if (config.resolution !== undefined && config.resolution !== activeResolution) {
    activeResolution = config.resolution;
    changed = true;
  }
  if (config.policy !== undefined && config.policy !== activePolicy) {
    activePolicy = config.policy;
    changed = true;
  }
  if (changed) {
    notifyListeners();
  }
}

export function setProxyEditingActive(enabled: boolean): void {
  setProxyConfig({ enabled });
}

export function isProxyEditingActive(): boolean {
  return proxyEditingActive;
}

export function getActiveProxyResolution(): ProxyResolution {
  return activeResolution;
}

export function getActiveProxyPolicy(): ProxyPolicyMode {
  return activePolicy;
}

export function shouldAutoGenerateProxy(asset: MediaAsset): boolean {
  return shouldGenerateProxyForAsset(asset, activePolicy);
}

async function pumpQueue(): Promise<void> {
  const capturedGen = registryGeneration;
  if (activeWorkerGeneration === capturedGen) return;
  activeWorkerGeneration = capturedGen;

  try {
    while (pendingQueue.length > 0 && capturedGen === registryGeneration) {
      const next = pendingQueue.shift();
      if (!next) break;
      const { path, maxHeight, cacheKey } = next;

      if (readyProxies.has(cacheKey) || failedKeys.has(cacheKey)) {
        generatingKeys.delete(cacheKey);
        continue;
      }

      try {
        const proxyPath = await getOrCreateEditProxy(path, maxHeight);
        if (capturedGen !== registryGeneration) {
          break;
        }
        if (proxyPath && proxyPath.trim().length > 0) {
          readyProxies.set(cacheKey, proxyPath);
        }
      } catch {
        if (capturedGen !== registryGeneration) {
          break;
        }
        failedKeys.add(cacheKey);
      } finally {
        if (capturedGen === registryGeneration) {
          generatingKeys.delete(cacheKey);
          notifyListeners();
        }
      }
    }
  } finally {
    if (activeWorkerGeneration === capturedGen) {
      activeWorkerGeneration = null;
    }
    if (pendingQueue.length > 0 && activeWorkerGeneration !== registryGeneration) {
      void pumpQueue();
    }
  }
}

/**
 * Resolve the video path to use for preview decoding.
 * Returns the cached all-intra proxy path for the active resolution when
 * `proxyEnabled` is true and a ready proxy exists; otherwise returns `sourcePath`.
 */
export function resolvePreviewVideoPath(
  sourcePath: string,
  proxyEnabled: boolean = proxyEditingActive,
  resolution: ProxyResolution = activeResolution,
): string {
  if (!proxyEnabled || !sourcePath) {
    return sourcePath;
  }
  const normalized = normalizePathKey(sourcePath);
  const height = proxyResolutionToHeight(resolution);
  return readyProxies.get(makeVariantKey(normalized, height)) ?? sourcePath;
}

/**
 * Enqueue background all-intra proxy generation for eligible hydrated video assets.
 * Safe to call repeatedly; already-ready, in-flight, or ineligible paths are skipped.
 */
export function ensureEditProxiesForAssets(
  assets: readonly MediaAsset[],
  resolution: ProxyResolution = activeResolution,
  policy: ProxyPolicyMode = activePolicy,
): void {
  if (!isTauriRuntime()) return;

  const maxHeight = proxyResolutionToHeight(resolution);
  let enqueued = false;
  for (const asset of assets) {
    if (!shouldGenerateProxyForAsset(asset, policy)) continue;

    const normalized = normalizePathKey(asset.path);
    const cacheKey = makeVariantKey(normalized, maxHeight);
    if (
      readyProxies.has(cacheKey) ||
      generatingKeys.has(cacheKey) ||
      failedKeys.has(cacheKey)
    ) {
      continue;
    }

    generatingKeys.add(cacheKey);
    pendingQueue.push({ path: normalized, maxHeight, cacheKey });
    enqueued = true;
  }

  if (enqueued) {
    notifyListeners();
    void pumpQueue();
  }
}

/**
 * Manually register a ready proxy path (useful for deterministic unit tests).
 */
export function registerReadyProxyForTest(
  sourcePath: string,
  proxyPath: string,
  resolution: ProxyResolution = activeResolution,
): void {
  const height = proxyResolutionToHeight(resolution);
  readyProxies.set(makeVariantKey(normalizePathKey(sourcePath), height), proxyPath);
  notifyListeners();
}

export function getProxyStatusSummary(
  assets: readonly MediaAsset[],
  resolution: ProxyResolution = activeResolution,
  policy: ProxyPolicyMode = activePolicy,
): ProxyStatusSummary {
  let total = 0;
  let ready = 0;
  let generating = 0;
  const seen = new Set<string>();
  const height = proxyResolutionToHeight(resolution);

  for (const asset of assets) {
    if (!shouldGenerateProxyForAsset(asset, policy)) continue;
    const normalized = normalizePathKey(asset.path);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    total += 1;
    const cacheKey = makeVariantKey(normalized, height);
    if (readyProxies.has(cacheKey)) {
      ready += 1;
    } else if (generatingKeys.has(cacheKey)) {
      generating += 1;
    }
  }

  return { total, ready, generating };
}

export function subscribeProxyRegistry(listener: ProxyListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Clear in-memory proxy registry state (called on project session close).
 * On-disk cached proxies remain in UnifiedDiskCacheManager for fast reload.
 */
export function clearProxyRegistry(): void {
  registryGeneration += 1;
  pendingQueue.length = 0;
  readyProxies.clear();
  generatingKeys.clear();
  failedKeys.clear();
  notifyListeners();
}

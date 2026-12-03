import { getApiBaseUrl } from "./apiUtils";

function isLocalApiBase(): boolean {
  try {
    const hostname = new URL(getApiBaseUrl()).hostname;
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

/** Resolve catalog media against the configured API during local development. */
export function resolveCatalogMediaUrl(value: unknown): unknown {
  if (!isLocalApiBase() || typeof value !== "string" || !value) return value;

  try {
    const apiBase = new URL(getApiBaseUrl());
    const parsed = new URL(value, apiBase);
    if (parsed.pathname.startsWith("/media/")) {
      return `${apiBase.origin}${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // Preserve malformed or non-media values for the normal error path.
  }

  return value;
}

export function resolveCatalogMedia<T extends Record<string, unknown>>(item: T): T {
  const next = { ...item } as T;
  for (const key of ["thumbnail", "thumbnailUrl", "audioUrl", "coverArtUrl", "previewUrl", "previewVideoUrl"]) {
    if (key in next) {
      (next as Record<string, unknown>)[key] = resolveCatalogMediaUrl(next[key]);
    }
  }
  return next;
}

/**
 * Shared API Utilities
 * Common functions used across all API clients
 */

const DEFAULT_API_BASE_URL = "https://clypra-worker-api.abdulkabirmusa.com/api/v1";
const API_BASE_URL = (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_BASE_URL) || DEFAULT_API_BASE_URL;
const API_KEY = (typeof import.meta !== "undefined" && import.meta.env?.VITE_CLYPRA_API_KEY) || "";

/**
 * Create headers with API key for authenticated requests
 * Used by all API clients (text-effects, video-effects, audio, stickers, filters, transitions, etc.)
 */
export function getApiHeaders(): HeadersInit {
  const headers: HeadersInit = {
    "Content-Type": "application/json",
    "X-Clypra-Client": "clypra-desktop-v1",
  };

  if (API_KEY) {
    headers["X-API-Key"] = API_KEY;
  }

  return headers;
}

/**
 * Get the base API URL
 */
export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

/**
 * Get the API key
 */
export function getApiKey(): string {
  return API_KEY;
}

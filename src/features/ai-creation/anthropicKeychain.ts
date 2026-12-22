/**
 * anthropicKeychain.ts
 *
 * Release 6: Local-only Anthropic API key management.
 * - Stored in the OS keychain via Tauri when running on desktop.
 * - Never synced to clypra-api, project files, or cloud storage.
 */

import { isTauriRuntime } from "@/lib/platform/tauri";

const MEMORY_KEY_FALLBACK: { key: string | null } = { key: null };

export const ANTHROPIC_KEY_HELP =
  "Requests go directly to Anthropic on your own API key and are billed to your Anthropic account. A Claude.ai subscription does not include API usage.";

export const ANTHROPIC_PRIVACY_NOTICE =
  "Claude runs in Anthropic's cloud. Prompts and any attached frames are sent to Anthropic using your own API key. Rendering and your local project files stay on your device.";

export function isValidAnthropicKeyFormat(key: string): boolean {
  const trimmed = key.trim();
  return trimmed.startsWith("sk-ant-") && trimmed.length >= 24;
}

export async function saveAnthropicApiKey(apiKey: string): Promise<void> {
  const trimmed = apiKey.trim();
  if (!isValidAnthropicKeyFormat(trimmed)) {
    throw new Error(
      "Invalid Anthropic API key format. Keys start with 'sk-ant-'.",
    );
  }

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("set_anthropic_api_key", { apiKey: trimmed });
      MEMORY_KEY_FALLBACK.key = trimmed;
      return;
    } catch {
      // Fallback to in-memory session storage if keychain command isn't registered yet
    }
  }

  MEMORY_KEY_FALLBACK.key = trimmed;
}

export async function getAnthropicApiKey(): Promise<string | null> {
  if (MEMORY_KEY_FALLBACK.key) {
    return MEMORY_KEY_FALLBACK.key;
  }

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const stored = await invoke<string | null>("get_anthropic_api_key");
      if (typeof stored === "string" && stored.trim().length > 0) {
        MEMORY_KEY_FALLBACK.key = stored.trim();
        return MEMORY_KEY_FALLBACK.key;
      }
    } catch {
      // Keychain unavailable or unset
    }
  }

  return null;
}

export async function clearAnthropicApiKey(): Promise<void> {
  MEMORY_KEY_FALLBACK.key = null;
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("delete_anthropic_api_key");
    } catch {
      // Ignore if not registered
    }
  }
}

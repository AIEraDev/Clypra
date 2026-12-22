/**
 * anthropicClient.ts
 *
 * Release 6: Direct-to-Anthropic Messages API client using the user's own API key.
 * - Produces clear errors for missing key, invalid key, offline, and failed requests.
 * - Extracts strict JSON data only and rejects executable code from model output.
 */

import { getAnthropicApiKey, isValidAnthropicKeyFormat } from "./anthropicKeychain";

export type AnthropicErrorCode =
  | "MISSING_KEY"
  | "INVALID_KEY"
  | "OFFLINE"
  | "RATE_LIMITED"
  | "REQUEST_FAILED"
  | "INVALID_JSON"
  | "CODE_REJECTED";

export class AnthropicClientError extends Error {
  readonly code: AnthropicErrorCode;
  constructor(code: AnthropicErrorCode, message: string) {
    super(message);
    this.name = "AnthropicClientError";
    this.code = code;
  }
}

export interface GenerateJsonRequest {
  systemPrompt: string;
  userPrompt: string;
  /** Optional base64-encoded PNG/JPEG frame attached for visual matching. */
  attachedFrameBase64?: string;
  attachedFrameMediaType?: "image/png" | "image/jpeg" | "image/webp";
  model?: string;
  maxTokens?: number;
  /** Optional explicit key override (for testing); defaults to keychain lookup. */
  apiKey?: string;
  /** Optional fetch implementation override (for testing). */
  fetchImpl?: typeof fetch;
}

const CODE_REJECTION_PATTERNS: readonly RegExp[] = [
  /<script\b/i,
  /\bfunction\s+[a-zA-Z_$]/,
  /=>\s*\{/,
  /\beval\s*\(/,
  /\bnew\s+Function\s*\(/,
  /\bimport\s+.*\bfrom\b/,
  /\brequire\s*\(/,
];

/**
 * Extract a JSON object from Claude's text response and reject any executable code.
 */
export function extractStrictJsonFromModelText(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  // Strip optional ```json ... ``` fence
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  for (const pattern of CODE_REJECTION_PATTERNS) {
    if (pattern.test(candidate)) {
      throw new AnthropicClientError(
        "CODE_REJECTED",
        "Model output contained executable code, which Clypra refuses to accept. Only validated data is allowed.",
      );
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw new AnthropicClientError(
      "INVALID_JSON",
      "Claude did not return valid JSON data. Please try refining your prompt.",
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AnthropicClientError(
      "INVALID_JSON",
      "Expected a JSON object from Claude.",
    );
  }

  return parsed as Record<string, unknown>;
}

/**
 * Call Anthropic's Messages API directly on the user's own API key.
 */
export async function requestClaudeJson(
  req: GenerateJsonRequest,
): Promise<Record<string, unknown>> {
  const key = req.apiKey ?? (await getAnthropicApiKey());
  if (!key) {
    throw new AnthropicClientError(
      "MISSING_KEY",
      "No Anthropic API key is configured. Add your own key in Settings or the AI panel (a Claude.ai subscription does not include API usage).",
    );
  }
  if (!isValidAnthropicKeyFormat(key)) {
    throw new AnthropicClientError(
      "INVALID_KEY",
      "Your Anthropic API key looks invalid. Keys start with 'sk-ant-'.",
    );
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new AnthropicClientError(
      "OFFLINE",
      "You appear to be offline. Claude generation requires an internet connection.",
    );
  }

  const contentBlocks: Array<Record<string, unknown>> = [];
  if (req.attachedFrameBase64) {
    contentBlocks.push({
      type: "image",
      source: {
        type: "base64",
        media_type: req.attachedFrameMediaType ?? "image/jpeg",
        data: req.attachedFrameBase64,
      },
    });
  }
  contentBlocks.push({ type: "text", text: req.userPrompt });

  const fetchFn = req.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchFn("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: req.model ?? "claude-sonnet-4-20250514",
        max_tokens: req.maxTokens ?? 1024,
        system: req.systemPrompt,
        messages: [{ role: "user", content: contentBlocks }],
      }),
    });
  } catch {
    throw new AnthropicClientError(
      "OFFLINE",
      "Could not reach Anthropic's servers. Check your internet connection and try again.",
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new AnthropicClientError(
      "INVALID_KEY",
      "Anthropic rejected your API key. Verify the key is active and has API billing enabled.",
    );
  }
  if (response.status === 429) {
    throw new AnthropicClientError(
      "RATE_LIMITED",
      "Anthropic rate limit reached. Wait a moment and try again.",
    );
  }
  if (!response.ok) {
    throw new AnthropicClientError(
      "REQUEST_FAILED",
      `Anthropic request failed with status ${response.status}.`,
    );
  }

  const body = (await response.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };
  const textBlock = body.content?.find((b) => b.type === "text" && typeof b.text === "string");
  if (!textBlock?.text) {
    throw new AnthropicClientError(
      "INVALID_JSON",
      "Anthropic returned an empty response.",
    );
  }

  return extractStrictJsonFromModelText(textBlock.text);
}

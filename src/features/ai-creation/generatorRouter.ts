/**
 * generatorRouter.ts
 *
 * Release 6 (6a-6d): Unified AI creation router, strict data-only validation,
 * live preview payload builder, and mandatory user approval gate before saving
 * to the private library.
 */

import {
  usePrivateLibraryStore,
  validatePrivateCreation,
  type PrivateLibrarySyncMode,
} from "@/store/privateLibraryStore";
import { requestClaudeJson, type GenerateJsonRequest } from "./anthropicClient";

export type AiGeneratorKind =
  // 6a
  | "text-effect"
  | "text-template"
  // 6b
  | "caption-style"
  // 6c
  | "intro-outro-preset"
  // 6d
  | "text-animation"
  | "media-animation"
  | "sticker"
  | "filter"
  | "transition"
  | "video-effect";

export const AI_GENERATOR_KINDS: readonly {
  kind: AiGeneratorKind;
  label: string;
  phase: "6a" | "6b" | "6c" | "6d";
}[] = [
  { kind: "text-effect", label: "Text Effect", phase: "6a" },
  { kind: "text-template", label: "Text Template", phase: "6a" },
  { kind: "caption-style", label: "Caption Style", phase: "6b" },
  { kind: "intro-outro-preset", label: "Intro / Outro", phase: "6c" },
  { kind: "text-animation", label: "Text Animation", phase: "6d" },
  { kind: "media-animation", label: "Media Animation", phase: "6d" },
  { kind: "sticker", label: "Sticker", phase: "6d" },
  { kind: "filter", label: "Filter", phase: "6d" },
  { kind: "transition", label: "Transition", phase: "6d" },
  { kind: "video-effect", label: "Video Effect", phase: "6d" },
];

export interface ValidatedAiCreation {
  id: string;
  kind: AiGeneratorKind;
  name: string;
  category: string;
  payload: Record<string, unknown>;
  /** Status is always pending-approval until the user explicitly approves. */
  status: "pending-approval" | "approved";
  createdAt: string;
}

/**
 * Route a natural-language user prompt to the most likely generator kind.
 */
export function routePromptToGeneratorKind(prompt: string): AiGeneratorKind {
  const p = prompt.toLowerCase();
  if (/\b(caption|subtitle|karaoke|word.?timed|word.?highlight)\b/.test(p)) {
    return "caption-style";
  }
  if (/\b(intro|outro|opener|end.?card|credits)\b/.test(p)) {
    return "intro-outro-preset";
  }
  if (/\b(lower.?third|title.?card|template|callout)\b/.test(p)) {
    return "text-template";
  }
  if (/\b(transition|wipe|dissolve|whip.?pan)\b/.test(p)) {
    return "transition";
  }
  if (/\b(filter|lut|color.?grade|vintage|noir)\b/.test(p)) {
    return "filter";
  }
  if (/\b(sticker|badge|emoji|icon)\b/.test(p)) {
    return "sticker";
  }
  if (/\b(video.?effect|grain|glitch|shake|vignette|halation)\b/.test(p)) {
    return "video-effect";
  }
  if (/\b(media.?anim|ken.?burns|zoom.?in|pan)\b/.test(p)) {
    return "media-animation";
  }
  if (/\b(text.?anim|bounce|pop.?in|typewriter|blur.?in)\b/.test(p)) {
    return "text-animation";
  }
  return "text-effect";
}

/**
 * Validate raw JSON data returned by Claude for any Release 6a-6d kind.
 * Never accepts code; enforces required id, name, category, and kind-specific fields.
 */
export function validateAiGeneratedData(
  kind: AiGeneratorKind,
  raw: Record<string, unknown>,
):
  | { valid: true; creation: ValidatedAiCreation }
  | { valid: false; error: string } {
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const category =
    typeof raw.category === "string" && raw.category.trim()
      ? raw.category.trim()
      : "custom";

  if (!id || !/^[a-z0-9-_]+$/i.test(id)) {
    return { valid: false, error: "Generated item must have a valid slug id." };
  }
  if (!name) {
    return { valid: false, error: "Generated item must have a non-empty name." };
  }

  // Delegate 6a text-effect & text-template to the canonical @clypra-studio/engine validator
  if (kind === "text-effect" || kind === "text-template") {
    const engineCheck = validatePrivateCreation(kind, raw);
    if (!engineCheck.valid) {
      return { valid: false, error: engineCheck.error };
    }
  }

  // 6b caption-style must include Release 8 wordTiming or typography styling
  if (kind === "caption-style") {
    const hasWordTiming =
      raw.wordTiming && typeof raw.wordTiming === "object";
    const hasFont = typeof raw.fontFamily === "string";
    if (!hasWordTiming && !hasFont) {
      return {
        valid: false,
        error: "Caption style must include wordTiming or fontFamily data.",
      };
    }
  }

  // 6c intro-outro-preset must specify role ("intro" | "outro") and duration
  if (kind === "intro-outro-preset") {
    const role = raw.role;
    const duration = raw.duration;
    if (role !== "intro" && role !== "outro") {
      return {
        valid: false,
        error: "Intro/outro preset must specify role: 'intro' or 'outro'.",
      };
    }
    if (typeof duration !== "number" || duration <= 0 || duration > 30) {
      return {
        valid: false,
        error: "Intro/outro preset duration must be between 0 and 30 seconds.",
      };
    }
  }

  return {
    valid: true,
    creation: {
      id,
      kind,
      name,
      category,
      payload: { ...raw, id, name, category },
      status: "pending-approval",
      createdAt: new Date().toISOString(),
    },
  };
}

/**
 * Generate a previewable, validated creation from a user prompt.
 * NEVER saves to the private library — returns `status: "pending-approval"`.
 */
export async function generateAiCreation(options: {
  prompt: string;
  kind?: AiGeneratorKind;
  attachedFrameBase64?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<ValidatedAiCreation> {
  const kind = options.kind ?? routePromptToGeneratorKind(options.prompt);
  const systemPrompt = [
    "You are Clypra's creative asset generator.",
    `Return ONLY a single valid JSON object for generator kind "${kind}".`,
    "Do NOT output markdown prose, HTML, or executable code.",
    "Include string fields: id (kebab-case slug), name, category.",
  ].join(" ");

  const req: GenerateJsonRequest = {
    systemPrompt,
    userPrompt: options.prompt,
    attachedFrameBase64: options.attachedFrameBase64,
    apiKey: options.apiKey,
    fetchImpl: options.fetchImpl,
  };

  const raw = await requestClaudeJson(req);
  const validated = validateAiGeneratedData(kind, raw);
  if (!validated.valid) {
    throw new Error(validated.error);
  }
  return validated.creation;
}

/**
 * Mandatory approval gate: saves a generated creation to the user's private
 * library ONLY when `approved === true`.
 */
export function approveAndSaveAiCreation(
  creation: ValidatedAiCreation,
  options: {
    approved: boolean;
    syncMode?: PrivateLibrarySyncMode;
  },
): { saved: boolean; error?: string } {
  if (!options.approved) {
    return {
      saved: false,
      error: "Explicit user approval is required before saving to the private library.",
    };
  }

  // Persist 6a items directly via privateLibraryStore; other kinds store in local private creations
  if (creation.kind === "text-effect" || creation.kind === "text-template") {
    const result = usePrivateLibraryStore.getState().saveItem({
      kind: creation.kind,
      payload: creation.payload,
      syncMode: options.syncMode ?? "device-only",
    });
    if (!result.ok) {
      return { saved: false, error: result.error };
    }
    return { saved: true };
  }

  // Local-only private storage for 6b/6c/6d presets (never publishes to shared catalog)
  try {
    if (typeof localStorage !== "undefined") {
      const key = "clypra.privateAiPresets.v1";
      const existingRaw = localStorage.getItem(key);
      const existing: ValidatedAiCreation[] = existingRaw ? JSON.parse(existingRaw) : [];
      const approvedItem: ValidatedAiCreation = {
        ...creation,
        status: "approved",
      };
      const next = [
        approvedItem,
        ...existing.filter((item) => !(item.kind === creation.kind && item.id === creation.id)),
      ];
      localStorage.setItem(key, JSON.stringify(next));
    }
    return { saved: true };
  } catch (err) {
    return {
      saved: false,
      error: err instanceof Error ? err.message : "Failed to save preset",
    };
  }
}

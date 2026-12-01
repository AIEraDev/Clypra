import type { TemplateDefinition } from "@/features/text-templates/types";
import { resolveCaptionPreview } from "@/features/subtitles/captionStyles";

/** Versioned, API-owned caption catalog entry. No bundled caption styles are valid here. */
export interface CaptionCatalogEntry extends TemplateDefinition {
  schemaVersion: number;
  previewText: string;
  stylePreview: NonNullable<TemplateDefinition["stylePreview"]>;
}

export type CaptionCatalogStatus = "idle" | "loading" | "ready" | "stale" | "offline" | "error";

export function isCaptionCatalogEntry(value: unknown): value is CaptionCatalogEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" && entry.id.length > 0 &&
    typeof entry.name === "string" && entry.name.length > 0 &&
    entry.category === "caption" &&
    typeof entry.schemaVersion === "number" && entry.schemaVersion >= 1 &&
    typeof entry.previewText === "string" && entry.previewText.length > 0 &&
    typeof entry.stylePreview === "object" && entry.stylePreview !== null
  );
}

/** Reject malformed remote entries instead of inventing a local preview fallback. */
export function validateCaptionCatalog(entries: unknown): CaptionCatalogEntry[] {
  if (!Array.isArray(entries)) return [];
  return entries.filter(isCaptionCatalogEntry);
}

export function captionPreview(entry: CaptionCatalogEntry) {
  return resolveCaptionPreview(entry);
}

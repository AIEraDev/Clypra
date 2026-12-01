import type { TemplateDefinition } from "@/features/text-templates/types";
import { resolveCaptionPreview } from "@/features/subtitles/captionStyles";
import { CAPTION_STYLE_PRESETS } from "./captionPresets";
import type { TextClip } from "@/types";

/** Versioned caption catalog entry. Remote styles augment the safe local fallback. */
export interface CaptionCatalogEntry extends TemplateDefinition {
  schemaVersion: number;
  previewText: string;
  stylePreview: NonNullable<TemplateDefinition["stylePreview"]>;
}

export type CaptionCatalogStatus = "idle" | "loading" | "ready" | "stale" | "offline" | "error";

export const BUILTIN_CAPTION_STYLES: CaptionCatalogEntry[] = CAPTION_STYLE_PRESETS.map((preset) => ({
  // Keep the historical IDs so existing caption clips select their stored style.
  id: preset.id,
  schemaVersion: 1,
  category: "caption",
  name: preset.name,
  label: preset.name,
  displayName: preset.name,
  description: preset.description,
  previewText: "Aa",
  canvasWidth: 1920,
  canvasHeight: 1080,
  duration: 4,
  isCloud: false,
  stylePreview: {
    textColor: preset.fillColor,
    bgColor: preset.backgroundColor,
    strokeColor: preset.strokeColor,
    strokeWidth: preset.strokeWidth,
    fontWeight: preset.fontWeight,
    fontFamily: preset.fontFamily,
    hasPill: Boolean(preset.backgroundColor),
  },
  patch: {
    fontFamily: preset.fontFamily,
    fontSize: preset.fontSize,
    fontWeight: preset.fontWeight,
    color: preset.fillColor,
    textRole: "caption",
    stroke: preset.strokeColor
      ? { color: preset.strokeColor, width: preset.strokeWidth ?? 0 }
      : undefined,
    background: preset.backgroundColor
      ? { color: preset.backgroundColor, padding: 8, borderRadius: 6 }
      : undefined,
  } satisfies Partial<TextClip>,
}));

export function mergeCaptionCatalog(remoteEntries: CaptionCatalogEntry[]): CaptionCatalogEntry[] {
  const byId = new Map(BUILTIN_CAPTION_STYLES.map((entry) => [entry.id, entry]));
  for (const entry of remoteEntries) byId.set(entry.id, entry);
  return [...byId.values()];
}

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
  const valid = entries.filter(isCaptionCatalogEntry);
  if (valid.length !== entries.length) {
    const invalidCount = entries.length - valid.length;
    console.warn(`[CaptionCatalog] ignored ${invalidCount} invalid catalog entr${invalidCount === 1 ? "y" : "ies"}`);
  }
  return valid;
}

export function captionPreview(entry: CaptionCatalogEntry) {
  return resolveCaptionPreview(entry);
}

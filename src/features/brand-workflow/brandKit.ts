/**
 * brandKit.ts
 *
 * Release 13a (Brand Kit) & 13b (Project Templates):
 * Save logo, fonts, brand colours, and a default caption style once and apply
 * them to new projects, text clips, and reusable project template structures.
 */

import type { TextClip } from "@/types";

export interface BrandKit {
  id: string;
  name: string;
  logoPath?: string;
  primaryFont: string;
  accentFont: string;
  primaryColor: string;
  accentColor: string;
  backgroundColor: string;
  defaultCaptionStyleId?: string;
  updatedAt: string;
}

export interface ProjectTemplatePlaceholder {
  id: string;
  role: "intro" | "footage" | "captions" | "outro";
  label: string;
  durationSeconds: number;
  startTime: number;
}

export interface ProjectTemplate {
  id: string;
  name: string;
  aspectRatio: "16:9" | "9:16" | "1:1" | "4:5";
  brandKitId?: string;
  placeholders: ProjectTemplatePlaceholder[];
}

const BRAND_KIT_STORAGE_KEY = "clypra.brandKits.v1";

export function loadBrandKits(): BrandKit[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(BRAND_KIT_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as BrandKit[]) : [];
  } catch {
    return [];
  }
}

export function saveBrandKit(kit: BrandKit): BrandKit[] {
  const existing = loadBrandKits();
  const next = [kit, ...existing.filter((k) => k.id !== kit.id)];
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(BRAND_KIT_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

/**
 * Apply a BrandKit's typography and colours to a TextClip patch.
 */
export function applyBrandKitToTextClip(kit: BrandKit): Partial<TextClip> {
  return {
    fontFamily: kit.primaryFont,
    color: kit.primaryColor,
    presetId: kit.defaultCaptionStyleId,
  };
}

/**
 * Create a reusable Release 13b project template with intro, main footage,
 * captions, and outro placeholders.
 */
export function createStandardProjectTemplate(options: {
  id: string;
  name: string;
  aspectRatio?: ProjectTemplate["aspectRatio"];
  brandKitId?: string;
  introDuration?: number;
  footageDuration?: number;
  outroDuration?: number;
}): ProjectTemplate {
  const intro = options.introDuration ?? 3;
  const footage = options.footageDuration ?? 30;
  const outro = options.outroDuration ?? 4;

  return {
    id: options.id,
    name: options.name,
    aspectRatio: options.aspectRatio ?? "16:9",
    brandKitId: options.brandKitId,
    placeholders: [
      { id: "ph-intro", role: "intro", label: "Intro", startTime: 0, durationSeconds: intro },
      { id: "ph-footage", role: "footage", label: "Main Footage", startTime: intro, durationSeconds: footage },
      { id: "ph-captions", role: "captions", label: "Captions Track", startTime: intro, durationSeconds: footage },
      { id: "ph-outro", role: "outro", label: "Outro", startTime: intro + footage, durationSeconds: outro },
    ],
  };
}

/**
 * Export Preflight Dependency Verification
 *
 * Implements §1.2 of the Clypra Text Effects Architecture:
 * - Scans project clips for text effect and font dependencies prior to export.
 * - Prevents silent degradation: blocks export if any text effect is un-cached offline.
 * - Requires explicit user confirmation to proceed with base typography fallback.
 */

import type { Clip, MediaAsset, TransitionTimelineItem } from "@/types";
import { expandCompoundClips } from "@/core/timeline/compoundClips";
import { useEffectsStore } from "@/features/text-effects/store/effectsStore";
import { getTextEffectCache } from "@/features/text-effects/cache/persistentCache";
import { isKnownFont } from "@/core/fonts/fontRegistry";
import { clipHasAudio } from "@/core/media/mediaAudioDetection";
import { resolveTextTemplateArtifact } from "@clypra-studio/engine";
import { subjectMatteNeededRange } from "@/features/body-effects/bake/matteArtifact";
import { isBakedBodyEffectRenderer } from "@/core/render/subjectMatteLayering";
import {
  findUnavailableProjectEffects,
  type FindUnavailableOptions,
  type UnavailableProjectEffect,
} from "@/lib/catalog/catalogAvailability";

export interface MissingTextEffect {
  clipId: string;
  clipName: string;
  styleId: string;
}

export interface MissingImageAsset {
  clipId: string;
  clipName: string;
  assetId: string;
}

export interface MissingAudioAsset {
  clipId: string;
  clipName: string;
  assetId: string;
}

export interface MissingSubjectMatte {
  clipId: string;
  clipName: string;
  sourceClipId: string;
  reason: "missing-artifact" | "range-not-covered" | "source-unavailable";
  neededStartUs?: number;
  neededEndUs?: number;
  bakedStartUs?: number;
  bakedEndUs?: number;
}

export interface ExportPreflightResult {
  ready: boolean;
  missingEffects: MissingTextEffect[];
  missingImageAssets: MissingImageAsset[];
  missingAudioAssets: MissingAudioAsset[];
  missingSubjectMattes: MissingSubjectMatte[];
  missingFonts: string[];
  /** Non-blocking warnings for effects/filters/transitions missing from the catalog or renderer. */
  unavailableEffects?: UnavailableProjectEffect[];
}

export class ExportBlockedError extends Error {
  public readonly missingEffects: MissingTextEffect[];
  public readonly missingImageAssets: MissingImageAsset[];
  public readonly missingAudioAssets: MissingAudioAsset[];
  public readonly missingSubjectMattes: MissingSubjectMatte[];

  constructor(
    missingEffects: MissingTextEffect[],
    missingImageAssets: MissingImageAsset[] = [],
    missingAudioAssets: MissingAudioAsset[] = [],
    missingSubjectMattes: MissingSubjectMatte[] = [],
  ) {
    const sections: string[] = [];
    if (missingEffects.length > 0) {
      sections.push(
        `text effects: ${missingEffects
          .map((e) => `"${e.styleId}" on clip "${e.clipName || e.clipId}"`)
          .join(", ")}`,
      );
    }
    if (missingImageAssets.length > 0) {
      sections.push(
        `image assets: ${missingImageAssets
          .map((asset) => `"${asset.assetId}" on clip "${asset.clipName || asset.clipId}"`)
          .join(", ")}`,
      );
    }
    if (missingAudioAssets.length > 0) {
      sections.push(
        `audio assets: ${missingAudioAssets
          .map((asset) => `"${asset.assetId}" on clip "${asset.clipName || asset.clipId}"`)
          .join(", ")}`,
      );
    }
    if (missingSubjectMattes.length > 0) {
      sections.push(
        `subject mattes: ${missingSubjectMattes
          .map((matte) => `"${matte.clipName || matte.clipId}" (${matte.reason})`)
          .join(", ")}`,
      );
    }
    const missingMedia = missingImageAssets.length > 0 || missingAudioAssets.length > 0;
    const guidance =
      missingMedia
        ? "Restore the referenced media assets before exporting; missing media cannot be force-exported."
        : missingSubjectMattes.length > 0
          ? "Bake the required subject matte range before exporting; live-worker masks are preview-only."
          : "Explicit force-export confirmation is required to proceed with base typography.";
    super(`Export blocked: Missing ${sections.join("; ")}. ${guidance}`);
    this.name = "ExportBlockedError";
    this.missingEffects = missingEffects;
    this.missingImageAssets = missingImageAssets;
    this.missingAudioAssets = missingAudioAssets;
    this.missingSubjectMattes = missingSubjectMattes;
  }
}

/**
 * Verify that all required text effects and assets are resident in local cache
 * or that the network is available to fetch them.
 *
 * Automatically expands compound clips so template child elements are verified (§4).
 */
export async function verifyExportDependencies(
  clips: Clip[],
  options: {
    isOnline?: boolean;
    assets?: MediaAsset[];
    transitions?: TransitionTimelineItem[];
    catalogOptions?: FindUnavailableOptions;
  } = {}
): Promise<ExportPreflightResult> {
  const isOnline = options.isOnline ?? (typeof navigator !== "undefined" ? navigator.onLine : true);
  const flattenedClips = expandCompoundClips(clips);
  const missingImageAssets: MissingImageAsset[] = [];
  const missingAudioAssets: MissingAudioAsset[] = [];
  const missingSubjectMattes: MissingSubjectMatte[] = [];
  if (options.assets) {
    const assetIds = new Set(options.assets.map((asset) => asset.id));
    const checkedImageIds = new Set<string>();
    const checkedAudioIds = new Set<string>();
    for (const clip of flattenedClips) {
      const mediaId = clip.mediaId || "";
      if (clip.kind !== "image" || mediaId.startsWith("solid-") || checkedImageIds.has(clip.id)) {
        continue;
      }
      checkedImageIds.add(clip.id);
      if (assetIds.has(mediaId)) continue;

      const directUrl = clip.mediaUrl;
      const selfContainedUrl =
        typeof directUrl === "string" &&
        /^(data:|blob:|asset:)/i.test(directUrl);
      if (selfContainedUrl || (directUrl && isOnline)) continue;

      missingImageAssets.push({
        clipId: clip.id,
        clipName: clip.name || clip.id,
        assetId: mediaId || directUrl || "unknown-image",
      });
    }

    for (const clip of flattenedClips) {
      const asset = options.assets.find((candidate) => candidate.id === clip.mediaId);
      if (!clipHasAudio(clip, asset)) continue;

      const directAudioPath = (clip as any).audioPath as string | undefined;
      const audioId = clip.mediaId || directAudioPath || "unknown-audio";
      if (checkedAudioIds.has(audioId)) continue;
      checkedAudioIds.add(audioId);
      if (directAudioPath || (assetIds.has(audioId) && Boolean(asset?.path))) continue;

      missingAudioAssets.push({
        clipId: clip.id,
        clipName: clip.name || clip.id,
        assetId: audioId,
      });
    }
  }
  const textClips = flattenedClips.filter(
    (clip): clip is Clip & { styleId?: string; text?: string; fontFamily?: string; templateSnapshot?: any } =>
      clip.kind === "text" || (clip as any).layerType === "text" || clip.kind === "text-template"
  );

  const subjectTextClips = textClips.filter((clip) => Boolean((clip as any).behindSubject));
  const subjectGroups = new Map<string, Array<Clip & { startTime: number; duration: number }>>();
  for (const clip of subjectTextClips) {
    const sourceClipId = String((clip as any).subjectMatteSourceClipId ?? "");
    if (!sourceClipId) {
      missingSubjectMattes.push({
        clipId: clip.id,
        clipName: (clip as any).name || (clip as any).text || clip.id,
        sourceClipId: "",
        reason: "source-unavailable",
      });
      continue;
    }
    const group = subjectGroups.get(sourceClipId) ?? [];
    group.push(clip as Clip & { startTime: number; duration: number });
    subjectGroups.set(sourceClipId, group);
  }
  for (const [sourceClipId, consumers] of subjectGroups) {
    const sourceClip = flattenedClips.find((clip) => clip.id === sourceClipId);
    if (!sourceClip) {
      for (const consumer of consumers) {
        missingSubjectMattes.push({
          clipId: consumer.id,
          clipName: (consumer as any).name || (consumer as any).text || consumer.id,
          sourceClipId,
          reason: "source-unavailable",
        });
      }
      continue;
    }
    const needed = subjectMatteNeededRange(
      sourceClip as Parameters<typeof subjectMatteNeededRange>[0],
      consumers.map((consumer) => ({
        startTime: consumer.startTime,
        duration: consumer.duration,
      })),
      0,
    );
    for (const consumer of consumers) {
      const artifact = (consumer as any).subjectMatteArtifact as
        | { status?: string; startUs?: number; endUs?: number }
        | undefined;
      const base = {
        clipId: consumer.id,
        clipName: (consumer as any).name || (consumer as any).text || consumer.id,
        sourceClipId,
        neededStartUs: needed.startUs,
        neededEndUs: needed.endUs,
      };
      if (!artifact || !["ready", "legacy"].includes(artifact.status ?? "") ||
          !Number.isFinite(artifact.startUs) || !Number.isFinite(artifact.endUs)) {
        missingSubjectMattes.push({ ...base, reason: "missing-artifact" });
      } else {
        const bakedStartUs = artifact.startUs as number;
        const bakedEndUs = artifact.endUs as number;
        if (bakedStartUs <= needed.startUs && bakedEndUs >= needed.endUs) continue;
        missingSubjectMattes.push({
          ...base,
          reason: "range-not-covered",
          bakedStartUs,
          bakedEndUs,
        });
      }
    }
  }

  // Body effects (`body_outline`, `body_glow`, `body_segmentation_glow`,
  // `body_particles`, `body_cutout`, `subject_cutout`) require a baked
  // `.clymatte` covering the clip's source range during export; live-worker
  // masks are preview-only.
  for (const clip of flattenedClips) {
    const effects = (clip as any).effects as
      | Array<{
          effectId?: string;
          renderer?: string;
          params?: Record<string, unknown>;
          parameters?: Record<string, unknown>;
        }>
      | undefined;
    if (!Array.isArray(effects) || effects.length === 0) continue;
    for (const effect of effects) {
      const renderer = effect.renderer || effect.effectId;
      if (!isBakedBodyEffectRenderer(renderer)) continue;
      const params = effect.params ?? effect.parameters ?? {};
      const artifact = (params.matteArtifact ??
        (clip as any).subjectMatteArtifact) as
        | { status?: string; startUs?: number; endUs?: number }
        | undefined;
      const sourceClipId = String(params.matteSourceClipId ?? clip.id);
      const needed = subjectMatteNeededRange(
        clip as Parameters<typeof subjectMatteNeededRange>[0],
        [{ startTime: clip.startTime, duration: clip.duration }],
        0,
      );
      const base = {
        clipId: clip.id,
        clipName: clip.name || String(renderer ?? clip.id),
        sourceClipId,
        neededStartUs: needed.startUs,
        neededEndUs: needed.endUs,
      };
      if (
        !artifact ||
        !["ready", "legacy"].includes(artifact.status ?? "") ||
        !Number.isFinite(artifact.startUs) ||
        !Number.isFinite(artifact.endUs)
      ) {
        missingSubjectMattes.push({ ...base, reason: "missing-artifact" });
      } else {
        const bakedStartUs = artifact.startUs as number;
        const bakedEndUs = artifact.endUs as number;
        if (bakedStartUs <= needed.startUs && bakedEndUs >= needed.endUs) continue;
        missingSubjectMattes.push({
          ...base,
          reason: "range-not-covered",
          bakedStartUs,
          bakedEndUs,
        });
      }
    }
  }

  const missingEffects: MissingTextEffect[] = [];
  const missingFonts: string[] = [];
  const checkedEffectIds = new Set<string>();

  const storeDefinitions = useEffectsStore.getState().definitions;
  const persistentCache = getTextEffectCache();

  for (const clip of textClips) {
    const styleId = clip.styleId;
    if (!styleId || styleId === "none" || styleId === "raw_text" || checkedEffectIds.has(styleId)) {
      continue;
    }
    checkedEffectIds.add(styleId);

    // 1. Check in-memory store
    if (storeDefinitions[styleId]) {
      continue;
    }

    // 2. Check persistent IndexedDB cache
    const cached = await persistentCache.get(styleId);
    if (cached) {
      useEffectsStore.setState((state) => ({
        definitions: { ...state.definitions, [styleId]: cached },
      }));
      continue;
    }

    // 3. If offline and neither memory nor persistent cache has it -> missing dependency
    if (!isOnline) {
      missingEffects.push({
        clipId: clip.id,
        clipName: (clip as any).name || clip.text || clip.id,
        styleId,
      });
    }
  }

  // ── Font dependency check ─────────────────────────────────────────────────
  // Scan all text clips for fontFamily values that are not in the registry.
  // Unknown families will be substituted at render time; we surface them so
  // the export dialog can warn the user before committing.
  function extractAllTemplateTextNodes(nodes: any[]): any[] {
    const result: any[] = [];
    for (const node of nodes) {
      if (node?.type === "text") {
        result.push(node);
      }
      if (Array.isArray(node?.children)) {
        result.push(...extractAllTemplateTextNodes(node.children));
      }
    }
    return result;
  }

  for (const clip of textClips) {
    const candidateFamilies = new Set<string>();

    const directFamily = (clip as any).fontFamily as string | undefined;
    if (directFamily && typeof directFamily === "string") {
      candidateFamilies.add(directFamily.trim());
    }

    const templateSnapshot = (clip as any).templateSnapshot;
    if (templateSnapshot) {
      const artifact = resolveTextTemplateArtifact(templateSnapshot);
      const nodes = artifact?.document?.nodes ?? templateSnapshot.document?.nodes;
      if (Array.isArray(nodes)) {
        const textNodes = extractAllTemplateTextNodes(nodes);
        for (const node of textNodes) {
          const family = node.style?.fontFamily || node.fontFamily || node.textProperties?.fontFamily;
          if (family && typeof family === "string") {
            candidateFamilies.add(family.trim());
          }
        }
      }
      const layers = templateSnapshot.layers || templateSnapshot.elements;
      if (Array.isArray(layers)) {
        for (const layer of layers) {
          const family = layer.fontFamily || layer.textProperties?.fontFamily;
          if (family && typeof family === "string") {
            candidateFamilies.add(family.trim());
          }
        }
      }
    }

    for (const fontFamily of candidateFamilies) {
      if (fontFamily && !isKnownFont(fontFamily)) {
        if (!missingFonts.includes(fontFamily)) {
          missingFonts.push(fontFamily);
        }
      }
    }
  }

  const unavailableEffects = findUnavailableProjectEffects(
    flattenedClips,
    options.transitions ?? [],
    options.catalogOptions,
  );

  return {
    ready:
      missingEffects.length === 0 &&
      missingImageAssets.length === 0 &&
      missingAudioAssets.length === 0 &&
      missingSubjectMattes.length === 0 &&
      missingFonts.length === 0,
    missingEffects,
    missingImageAssets,
    missingAudioAssets,
    missingSubjectMattes,
    missingFonts,
    ...(unavailableEffects.length > 0 ? { unavailableEffects } : {}),
  };
}

/** API caption catalog adapter. Caption styles are never bundled in the editor. */
import type { TextClip } from "@/types";
import type { TemplateDefinition } from "@/features/text-templates/types";
import type { CaptionPresetDefinition } from "@clypra-studio/engine";

export interface CaptionStylePreviewConfig {
  textColor: string;
  bgColor?: string;
  bgBorderRadius?: number;
  strokeColor?: string;
  strokeWidth?: number;
  fontWeight?: number;
  fontFamily?: string;
  hasPill?: boolean;
}

export function getUnifiedCaptionTemplates(cloudTemplates: TemplateDefinition[] = []): TemplateDefinition[] {
  return cloudTemplates;
}

export function resolveCaptionPreview(template: TemplateDefinition): CaptionStylePreviewConfig {
  if (template.stylePreview) return template.stylePreview;
  const patch = (template as any).patch as Partial<TextClip> | undefined;
  if (patch) {
    return {
      textColor: patch.color || "#FFFFFF",
      bgColor: patch.background?.color,
      bgBorderRadius: patch.background?.borderRadius,
      strokeColor: patch.stroke?.color,
      strokeWidth: patch.stroke?.width,
      fontWeight: typeof patch.fontWeight === "number" ? patch.fontWeight : undefined,
      fontFamily: patch.fontFamily,
      hasPill: !!patch.background?.color,
    };
  }
  const textLayer = Array.isArray(template.layers)
    ? template.layers.find((layer: any) => layer.kind === "text")
    : undefined;
  return {
    textColor: textLayer?.color || "#FFFFFF",
    bgColor: textLayer?.backgroundColor,
    bgBorderRadius: textLayer?.backgroundRadius,
    strokeColor: textLayer?.stroke?.color,
    strokeWidth: textLayer?.stroke?.width,
    fontWeight: textLayer?.fontWeight,
    fontFamily: textLayer?.fontFamily,
    hasPill: !!textLayer?.backgroundColor,
  };
}

export function textEffectToCaptionTemplate(effect: any): TemplateDefinition {
  const isFull = !!(effect.scene || effect.legacyConfig || effect.fillColor !== undefined || effect.panelEnabled !== undefined);
  const hasPill = isFull && !!effect.panelEnabled;
  const bgColor = hasPill ? effect.panelColor || "rgba(0,0,0,0.75)" : undefined;
  const bgRadius = hasPill ? effect.panelRadius ?? 0 : 0;
  const bgPadding = hasPill ? effect.panelPaddingX ?? 10 : 10;
  const textColor = effect.fillColor || "#FFFFFF";
  const stroke = effect.strokeEnabled ? { color: effect.strokeColor || "#000000", width: effect.strokeWidth || 3 } : undefined;
  const shadow = effect.shadowEnabled
    ? { color: effect.shadowColor || "rgba(0,0,0,0.85)", blur: effect.shadowBlur || 4, offsetX: effect.shadowOffsetX || 0, offsetY: effect.shadowOffsetY || 2 }
    : undefined;
  const tags = new Set<string>(Array.isArray(effect.tags) ? effect.tags : []);
  const activeColor = effect.captionActiveColor || effect.strokeColorSecondary || effect.glowLayers?.find((layer: any) => layer?.enabled)?.color || effect.fillColor || effect.strokeColor || "#FBBF24";
  const activeBackgroundColor = effect.captionActiveBackgroundColor || (tags.has("broadcast") && tags.has("alert") ? "#EF4444" : undefined);
  const activeWordAnim: CaptionPresetDefinition["activeWordAnim"] = tags.has("neon") ? "glow" : tags.has("kinetic") || tags.has("karaoke") || tags.has("creator") ? "pop" : "none";
  const captionPreset: CaptionPresetDefinition = {
    id: `cloud-caption-${effect.id || "style"}`,
    name: effect.name || effect.id || "Cloud Caption",
    fontFamily: effect.fontFamily || "Outfit Variable",
    fontWeight: typeof effect.fontWeight === "number" ? effect.fontWeight : 700,
    fontStyle: effect.fontStyle === "italic" ? "italic" : "normal",
    fontSize: effect.fontSize || 48,
    letterSpacing: effect.letterSpacing || 0,
    lineHeight: effect.lineHeight || 1.25,
    textTransform: effect.textTransform === "none" ? "none" : "uppercase",
    textAlign: "center",
    verticalAlign: "bottom",
    inactiveColor: textColor,
    inactiveOpacity: 0.85,
    activeColor,
    activeScale: tags.has("kinetic") || tags.has("creator") || tags.has("neon") ? 1.06 : 1.02,
    activeWordAnim,
    ...(activeBackgroundColor ? { activeBackgroundColor, activeBackgroundPaddingX: 8, activeBackgroundPaddingY: 4, activeBackgroundBorderRadius: 5 } : {}),
    strokeEnabled: !!stroke,
    strokeColor: stroke?.color,
    strokeWidth: stroke?.width,
    shadowEnabled: !!shadow,
    shadowColor: shadow?.color,
    shadowBlur: shadow?.blur,
    shadowOffsetX: shadow?.offsetX,
    shadowOffsetY: shadow?.offsetY,
    backgroundEnabled: hasPill,
    backgroundColor: bgColor,
    backgroundPaddingX: bgPadding,
    backgroundPaddingY: effect.panelPaddingY || 10,
    backgroundBorderRadius: bgRadius,
    glowEnabled: tags.has("neon"),
    glowColor: activeColor,
    glowBlur: tags.has("neon") ? 16 : undefined,
  };
  const revisionId = effect.revisionId ?? effect.revision?.revisionId;
  const contentHash = effect.contentHash ?? effect.revision?.contentHash;
  const rendererVersion = effect.rendererVersion ?? effect.revision?.rendererVersion;
  const patch: Partial<TextClip> = {
    fontFamily: effect.fontFamily || "Outfit Variable",
    fontSize: effect.fontSize || 34,
    fontWeight: typeof effect.fontWeight === "number" ? effect.fontWeight : 700,
    color: textColor,
    textTransform: "uppercase",
    align: "center",
    valign: "bottom",
    stroke,
    shadow,
    background: hasPill ? { color: bgColor!, padding: bgPadding, borderRadius: bgRadius } : undefined,
    styleId: effect.id,
    styleRevisionId: revisionId,
    styleContentHash: contentHash,
    styleSnapshot: effect.scene,
    styleDefinition: isFull ? effect : undefined,
    captionPreset,
  };
  return {
    id: effect.id,
    schemaVersion: 1,
    category: "caption",
    name: effect.name || effect.id,
    label: effect.name || effect.id,
    displayName: effect.name || effect.id,
    description: effect.description || "",
    previewText: effect.previewText || "Aa",
    thumbnailUrl: effect.thumbnail,
    thumbnail: effect.thumbnail,
    previewUrl: effect.thumbnail,
    canvasWidth: effect.canvasWidth || 1920,
    canvasHeight: effect.canvasHeight || 1080,
    duration: 4,
    isCloud: true,
    isTextEffect: true,
    revisionId,
    contentHash,
    rendererVersion,
    stylePreview: { textColor, bgColor, bgBorderRadius: bgRadius, strokeColor: stroke?.color, strokeWidth: stroke?.width, fontWeight: typeof effect.fontWeight === "number" ? effect.fontWeight : 700, fontFamily: effect.fontFamily || "Outfit Variable", hasPill },
    patch,
    templateData: effect,
    styleSnapshot: effect.scene,
    styleDefinition: isFull ? effect : undefined,
  };
}

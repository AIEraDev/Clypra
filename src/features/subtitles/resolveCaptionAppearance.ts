import { getCaptionPreset, type CaptionPresetDefinition } from "@clypra-studio/engine";
import type { TextClip } from "@/types";

/** Resolve the editable clip appearance into the contract used by every caption renderer. */
export function resolveCaptionAppearance(clip: TextClip, color: string, fontSize: number): CaptionPresetDefinition {
  const explicitPreset = clip.captionPreset ?? clip.presetId;
  const preset = getCaptionPreset(explicitPreset);
  const hasExplicitPreset = Boolean(explicitPreset);
  const colorChanged = color !== preset.inactiveColor;
  const weight = typeof clip.fontWeight === "number" ? clip.fontWeight :
    clip.fontWeight === "bold" ? 700 : clip.fontWeight === "normal" ? 400 : preset.fontWeight;

  if (hasExplicitPreset) {
    return {
      ...preset,
      inactiveColor: color,
      activeColor: colorChanged && preset.activeColor === preset.inactiveColor
        ? color : preset.activeColor,
    };
  }

  return {
    ...preset,
    fontFamily: clip.fontFamily || preset.fontFamily,
    fontSize,
    fontWeight: weight,
    fontStyle: clip.fontStyle === "italic" ? "italic" : "normal",
    letterSpacing: clip.letterSpacing ?? preset.letterSpacing,
    lineHeight: clip.lineHeight ?? preset.lineHeight,
    textTransform: clip.textTransform ?? preset.textTransform,
    textAlign: clip.align ?? preset.textAlign,
    verticalAlign: clip.valign ?? preset.verticalAlign,
    inactiveColor: color,
    activeColor: color,
    strokeEnabled: Boolean(clip.stroke),
    strokeColor: clip.stroke?.color,
    strokeWidth: clip.stroke?.width,
    shadowEnabled: Boolean(clip.shadow),
    shadowColor: clip.shadow?.color,
    shadowBlur: clip.shadow?.blur,
    shadowOffsetX: clip.shadow?.offsetX,
    shadowOffsetY: clip.shadow?.offsetY,
    backgroundEnabled: Boolean(clip.background),
    backgroundColor: clip.background?.color,
    backgroundPaddingX: clip.background?.padding,
    backgroundPaddingY: clip.background?.padding,
    backgroundBorderRadius: clip.background?.borderRadius,
  };
}

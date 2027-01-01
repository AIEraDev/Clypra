import { useMemo } from "react";
import type { TextClip } from "@/types";
import { CaptionTypography } from "@/components/editor/sidebar/tabs/captions/CaptionTypography";
import { CustomCaptionStyles } from "@/components/editor/sidebar/tabs/captions/CustomCaptionStyles";
import type { CaptionTypographyStyle } from "@/features/subtitles/customCaptionStyles";

const defaults: CaptionTypographyStyle = {
  fontFamily: "Outfit Variable", fontSize: 34, fontWeight: 700, uppercase: false,
  fillColor: "#FFFFFF", hasStroke: true, strokeColor: "#000000", strokeWidth: 3,
  hasShadow: true, shadowColor: "rgba(0,0,0,0.85)", shadowBlur: 4, shadowOffsetY: 2,
  hasBackground: false, backgroundColor: "rgba(0,0,0,0.7)", backgroundPadding: 8,
  backgroundRadius: 6, verticalPosition: "bottom", align: "center",
};

function typographyForClip(clip: TextClip): CaptionTypographyStyle {
  return { ...defaults, fontFamily: clip.fontFamily, fontSize: clip.fontSize,
    fontWeight: clip.fontWeight ?? defaults.fontWeight, uppercase: clip.textTransform === "uppercase",
    fillColor: clip.color, hasStroke: Boolean(clip.stroke), strokeColor: clip.stroke?.color ?? defaults.strokeColor,
    strokeWidth: clip.stroke?.width ?? defaults.strokeWidth, hasShadow: Boolean(clip.shadow),
    shadowColor: clip.shadow?.color ?? defaults.shadowColor, shadowBlur: clip.shadow?.blur ?? defaults.shadowBlur,
    shadowOffsetY: clip.shadow?.offsetY ?? defaults.shadowOffsetY, hasBackground: Boolean(clip.background),
    backgroundColor: clip.background?.color ?? defaults.backgroundColor,
    backgroundPadding: clip.background?.padding ?? defaults.backgroundPadding,
    backgroundRadius: clip.background?.borderRadius ?? defaults.backgroundRadius,
    verticalPosition: clip.valign === "middle" ? "center" : clip.valign, align: clip.align };
}

function typographyPatch(value: CaptionTypographyStyle): Partial<TextClip> {
  return { fontFamily: value.fontFamily, fontSize: value.fontSize, fontWeight: value.fontWeight,
    textTransform: value.uppercase ? "uppercase" : "none", color: value.fillColor, align: value.align,
    valign: value.verticalPosition === "center" ? "middle" : value.verticalPosition,
    stroke: value.hasStroke ? { color: value.strokeColor, width: value.strokeWidth } : undefined,
    shadow: value.hasShadow ? { color: value.shadowColor, blur: value.shadowBlur, offsetX: 0, offsetY: value.shadowOffsetY } : undefined,
    background: value.hasBackground ? { color: value.backgroundColor, padding: value.backgroundPadding,
      borderRadius: value.backgroundRadius } : undefined };
}

export function CaptionDesignProperties({ clip, onUpdate }: {
  clip: TextClip; onUpdate: (patch: Partial<TextClip>) => void;
}) {
  const typography = useMemo(() => typographyForClip(clip), [clip]);
  const apply = (patch: Partial<CaptionTypographyStyle>) => {
    const complete = typographyPatch({ ...typography, ...patch });
    const updates: Partial<TextClip> = {};
    if ("fontFamily" in patch) updates.fontFamily = complete.fontFamily;
    if ("fontSize" in patch) updates.fontSize = complete.fontSize;
    if ("fontWeight" in patch) updates.fontWeight = complete.fontWeight;
    if ("uppercase" in patch) updates.textTransform = complete.textTransform;
    if ("fillColor" in patch) updates.color = complete.color;
    if ("align" in patch) updates.align = complete.align;
    if ("verticalPosition" in patch) updates.valign = complete.valign;
    if ("hasStroke" in patch || "strokeColor" in patch || "strokeWidth" in patch) updates.stroke = complete.stroke;
    if ("hasShadow" in patch || "shadowColor" in patch || "shadowBlur" in patch || "shadowOffsetY" in patch)
      updates.shadow = complete.shadow && { ...complete.shadow, offsetX: clip.shadow?.offsetX ?? 0 };
    if ("hasBackground" in patch || "backgroundColor" in patch || "backgroundPadding" in patch || "backgroundRadius" in patch)
      updates.background = complete.background && { ...clip.background, ...complete.background };
    onUpdate(updates);
  };
  return <CustomCaptionStyles typography={typography} onApply={apply} onSaved={() => undefined}>
    <CaptionTypography {...typography} previewText={clip.text} onStyleChange={apply} onReset={() => apply(defaults)} />
  </CustomCaptionStyles>;
}

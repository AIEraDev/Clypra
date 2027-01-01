import type { ComponentType } from "react";
import { Sparkles, FileText } from "lucide-react";
import {
  TrackVideoIcon,
  TrackAudioIcon,
  TrackImageIcon,
  TrackStickerIcon,
} from "@/components/ui/icons";
import type { Clip } from "@/types";

export interface ClipTypeInfo {
  icon: ComponentType<{ className?: string }>;
  /** Raw label string — not an i18n key */
  label: string;
  color: string;
}

/**
 * Returns the display icon, label, and Tailwind color class for the property
 * panel based on the clip and asset type.
 */
export function getClipTypeInfo(
  assetType: string | undefined,
  clipKind: Clip["kind"] | undefined,
  isText: boolean,
  isSticker?: boolean,
): ClipTypeInfo {
  if (isText)
    return { icon: FileText, label: "Text", color: "text-purple-400" };
  if (isSticker)
    return { icon: TrackStickerIcon, label: "Sticker", color: "text-pink-400" };
  if (clipKind === "filter")
    return { icon: Sparkles, label: "Filter", color: "text-violet-400" };
  if (clipKind === "video-effect")
    return { icon: Sparkles, label: "Video Effect", color: "text-violet-400" };
  if (clipKind === "body-effect")
    return { icon: Sparkles, label: "Body Effect", color: "text-violet-400" };
  if (clipKind === "animated-overlay")
    return {
      icon: Sparkles,
      label: "Animated Overlay",
      color: "text-violet-400",
    };

  switch (assetType || clipKind) {
    case "video":
      return { icon: TrackVideoIcon, label: "Video", color: "text-blue-400" };
    case "audio":
      return { icon: TrackAudioIcon, label: "Audio", color: "text-green-400" };
    case "image":
      return { icon: TrackImageIcon, label: "Image", color: "text-amber-400" };
    default:
      return { icon: TrackVideoIcon, label: "Clip", color: "text-text-muted" };
  }
}

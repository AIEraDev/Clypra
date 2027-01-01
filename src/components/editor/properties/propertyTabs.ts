import { getClipCapabilities, type ClipCapabilityContext } from "@/core/capabilities/capabilityRegistry";
import type { ClipKind } from "@/types";
import type { PropertyTabsType } from "./types";
import { AUDIO_TABS, IMAGE_TABS, TEXT_TABS, VIDEO_TABS } from "./data";

/** Select the inspector's presentation tabs from the core clip capability policy. */
export function getVisiblePropertyTabs(
  clipKind: ClipKind | undefined,
  context: ClipCapabilityContext = {},
): PropertyTabsType[] {
  if (!clipKind) return [];

  const capabilities = getClipCapabilities(clipKind, context);
  if (capabilities.text) {
    return context.isCaption ? TEXT_TABS.filter((tab) => tab.id === "text") : TEXT_TABS;
  }
  if (clipKind === "audio") return AUDIO_TABS;
  if (clipKind === "video" || clipKind === "compound") {
    return VIDEO_TABS.filter((tab) => tab.id !== "audio" || capabilities.audio);
  }
  if (clipKind === "adjustment") return VIDEO_TABS.filter((tab) => tab.id === "adjust");
  if (
    clipKind === "image" || clipKind === "sticker" ||
    clipKind === "animated-overlay" || clipKind === "smart-overlay"
  ) {
    return IMAGE_TABS;
  }
  return [];
}

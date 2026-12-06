import { Wand2, SlidersHorizontal, Shuffle } from "lucide-react";
import type { FeaturePlaceholderProps } from "@/components/ui/FeaturePlaceholder";

const openExternalUrl = async (url: string) => {
  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (isTauri) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
      return;
    } catch (e) {
      console.error("Tauri openUrl failed, falling back to window.open", e);
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
};

/**
 * One config object per unfinished tab. When a tab's real panel ships,
 * delete its entry and the fallback below stops applying to it.
 */
export const SIDEBAR_PLACEHOLDERS: Record<string, FeaturePlaceholderProps> = {};

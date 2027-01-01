import { getFontLoader, type FontDescriptor } from "./FontLoader";
import { requestPreviewRepaint } from "@/core/preview/previewRepaintCoordinator";

const pending = new Set<string>();

/** Start loading on selection/hover. Repaint once a previously missing face is ready. */
export function preloadCaptionFont(descriptor: FontDescriptor): void {
  const loader = getFontLoader();
  if (!descriptor.family || loader.isLoaded(descriptor)) return;
  const key = JSON.stringify([descriptor.family, descriptor.weight ?? 400, descriptor.style ?? "normal"]);
  if (pending.has(key)) return;
  pending.add(key);
  void loader.ensureFont(descriptor).then((result) => {
    if (result.loaded) requestPreviewRepaint("caption-font-ready", "layer");
  }).catch(() => {
    // The preview keeps its fallback if the face is unavailable.
  }).finally(() => pending.delete(key));
}

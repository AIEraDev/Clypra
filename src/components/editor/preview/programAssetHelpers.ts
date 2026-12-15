import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import { ensureNativeFontsRegistered } from "@/core/fonts/nativeFontRegistry";

export async function reRegisterNativeBridgeAssets(
  request: NativeFrameRequest,
  nativeRasterBridge: {
    reregister: (references: NonNullable<NativeFrameRequest["project"]["rasterLayers"]>) => Promise<boolean>;
  },
): Promise<boolean> {
  const references = request.project.rasterLayers ?? [];
  if (references.length === 0) return false;
  const bridgeReferences = references.filter(
    (reference) =>
      reference.isText ||
      reference.assetId.startsWith("native-text:") ||
      reference.assetId.startsWith("native-background:") ||
      reference.assetId.startsWith("native-image:") ||
      reference.assetId.startsWith("native-sticker:") ||
      reference.assetId.startsWith("native-drawing:") ||
      reference.assetId.startsWith("native-smart-overlay:"),
  );
  if (bridgeReferences.length === 0) return false;
  return nativeRasterBridge.reregister(bridgeReferences);
}

export async function ensureNativeRequestFonts(
  request: NativeFrameRequest,
): Promise<void> {
  const fontIds = (request.project.textLayers ?? []).map(
    (layer) => layer.fontId,
  );
  if (fontIds.length === 0) return;
  try {
    await ensureNativeFontsRegistered(fontIds);
  } catch (error) {
    console.error("[native-preview] font-registration-failed", {
      fontIds,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

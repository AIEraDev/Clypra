import type { EvaluatedScene } from "@/core/evaluation/types";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import type { CanvasPaintDiagnostics } from "@/components/editor/preview/nativeTextPreview";
import type { NativeRasterCacheStatus } from "@/core/render/nativeRasterBridge";

export type PreviewAuditSurface = "canvas" | "native";

export interface PreviewRenderAuditInput {
  requestId: string;
  generation: number;
  targetTime: number;
  surface: PreviewAuditSurface;
  scene: EvaluatedScene;
  nativeRequest?: NativeFrameRequest | null;
  canvas?: CanvasPaintDiagnostics;
  nativeTextCache?: Record<string, NativeRasterCacheStatus>;
  presented: boolean;
  presentedTimestamp: number | null;
  skippedReason: string | null;
}

export interface PreviewRenderAuditRecord {
  requestId: string;
  generation: number;
  targetTime: number;
  surface: PreviewAuditSurface;
  expectedLayerIds: string[];
  expectedLayerIdsByTrack: Record<string, string[]>;
  canvasSubmittedLayerIds: string[];
  nativeSubmittedLayerIds: string[];
  rasterCacheByLayerId: Record<string, string>;
  presented: boolean;
  presentedTimestamp: number | null;
  skippedReason: string | null;
  mismatchLayerIds: string[];
}

function layerIdsByTrack(scene: EvaluatedScene): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const layer of scene.visualLayers) {
    const track = String(layer.trackIndex ?? "untracked");
    (result[track] ??= []).push(layer.layerId);
  }
  return result;
}

function nativeLayerIds(request: NativeFrameRequest | null | undefined): string[] {
  if (!request) return [];
  return [
    ...(request.project.videoLayers ?? []).map((layer) => layer.layerId),
    ...(request.project.textLayers ?? []).map((layer) => layer.layerId),
    ...(request.project.rasterLayers ?? []).flatMap((layer) =>
      layer.layerId ? [layer.layerId] : [],
    ),
    ...(request.project.effectLayers ?? []).flatMap((layer) =>
      layer.layerId ? [layer.layerId] : [],
    ),
  ].filter((layerId): layerId is string => Boolean(layerId));
}

export function buildPreviewRenderAudit(
  input: PreviewRenderAuditInput,
): PreviewRenderAuditRecord {
  const expectedLayerIds = input.scene.visualLayers.map((layer) => layer.layerId);
  const expectedLayerIdsByTrack = layerIdsByTrack(input.scene);
  const canvasSubmittedLayerIds = input.canvas?.submittedLayerIds ?? [];
  const nativeSubmittedLayerIds = nativeLayerIds(input.nativeRequest);
  const submitted =
    input.surface === "native"
      ? new Set(nativeSubmittedLayerIds)
      : new Set(canvasSubmittedLayerIds);

  return {
    requestId: input.requestId,
    generation: input.generation,
    targetTime: input.targetTime,
    surface: input.surface,
    expectedLayerIds,
    expectedLayerIdsByTrack,
    canvasSubmittedLayerIds,
    nativeSubmittedLayerIds,
    rasterCacheByLayerId: {
      ...(input.nativeTextCache ?? {}),
      ...(input.canvas?.cacheByLayerId ?? {}),
    },
    presented: input.presented,
    presentedTimestamp: input.presentedTimestamp,
    skippedReason: input.skippedReason,
    mismatchLayerIds: expectedLayerIds.filter((layerId) => !submitted.has(layerId)),
  };
}

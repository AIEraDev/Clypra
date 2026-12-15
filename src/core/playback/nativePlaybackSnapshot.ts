import type { NativeFrameRequest } from "@/lib/platform/nativeCore";

/**
 * Identities used by the retained Rust playback path.
 *
 * The full key is used for frame/cache identity. The render-graph key below
 * decides "does the native worker need a graph update". Both capture the
 * hardware video stream decoding configuration, canvas format, and transition
 * graph.
 *
 * Overlay layers (text, stickers, and dynamic rasters) are composited on
 * top of decoded video frames and are driven dynamically per-frame via
 * NativePlaybackFrameDemand. Effect packs are different: their target media
 * layer and pixel parameters are part of the rendered frame identity, so
 * their complete per-frame identity is included in the full key without
 * affecting overlay-only updates.
 */
function buildNativePlaybackIdentity(
  request: NativeFrameRequest,
  includeEffectLocalTime: boolean,
): string {
  const project = request.project;

  return JSON.stringify({
    contractVersion: request.contractVersion,
    renderGraphVersion: request.renderGraphVersion,
    outputWidth: request.outputWidth,
    outputHeight: request.outputHeight,
    quality: request.quality,
    colorPolicy: request.colorPolicy,
    compareWipeX: request.compareWipeX ?? null,
    project: {
      schemaVersion: project.schemaVersion,
      frameRate: project.frameRate,
      canvasWidth: project.canvasWidth,
      canvasHeight: project.canvasHeight,
      clearColor: project.clearColor,
      videoLayers: project.videoLayers
        .filter((layer) => !layer.layerId?.endsWith(":subject-cutout"))
        .map((layer) => ({
          layerId: layer.layerId,
          assetId: layer.assetId,
          videoPath: layer.videoPath,
          colorGrade: layer.colorGrade ?? null,
        })),
      transition: project.transition
        ? {
            outgoingLayer: project.transition.outgoingLayer,
            incomingLayer: project.transition.incomingLayer,
            transitionType: project.transition.transitionType,
          }
        : null,
      effectPacks: (project.effectPacks ?? []).map((pack) => ({
        layerId: pack.layerId,
        id: pack.id,
        sha256: pack.sha256,
        params: pack.params,
        duration: pack.duration,
        ...(includeEffectLocalTime ? { progress: pack.progress, localTime: pack.time } : {}),
      })),
    },
  });
}

/**
 * Full per-frame cache identity. Effect local time is intentionally included
 * so a frame rendered at a different point in a pack cannot reuse pixels from
 * another point in the effect.
 */
export function buildNativePlaybackSnapshotKey(request: NativeFrameRequest): string {
  return buildNativePlaybackIdentity(request, true);
}

/**
 * Identity for the retained Rust playback render graph. Effect local time and
 * progress are demand-time values; changing them must not trigger a graph
 * update and lookahead restart on every playback frame.
 */
export function buildNativePlaybackRenderGraphKey(
  request: NativeFrameRequest,
): string {
  return buildNativePlaybackIdentity(request, false);
}

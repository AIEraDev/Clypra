import type {
  ActiveSnapGuides,
  DragGeometry,
} from "@/core/interactions/TransformController";
import { resolveTextPresentationGeometry } from "@/core/render/textPresentationGeometry";
import type {
  NativeFrameRequest,
  NativeRasterLayerSnapshot,
} from "@/lib/platform/nativeCore";
import {
  NATIVE_EDITOR_GUIDE_PIXEL_ASSET_ID,
  resolveSnapGuidePositions,
} from "./nativeEditorOverlay";

export interface DragPreviewGuideOptions {
  activeGuides?: ActiveSnapGuides | null;
  guidePixelReady?: boolean;
  previewScale?: number;
}

export interface DragPreviewBaseline {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/**
 * Apply a live transform to the already-registered native raster layer.
 *
 * This intentionally changes only compositor geometry. Text pixels, raster
 * dimensions, asset IDs, and the native render graph remain untouched while a
 * pointer gesture is active. A missing raster asset returns null so callers
 * can safely use the existing full-render fallback for legacy SDF text.
 */
export function buildDragPreviewRequest(
  request: NativeFrameRequest,
  layerId: string,
  baseline: DragPreviewBaseline,
  geometry: DragGeometry,
  requestId: string,
  generation: number,
  options?: DragPreviewGuideOptions,
): NativeFrameRequest | null {
  const scaleX = geometry.width / Math.max(1, baseline.width);
  const scaleY = geometry.height / Math.max(1, baseline.height);
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY)) return null;

  const isResizing =
    Math.abs(geometry.width - baseline.width) > 0.5 ||
    Math.abs(geometry.height - baseline.height) > 0.5;
  const replaceStretchedSelectionOverlay =
    isResizing &&
    Math.abs(geometry.rotation) < 0.01 &&
    Boolean(options?.guidePixelReady);

  let matchedRaster = false;
  // Keep the native selection outline in the demand. The native preview surface
  // is above the WebView, so removing this full-canvas raster makes the box
  // disappear until the pointer-up full render. Map the retained asset around
  // the active clip center instead of dropping it or rasterizing every move; on
  // unrotated resize when the guide pixel is ready, replace the stretched canvas
  // with 4 crisp unstretched border quads.
  const rasterLayers = (request.project.rasterLayers ?? [])
    .filter((layer) => {
      if (layer.layerId?.startsWith("native-editor-guide-")) return false;
      if (layer.layerId === "native-editor-overlay" && replaceStretchedSelectionOverlay) {
        return false;
      }
      return true;
    })
    .map((layer) => {
      if (layer.layerId === "native-editor-overlay") {
        const displayWidth = layer.displayWidth ?? layer.width;
        const displayHeight = layer.displayHeight ?? layer.height;
        const sourceCenterX = layer.x + displayWidth / 2;
        const sourceCenterY = layer.y + displayHeight / 2;
        const baselineCenterX = baseline.x + baseline.width / 2;
        const baselineCenterY = baseline.y + baseline.height / 2;
        const scaledOffsetX =
          (baselineCenterX - sourceCenterX) * scaleX;
        const scaledOffsetY =
          (baselineCenterY - sourceCenterY) * scaleY;
        const rotationDelta =
          ((geometry.rotation - baseline.rotation) * Math.PI) / 180;
        const cos = Math.cos(rotationDelta);
        const sin = Math.sin(rotationDelta);
        const mappedOffsetX =
          scaledOffsetX * cos - scaledOffsetY * sin;
        const mappedOffsetY =
          scaledOffsetX * sin + scaledOffsetY * cos;
        const nextDisplayWidth = displayWidth * scaleX;
        const nextDisplayHeight = displayHeight * scaleY;
        const nextClipCenterX = geometry.x + geometry.width / 2;
        const nextClipCenterY = geometry.y + geometry.height / 2;
        const nextLayerCenterX = nextClipCenterX - mappedOffsetX;
        const nextLayerCenterY = nextClipCenterY - mappedOffsetY;

        return {
          ...layer,
          x: nextLayerCenterX - nextDisplayWidth / 2,
          y: nextLayerCenterY - nextDisplayHeight / 2,
          displayWidth: nextDisplayWidth,
          displayHeight: nextDisplayHeight,
          rotation:
            (layer.rotation ?? 0) + geometry.rotation - baseline.rotation,
        };
      }

      // Retained kinetic rasters append the beat ID to the caption proxy ID.
      if (layer.layerId !== layerId && !layer.layerId?.startsWith(`${layerId}:`)) return layer;
      matchedRaster = true;

      const displayWidth = layer.displayWidth ?? layer.width;
      const displayHeight = layer.displayHeight ?? layer.height;
      const offsetX = layer.x - baseline.x;
      const offsetY = layer.y - baseline.y;

      if (layer.isText) {
        // Text rasters are positioned by rotating their cropped draw quad around
        // the layout-box pivot. Reconstruct the unrotated draw center from the
        // last native snapshot, scale its layout-relative offset, then resolve
        // the new quad through the same geometry contract as the full raster
        // bridge. Raw x/y scaling leaves the raster box behind when text is
        // resized or rotated during the gesture.
        const currentCenterX = layer.x + displayWidth / 2;
        const currentCenterY = layer.y + displayHeight / 2;
        const baselinePivotX = baseline.x + baseline.width / 2;
        const baselinePivotY = baseline.y + baseline.height / 2;
        const radians = (-baseline.rotation * Math.PI) / 180;
        const rotatedOffsetX = currentCenterX - baselinePivotX;
        const rotatedOffsetY = currentCenterY - baselinePivotY;
        const unrotatedOffsetX =
          rotatedOffsetX * Math.cos(radians) -
          rotatedOffsetY * Math.sin(radians);
        const unrotatedOffsetY =
          rotatedOffsetX * Math.sin(radians) +
          rotatedOffsetY * Math.cos(radians);
        const nextDisplayWidth = displayWidth * scaleX;
        const nextDisplayHeight = displayHeight * scaleY;
        const nextPivotX = geometry.x + geometry.width / 2;
        const nextPivotY = geometry.y + geometry.height / 2;
        const nextUnrotatedCenterX =
          nextPivotX + unrotatedOffsetX * scaleX;
        const nextUnrotatedCenterY =
          nextPivotY + unrotatedOffsetY * scaleY;
        const presentation = resolveTextPresentationGeometry(
          {
            x: geometry.x,
            y: geometry.y,
            width: geometry.width,
            height: geometry.height,
            rotation: geometry.rotation,
          },
          {
            x: nextUnrotatedCenterX - nextDisplayWidth / 2,
            y: nextUnrotatedCenterY - nextDisplayHeight / 2,
            width: nextDisplayWidth,
            height: nextDisplayHeight,
          },
        );

        return {
          ...layer,
          x: presentation.drawX,
          y: presentation.drawY,
          displayWidth: nextDisplayWidth,
          displayHeight: nextDisplayHeight,
          rotation: layer.layerId === layerId
            ? geometry.rotation
            : (layer.rotation ?? 0) + geometry.rotation - baseline.rotation,
        };
      }

      return {
        ...layer,
        x: geometry.x + offsetX * scaleX,
        y: geometry.y + offsetY * scaleY,
        displayWidth: displayWidth * scaleX,
        displayHeight: displayHeight * scaleY,
        rotation: geometry.rotation,
      };
    });

  let matchedVideo = false;
  const videoLayers = request.project.videoLayers.map((layer) => {
    if (layer.layerId !== layerId) return layer;
    matchedVideo = true;
    return {
      ...layer,
      x: geometry.x,
      y: geometry.y,
      width: geometry.width,
      height: geometry.height,
      rotation: geometry.rotation,
    };
  });

  let matchedText = false;
  const textLayers = (request.project.textLayers ?? []).map((layer) => {
    if (layer.layerId !== layerId) return layer;
    matchedText = true;
    return {
      ...layer,
      x: geometry.x,
      y: geometry.y,
      rotation: geometry.rotation,
    };
  });

  // Native SDF text has no compact width/height demand fields. Moving and
  // rotating it is safe, but resizing must fall back to the full request so
  // its authored text box remains correct.
  const canResizeInPlace = matchedRaster || matchedVideo;
  if ((!matchedVideo && !matchedRaster && !matchedText) || (isResizing && !canResizeInPlace)) {
    return null;
  }

  const nextRasterLayers: NativeRasterLayerSnapshot[] = [...rasterLayers];
  const lineThickness = Math.max(
    1,
    Math.min(8, Math.round(1.5 / Math.max(0.05, options?.previewScale ?? 1))),
  );
  if (replaceStretchedSelectionOverlay) {
    const borderLayers: Array<[string, number, number, number, number]> = [
      ["top", geometry.x, geometry.y, Math.max(1, geometry.width), lineThickness],
      [
        "bottom",
        geometry.x,
        geometry.y + geometry.height - lineThickness,
        Math.max(1, geometry.width),
        lineThickness,
      ],
      ["left", geometry.x, geometry.y, lineThickness, Math.max(1, geometry.height)],
      [
        "right",
        geometry.x + geometry.width - lineThickness,
        geometry.y,
        lineThickness,
        Math.max(1, geometry.height),
      ],
    ];
    for (const [edge, bx, by, bw, bh] of borderLayers) {
      nextRasterLayers.push({
        layerId: `native-editor-guide-box-${edge}`,
        assetId: NATIVE_EDITOR_GUIDE_PIXEL_ASSET_ID,
        width: 1,
        height: 1,
        displayWidth: bw,
        displayHeight: bh,
        x: bx,
        y: by,
        rotation: 0,
        opacity: 0.95,
        zIndex: 10000,
        blendMode: "normal",
      });
    }
  }
  if (options?.guidePixelReady && options.activeGuides) {
    const canvasWidth = request.project.canvasWidth || 1920;
    const canvasHeight = request.project.canvasHeight || 1080;
    const { vertical, horizontal } = resolveSnapGuidePositions(
      options.activeGuides,
      canvasWidth,
      canvasHeight,
    );
    vertical.forEach((gx, idx) => {
      nextRasterLayers.push({
        layerId: `native-editor-guide-x-${idx}`,
        assetId: NATIVE_EDITOR_GUIDE_PIXEL_ASSET_ID,
        width: 1,
        height: 1,
        displayWidth: lineThickness,
        displayHeight: canvasHeight,
        x: Math.max(0, Math.min(canvasWidth - lineThickness, gx - lineThickness / 2)),
        y: 0,
        rotation: 0,
        opacity: 0.92,
        zIndex: 10001,
        blendMode: "normal",
      });
    });
    horizontal.forEach((gy, idx) => {
      nextRasterLayers.push({
        layerId: `native-editor-guide-y-${idx}`,
        assetId: NATIVE_EDITOR_GUIDE_PIXEL_ASSET_ID,
        width: 1,
        height: 1,
        displayWidth: canvasWidth,
        displayHeight: lineThickness,
        x: 0,
        y: Math.max(0, Math.min(canvasHeight - lineThickness, gy - lineThickness / 2)),
        rotation: 0,
        opacity: 0.92,
        zIndex: 10001,
        blendMode: "normal",
      });
    });
  }

  return {
    ...request,
    requestId,
    generation,
    // This is an exact same-frame transform update, not a timeline scrub or
    // discrete seek. Keeping it out of the scrub and explicit-lifecycle lanes
    // prevents Rust from preempting decode or emitting per-tick IPC events.
    mode: "transformDrag",
    isScrubbing: false,
    project: {
      ...request.project,
      videoLayers,
      rasterLayers: nextRasterLayers,
      ...(request.project.textLayers ? { textLayers } : {}),
    },
  };
}

/**
 * Dispatches a paused transform-drag update directly into the coalescing
 * single-flight IPC queue when the session is active and no full renderLoop
 * pass is in flight, bypassing 30Hz/60Hz requestAnimationFrame quantization.
 * Falls back to marking dirty + scheduling the next RAF tick otherwise.
 */
export function dispatchDragGeometryFrame(params: {
  isActive: boolean;
  renderInFlight: boolean;
  submitTransformOnlyDragFrame: () => boolean;
  markForceRender: () => void;
  scheduleNextFrame: () => void;
}): boolean {
  if (
    params.isActive &&
    !params.renderInFlight &&
    params.submitTransformOnlyDragFrame()
  ) {
    return true;
  }
  params.markForceRender();
  params.scheduleNextFrame();
  return false;
}

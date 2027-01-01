/**
 * Transform Utilities
 *
 * Pure functions for transform geometry, hit testing, and clip bounds resolution.
 * Extracted from TransformOverlay so they can be used by the native GPU overlay
 * pipeline (nativeEditorOverlay.ts) without importing React components.
 */

import { isClipActiveAtTime } from "@/lib/timeline/timelineClip";
import {
  resolveConform,
  resolveTextTemplateArtifact,
} from "@clypra-studio/engine";
import { resolveCaptionAppearance } from "@/features/subtitles/resolveCaptionAppearance";
import {
  calculateTextClipAuthoredSize,
  resolveTextClipContentTransform,
} from "@/lib/text/textClip";
import { calculateOptimalTemplateLayout } from "@/core/render/templateScale";
import { toCompositorClip } from "@/core/timeline/adapter";
import { compareCompositorClips } from "@/core/compositor/ordering";
import { evaluateVisualPropertyKeyframes } from "@/core/evaluation/animation";
import { fitDrawingStrokesToBounds } from "@/core/drawing/drawingGeometry";
import { hitTestClip, type ViewportTransform } from "@/lib/utils/coordinateSystem";
import { canvasToScreen } from "@/lib/utils/coordinateSystem";
import type { Clip, TextClip, Track, TransformHandle, TransformState } from "@/types";
import type { CompositorClip } from "@/core/compositor/types";
import type { ActiveSnapGuides, DragGeometry } from "@/core/interactions";
import type { CornerResizePrimaryAxis } from "@/components/editor/transform/calculator";
import {
  getActiveSessionOrNull,
} from "@/core/runtime/ProjectSession";
import {
  type ProgramPreviewPresenter,
} from "@/components/editor/preview/programPreviewPresenterState";
import { getTextVisualSnapshot } from "@/core/render/textVisualSnapshotRegistry";

export { isClipActiveAtTime };

export function shouldScaleTextFontForHandle(handle: TransformHandle): boolean {
  return handle !== "move" && handle !== "rotate";
}

/**
 * Choose resize affordances that cannot overlap on a compact selection.
 *
 * The selection border remains the move target at every size. Keeping all
 * eight handles on a tiny text box makes their hit regions compete, causing a
 * pointer near one handle to unpredictably begin another transform. Clypra
 * uses corner handles as its sole resize affordance; side/midpoint handles
 * are intentionally omitted so compact text never falls back to ambiguous
 * axis-only controls.
 */
export function getVisibleTransformHandles(
  _width: number,
  _height: number,
): readonly TransformHandle[] {
  return ["nw", "ne", "sw", "se"];
}

/** Keep corner hit targets distinct without changing selected geometry. */
export function getCompactCornerOutset(
  width: number,
  height: number,
): { x: number; y: number } {
  const minimumCornerSeparation = 28;
  return {
    x: Math.max(0, (minimumCornerSeparation - width) / 2),
    y: Math.max(0, (minimumCornerSeparation - height) / 2),
  };
}

/**
 * Keep the visible corner affordance proportional to compact selections while
 * retaining a stable, accessible pointer hit target around it.
 *
 * The returned value is in displayed pixels. Both the DOM interaction overlay
 * and the native raster overlay use this helper so presenter handoffs do not
 * change the apparent handle size.
 */
export function getTransformHandleDiameter(
  width: number,
  height: number,
): number {
  const compactDimension = Math.min(Math.max(0, width), Math.max(0, height));
  return Math.max(4, Math.min(10, compactDimension * 0.12));
}

export function calculateTextResizeFontSize(
  startFontSize: number,
  handle: TransformHandle,
  startTransform: { width: number; height: number },
  nextTransform: { width?: number; height?: number },
  primaryAxis?: CornerResizePrimaryAxis,
): number {
  const scale = calculateTextResizeScale(
    handle,
    startTransform,
    nextTransform,
    primaryAxis,
  );
  return Math.max(10, Math.min(1000, Math.round(startFontSize * scale)));
}

export function calculateTextResizeScale(
  handle: TransformHandle,
  startTransform: { width: number; height: number },
  nextTransform: { width?: number; height?: number },
  primaryAxis?: CornerResizePrimaryAxis,
): number {
  const startWidth = Math.max(1, startTransform.width);
  const startHeight = Math.max(1, startTransform.height);
  const nextWidth = nextTransform.width ?? startTransform.width;
  const nextHeight = nextTransform.height ?? startTransform.height;

  let scale = 1;
  if (handle === "e" || handle === "w") {
    scale = nextWidth / startWidth;
  } else if (handle === "n" || handle === "s") {
    scale = nextHeight / startHeight;
  } else if (
    handle === "nw" ||
    handle === "ne" ||
    handle === "sw" ||
    handle === "se"
  ) {
    const widthScale = nextWidth / startWidth;
    const heightScale = nextHeight / startHeight;
    scale = primaryAxis === "y"
      ? heightScale
      : primaryAxis === "x"
        ? widthScale
        : Math.abs(widthScale - 1) >= Math.abs(heightScale - 1)
          ? widthScale
          : heightScale;
  }

  return Math.max(0.01, scale);
}

export function calculateScaledTextTransform(
  handle: TransformHandle,
  startTransform: { x: number; y: number; width: number; height: number },
  nextTransform: Partial<Clip>,
  scale: number,
): Partial<Clip> {
  if (!shouldScaleTextFontForHandle(handle)) return nextTransform;

  const centerX = startTransform.x + startTransform.width / 2;
  const centerY = startTransform.y + startTransform.height / 2;
  const scaledWidth = startTransform.width * scale;
  const scaledHeight = startTransform.height * scale;

  if (handle === "e" || handle === "w") {
    return {
      ...nextTransform,
      height: scaledHeight,
      y: centerY - scaledHeight / 2,
    };
  }

  if (handle === "n" || handle === "s") {
    return {
      ...nextTransform,
      width: scaledWidth,
      x: centerX - scaledWidth / 2,
    };
  }

  return {
    ...nextTransform,
    x: centerX - scaledWidth / 2,
    y: centerY - scaledHeight / 2,
    width: scaledWidth,
    height: scaledHeight,
  };
}

export function buildTransformStartClip(
  selectedClip: Clip,
  activeTransform: TransformState,
): Clip {
  return {
    ...selectedClip,
    ...activeTransform.startTransform,
    id: activeTransform.clipId,
    aspectRatioLocked: activeTransform.aspectRatioLocked,
    sourceAspectRatio: activeTransform.sourceAspectRatio,
  };
}

/**
 * Convert the controller's canvas-space geometry into an imperative transform
 * for the already-mounted selection box. The box keeps its React-rendered
 * starting bounds; only this CSS custom property changes during a drag.
 */
export interface CanvasVisualBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * Optional canvas-space pivot supplied by a raster presenter. A tight text
   * box can be offset within its texture, so rotating around its own centre
   * would visibly diverge from the compositor.
   */
  pivotX?: number;
  pivotY?: number;
  /** Diagnostic-only origin; emitted once when a text transform begins. */
  source?:
    | "browser-tight"
    | "native-tight"
    | "kinetic-caption"
    | "authored-fallback"
    | "layout-box";
}

/**
 * A kinetic caption's rendered beats can move away from the flat cue layout.
 * Use the retained beat union as its live selection and hit-test proxy so the
 * user's pointer follows the pixels currently on the preview.
 */
function resolveKineticCaptionVisualBounds(
  clip: Clip,
  presenter: ProgramPreviewPresenter | null = null,
): CanvasVisualBounds | undefined {
  if (clip.kind !== "text" || (clip as TextClip).textRole !== "caption" ||
      !(clip as TextClip).captionGroupId) return undefined;
  const nativeSnapshot = getActiveSessionOrNull()?.nativeRasterBridge?.getTextVisualSnapshot(clip.id);
  const browserSnapshot = getTextVisualSnapshot(clip.id);
  const snapshot = presenter === "native-surface"
    ? nativeSnapshot
    : presenter === "dom-canvas"
      ? browserSnapshot
      : nativeSnapshot ?? browserSnapshot;
  if (!snapshot || snapshot.displayWidth <= 0 || snapshot.displayHeight <= 0) return undefined;
  return {
    x: snapshot.x,
    y: snapshot.y,
    width: snapshot.displayWidth,
    height: snapshot.displayHeight,
    pivotX: snapshot.pivotX,
    pivotY: snapshot.pivotY,
    source: "kinetic-caption",
  };
}

/**
 * Maps the authored geometry that is sent to the preview renderer to the
 * larger visual bounds used by the selection overlay. Plain point text can
 * have raster bleed outside its authored box; that bleed is presentation
 * metadata, never a transform to commit back to the clip.
 */
export function resolveVisualDragGeometry(
  geometry: DragGeometry,
  startTransform: TransformState["startTransform"],
  visualStart?: CanvasVisualBounds,
): CanvasVisualBounds {
  if (!visualStart) {
    return geometry;
  }

  const scaleX = geometry.width / Math.max(1, startTransform.width);
  const scaleY = geometry.height / Math.max(1, startTransform.height);
  return {
    x:
      geometry.visualX ??
      geometry.x + (visualStart.x - startTransform.x) * scaleX,
    y:
      geometry.visualY ??
      geometry.y + (visualStart.y - startTransform.y) * scaleY,
    width: visualStart.width * scaleX,
    height: visualStart.height * scaleY,
  };
}

/**
 * Resolves the actual rendered visual bounds of a clip on the canvas.
 * For video clips with conform, calculates post-conform fitted dimensions.
 * For text-template clips, resolves the tight visual bounding box of the rendered
 * template badge (from NativeRasterBridge's raster snapshot or template node bounds)
 * instead of full-canvas clip dimensions.
 */
export function resolveClipVisualBounds(
  clip: Clip,
  canvasWidth?: number,
  canvasHeight?: number,
  presenter: ProgramPreviewPresenter | null = null,
  currentTime?: number,
): CanvasVisualBounds {
  let x = clip.x;
  let y = clip.y;
  let width = clip.width;
  let height = clip.height;

  const vkf = clip.visualKeyframes;
  if (currentTime !== undefined && vkf) {
    const offset = Math.max(0, currentTime - clip.startTime);
    if (vkf.width?.length) {
      width = evaluateVisualPropertyKeyframes(
        vkf.width,
        offset,
        clip.width,
        clip.duration,
      );
    }
    if (vkf.height?.length) {
      height = evaluateVisualPropertyKeyframes(
        vkf.height,
        offset,
        clip.height,
        clip.duration,
      );
    }
    if (vkf.x?.length) {
      x = evaluateVisualPropertyKeyframes(vkf.x, offset, clip.x, clip.duration);
    } else if (vkf.width?.length && clip.width) {
      const centerX = clip.x + clip.width / 2;
      x = centerX - width / 2;
    }
    if (vkf.y?.length) {
      y = evaluateVisualPropertyKeyframes(vkf.y, offset, clip.y, clip.duration);
    } else if (vkf.height?.length && clip.height) {
      const centerY = clip.y + clip.height / 2;
      y = centerY - height / 2;
    }
  }

  if (clip.kind === "drawing") {
    if (
      canvasWidth &&
      canvasHeight &&
      x === 0 &&
      y === 0 &&
      width >= canvasWidth &&
      height >= canvasHeight &&
      Array.isArray(clip.drawingStrokes) &&
      clip.drawingStrokes.length > 0
    ) {
      const fitted = fitDrawingStrokesToBounds(
        clip.drawingStrokes,
        { x, y, width, height },
        [],
        canvasWidth,
        canvasHeight,
      );
      return fitted.bounds;
    }
    return { x, y, width, height };
  }

  const kineticCaptionBounds = resolveKineticCaptionVisualBounds(clip, presenter);
  if (kineticCaptionBounds) return kineticCaptionBounds;

  // Generated captions may retain a legacy templateId for their visual preset.
  // That identifier must not make the selection box use template-artboard
  // dimensions. Fit untouched captions to measured text content; after a user
  // transform adds authored base dimensions, keep those dimensions stable.
  if (
    clip.kind === "text" &&
    (clip as TextClip).textRole === "caption" &&
    canvasWidth &&
    canvasHeight &&
    (clip as TextClip).baseWidth == null &&
    (clip as TextClip).baseHeight == null &&
    !clip.visualKeyframes?.x?.length &&
    !clip.visualKeyframes?.y?.length &&
    !clip.visualKeyframes?.width?.length &&
    !clip.visualKeyframes?.height?.length
  ) {
    const resolved = resolveTextClipContentTransform(
      clip as TextClip,
      canvasWidth,
      canvasHeight,
      "caption-selection-bounds",
    );
    return {
      x: resolved.x,
      y: resolved.y,
      width: resolved.width,
      height: resolved.height,
      pivotX: resolved.x + resolved.width / 2,
      pivotY: resolved.y + resolved.height / 2,
      source: "authored-fallback",
    };
  }

  if (
    canvasWidth &&
    canvasHeight &&
    clip.conform &&
    clip.conform.sourceWidth &&
    clip.conform.sourceHeight
  ) {
    // Only use conform-derived bounds when the user has NOT manually scaled
    // and keyframes do not override transform geometry.
    // Once the user touches the Scale slider, `baseWidth` is written to the
    // clip — that signals that clip.x/y/width/height are authoritative and
    // must not be silently overridden by resolveConform(). This mirrors the
    // identical guard added to the evaluator so the overlay and the rendered
    // frame always show the same bounding box.
    const hasManualScale = (clip as any).baseWidth != null;
    const hasKeyframes = Boolean(
      vkf?.x?.length ||
      vkf?.y?.length ||
      vkf?.width?.length ||
      vkf?.height?.length,
    );
    if (!hasManualScale && !hasKeyframes) {
      const resolved = resolveConform(
        {
          ...clip.conform,
          userScale: clip.conform.userScale ?? 1,
          userOffsetX: clip.conform.userOffsetX ?? 0,
          userOffsetY: clip.conform.userOffsetY ?? 0,
        },
        canvasWidth,
        canvasHeight,
      );
      if (resolved) {
        x = resolved.x;
        y = resolved.y;
        width = resolved.width;
        height = resolved.height;
      }
    }
    return { x, y, width, height };
  }

  if (
    (clip.kind === "text-template" ||
      (clip.templateSnapshot && (clip as TextClip).textRole !== "caption")) &&
    canvasWidth &&
    canvasHeight
  ) {
    // 1. Resolve artifact to inspect template authored dimensions vs clip dimensions
    const artifact =
      resolveTextTemplateArtifact(clip.templateSnapshot || (clip as any)) ??
      ((clip.templateSnapshot as any)?.document?.nodes
        ? (clip.templateSnapshot as any)
        : (clip as any)?.document?.nodes
          ? (clip as any)
          : null);

    const docWidth = Math.max(
      1,
      Math.round(Number(artifact?.document?.canvas?.width) || 1920),
    );
    const docHeight = Math.max(
      1,
      Math.round(Number(artifact?.document?.canvas?.height) || 1080),
    );

    // A template clip is full-artboard (unbounded) if it spans the full authoring artboard
    // or the full canvas, starting at (0, 0).
    const isFullArtboard =
      clip.x === 0 &&
      clip.y === 0 &&
      ((clip.width >= docWidth && clip.height >= docHeight) ||
        (clip.width >= canvasWidth && clip.height >= canvasHeight) ||
        (clip.width === 1920 && clip.height === 1080));

    // If the active nativeRasterBridge has a rendered snapshot for this template,
    // use its exact cropped/positioned quad so selection handles wrap the
    // visible template pixels (even when the worker crops offsetX/offsetY).
    const snapshot =
      getActiveSessionOrNull()?.nativeRasterBridge?.getTextSnapshot(clip.id);
    if (
      snapshot &&
      typeof snapshot.x === "number" &&
      typeof snapshot.y === "number" &&
      typeof snapshot.displayWidth === "number" &&
      snapshot.displayWidth > 0 &&
      typeof snapshot.displayHeight === "number" &&
      snapshot.displayHeight > 0
    ) {
      return {
        x: snapshot.x,
        y: snapshot.y,
        width: snapshot.displayWidth,
        height: snapshot.displayHeight,
      };
    }

    // If already content-bounded and no rendered snapshot is available yet,
    // return clip dimensions directly.
    if (!isFullArtboard && clip.width > 0 && clip.height > 0) {
      return { x: clip.x, y: clip.y, width: clip.width, height: clip.height };
    }

    // 3. Fallback: estimate from template artifact node bounds under uniform scaling
    if (artifact?.document?.nodes && artifact.document.nodes.length > 0) {
      const layout = calculateOptimalTemplateLayout(
        artifact,
        canvasWidth,
        canvasHeight,
        clip.templateControlValues,
      );
      console.log(
        "[TransformOverlay:VisualBounds] fallback: calculated optimal template layout",
        {
          clipId: clip.id,
          contentBounds: layout.contentBounds,
        },
      );
      return {
        x: layout.contentBounds.x,
        y: layout.contentBounds.y,
        width: layout.contentBounds.width,
        height: layout.contentBounds.height,
      };
    }
  }

  // Text selection is the editor layout object, never a cropped raster's ink
  // bounds. Underline, italic overhang, and presenter switches may change the
  // uploaded pixels, but must not change resize handles or the rotation pivot.
  if (clip.kind === "text") {
    return {
      x,
      y,
      width,
      height,
      pivotX: x + width / 2,
      pivotY: y + height / 2,
      source: "layout-box",
    };
  }

  return { x, y, width, height };
}

/**
 * Hit-testing may use the live measured point-text bounds, while transform
 * commits continue to use the authored layout box. This keeps visible glyphs
 * clickable without changing the coordinate system used for movement or
 * resize deltas.
 */
export function resolveClipHitTestBounds(
  clip: Clip,
  canvasWidth?: number,
  canvasHeight?: number,
  currentTime?: number,
  presenter: ProgramPreviewPresenter | null = null,
): CanvasVisualBounds {
  const kineticCaptionBounds = resolveKineticCaptionVisualBounds(clip, presenter);
  if (kineticCaptionBounds) return kineticCaptionBounds;

  if (
    clip.kind === "text" &&
    canvasWidth &&
    canvasHeight &&
    typeof (clip as TextClip).text === "string" &&
    (clip as TextClip).baseWidth == null &&
    (clip as TextClip).baseHeight == null &&
    !clip.visualKeyframes?.x?.length &&
    !clip.visualKeyframes?.y?.length &&
    !clip.visualKeyframes?.width?.length &&
    !clip.visualKeyframes?.height?.length
  ) {
    const resolved = resolveTextClipContentTransform(
      clip as TextClip,
      canvasWidth,
      canvasHeight,
      "preview-hit-test-bounds",
    );
    return {
      x: resolved.x,
      y: resolved.y,
      width: resolved.width,
      height: resolved.height,
    };
  }
  return resolveClipVisualBounds(clip, canvasWidth, canvasHeight, null, currentTime);
}

/**
 * During an active transform the native raster snapshot legitimately changes
 * every pointer frame. The selection box already receives the same movement
 * as an imperative CSS transform, so rebasing its React layout onto that live
 * snapshot would apply the delta twice and make the handles jump. Freeze the
 * visual base captured on pointer-down until the controller ends the gesture.
 */
export function resolveOverlayBaseVisualBounds(
  clip: Clip,
  canvasWidth: number,
  canvasHeight: number,
  activeDragVisualBounds?: CanvasVisualBounds | null,
  presenter: ProgramPreviewPresenter | null = null,
  currentTime?: number,
): CanvasVisualBounds {
  return (
    activeDragVisualBounds ??
    resolveClipVisualBounds(
      clip,
      canvasWidth,
      canvasHeight,
      presenter,
      currentTime,
    )
  );
}

/**
 * Return active clips under a canvas point in compositor order. This is shared
 * by the full-overlay click target and the selected clip's move surface: the
 * latter otherwise intercepts every click inside the selected video and makes
 * text/image layers impossible to select.
 */
export interface HitTestCandidateDiagnostic {
  clip: Clip;
  index: number;
  trackIndex: number;
  role: string | undefined;
  zIndex: number;
  evaluationPriority: number;
  compositorClip: CompositorClip;
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
  };
  hit: boolean;
}

export function getHitTestCandidateDiagnostics(
  clips: readonly Clip[],
  tracks: readonly Track[],
  currentTime: number,
  canvasX: number,
  canvasY: number,
  canvasWidth?: number,
  canvasHeight?: number,
  presenter: ProgramPreviewPresenter | null = null,
): HitTestCandidateDiagnostic[] {
  const interactiveTrackIds = new Set(
    tracks
      .filter((track) => track.visible !== false && track.locked !== true)
      .map((track) => track.id),
  );

  return clips
    .map((clip, index) => ({
      clip,
      index,
      compositorClip: toCompositorClip(clip, tracks),
    }))
    .filter(({ clip }) => {
      if (!interactiveTrackIds.has(clip.trackId)) return false;
      if (
        clip.kind === "audio" ||
        clip.kind === "filter" ||
        clip.kind === "video-effect" ||
        clip.kind === "body-effect"
      ) {
        return false;
      }
      return isClipActiveAtTime(clip, currentTime);
    })
    .map(({ clip, index, compositorClip }) => {
      const visual = resolveClipHitTestBounds(
        clip,
        canvasWidth,
        canvasHeight,
        currentTime,
        presenter,
      );
      const bounds = {
        x: visual.x,
        y: visual.y,
        width: visual.width,
        height: visual.height,
        rotation:
          clip.visualKeyframes?.rotation?.length && currentTime !== undefined
            ? evaluateVisualPropertyKeyframes(
                clip.visualKeyframes.rotation,
                Math.max(0, currentTime - clip.startTime),
                clip.rotation ?? 0,
                clip.duration,
              )
            : (clip.rotation ?? 0),
      };
      return {
        clip,
        index,
        trackIndex: compositorClip.trackIndex,
        role: compositorClip.role,
        zIndex: compositorClip.zIndex,
        evaluationPriority: compositorClip.evaluationPriority,
        compositorClip,
        bounds,
        hit:
          visual.width > 0 &&
          visual.height > 0 &&
          hitTestClip(canvasX, canvasY, bounds),
      };
    })
    .sort((a, b) => {
      // The compositor is the authority for visual stacking. Hit testing
      // must inspect the same foreground-first order as the rendered frame;
      // a second track-index-only ordering drifts when zIndex or semantic
      // compositor metadata is present.
      const compositorOrder = compareCompositorClips(
        b.compositorClip,
        a.compositorClip,
      );
      if (compositorOrder !== 0) return compositorOrder;
      return b.index - a.index;
    });
}

export function getHitTestCandidates(
  clips: readonly Clip[],
  tracks: readonly Track[],
  currentTime: number,
  canvasX: number,
  canvasY: number,
  canvasWidth?: number,
  canvasHeight?: number,
  presenter: ProgramPreviewPresenter | null = null,
): Clip[] {
  return getHitTestCandidateDiagnostics(
    clips,
    tracks,
    currentTime,
    canvasX,
    canvasY,
    canvasWidth,
    canvasHeight,
    presenter,
  )
    .filter(({ hit }) => hit)
    .map(({ clip }) => clip);
}

export function getUpdatedConformForClipBounds(
  clip: Clip,
  newX: number,
  newY: number,
  newWidth: number,
  newHeight: number,
  canvasWidth: number,
  canvasHeight: number,
): any | undefined {
  if (clip.conform && clip.conform.sourceWidth && clip.conform.sourceHeight) {
    const baseConformed = resolveConform(
      { ...clip.conform, userScale: 1, userOffsetX: 0, userOffsetY: 0 },
      canvasWidth,
      canvasHeight,
    );
    if (baseConformed) {
      const userScale = newWidth / baseConformed.width;
      const userOffsetX = newX + newWidth / 2 - canvasWidth / 2;
      const userOffsetY = newY + newHeight / 2 - canvasHeight / 2;
      return {
        ...clip.conform,
        userScale,
        userOffsetX,
        userOffsetY,
      };
    }
  }
  return undefined;
}

/**
 * Typed fields carried by both the old and new transform objects passed to
 * assembleBaseWidthForCommit. Using a concrete interface instead of
 * `Record<string, any>` lets TypeScript verify that only real Clip-transform
 * properties are read or written inside the function.
 */
export interface BaseWidthCommitFields {
  baseWidth?: number;
  baseHeight?: number;
  width?: number;
  height?: number;
}

/**
 * assembleBaseWidthForCommit
 *
 * Pure function extracted from handleMouseUp's baseWidth assembly logic.
 * Ensures the committed TransformClipCommand carries the PRE-DRAG base
 * dimensions for non-text clips, so the property panel's scalePercent
 * (= newWidth / baseWidth) reflects the true ratio rather than always
 * resolving to 100%.
 *
 * This is the canonical, testable form of the fix in handleMouseUp.
 * The React closure delegates directly to this function.
 *
 * @param oldTransform  Mutable record seeded from startTransform (mutated in-place)
 * @param newTransform  Mutable record seeded from finalGeometry (mutated in-place)
 * @param clipBaseWidth The clip's creation-time baseWidth (clip.baseWidth)
 * @param startWidth    The pre-drag width from startTransform (fallback when baseWidth absent)
 * @param startHeight   The pre-drag height from startTransform (fallback when baseWidth absent)
 */
export function assembleBaseWidthForCommit(
  oldTransform: BaseWidthCommitFields,
  newTransform: BaseWidthCommitFields,
  clipBaseWidth: number | undefined,
  clipBaseHeight: number | undefined,
  startWidth: number,
  startHeight: number,
): void {
  if (
    oldTransform.width !== newTransform.width ||
    oldTransform.height !== newTransform.height
  ) {
    // Preserve the PRE-DRAG base dimensions so scalePercent = newWidth/baseWidth
    // gives the true scale ratio, not always 100%.
    oldTransform.baseWidth = clipBaseWidth ?? startWidth;
    oldTransform.baseHeight = clipBaseHeight ?? startHeight;
    newTransform.baseWidth = clipBaseWidth ?? startWidth;
    newTransform.baseHeight = clipBaseHeight ?? startHeight;
  }
}

/**
 * assembleTextCommitTransform
 *
 * Pure function extracted from handleMouseUp's text resize commit logic.
 * Ensures the committed TransformClipCommand synchronizes baseWidth/baseHeight
 * with the new authoredSize, updates width/height, and preserves the center
 * position of the text clip.
 *
 * The committed width is always the user's dragged width (finalGeometry.width).
 * The committed height is the natural-fit height of the text wrapped at that
 * width. This keeps the selection box coincident with the raster and prevents
 * the "empty space below text" misalignment visible after a corner-resize drag.
 *
 * Setting baseWidth = width and baseHeight = height guarantees
 * width / baseWidth === 1.0 (crisp vector rasterization at the new font size
 * without GPU texture stretching) and prevents hasTextClipContentTransformDrift
 * from triggering unexpected drift mutations.
 */
export function assembleTextCommitTransform(
  selectedTextClip: TextClip,
  canvasWidth: number,
  finalGeometry: { x: number; y: number; width: number; height: number },
  oldTransform: Record<string, any>,
  newTransform: Record<string, any>,
): void {
  const usesWrappedWidth =
    selectedTextClip.textRole === "caption" ||
    (typeof selectedTextClip.maxWidth === "number" &&
      Number.isFinite(selectedTextClip.maxWidth) &&
      selectedTextClip.maxWidth > 0);
  const authoredSize = calculateTextClipAuthoredSize(
    selectedTextClip,
    canvasWidth,
    {
      fontSize: newTransform.fontSize,
      ...(usesWrappedWidth ? { maxWidth: finalGeometry.width } : {}),
    },
  );

  oldTransform.baseWidth = selectedTextClip.baseWidth ?? oldTransform.width;
  oldTransform.baseHeight = selectedTextClip.baseHeight ?? oldTransform.height;

  // Committed width = exactly the user's dragged width.
  // Committed height = natural-fit height at that width (may differ from drag height).
  const committedWidth = finalGeometry.width;
  const committedHeight = authoredSize.height;

  const clipScale = (selectedTextClip as TextClip & { scale?: number }).scale;
  const prevScale =
    typeof clipScale === "number" &&
    Number.isFinite(clipScale) &&
    clipScale > 0
      ? clipScale
      : 1;
  const prevWidth = Math.max(1, selectedTextClip.width || committedWidth);
  const nextScale = Math.max(
    0.1,
    Math.min(5, Math.round(prevScale * (committedWidth / prevWidth) * 100) / 100),
  );

  oldTransform.scale = clipScale ?? 1;
  newTransform.baseWidth = committedWidth;
  newTransform.baseHeight = committedHeight;
  newTransform.scale = nextScale;

  if (selectedTextClip.textRole === "caption") {
    const previousCaptionPreset = resolveCaptionAppearance(
      selectedTextClip,
      selectedTextClip.color || "#ffffff",
      selectedTextClip.fontSize ?? 48,
    );
    oldTransform.captionPreset = selectedTextClip.captionPreset;
    newTransform.captionPreset = {
      ...previousCaptionPreset,
      fontSize: newTransform.fontSize ?? previousCaptionPreset.fontSize,
    };
  }

  // Keep the clip centered on the drag center point.
  const centerX =
    (newTransform.x ?? finalGeometry.x) +
    (newTransform.width ?? finalGeometry.width) / 2;
  const centerY =
    (newTransform.y ?? finalGeometry.y) +
    (newTransform.height ?? finalGeometry.height) / 2;
  newTransform.width = committedWidth;
  newTransform.height = committedHeight;
  newTransform.x = Math.round(centerX - committedWidth / 2);
  newTransform.y = Math.round(centerY - committedHeight / 2);
}

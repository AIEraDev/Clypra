import type { Clip } from "@/types";
import type { ActiveSnapGuides, DragGeometry } from "@/core/interactions/TransformController";
import {
  SNAP_TRANSFORM_SCALE_NUMERATOR,
  SNAP_TRANSFORM_THRESHOLD_PX,
} from "@/lib/snap/snapConstants";

export interface NativeSnapResult {
  geometry: DragGeometry;
  guides: ActiveSnapGuides | null;
}

/** Apply alignment and canvas-edge snapping to a native preview drag. */
export function applyNativeTransformSnapping(input: {
  geometry: DragGeometry;
  clip: Clip;
  activeClips: readonly Clip[];
  canvasWidth: number;
  canvasHeight: number;
  scale: number;
  handle: string;
}): NativeSnapResult {
  if (input.geometry.rotation !== 0 || input.handle === "rotate") {
    return { geometry: input.geometry, guides: null };
  }
  const threshold = Math.max(
    SNAP_TRANSFORM_THRESHOLD_PX,
    SNAP_TRANSFORM_SCALE_NUMERATOR / Math.max(0.05, input.scale),
  );
  const xCandidates = [0, input.canvasWidth / 2, input.canvasWidth];
  const yCandidates = [0, input.canvasHeight / 2, input.canvasHeight];
  for (const clip of input.activeClips) {
    if (clip.id === input.clip.id) continue;
    xCandidates.push(clip.x, clip.x + clip.width / 2, clip.x + clip.width);
    yCandidates.push(clip.y, clip.y + clip.height / 2, clip.y + clip.height);
  }
  if (input.handle === "move") {
    const x = snapAxis(input.geometry.x, input.geometry.width, xCandidates, threshold);
    const y = snapAxis(input.geometry.y, input.geometry.height, yCandidates, threshold);
    const geometry = { ...input.geometry, x: x.value, y: y.value };
    if (!x.snapped && !y.snapped) return { geometry, guides: null };
    return {
      geometry,
      guides: {
        snappedX: x.snapped,
        snappedY: y.snapped,
        snappedLeft: x.edge === "start",
        snappedRight: x.edge === "end",
        snappedTop: y.edge === "start",
        snappedBottom: y.edge === "end",
        snapGuideX: x.guide,
        snapGuideY: y.guide,
      },
    };
  }

  const minDimension =
    input.clip.kind === "text"
      ? 16
      : Math.max(
          64,
          Math.round(Math.min(input.canvasWidth, input.canvasHeight) * 0.12),
        );
  const horizontalEdge = input.handle.includes("w")
    ? "start"
    : input.handle.includes("e")
      ? "end"
      : null;
  const verticalEdge = input.handle.includes("n")
    ? "start"
    : input.handle.includes("s")
      ? "end"
      : null;
  const x = horizontalEdge
    ? snapResizeAxis(
        input.geometry.x,
        input.geometry.width,
        xCandidates,
        threshold,
        horizontalEdge,
        minDimension,
      )
    : { position: input.geometry.x, size: input.geometry.width, snapped: false, guide: null, edge: undefined };
  const y = verticalEdge
    ? snapResizeAxis(
        input.geometry.y,
        input.geometry.height,
        yCandidates,
        threshold,
        verticalEdge,
        minDimension,
      )
    : { position: input.geometry.y, size: input.geometry.height, snapped: false, guide: null, edge: undefined };
  const geometry = {
    ...input.geometry,
    x: x.position,
    y: y.position,
    width: x.size,
    height: y.size,
  };
  if (!x.snapped && !y.snapped) return { geometry, guides: null };
  return {
    geometry,
    guides: {
      snappedX: x.snapped,
      snappedY: y.snapped,
      snappedLeft: x.edge === "start",
      snappedRight: x.edge === "end",
      snappedTop: y.edge === "start",
      snappedBottom: y.edge === "end",
      snapGuideX: x.guide,
      snapGuideY: y.guide,
    },
  };
}

function snapResizeAxis(
  position: number,
  size: number,
  targets: readonly number[],
  threshold: number,
  edge: "start" | "end",
  minSize: number,
) {
  const movingEdge = edge === "start" ? position : position + size;
  let best: { distance: number; position: number; size: number; guide: number } | null = null;

  for (const target of targets) {
    const distance = Math.abs(movingEdge - target);
    if (distance > threshold) continue;
    const nextPosition = edge === "start" ? target : position;
    const nextSize = edge === "start" ? position + size - target : target - position;
    if (nextSize < minSize) continue;
    if (!best || distance < best.distance) {
      best = { distance, position: nextPosition, size: nextSize, guide: target };
    }
  }

  return best
    ? {
        position: best.position,
        size: best.size,
        snapped: true,
        guide: best.guide,
        edge,
      }
    : { position, size, snapped: false, guide: null, edge: undefined };
}

function snapAxis(position: number, size: number, targets: readonly number[], threshold: number) {
  const candidates = [
    { value: position, offset: 0, edge: "start" as const },
    { value: position + size / 2, offset: -size / 2, edge: undefined },
    { value: position + size, offset: -size, edge: "end" as const },
  ];
  let best: { distance: number; value: number; guide: number; edge?: "start" | "end" } | null = null;
  for (const source of candidates) {
    for (const target of targets) {
      const distance = Math.abs(source.value - target);
      if (distance <= threshold && (!best || distance < best.distance)) {
        best = { distance, value: target + source.offset, guide: target, edge: source.edge };
      }
    }
  }
  return best ? { value: best.value, snapped: true, guide: best.guide, edge: best.edge } : { value: position, snapped: false, guide: null, edge: undefined };
}

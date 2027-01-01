import type { Clip } from "@/types";
import type { KineticCaptionGroup, KineticCaptionTransform } from "@/types/captions";
import { kineticPlanAnchor } from "@/core/render/kineticBeatLayers";

type Bounds = Pick<Clip, "x" | "y" | "width" | "height" | "rotation">;

/** Place a group at the caption's authored center, including older groups without placement. */
export function initialKineticCaptionTransform(
  group: KineticCaptionGroup, bounds: Bounds, canvasWidth: number, canvasHeight: number,
): KineticCaptionTransform {
  const anchor = kineticPlanAnchor(group.resolvedChoreography, group.resolvedChoreography.fps || 30);
  return {
    anchorX: anchor.x, anchorY: anchor.y,
    offsetX: bounds.x + bounds.width / 2 - anchor.x * canvasWidth,
    offsetY: bounds.y + bounds.height / 2 - anchor.y * canvasHeight,
    scaleX: 1, scaleY: 1, rotationDeg: bounds.rotation ?? 0,
  };
}

/** Apply the same gesture delta to the group for preview and committed edits. */
export function transformKineticCaptionGroup(
  group: KineticCaptionGroup, initial: KineticCaptionTransform, before: Bounds, after: Bounds,
): KineticCaptionGroup {
  return { ...group, transform: {
    ...initial,
    offsetX: initial.offsetX + after.x + after.width / 2 - before.x - before.width / 2,
    offsetY: initial.offsetY + after.y + after.height / 2 - before.y - before.height / 2,
    scaleX: initial.scaleX * after.width / Math.max(1, before.width),
    scaleY: initial.scaleY * after.height / Math.max(1, before.height),
    rotationDeg: initial.rotationDeg + (after.rotation ?? 0) - (before.rotation ?? 0),
  } };
}

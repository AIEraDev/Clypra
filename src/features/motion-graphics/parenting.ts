/**
 * parenting.ts
 *
 * Phase 4 / D2 — Cycle-safe hierarchical transform parenting solver.
 *
 * Composes child local transforms (x, y, rotation) with parent world transforms
 * inside `evaluateTimelineScene()` so native preview, browser fallback, AND
 * export ALL inherit the exact same resolved world coordinates with zero
 * secondary scene state (Invariant 2).
 */

import type { Clip } from "@/types";

export interface LocalTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
}

/**
 * Returns true if setting `parentClipId` as the parent of `clipId` would create
 * a self-parent or ancestor cycle (`A -> B -> A`).
 */
export function wouldCreateParentCycle(
  clips: readonly Pick<Clip, "id" | "parentClipId">[],
  clipId: string,
  candidateParentId: string | null | undefined,
): boolean {
  if (!candidateParentId) return false;
  if (candidateParentId === clipId) return true;
  const byId = new Map(clips.map((c) => [c.id, c.parentClipId ?? null]));
  const visited = new Set<string>([clipId]);
  let current: string | null | undefined = candidateParentId;
  while (current) {
    if (visited.has(current)) return true;
    visited.add(current);
    current = byId.get(current) ?? null;
  }
  return false;
}

/**
 * Resolve a layer's world-space transform from its local transform and parent
 * chain. Safely breaks any accidental cycle by stopping traversal.
 */
export function resolveWorldTransform(
  clipId: string,
  localById: ReadonlyMap<string, LocalTransform>,
  parentById: ReadonlyMap<string, string | null | undefined>,
): LocalTransform {
  const base = localById.get(clipId) ?? {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: 0,
    opacity: 1,
  };

  // Walk up parent chain collecting ancestors (closest parent first).
  const ancestors: LocalTransform[] = [];
  const visited = new Set<string>([clipId]);
  let parentId = parentById.get(clipId);
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId);
    const parentTransform = localById.get(parentId);
    if (parentTransform) {
      ancestors.push(parentTransform);
    }
    parentId = parentById.get(parentId);
  }
  if (ancestors.length === 0) return base;

  // Apply from root ancestor down to direct parent.
  let worldX = base.x;
  let worldY = base.y;
  let worldRotation = base.rotation;
  let worldOpacity = base.opacity;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const p = ancestors[i];
    const rad = (p.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = worldX * cos - worldY * sin;
    const ry = worldX * sin + worldY * cos;
    worldX = p.x + rx;
    worldY = p.y + ry;
    worldRotation += p.rotation;
    worldOpacity *= Math.max(0, Math.min(1, p.opacity));
  }

  return {
    x: Math.round(worldX * 100) / 100,
    y: Math.round(worldY * 100) / 100,
    width: base.width,
    height: base.height,
    rotation: Math.round(worldRotation * 100) / 100,
    opacity: Math.max(0, Math.min(1, worldOpacity)),
  };
}

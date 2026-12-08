import type { Clip } from "@/types";

/**
 * Clip keys that only alter GPU compositor geometry, opacity, blend mode, or
 * color/filter uniforms and can therefore be previewed against cached frames
 * without re-evaluating the timeline or re-decoding media.
 */
const EPHEMERAL_VISUAL_PROPERTY_KEYS = new Set<string>([
  "x",
  "y",
  "width",
  "height",
  "rotation",
  "opacity",
  "blendMode",
  "adjustments",
  "colorGrade",
  "filter",
  "effects",
]);

export interface ActivePropertyPreview {
  clipId: string;
  fields: Partial<Clip>;
  sessionId: number;
  revision: number;
}

export type PropertyPreviewListener = (
  active: ActivePropertyPreview | null,
) => void;

/**
 * Returns true when every key in `fields` is a GPU-compositor visual property
 * safe for cached-frame uniform updates (no structural, temporal, or keyframe
 * mutations).
 */
export function isEphemeralVisualPropertyPatch(
  fields: Record<string, unknown>,
): boolean {
  const keys = Object.keys(fields);
  if (keys.length === 0) return false;
  return keys.every((key) => EPHEMERAL_VISUAL_PROPERTY_KEYS.has(key));
}

/**
 * Imperative fast-path controller for live Inspector slider previews.
 * Buffers high-frequency visual property patches and notifies the native
 * preview presenter synchronously without bumping timeline epochs.
 */
export class PropertyPreviewController {
  private active: ActivePropertyPreview | null = null;
  private nextSessionId = 0;
  private listeners = new Set<PropertyPreviewListener>();

  /** Update (or start) an ephemeral visual property preview for `clipId`. */
  update(clipId: string, fields: Partial<Clip>): ActivePropertyPreview {
    if (!this.active || this.active.clipId !== clipId) {
      this.active = {
        clipId,
        fields: { ...fields },
        sessionId: ++this.nextSessionId,
        revision: 1,
      };
    } else {
      this.active = {
        clipId,
        fields: { ...this.active.fields, ...fields },
        sessionId: this.active.sessionId,
        revision: this.active.revision + 1,
      };
    }
    this.notify();
    return this.active;
  }

  /** Return the current active property preview, if any. */
  getActive(): ActivePropertyPreview | null {
    return this.active;
  }

  /** Clear active ephemeral preview state (optionally scoped to `clipId`). */
  clear(clipId?: string): void {
    if (!this.active) return;
    if (clipId !== undefined && this.active.clipId !== clipId) return;
    this.active = null;
    this.notify();
  }

  /** Subscribe to synchronous property preview updates. */
  onPropertyPreview(listener: PropertyPreviewListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.active);
    }
  }
}

let sharedPropertyPreviewController: PropertyPreviewController | null = null;

/** Get the singleton `PropertyPreviewController` instance. */
export function getPropertyPreviewController(): PropertyPreviewController {
  if (!sharedPropertyPreviewController) {
    sharedPropertyPreviewController = new PropertyPreviewController();
  }
  return sharedPropertyPreviewController;
}

/** Reset the singleton controller (for project close and unit tests). */
export function resetPropertyPreviewController(): void {
  sharedPropertyPreviewController?.clear();
  sharedPropertyPreviewController = null;
}

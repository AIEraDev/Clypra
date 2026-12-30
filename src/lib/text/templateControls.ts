/**
 * Canonical resolution of text template control values.
 *
 * Single Source of Truth (SSOT) across all template rasterization paths:
 *   - Main-thread Canvas renderer (`textRasterizer.ts`)
 *   - OffscreenCanvas worker client (`templateRasterizerWorkerClient.ts`)
 *   - Template instantiator & clip evaluator (`textClip.ts`)
 *   - Video frame exporter (`FrameRenderer.ts`)
 *
 * Re-exported from `@clypra-studio/engine` to maintain SSOT.
 */

export {
  resolveTemplateControlValues,
  type ResolveTemplateControlValuesOptions,
  type TemplateCustomization,
} from "@clypra-studio/engine";

import {
  resolveTemplateControlValues,
  type TextTemplateArtifact,
} from "@clypra-studio/engine";

export interface TemplateRenderInputs {
  artifact: TextTemplateArtifact;
  controlValues: Record<string, unknown>;
}

/**
 * Applies the shared stacked-text layout adjustment without mutating the
 * source artifact. Animation presets remain relative to each node's resolved
 * position; absolute x/y tracks must not be used for a node whose layout is
 * controlled here because they would replace the resolved coordinate.
 */
export function applyStackedTextLineGap(
  artifact: TextTemplateArtifact,
  lineGap: number,
): TextTemplateArtifact {
  if (!Number.isFinite(lineGap) || Math.abs(lineGap) < 0.0001) return artifact;

  const spacedArtifact = JSON.parse(JSON.stringify(artifact)) as TextTemplateArtifact;
  const textNodes = spacedArtifact.document.nodes.filter(
    (node) => node.type === "text",
  );
  textNodes.forEach((node, index) => {
    node.y += index * lineGap;
  });
  return spacedArtifact;
}

/**
 * Resolves controls and applies generic timing controls before rasterization.
 *
 * `timing.revealDuration` is an authored window, not a renderer branch: any
 * template may opt into it by declaring a numeric control with that target.
 * Property keyframes inside the authored window are scaled together so every
 * preview/export path observes the same timing.
 */
export function resolveTemplateRenderInputs(
  artifact: TextTemplateArtifact,
  options: Parameters<typeof resolveTemplateControlValues>[1],
): TemplateRenderInputs {
  const controlValues: Record<string, unknown> = {
    ...resolveTemplateControlValues(artifact, options),
  };
  const explicitControlValues =
    options && "templateControlValues" in options
      ? options.templateControlValues
      : undefined;
  for (const control of artifact.controls ?? []) {
    if (control.type !== "number") continue;
    const explicitValue = explicitControlValues?.[control.id];
    if (explicitValue !== undefined) {
      controlValues[control.id] = explicitValue;
    } else if (controlValues[control.id] === undefined) {
      controlValues[control.id] = control.defaultValue;
    }
  }
  let renderArtifact: (TextTemplateArtifact & {
    timing: TextTemplateArtifact["timing"] & { revealDuration?: number };
  }) | null = null;
  const cloneArtifact = (): TextTemplateArtifact & {
    timing: TextTemplateArtifact["timing"] & { revealDuration?: number };
  } => {
    if (!renderArtifact) {
      renderArtifact = JSON.parse(JSON.stringify(artifact)) as TextTemplateArtifact & {
        timing: TextTemplateArtifact["timing"] & { revealDuration?: number };
      };
    }
    return renderArtifact as TextTemplateArtifact & {
      timing: TextTemplateArtifact["timing"] & { revealDuration?: number };
    };
  };

  const timing = artifact.timing as
    | (TextTemplateArtifact["timing"] & { revealDuration?: number })
    | undefined;
  const authoredRevealDuration = Number(timing?.revealDuration);
  const durationControl = artifact.controls?.find(
    (control) =>
      control.type === "number" &&
      control.target?.propertyPath === "timing.revealDuration",
  );
  if (
    durationControl &&
    Number.isFinite(authoredRevealDuration) &&
    authoredRevealDuration > 0
  ) {
    const rawValue = Number(controlValues[durationControl.id]);
    if (Number.isFinite(rawValue) && rawValue > 0) {
      const min = Number(durationControl.constraints?.min);
      const max = Number(durationControl.constraints?.max);
      const revealDuration = Math.min(
        Number.isFinite(max) ? max : rawValue,
        Math.max(Number.isFinite(min) ? min : 0.01, rawValue),
      );
      const scale = revealDuration / authoredRevealDuration;
      if (Math.abs(scale - 1) >= 0.0001) {
        const scaledArtifact = cloneArtifact();
        scaledArtifact.timing.revealDuration = revealDuration;
        if (scaledArtifact.timing.intro) {
          scaledArtifact.timing.intro = {
            ...scaledArtifact.timing.intro,
            end: scaledArtifact.timing.intro.end * scale,
          };
        }

        for (const node of scaledArtifact.document.nodes) {
          const animation = node.animation as typeof node.animation & {
            inDuration?: number;
            propertyKeyframes?: Record<string, { keyframes?: Array<{ time: number; value: unknown }> }>;
          };
          if (!animation) continue;
          if (typeof animation.inDuration === "number") {
            animation.inDuration *= scale;
          }
          for (const entry of Object.values(animation.propertyKeyframes ?? {})) {
            for (const keyframe of entry.keyframes ?? []) {
              if (keyframe.time <= authoredRevealDuration + 0.0001) {
                keyframe.time *= scale;
              }
            }
          }
        }
      }
    }
  }

  const lineGapControl = artifact.controls?.find(
    (control) =>
      control.type === "number" && control.target?.propertyPath === "layout.lineGap",
  );
  if (lineGapControl) {
    const rawGap = Number(controlValues[lineGapControl.id]);
    if (Number.isFinite(rawGap)) {
      const min = Number(lineGapControl.constraints?.min);
      const max = Number(lineGapControl.constraints?.max);
      const lineGap = Math.min(
        Number.isFinite(max) ? max : rawGap,
        Math.max(Number.isFinite(min) ? min : -1000, rawGap),
      );
      if (Math.abs(lineGap) >= 0.0001) {
        const spacedArtifact = applyStackedTextLineGap(cloneArtifact(), lineGap);
        renderArtifact = spacedArtifact as TextTemplateArtifact & {
          timing: TextTemplateArtifact["timing"] & { revealDuration?: number };
        };
      }
    }
  }

  return { artifact: renderArtifact ?? artifact, controlValues };
}

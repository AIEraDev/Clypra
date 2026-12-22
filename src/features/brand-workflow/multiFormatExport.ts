/**
 * multiFormatExport.ts
 *
 * Release 13c: Multi-format export — build a single batch export plan for
 * 16:9, 9:16, and 1:1 from one project, reusing Release 9a auto-reframe.
 */

import type { Clip } from "@/types";
import {
  buildAutoReframeKeyframes,
  getTargetDimensionsForAspect,
  type SubjectDetectionSample,
} from "@/features/social-shorts/autoReframe";

export type MultiExportAspect = "16:9" | "9:16" | "1:1";

export interface MultiFormatExportJob {
  aspect: MultiExportAspect;
  width: number;
  height: number;
  outputSuffix: string;
  reframedClips: Array<{
    clipId: string;
    visualKeyframes?: Clip["visualKeyframes"];
  }>;
}

export function planMultiFormatExport(
  clips: readonly Pick<Clip, "id" | "kind" | "width" | "height" | "duration" | "visualKeyframes">[],
  aspects: readonly MultiExportAspect[] = ["16:9", "9:16", "1:1"],
  detectionsByClipId?: Record<string, readonly SubjectDetectionSample[]>,
): MultiFormatExportJob[] {
  return aspects.map((aspect) => {
    const dims =
      aspect === "16:9"
        ? { width: 1920, height: 1080 }
        : getTargetDimensionsForAspect(aspect);

    const reframedClips = clips
      .filter((c) => c.kind === "video" || c.kind === "image")
      .map((clip) => ({
        clipId: clip.id,
        visualKeyframes:
          aspect === "16:9"
            ? clip.visualKeyframes
            : buildAutoReframeKeyframes(clip, {
                targetAspect: aspect,
                targetCanvasWidth: dims.width,
                targetCanvasHeight: dims.height,
                detections: detectionsByClipId?.[clip.id],
              }),
      }));

    return {
      aspect,
      width: dims.width,
      height: dims.height,
      outputSuffix: aspect.replace(":", "x"),
      reframedClips,
    };
  });
}

/**
 * subjectDetection.ts
 *
 * Shared client bridge for sampling underlying video-only frames via the
 * native preview compositor and running MediaPipe ONNX face/subject detection
 * in Rust (`src-tauri/src/commands/ai.rs`).
 */

import { invoke } from "@tauri-apps/api/core";
import type { Clip, MediaAsset, Project, Track, TransitionTimelineItem } from "@/types";
import { evaluateTimelineSceneCached } from "@/core/evaluation/evaluator";
import type { CaptionTrack } from "@/types/captions";
import { buildNativeFrameRequest } from "@/components/editor/preview/nativeVideoPreview";
import { isTauriRuntime, renderNativeFrame } from "@/lib/platform/tauri";
import type { SubjectDetectionSample } from "./autoReframe";

export const SUBJECT_TRACKING_MODEL_NAME = "face-detector-short-range";
export const SUBJECT_SAMPLE_SIZE = 128;
const DEFAULT_SAMPLE_FPS = 2;
const MAX_SUBJECT_SAMPLES = 20;

interface RustFrameInput {
  timestamp_ms: number;
  pixels: number[];
  width: number;
  height: number;
}

interface RustBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

interface RustTrackingResult {
  timestamp_ms: number;
  bounding_box: RustBoundingBox | null;
}

export interface DetectSubjectsResult {
  status: "detected" | "no-model" | "no-detections" | "no-video" | "cancelled";
  samples: SubjectDetectionSample[];
}

export interface DetectSubjectsOptions {
  clipId: string;
  clipStart: number;
  clipDuration: number;
  project: Project;
  tracks: Track[];
  clips: Clip[];
  transitions: TransitionTimelineItem[];
  captionTracks: CaptionTrack[];
  mediaAssets: MediaAsset[];
  epoch: number;
  isCancelled: () => boolean;
  sampleFps?: number;
}

export function rgbaToChwNormalizedRgb(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): number[] {
  const planeSize = width * height;
  const out = new Array<number>(planeSize * 3);
  for (let i = 0; i < planeSize; i++) {
    const src = i * 4;
    out[i] = rgba[src] / 255;
    out[planeSize + i] = rgba[src + 1] / 255;
    out[planeSize * 2 + i] = rgba[src + 2] / 255;
  }
  return out;
}

export async function cancelSubjectDetection(clipId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("cancel_face_tracking", { clipId }).catch(() => undefined);
}

/**
 * Detect primary face/subject center over `[clipStart, clipStart + clipDuration]`
 * using the underlying video-only frames and Rust's MediaPipe tracker.
 */
export async function detectSubjectsInClipRange(
  options: DetectSubjectsOptions,
): Promise<DetectSubjectsResult> {
  if (!isTauriRuntime()) {
    return { status: "no-model", samples: [] };
  }
  const hasModel = await invoke<boolean>("verify_mediapipe_model", {
    modelName: SUBJECT_TRACKING_MODEL_NAME,
  });
  if (options.isCancelled()) {
    return { status: "cancelled", samples: [] };
  }
  if (!hasModel) {
    return { status: "no-model", samples: [] };
  }

  const safeDuration = Math.max(0.2, options.clipDuration || 0.2);
  const fps = options.sampleFps ?? DEFAULT_SAMPLE_FPS;
  const steps = Math.max(
    1,
    Math.min(MAX_SUBJECT_SAMPLES - 1, Math.ceil(safeDuration * fps)),
  );
  const frameRate = Math.max(1, options.project.frameRate || 30);
  const frames: RustFrameInput[] = [];

  for (let i = 0; i <= steps; i++) {
    if (options.isCancelled()) {
      return { status: "cancelled", samples: [] };
    }
    const localTime = Math.round(((safeDuration * i) / steps) * 100) / 100;
    const timelineTime = options.clipStart + localTime;
    const frameIndex = Math.max(0, Math.round(timelineTime * frameRate));
    const scene = evaluateTimelineSceneCached(
      timelineTime,
      options.clips,
      options.tracks,
      options.mediaAssets,
      options.project,
      options.captionTracks,
      options.epoch,
      options.transitions,
    );
    const request = buildNativeFrameRequest(
      scene,
      `${options.project.id}:reframe:${options.clipId}`,
      frameIndex,
      frameRate,
      SUBJECT_SAMPLE_SIZE,
      SUBJECT_SAMPLE_SIZE,
      [],
      { mode: "frameStep", quality: "quarter", applyEffectPacks: false },
    );
    if (!request || request.project.videoLayers.length === 0) continue;
    request.project.textLayers = [];
    request.project.rasterLayers = [];
    const rgba = await renderNativeFrame(request);
    if (!rgba || rgba.byteLength < SUBJECT_SAMPLE_SIZE * SUBJECT_SAMPLE_SIZE * 4) {
      continue;
    }
    frames.push({
      timestamp_ms: Math.round(localTime * 1000),
      pixels: rgbaToChwNormalizedRgb(
        new Uint8Array(rgba),
        SUBJECT_SAMPLE_SIZE,
        SUBJECT_SAMPLE_SIZE,
      ),
      width: SUBJECT_SAMPLE_SIZE,
      height: SUBJECT_SAMPLE_SIZE,
    });
  }

  if (options.isCancelled()) {
    return { status: "cancelled", samples: [] };
  }
  if (frames.length === 0) {
    return { status: "no-video", samples: [] };
  }

  const results = await invoke<RustTrackingResult[]>("run_face_tracking", {
    clipId: options.clipId,
    modelName: SUBJECT_TRACKING_MODEL_NAME,
    frames,
  });
  if (options.isCancelled()) {
    return { status: "cancelled", samples: [] };
  }

  const samples: SubjectDetectionSample[] = results
    .filter((r): r is RustTrackingResult & { bounding_box: RustBoundingBox } =>
      r.bounding_box !== null,
    )
    .map((r) => ({
      time: Math.round((r.timestamp_ms / 1000) * 100) / 100,
      centerX: r.bounding_box.x + r.bounding_box.width / 2,
      centerY: r.bounding_box.y + r.bounding_box.height / 2,
    }));

  if (samples.length === 0) {
    return { status: "no-detections", samples: [] };
  }
  return { status: "detected", samples };
}

import { useEffect, useMemo, useRef, useState } from "react";
import type { KineticCaptionStyle } from "@/features/subtitles/kineticCaptions";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { evaluateTimelineSceneCached } from "@/core/evaluation/evaluator";
import { rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import type { Project, Track } from "@/types";
import { useProjectStore } from "@/store/projectStore";
import { paintCanvasLayersToCanvas } from "@/components/editor/preview/nativeTextPreview";
import { kineticPlanAnchor } from "@/core/render/kineticBeatLayers";
import { dlog } from "@/lib/devLog";
import "./caption-preset-motion-preview.css";

const SAMPLE_WORDS = ["Move", "boldly"];

interface CaptionPresetMotionPreviewProps {
  style: KineticCaptionStyle;
  collection: "kinetic" | "highlight" | "reveal" | "emphasis";
  reduceMotion: boolean;
}

/** Small looping visual sample for browsing caption motion presets. */
export function CaptionPresetMotionPreview({
  style,
  collection,
  reduceMotion,
}: CaptionPresetMotionPreviewProps) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: "80px",
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  if (collection === "reveal") {
    return <RevealCanvasMotionPreview style={style} reduceMotion={reduceMotion} />;
  }

  const kind = collection === "highlight" || collection === "emphasis"
    ? style.highlightTreatment?.kind ?? "word-color"
    : `kinetic-${style.inMotion}`;

  return (
    <span
      ref={hostRef}
      aria-hidden="true"
      className="caption-preset-preview"
      data-kind={kind}
      data-treatment={style.highlightTreatment?.kind ?? "word-color"}
      data-reduce-motion={reduceMotion || undefined}
      style={{
        animationPlayState: visible && !reduceMotion ? "running" : "paused",
        ["--preset-accent" as string]: style.highlightTreatment?.color ?? style.highlightColor ?? "#FFD166",
        ["--preset-active-text" as string]: style.highlightTreatment?.textColor ??
          (style.mode === "word-highlight" || collection === "emphasis" ? style.highlightColor ?? "#F8FAFC" : "#F8FAFC"),
      }}
    >
      {SAMPLE_WORDS.map((word, index) => (
        <span
          key={word}
          className="caption-preset-preview__word"
          style={{
            ["--word-index" as string]: index,
            animationPlayState: visible && !reduceMotion ? "running" : "paused",
          }}
        >
          {word}
        </span>
      ))}
    </span>
  );
}

const REVEAL_PREVIEW_DURATION_SECONDS = 1.8;
const REVEAL_PREVIEW_LEAD_IN_SECONDS = 0.3;
const REVEAL_PREVIEW_CYCLE_SECONDS = 2.8;

/**
 * Render the card sample through the same EvaluatedScene canvas compositor used
 * by web playback. The plan and retained beat evaluator are the same as the
 * timeline path, so this preview exercises the motion that Apply stores.
 */
function RevealCanvasMotionPreview({
  style,
  reduceMotion,
}: {
  style: KineticCaptionStyle;
  reduceMotion: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const sourceProject = useProjectStore((state) => state.project);
  const previewWidth = sourceProject?.canvasWidth ?? 1080;
  const previewHeight = sourceProject?.canvasHeight ?? 720;
  const previewFps = sourceProject?.frameRate ?? 30;
  const cueId = `reveal-preview-cue-${style.id}`;
  const track = useMemo<CaptionTrack>(() => ({
    id: `reveal-preview-track-${style.id}`,
    timelineTrackId: `reveal-preview-lane-${style.id}`,
    captionModelVersion: 2,
    name: "Reveal preview",
    visible: true,
    locked: false,
    defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: [{
      id: cueId,
      startTicks: 0,
      endTicks: REVEAL_PREVIEW_DURATION_SECONDS * 1_000_000,
      text: SAMPLE_WORDS.join(" "),
      styleVersion: 1,
      timingSource: "typed",
    }],
  }), [cueId, style.id]);
  const run = useMemo(() => createKineticCaptionRun(
    track,
    [cueId],
    reduceMotion ? { ...style, inMotion: "none" } : style,
    previewWidth,
    previewHeight,
    previewFps,
  ), [cueId, previewFps, previewHeight, previewWidth, reduceMotion, style, track]);
  const previewTrack = useMemo<CaptionTrack>(() => ({
    ...run.track,
    kineticGroups: run.track.kineticGroups?.map((group) => {
      const anchor = kineticPlanAnchor(group.resolvedChoreography, previewFps);
      return {
        ...group,
        transform: {
          anchorX: anchor.x,
          anchorY: anchor.y,
          offsetX: (0.5 - anchor.x) * previewWidth,
          offsetY: (0.5 - anchor.y) * previewHeight,
          scaleX: 1,
          scaleY: 1,
          rotationDeg: 0,
        },
      };
    }),
  }), [previewFps, previewHeight, previewWidth, run.track]);
  const previewClips = useMemo(
    () => rebuildCaptionProjections([], [previewTrack], previewWidth, previewHeight),
    [previewHeight, previewTrack, previewWidth],
  );
  const previewTracks = useMemo<Track[]>(() => [{
    id: run.track.timelineTrackId!,
    type: "text",
    name: run.track.name,
    muted: false,
    locked: false,
    visible: true,
    height: 40,
  }], [run]);
  const previewProject = useMemo<Project>(() => ({
    id: `reveal-preview-project-${style.id}`,
    name: "Reveal preview",
    createdAt: 0,
    updatedAt: 0,
    aspectRatio: sourceProject?.aspectRatio ?? "16:9",
    canvasWidth: previewWidth,
    canvasHeight: previewHeight,
    frameRate: previewFps,
    duration: REVEAL_PREVIEW_DURATION_SECONDS,
  }), [previewFps, previewHeight, previewWidth, sourceProject?.aspectRatio, style.id]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: "80px",
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !visible) return;
    // Render with the real project aspect and compositor, then crop around the
    // centered caption for the landscape card. This keeps the preview legible
    // without substituting a CSS approximation for the actual motion renderer.
    const renderCanvas = document.createElement("canvas");
    renderCanvas.width = previewWidth;
    renderCanvas.height = previewHeight;
    const context = canvas.getContext("2d");
    if (!context) return;
    let disposed = false;
    let frameId = 0;
    let painting = false;
    let failed = false;
    let lastPaintAt = 0;
    const startedAt = performance.now();

    const paint = async (now: number) => {
      if (!disposed && !painting && now - lastPaintAt >= 32) {
        painting = true;
        lastPaintAt = now;
        const cycleTime = ((now - startedAt) / 1000) % REVEAL_PREVIEW_CYCLE_SECONDS;
        const localTime = cycleTime - REVEAL_PREVIEW_LEAD_IN_SECONDS;
        const active = localTime >= 0 && localTime < REVEAL_PREVIEW_DURATION_SECONDS;
        const safeTime = Math.max(0, Math.min(REVEAL_PREVIEW_DURATION_SECONDS, localTime));
        const sceneTime = active ? safeTime : REVEAL_PREVIEW_DURATION_SECONDS + 0.02;
        const scene = evaluateTimelineSceneCached(
          sceneTime,
          previewClips,
          previewTracks,
          [],
          previewProject,
          [previewTrack],
          0,
        );
        try {
          await paintCanvasLayersToCanvas(renderCanvas, scene, "interactive-preview", {
            shouldPaint: () => !disposed,
          });
          if (!disposed) {
            const targetAspect = canvas.width / canvas.height;
            const sourceAspect = renderCanvas.width / renderCanvas.height;
            let sourceX = 0;
            let sourceY = 0;
            let sourceWidth = renderCanvas.width;
            let sourceHeight = renderCanvas.height;
            if (sourceAspect > targetAspect) {
              sourceWidth = sourceHeight * targetAspect;
              sourceX = (renderCanvas.width - sourceWidth) / 2;
            } else {
              sourceHeight = sourceWidth / targetAspect;
              const focusY = renderCanvas.height * 0.5;
              sourceY = Math.max(0, Math.min(renderCanvas.height - sourceHeight, focusY - sourceHeight / 2));
            }
            context.clearRect(0, 0, canvas.width, canvas.height);
            context.drawImage(
              renderCanvas,
              sourceX,
              sourceY,
              sourceWidth,
              sourceHeight,
              0,
              0,
              canvas.width,
              canvas.height,
            );
          }
        } catch (error) {
          failed = true;
          dlog.warn("text", "caption.reveal.preview.failed", {
            presetId: style.id,
            error: error instanceof Error ? error.message : String(error),
          });
        } finally {
          painting = false;
        }
      }
      if (!disposed && !failed) frameId = requestAnimationFrame(paint);
    };

    frameId = requestAnimationFrame(paint);
    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
    };
  }, [previewClips, previewProject, previewTrack, previewTracks, style, visible]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="caption-preset-canvas-preview"
      width={720}
      height={480}
    />
  );
}

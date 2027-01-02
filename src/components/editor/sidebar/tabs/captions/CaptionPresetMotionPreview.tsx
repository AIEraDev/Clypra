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
import type { CaptionSpeechWord } from "@/features/subtitles/captionSpeechWords";
import { opaquePixelBounds, stableRevealCrop, type PreviewCrop } from "./revealPreviewCrop";
import "./caption-preset-motion-preview.css";

const SAMPLE_WORDS = ["Stay", "sharp"];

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
        fontFamily: `"${style.fontFamily}", Inter, sans-serif`,
        fontWeight: style.wordTiming.active?.fontWeight ?? 750,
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

const REVEAL_PREVIEW_WORDS = ["Make", "every", "frame", "count"];
const REVEAL_PREVIEW_WORD_STARTS = [66_667, 300_000, 533_333, 733_333] as const;
const REVEAL_PREVIEW_PAGE_SECONDS = 2.2;
const REVEAL_PREVIEW_LEAD_IN_SECONDS = 0.35;
const REVEAL_PREVIEW_GAP_SECONDS = 0.45;
const REVEAL_PREVIEW_CYCLE_SECONDS = REVEAL_PREVIEW_LEAD_IN_SECONDS + REVEAL_PREVIEW_PAGE_SECONDS + REVEAL_PREVIEW_GAP_SECONDS;
const REVEAL_PREVIEW_SETTLED_SECONDS = 1.4;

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
  const speechWords = useMemo<CaptionSpeechWord[]>(() => REVEAL_PREVIEW_WORDS.map((word, index) => ({
    id: `${cueId}-word-${index}`,
    text: word,
    startTicks: REVEAL_PREVIEW_WORD_STARTS[index],
    endTicks: REVEAL_PREVIEW_WORD_STARTS[index] + 150_000,
    cueIds: [cueId],
  })), [cueId]);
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
      endTicks: REVEAL_PREVIEW_PAGE_SECONDS * 1_000_000,
      text: REVEAL_PREVIEW_WORDS.join(" "),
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
    undefined,
    speechWords,
  ), [cueId, previewFps, previewHeight, previewWidth, reduceMotion, speechWords, style, track]);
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
    duration: REVEAL_PREVIEW_PAGE_SECONDS,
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
    let crop: PreviewCrop | null = null;
    let cropPromise: Promise<PreviewCrop | null> | null = null;
    const targetAspect = canvas.width / canvas.height;
    const startedAt = performance.now();

    const measureCrop = () => {
      cropPromise ??= (async () => {
        const scene = evaluateTimelineSceneCached(
          REVEAL_PREVIEW_SETTLED_SECONDS,
          previewClips,
          previewTracks,
          [],
          previewProject,
          [previewTrack],
          0,
        );
        await paintCanvasLayersToCanvas(renderCanvas, scene, "interactive-preview", {
          shouldPaint: () => !disposed,
        });
        if (disposed) return null;
        const image = renderCanvas.getContext("2d")?.getImageData(
          0, 0, renderCanvas.width, renderCanvas.height,
        );
        crop = stableRevealCrop(
          renderCanvas.width,
          renderCanvas.height,
          image ? opaquePixelBounds(image.data, image.width, image.height) : null,
          targetAspect,
        );
        return crop;
      })();
      return cropPromise;
    };

    const drawCrop = () => {
      if (!crop) return;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(
        renderCanvas,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    };

    const paint = async (now: number) => {
      if (!disposed && !painting && now - lastPaintAt >= 32) {
        painting = true;
        lastPaintAt = now;
        try {
          if (!crop) {
            await measureCrop();
            if (disposed || !crop) return;
          }
          if (reduceMotion) {
            drawCrop();
            return;
          }
          const cycleTime = ((now - startedAt) / 1000) % REVEAL_PREVIEW_CYCLE_SECONDS;
          const localTime = cycleTime - REVEAL_PREVIEW_LEAD_IN_SECONDS;
          const active = localTime >= 0 && localTime < REVEAL_PREVIEW_PAGE_SECONDS;
          if (!active) {
            context.clearRect(0, 0, canvas.width, canvas.height);
          } else {
            const scene = evaluateTimelineSceneCached(
              localTime,
              previewClips,
              previewTracks,
              [],
              previewProject,
              [previewTrack],
              0,
            );
            await paintCanvasLayersToCanvas(renderCanvas, scene, "interactive-preview", {
              shouldPaint: () => !disposed,
            });
            if (!disposed) drawCrop();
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
      if (!disposed && !failed && !reduceMotion) frameId = requestAnimationFrame(paint);
    };

    frameId = requestAnimationFrame(paint);
    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
    };
  }, [previewClips, previewProject, previewTrack, previewTracks, reduceMotion, style, visible]);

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

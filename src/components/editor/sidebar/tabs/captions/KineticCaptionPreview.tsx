import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { evaluatePlanAt } from "@clypra-studio/engine";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";
import { createKineticBeatTextLayer } from "@/core/render/kineticCaptionBeatLayer";
import { rasterizeTextLayerForNative } from "@/components/editor/preview/nativeTextPreview";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { applyReduceMotionToCaptionStyle, type KineticCaptionStyle } from "@/features/subtitles/kineticCaptions";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/Button";

const WIDTH = 960;
const HEIGHT = 540;
const DURATION = 3_000_000;

interface Props {
  style: KineticCaptionStyle;
  reduceMotion: boolean;
  onApply: () => void;
}

/** A disposable, isolated preview of the same solved beats used on the timeline. */
export function KineticCaptionPreview({ style, reduceMotion, onApply }: Props) {
  const { t } = useI18n();
  const sample = t("captions.kineticPreview.sample");
  const canvas = useRef<HTMLCanvasElement>(null);
  const position = useRef(0);
  const [playing, setPlaying] = useState(true);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const frames = useRef(new Map<string, HTMLCanvasElement>());
  const plan = useMemo(() => {
    const track: CaptionTrack = {
      id: "preview", captionModelVersion: 2, name: "", visible: true, locked: false,
      defaultStyle: DEFAULT_CAPTION_STYLE,
      cues: [{ id: "preview-cue", startTicks: 0, endTicks: DURATION, text: sample, styleVersion: 1 }],
    };
    return createKineticCaptionRun(
      track, ["preview-cue"], applyReduceMotionToCaptionStyle(style, reduceMotion),
      WIDTH, HEIGHT, 30,
    ).group.resolvedChoreography;
  }, [style, reduceMotion, sample]);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setFailed(false);
    position.current = 0;
    frames.current = new Map();
    const base: EvaluatedTextLayer = {
      layerType: "text", layerId: "kinetic-preview", clipId: "kinetic-preview",
      role: "text", clipKind: "text", textRole: "caption",
      x: 0, y: 0, width: WIDTH, height: HEIGHT, rotation: 0, opacity: 1,
      inTransition: false, zIndex: 0, blendMode: "normal", text: sample,
      fontFamily: "Inter Variable", fontSize: 40, fontWeight: 700, fontStyle: "normal",
      color: "#FFFFFF", textAlign: "center", verticalAlign: "middle", lineHeight: 1.2, letterSpacing: 0,
    };
    void Promise.all(plan.beats.map(async (beat) => {
      const layer = createKineticBeatTextLayer(base, beat, WIDTH, HEIGHT, 8);
      const asset = await rasterizeTextLayerForNative(layer, {
        phase: "interactive-preview", rendererPath: "webview-canvas",
      });
      const bitmap = document.createElement("canvas");
      bitmap.width = asset.width;
      bitmap.height = asset.height;
      const ctx = bitmap.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      const image = ctx.createImageData(asset.width, asset.height);
      image.data.set(asset.rgba);
      ctx.putImageData(image, 0, 0);
      return [beat.beatId, bitmap] as const;
    })).then((entries) => {
      if (cancelled) return;
      frames.current = new Map(entries);
      setReady(true);
    }).catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => { cancelled = true; frames.current.clear(); };
  }, [plan, sample]);

  const paintFrame = useCallback(() => {
      const ctx = canvas.current?.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, WIDTH, HEIGHT);
        for (const state of evaluatePlanAt(plan, position.current, 30)) {
          const bitmap = frames.current.get(state.beatId);
          if (!bitmap) continue;
          const w = bitmap.width * state.transform.scaleX;
          const h = bitmap.height * state.transform.scaleY;
          ctx.save();
          ctx.globalAlpha = state.opacity;
          ctx.translate(state.transform.translateX * WIDTH, state.transform.translateY * HEIGHT);
          ctx.rotate(state.transform.rotateDeg * Math.PI / 180);
          if (state.blurFractionOfOutputWidth * WIDTH > 0.25) {
            ctx.filter = `blur(${state.blurFractionOfOutputWidth * WIDTH}px)`;
          }
          ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
          ctx.restore();
        }
      }
  }, [plan]);

  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    let previous: number | undefined;
    let lastProgressUpdate = 0;
    const paint = (now: number) => {
      if (playing && previous !== undefined) {
        position.current = (position.current + (now - previous) * 1000) % DURATION;
      }
      previous = now;
      paintFrame();
      if (now - lastProgressUpdate > 100) {
        setProgress(position.current);
        lastProgressUpdate = now;
      }
      if (playing) frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [paintFrame, playing, ready]);

  return (
    <section className="space-y-2 rounded-lg border border-border-default p-2" aria-label={t("captions.design.livePreview")}>
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold">{t("captions.design.livePreview")} · {style.name}</h3>
        <Button type="button" size="sm" variant="secondary" onClick={onApply}>
          {t("captions.design.apply")}
        </Button>
      </div>
      <canvas
        ref={canvas} width={WIDTH} height={HEIGHT}
        className="block w-full rounded-md border border-border-subtle bg-gradient-to-br from-slate-700 via-slate-900 to-black"
        aria-label={t("captions.design.livePreview")}
        role="img"
      />
      {failed && <p role="status" className="text-xs text-text-muted">{t("captions.kineticPreview.failed")}</p>}
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={!ready} onClick={() => setPlaying(!playing)}>
          {t(playing ? "playback.pause" : "playback.play")}
        </Button>
        <input
          type="range" min={0} max={DURATION - 1} step={1000} value={progress}
          disabled={!ready} aria-label={t("common.labels.position")}
          className="min-w-0 flex-1 accent-accent-primary"
          onChange={(event) => {
            const next = Number(event.target.value);
            position.current = next;
            setProgress(next);
            setPlaying(false);
            paintFrame();
          }}
        />
      </div>
    </section>
  );
}

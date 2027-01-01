import React, { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Activity, BarChart2, Radio, Sliders } from "lucide-react";
import { CloseIcon } from "@/components/ui/icons";
import type { VideoScopePayload, ScopeType } from "@/types/scopes";
import { VideoScopeCanvas } from "./VideoScopeCanvas";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { usePlaybackClock } from "@/hooks/usePlaybackClock";
import { evaluateTimelineSceneCached } from "@/core/evaluation/evaluator";
import { buildNativeFrameRequest } from "@/components/editor/preview/nativeVideoPreview";
import { getFrameIndexAtTime, getFrameStartTime } from "@/lib/utils/frameTime";
import { getColorScopesWorkerClient } from "@/core/workers/colorScopesWorkerClient";
import { isTauriRuntime } from "@/lib/platform/tauri";
import { useI18n } from "@/i18n";

interface VideoScopesModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const VideoScopesModal: React.FC<VideoScopesModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { t } = useI18n();
  const [activeScope, setActiveScope] = useState<ScopeType>("waveform");
  const [telemetry, setTelemetry] = useState<VideoScopePayload | undefined>(
    undefined,
  );

  const clock = usePlaybackClock();
  const tracks = useTimelineStore((s) => s.tracks);
  const clips = useTimelineStore((s) => s.clips);
  const captionTracks = useTimelineStore((s) => s.captionTracks);
  const transitions = useTimelineStore((s) => s.transitions);
  const epoch = useTimelineStore((s) => s.epoch);
  const project = useProjectStore((s) => s.project);
  const mediaAssets = useProjectStore((s) => s.mediaAssets);

  const canvasWidth = project?.canvasWidth ?? 1920;
  const canvasHeight = project?.canvasHeight ?? 1080;
  const frameRate = project?.frameRate ?? 30;

  // Keep latest render inputs in a ref so the polling interval never tears
  // down and bursts duplicate GPU scope renders on every clock tick.
  const latestRef = useRef({
    clockTime: clock.time,
    tracks,
    clips,
    captionTracks,
    transitions,
    epoch,
    project,
    mediaAssets,
    canvasWidth,
    canvasHeight,
    frameRate,
    activeScope,
  });
  latestRef.current = {
    clockTime: clock.time,
    tracks,
    clips,
    captionTracks,
    transitions,
    epoch,
    project,
    mediaAssets,
    canvasWidth,
    canvasHeight,
    frameRate,
    activeScope,
  };

  const inFlightRef = useRef(false);
  const requestTokenRef = useRef(0);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;

    const fetchScopes = async () => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      const token = ++requestTokenRef.current;

      try {
        const snap = latestRef.current;
        const frameIndex = getFrameIndexAtTime(snap.clockTime, snap.frameRate);
        const frameStartTime = getFrameStartTime(frameIndex, snap.frameRate);

        const scene = evaluateTimelineSceneCached(
          frameStartTime,
          snap.clips,
          snap.tracks,
          snap.mediaAssets,
          snap.project,
          snap.epoch,
          snap.transitions,
          undefined,
          snap.captionTracks,
        );

        const nativeReq = buildNativeFrameRequest(
          scene,
          `${snap.project?.id ?? "unknown-project"}:${snap.epoch}`,
          frameIndex,
          snap.frameRate,
          Math.min(snap.canvasWidth, 960),
          Math.min(snap.canvasHeight, 540),
          [],
          { mode: "scrub" },
        );

        if (isTauriRuntime() && nativeReq) {
          const result = await invoke<VideoScopePayload>("get_video_scopes", {
            request: nativeReq,
            scopeType: snap.activeScope === "all" ? "all" : snap.activeScope,
          });

          if (isMounted && requestTokenRef.current === token) {
            setTelemetry(result);
          }
        } else {
          // Off-thread web worker analysis via ColorScopesWorkerClient
          const workerClient = getColorScopesWorkerClient();
          const previewCanvas = document.querySelector(
            "canvas",
          ) as HTMLCanvasElement | null;
          if (
            previewCanvas &&
            previewCanvas.width > 0 &&
            previewCanvas.height > 0
          ) {
            const scopeKind =
              snap.activeScope === "rgb_parade"
                ? "parade"
                : snap.activeScope === "all"
                  ? ["histogram", "vectorscope", "waveform", "parade"]
                  : [snap.activeScope];
            const scopes = Array.isArray(scopeKind)
              ? (scopeKind as any)
              : [scopeKind as any];
            const scopeRes = await workerClient.analyzeCanvas(
              previewCanvas,
              scopes,
              2,
            );
            if (isMounted && requestTokenRef.current === token && scopeRes) {
              setTelemetry({
                histogram: scopeRes.histogram
                  ? {
                      red: Array.from(scopeRes.histogram.r),
                      green: Array.from(scopeRes.histogram.g),
                      blue: Array.from(scopeRes.histogram.b),
                      luma: Array.from(scopeRes.histogram.luma),
                      maxBinCount: Math.max(...scopeRes.histogram.luma, 1),
                    }
                  : undefined,
                vectorscope: scopeRes.vectorscope
                  ? {
                      width: 256,
                      height: 256,
                      data: Array.from(scopeRes.vectorscope),
                    }
                  : undefined,
                rgbParade: scopeRes.parade
                  ? {
                      width: 256,
                      height: 256,
                      red: Array.from(scopeRes.parade),
                      green: Array.from(scopeRes.parade),
                      blue: Array.from(scopeRes.parade),
                    }
                  : undefined,
                waveform: undefined,
              });
            }
          }
        }
      } catch (err) {
        console.error("Failed to compute video scopes:", err);
      } finally {
        inFlightRef.current = false;
      }
    };

    void fetchScopes();

    const interval = setInterval(() => {
      void fetchScopes();
    }, 150); // ~7 FPS telemetry poll, strictly single in-flight
    return () => {
      isMounted = false;
      requestTokenRef.current += 1;
      inFlightRef.current = false;
      clearInterval(interval);
    };
  }, [isOpen, activeScope]);

  if (!isOpen) return null;

  return (
    <div className="fixed bottom-20 right-6 z-50 w-96 bg-surface-floating backdrop-blur-xl border border-border rounded-xl shadow-2xl overflow-hidden flex flex-col transition-all animate-in fade-in zoom-in-95">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-surface-elevated/40">
        <div className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 text-accent" />
          <span className="text-xs font-semibold text-text-primary tracking-wide">
            {t("preview.scopes.title")}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("preview.scopes.close")}
          title={t("preview.scopes.close")}
          className="text-text-muted hover:text-text-primary transition-colors p-1 rounded-lg hover:bg-surface-hover cursor-pointer"
        >
          <CloseIcon className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Scope Mode Selector Tabs */}
      <div className="flex items-center gap-1 p-2 border-b border-border bg-surface-panel/40">
        <button
          type="button"
          aria-pressed={activeScope === "waveform"}
          onClick={() => setActiveScope("waveform")}
          className={`flex-1 py-1 px-2 text-[10px] rounded font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeScope === "waveform"
              ? "bg-accent text-white shadow"
              : "text-text-muted hover:text-text-primary hover:bg-surface-hover"
          }`}
        >
          <Sliders className="w-3 h-3" />
          <span>{t("preview.scopes.waveform")}</span>
        </button>

        <button
          type="button"
          aria-pressed={activeScope === "rgb_parade"}
          onClick={() => setActiveScope("rgb_parade")}
          className={`flex-1 py-1 px-2 text-[10px] rounded font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeScope === "rgb_parade"
              ? "bg-accent text-white shadow"
              : "text-text-muted hover:text-text-primary hover:bg-surface-hover"
          }`}
        >
          <BarChart2 className="w-3 h-3" />
          <span>{t("preview.scopes.parade")}</span>
        </button>

        <button
          type="button"
          aria-pressed={activeScope === "vectorscope"}
          onClick={() => setActiveScope("vectorscope")}
          className={`flex-1 py-1 px-2 text-[10px] rounded font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeScope === "vectorscope"
              ? "bg-accent text-white shadow"
              : "text-text-muted hover:text-text-primary hover:bg-surface-hover"
          }`}
        >
          <Radio className="w-3 h-3" />
          <span>{t("preview.scopes.vectorscope")}</span>
        </button>

        <button
          type="button"
          aria-pressed={activeScope === "histogram"}
          onClick={() => setActiveScope("histogram")}
          className={`flex-1 py-1 px-2 text-[10px] rounded font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeScope === "histogram"
              ? "bg-accent text-white shadow"
              : "text-text-muted hover:text-text-primary hover:bg-surface-hover"
          }`}
        >
          <BarChart2 className="w-3 h-3 rotate-90" />
          <span>{t("preview.scopes.histogram")}</span>
        </button>
      </div>

      {/* Scope Canvas Viewport */}
      <div className="p-3 flex justify-center items-center bg-black/40">
        <VideoScopeCanvas
          payload={telemetry}
          scopeType={activeScope}
          width={360}
          height={260}
        />
      </div>
    </div>
  );
};

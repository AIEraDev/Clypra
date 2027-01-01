import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import {
  CloseIcon,
  UploadIcon,
  LockIcon,
  ImageIcon,
} from "@/components/ui/icons";
import { toast } from "sonner";
import { useI18n } from "@/i18n";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";
import { renderTimelineFrameAt } from "@/features/creator-thumbnails/thumbnailExport";
import { hideNativeSurfaceWhenIdle } from "@/core/runtime/nativeSurfaceLifecycle";

interface SelectCoverModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type CoverMode = "video" | "local";

const FILMSTRIP_COUNT = 10;

export const SelectCoverModal: React.FC<SelectCoverModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const setProjectThumbnail = useProjectStore((s) => s.setProjectThumbnail);
  const tracks = useTimelineStore((s) => s.tracks);
  const clips = useTimelineStore((s) => s.clips);
  const captionTracks = useTimelineStore((s) => s.captionTracks);
  const transitions = useTimelineStore((s) => s.transitions);
  const registerOverlay = useUIStore((s) => s.registerOverlay);
  const unregisterOverlay = useUIStore((s) => s.unregisterOverlay);

  const timelineDuration = useMemo(() => {
    const maxClipEnd = clips.reduce(
      (max, clip) => Math.max(max, clip.startTime + clip.duration),
      0,
    );
    return Math.max(0.1, maxClipEnd || project?.duration || 1);
  }, [clips, project?.duration]);

  const [mode, setMode] = useState<CoverMode>("video");
  const [selectedTimeSec, setSelectedTimeSec] = useState<number>(() => {
    const tNow = getPlaybackClock().time;
    return Math.max(
      0,
      Math.min(timelineDuration, Number.isFinite(tNow) ? tNow : 0),
    );
  });
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(() =>
    project?.thumbnail?.startsWith("data:image/") ? project.thumbnail : null,
  );
  const [filmstripUrls, setFilmstripUrls] = useState<Array<string | null>>(() =>
    Array(FILMSTRIP_COUNT).fill(null),
  );
  const [isRenderingFrame, setIsRenderingFrame] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const renderReqIdRef = useRef(0);
  const renderFailedMsgRef = useRef(t("coverModal.renderFailed"));
  renderFailedMsgRef.current = t("coverModal.renderFailed");

  // Register modal overlay & hide native surface on macOS while open
  useEffect(() => {
    if (!isOpen) return;
    registerOverlay("select-cover-modal");
    hideNativeSurfaceWhenIdle();
    return () => {
      unregisterOverlay("select-cover-modal");
    };
  }, [isOpen, registerOverlay, unregisterOverlay]);

  // ESC to close
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  // Render high-res preview frame for the selected timestamp
  useEffect(() => {
    if (!isOpen || mode !== "video" || !project) return;
    const reqId = ++renderReqIdRef.current;
    let cancelled = false;
    setIsRenderingFrame(true);
    setRenderError(null);

    const timer = setTimeout(async () => {
      try {
        const canvas = await renderTimelineFrameAt({
          captionTracks,
          timestampSeconds: selectedTimeSec,
          project,
          tracks,
          clips,
          mediaAssets: project.mediaAssets,
          transitions,
        });
        if (cancelled || reqId !== renderReqIdRef.current) return;
        if (canvas) {
          setVideoPreviewUrl(canvas.toDataURL("image/jpeg", 0.92));
        } else {
          setRenderError(renderFailedMsgRef.current);
        }
      } catch (err) {
        if (cancelled || reqId !== renderReqIdRef.current) return;
        console.warn("[SelectCoverModal] Failed to render frame:", err);
        setRenderError(renderFailedMsgRef.current);
      } finally {
        if (!cancelled && reqId === renderReqIdRef.current) {
          setIsRenderingFrame(false);
        }
      }
    }, 60);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, mode, selectedTimeSec, project, tracks, clips, transitions, captionTracks]);

  // Populate filmstrip thumbnails sequentially when modal opens
  useEffect(() => {
    if (!isOpen || !project) return;
    let cancelled = false;
    setFilmstripUrls(Array(FILMSTRIP_COUNT).fill(null));

    (async () => {
      for (let i = 0; i < FILMSTRIP_COUNT; i++) {
        if (cancelled) return;
        const ratio = FILMSTRIP_COUNT > 1 ? i / (FILMSTRIP_COUNT - 1) : 0;
        const ts = Math.min(timelineDuration * 0.999, ratio * timelineDuration);
        try {
          const canvas = await renderTimelineFrameAt({
            captionTracks,
          timestampSeconds: ts,
            project,
            tracks,
            clips,
            mediaAssets: project.mediaAssets,
            transitions,
          });
          if (cancelled || !canvas) continue;
          const url = canvas.toDataURL("image/jpeg", 0.6);
          setFilmstripUrls((prev) => {
            const next = [...prev];
            next[i] = url;
            return next;
          });
        } catch {
          // Leave slot blank if an individual frame fails
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, project, tracks, clips, transitions, captionTracks, timelineDuration]);

  const updateTimeFromClientX = useCallback(
    (clientX: number) => {
      const el = scrubberRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width),
      );
      setSelectedTimeSec(ratio * timelineDuration);
    },
    [timelineDuration],
  );

  const handleScrubberPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      updateTimeFromClientX(e.clientX);
      const onMove = (moveEvent: PointerEvent) => {
        updateTimeFromClientX(moveEvent.clientX);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [updateTimeFromClientX],
  );

  const handleScrubberKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = Math.max(1 / 30, timelineDuration / 40);
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setSelectedTimeSec((prev) => Math.max(0, prev - step));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setSelectedTimeSec((prev) => Math.min(timelineDuration, prev + step));
      } else if (e.key === "Home") {
        e.preventDefault();
        setSelectedTimeSec(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setSelectedTimeSec(timelineDuration);
      }
    },
    [timelineDuration],
  );

  const handleLocalFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || !file.type.startsWith("image/")) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setLocalPreviewUrl(reader.result);
        }
      };
      reader.readAsDataURL(file);
    },
    [],
  );

  const activePreviewUrl = mode === "video" ? videoPreviewUrl : localPreviewUrl;

  const handleSave = useCallback(() => {
    if (!activePreviewUrl) return;
    setProjectThumbnail(activePreviewUrl);
    toast.success(t("coverModal.savedToast"));
    onClose();
  }, [activePreviewUrl, setProjectThumbnail, t, onClose]);

  if (!isOpen || !project) return null;

  const canvasW = project.canvasWidth || 1920;
  const canvasH = project.canvasHeight || 1080;
  const playheadPercent =
    timelineDuration > 0
      ? Math.max(0, Math.min(100, (selectedTimeSec / timelineDuration) * 100))
      : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="select-cover-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-xl border border-border-default bg-surface-panel shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border-subtle">
          <h2
            id="select-cover-modal-title"
            className="text-sm font-semibold text-text-primary"
          >
            {t("coverModal.title")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="p-1 rounded-md text-text-muted hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer"
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex flex-col items-center gap-4">
          {/* Center Cover Preview */}
          <div
            className="relative w-full flex items-center justify-center rounded-lg bg-surface-app border border-border-subtle overflow-hidden"
            style={{ height: "300px" }}
          >
            <div
              className="relative h-full max-w-full flex items-center justify-center overflow-hidden bg-black"
              style={{ aspectRatio: `${canvasW} / ${canvasH}` }}
            >
              {activePreviewUrl ? (
                <img
                  src={activePreviewUrl}
                  alt={t("coverModal.title")}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 text-text-muted text-xs px-4 text-center">
                  <ImageIcon className="w-7 h-7 opacity-50" />
                  <span>
                    {renderError ??
                      (mode === "local" ? t("coverModal.localPrompt") : "")}
                  </span>
                </div>
              )}

              {mode === "video" && isRenderingFrame && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                  <Loader2 className="w-5 h-5 animate-spin text-white" />
                </div>
              )}
            </div>
          </div>

          {/* Mode Toggle: Select from video | Local */}
          <div
            className="inline-flex rounded-lg bg-surface-elevated p-0.5 border border-border-default"
            role="tablist"
            aria-label={t("coverModal.title")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "video"}
              onClick={() => setMode("video")}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                mode === "video"
                  ? "bg-surface-hover text-text-primary shadow-xs"
                  : "text-text-muted hover:text-text-primary"
              }`}
            >
              {t("coverModal.tabVideo")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "local"}
              onClick={() => setMode("local")}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                mode === "local"
                  ? "bg-surface-hover text-text-primary shadow-xs"
                  : "text-text-muted hover:text-text-primary"
              }`}
            >
              {t("coverModal.tabLocal")}
            </button>
          </div>

          {/* Mode Body */}
          {mode === "video" ? (
            <div className="w-full px-1">
              <div
                ref={scrubberRef}
                role="slider"
                tabIndex={0}
                aria-label={t("coverModal.scrubberLabel")}
                aria-valuemin={0}
                aria-valuemax={Math.round(timelineDuration * 100) / 100}
                aria-valuenow={Math.round(selectedTimeSec * 100) / 100}
                onPointerDown={handleScrubberPointerDown}
                onKeyDown={handleScrubberKeyDown}
                className="relative w-full h-12 rounded-md bg-black border border-border-default overflow-visible cursor-ew-resize select-none focus:outline-none focus:ring-2 focus:ring-accent-primary/60"
              >
                <div className="w-full h-full grid grid-cols-10 overflow-hidden rounded-md">
                  {filmstripUrls.map((url, idx) => (
                    <div
                      key={idx}
                      className="h-full bg-surface-elevated/40 border-r border-black/40 last:border-r-0 overflow-hidden"
                    >
                      {url && (
                        <img
                          src={url}
                          alt=""
                          draggable={false}
                          className="w-full h-full object-cover pointer-events-none"
                        />
                      )}
                    </div>
                  ))}
                </div>

                {/* Scrubber Playhead */}
                <div
                  className="pointer-events-none absolute -top-2 -bottom-1 w-0.5 bg-white shadow"
                  style={{ left: `calc(${playheadPercent}% - 1px)` }}
                >
                  <div className="w-2.5 h-3.5 -ml-[4px] rounded-sm border-2 border-white bg-surface-panel" />
                </div>
              </div>
            </div>
          ) : (
            <div className="w-full flex flex-col items-center justify-center gap-2 py-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleLocalFileChange}
                className="hidden"
                data-testid="cover-local-file-input"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border-default bg-surface-elevated hover:bg-surface-hover text-xs font-medium text-text-primary transition-colors cursor-pointer"
              >
                <UploadIcon className="w-3.5 h-3.5" />
                <span>
                  {localPreviewUrl
                    ? t("coverModal.replaceImage")
                    : t("coverModal.chooseImage")}
                </span>
              </button>
              <span className="text-[11px] text-text-muted">
                {t("coverModal.localHint")}
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-border-subtle bg-surface-raised/50">
          <button
            type="button"
            disabled
            aria-disabled="true"
            title={t("common.comingSoon")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-subtle bg-surface-elevated/60 text-xs font-medium text-text-muted opacity-55 cursor-not-allowed"
          >
            <LockIcon className="w-3 h-3" aria-hidden="true" />
            <span>{t("coverModal.createNewCover")}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg border border-border-default bg-surface-elevated hover:bg-surface-hover text-xs font-medium text-text-primary transition-colors cursor-pointer"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={
                !activePreviewUrl || (mode === "video" && isRenderingFrame)
              }
              className="px-4 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-hover disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              {t("coverModal.save")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

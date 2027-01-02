import { useState, useCallback, useEffect } from "react";
import { useTimelineStore } from "@/store/timelineStore";
import { useCaptionGenerationStore } from "@/store/captionGenerationStore";
import { useProjectStore } from "@/store/projectStore";
import { useHistoryStore } from "@/store/historyStore";
import { useTransportControls } from "@/hooks/usePlaybackClock";
import { useCaptionStore } from "@/store/captionStore";
import { useCaptionCatalogStore } from "@/store/captionCatalogStore";
import { useUIStore } from "@/store/uiStore";
import { useEffectsStore } from "@/features/text-effects/store/effectsStore";
import { parseSubtitlesAsync } from "@/features/subtitles/parser";
import {
  segmentWordTimestamps,
  type CaptionPacingPreset,
  type InputWordTimestamp,
} from "@/features/subtitles/segmentation";
import {
  type CaptionTrack,
  type CaptionCue,
  CAPTION_MODEL_VERSION,
  DEFAULT_CAPTION_STYLE,
  secondsToTicks,
  ticksToSeconds,
  createSyntheticWordTicks,
} from "@/types/captions";
import {
  AddCaptionTrackCommand,
  RemoveCaptionCueCommand,
  UpdateCaptionCueCommand,
  BatchUpdateCaptionCuesCommand,
  UpdateCaptionTrackCommand,
} from "@/core/history/commands/CaptionCommands";
import {
  AddClipCommand,
  DeleteClipCommand,
  BatchAddClipsCommand,
  AddTrackCommand,
  UpdateClipCommand,
} from "@/core/history/commands";
import { ApplyCaptionTrackStyleCommand } from "@/core/history/commands/CaptionTrackStyleCommand";
import { findCaptionMotionStyle, KINETIC_CAPTION_PACK, applyReduceMotionToCaptionStyle } from "@/features/subtitles/kineticCaptions";
import { applyGeneratedKineticCaptions, createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { editCaptionTrack } from "@/core/captions/captionBarEdits";
import {
  resolveSourceTimeFromMapping,
  sourceRangeToClipTimeline,
} from "@/core/timeline/sourceTime";
import { captionSpeechWords } from "@/features/subtitles/captionSpeechWords";
import { runKineticDirector, type DirectorIntensity, type DirectorProposal } from "@/features/subtitles/kineticDirector";
import { TextEffectsApi } from "@/features/text-effects/api/textEffectsApi";
import { useTemplateStore } from "@/features/text-templates/templateStore";
import type { TemplateDefinition } from "@/features/text-templates/types";
import {
  captionPresetToTextClipPatch,
  resolveCaptionPreset,
} from "@/features/subtitles/captionStyles";
import { toast } from "@/lib/toast";
import {
  generateSrt,
  generateVtt,
} from "@/lib/captions/exportSidecar";
import { createTextClip } from "@/lib/text/textClip";
import type { TextClip, Track } from "@/types";
import type { Transcript, TranscriptWord } from "@/types/captions";
import { useTranscriptStore } from "@/store/transcriptStore";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useI18n } from "@/i18n";
import type { TypographyState } from "./types";
import { BUNDLED_FONT_FAMILIES } from "@/core/fonts/bundledFontAssets";
import { dlog, nextFlowId } from "@/lib/devLog";

// ─── Defaults ────────────────────────────────────────────────────────────────

const DEFAULT_TYPOGRAPHY: TypographyState = {
  fontFamily: "Outfit Variable",
  fontSize: 34,
  fontWeight: 700,
  uppercase: false,
  fillColor: "#FFFFFF",
  hasStroke: true,
  strokeColor: "#000000",
  strokeWidth: 3,
  hasShadow: true,
  shadowColor: "rgba(0,0,0,0.85)",
  shadowBlur: 4,
  shadowOffsetY: 2,
  hasBackground: false,
  backgroundColor: "rgba(0,0,0,0.7)",
  backgroundPadding: 8,
  backgroundRadius: 6,
  verticalPosition: "bottom",
  align: "center",
};

export const FONT_OPTIONS = [...BUNDLED_FONT_FAMILIES];

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useCaptionsTab() {
  const { t, t: translate } = useI18n();
  // ── Store subscriptions ────────────────────────────────────────────────────
  const {
    captionTracks,
    activeCaptionTrackId,
    clips,
    tracks,
    setActiveCaptionTrackId,
    ensureTrackForType,
  } = useTimelineStore();
  const { project, mediaAssets: storeMediaAssets } = useProjectStore();
  const { execute } = useHistoryStore();
  const { seek } = useTransportControls();
  const { captionSettings, updateModelDownloadState } = useCaptionStore();
  const { toggleSettingsModal, openSettingsModal, selectedClipIds } =
    useUIStore();
  const {
    entries: captionTemplates,
    status: captionCatalogStatus,
    error: captionCatalogError,
    load: loadCaptionCatalog,
    selectStyle,
  } = useCaptionCatalogStore();

  // ── Derived / computed values ──────────────────────────────────────────────
  const mediaAssets =
    storeMediaAssets.length > 0
      ? storeMediaAssets
      : project?.mediaAssets || [];
  const canvasWidth = project?.canvasWidth || 1920;
  const canvasHeight = project?.canvasHeight || 1080;

  const activeTrack =
    captionTracks.find((t) => t.id === activeCaptionTrackId) ||
    captionTracks[0] ||
    null;

  const cues = activeTrack?.cues || [];

  const timelineCaptionTrack = tracks.find(
    (t) =>
      t.name === "Captions" ||
      (t.type === "text" && t.name.toLowerCase().includes("caption")),
  );

  const timelineCaptionClips = (
    timelineCaptionTrack
      ? clips.filter(
          (c) =>
            c.trackId === timelineCaptionTrack.id &&
            (c.kind === "text" || (c as any).textRole === "caption"),
        )
      : clips.filter((c) => (c as any).textRole === "caption")
  ) as TextClip[];
  const selectedCaptionText = timelineCaptionClips.find((clip) =>
    selectedClipIds.includes(clip.id),
  )?.text;

  const selectedMediaClips = clips.filter(
    (clip) =>
      selectedClipIds.includes(clip.id) &&
      (clip.kind === "video" ||
        clip.kind === "audio" ||
        (clip as any).mediaId) &&
      clip.duration > 0,
  );

  const selectedModel = captionSettings.activeModel;
  const isModelDownloaded =
    !!selectedModel &&
    captionSettings.models[selectedModel]?.status === "downloaded";

  const isLoadingTemplates = captionCatalogStatus === "loading";

  // ── Cross-cutting style state ──────────────────────────────────────────────
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    null,
  );
  const [isApplyingTemplate, setIsApplyingTemplate] = useState(false);
  const [directorIntensity, setDirectorIntensity] = useState<DirectorIntensity>("balanced");
  const [directorProposals, setDirectorProposals] = useState<DirectorProposal[]>([]);
  const [directorMessage, setDirectorMessage] = useState<string | null>(null);

  // ── Typography state ───────────────────────────────────────────────────────
  const [typography, setTypography] =
    useState<TypographyState>(DEFAULT_TYPOGRAPHY);

  // Convenience setter that merges a partial patch into the typography state
  const patchTypography = useCallback((patch: Partial<TypographyState>) => {
    setTypography((prev) => ({ ...prev, ...patch }));
  }, []);

  // ── Error / status state ───────────────────────────────────────────────────
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Clear stale generation errors when the timeline clip selection changes
  useEffect(() => {
    setErrorMsg(null);
  }, [selectedClipIds]);

  // NOTE: Whisper job-ID tracking and unmount cancellation live in
  // CaptionGeneratePanel (the panel owns that state and the cleanup effect is
  // co-located with it). The hook no longer tracks activeJobId.

  // ── Whisper model download progress listener ───────────────────────────────
  useEffect(() => {
    const unlisten = listen<{
      size: string;
      downloadedBytes: number;
      totalBytes: number;
      speedBytesPerSec: number;
    }>("whisper_model_progress", (event) => {
      if (event.payload.size === selectedModel) {
        updateModelDownloadState(selectedModel as any, {
          progressBytes: event.payload.downloadedBytes,
          totalBytes: event.payload.totalBytes,
          speedBytesPerSec: event.payload.speedBytesPerSec,
          status: "downloading",
        });
      }
    });
    return () => {
      void unlisten.then((dispose) => dispose()).catch(() => {});
    };
  }, [selectedModel, updateModelDownloadState]);

  // ── Caption catalog loading ────────────────────────────────────────────────
  const loadCaptionTemplates = useCallback(
    async (forceRefresh = false) => {
      await loadCaptionCatalog(forceRefresh);
    },
    [loadCaptionCatalog],
  );

  // Fetch immediately on mount
  useEffect(() => {
    void loadCaptionTemplates();
  }, [loadCaptionTemplates]);

  // Synchronize selected template ID with loaded cloud templates
  useEffect(() => {
    if (
      selectedTemplateId &&
      !captionTemplates.some((template) => template.id === selectedTemplateId)
    ) {
      setSelectedTemplateId(null);
      selectStyle(null);
    }
  }, [captionTemplates, selectedTemplateId, selectStyle]);

  // ── Track helpers ──────────────────────────────────────────────────────────

  const getOrCreateActiveTrack = (): CaptionTrack => {
    if (activeTrack) return activeTrack;

    const newTrack: CaptionTrack = {
      id: `caption-track-${Date.now()}`,
      captionModelVersion: CAPTION_MODEL_VERSION,
      name: "Captions",
      visible: true,
      locked: false,
      defaultStyle: { ...DEFAULT_CAPTION_STYLE },
      cues: [],
    };

    execute(new AddCaptionTrackCommand(newTrack, captionTracks));
    setActiveCaptionTrackId(newTrack.id);
    return newTrack;
  };

  const getOrCreateTimelineCaptionTrackId = (): string => {
    if (timelineCaptionTrack) return timelineCaptionTrack.id;
    const trackId = ensureTrackForType("text");
    useTimelineStore.setState((state) => ({
      tracks: state.tracks.map((t) =>
        t.id === trackId ? { ...t, name: "Captions" } : t,
      ),
    }));
    return trackId;
  };

  // ── Style broadcast helpers ────────────────────────────────────────────────

  const broadcastStyleUpdate = (
    patch: Partial<TextClip>,
    label = "Update Caption Style",
  ) => {
    const selectedCaptionIds = selectedClipIds.filter((id) =>
      timelineCaptionClips.some((clip) => clip.id === id),
    );
    if (selectedCaptionIds.length === 0) {
      return;
    }
    const targetTrackId = getOrCreateTimelineCaptionTrackId();
    execute(
      new ApplyCaptionTrackStyleCommand(
        targetTrackId,
        patch,
        label,
        selectedCaptionIds,
      ),
    );
  };

  // Build a TextClip patch from the current typography state and an optional override.
  const applyPlainTextCustomization = (override?: Partial<TextClip>) => {
    const t = typography;
    const patch: Partial<TextClip> = {
      fontFamily: t.fontFamily,
      fontSize: t.fontSize,
      fontWeight: t.fontWeight,
      textTransform: t.uppercase ? "uppercase" : "none",
      color: t.fillColor,
      align: t.align,
      valign: t.verticalPosition === "center" ? "middle" : t.verticalPosition,
      stroke: t.hasStroke
        ? { color: t.strokeColor, width: t.strokeWidth }
        : undefined,
      shadow: t.hasShadow
        ? {
            color: t.shadowColor,
            blur: t.shadowBlur,
            offsetX: 0,
            offsetY: t.shadowOffsetY,
          }
        : undefined,
      background: t.hasBackground
        ? {
            color: t.backgroundColor,
            padding: t.backgroundPadding,
            borderRadius: t.backgroundRadius,
          }
        : undefined,
      styleId: undefined, // Clear effect if reverting to plain text
      styleRevisionId: undefined,
      styleContentHash: undefined,
      styleSnapshot: undefined,
      styleDefinition: undefined,
      templateId: undefined,
      templateDefinition: undefined,
      templateSnapshot: undefined,
      captionPreset: undefined,
      presetId: undefined,
      ...override,
    };

    broadcastStyleUpdate(patch, "Customize Caption Typography");
  };

  // Sync the typography state panel to match a template's patch — called after
  // handleApplyCaptionTemplate builds the patch so Section C stays in sync.
  const syncTypographyFromPatch = (patch: Partial<TextClip>) => {
    const updates: Partial<TypographyState> = {};
    if (patch.fontFamily) updates.fontFamily = patch.fontFamily;
    if (patch.fontSize) updates.fontSize = patch.fontSize;
    if (patch.fontWeight !== undefined) updates.fontWeight = patch.fontWeight;
    if (patch.color) updates.fillColor = patch.color;
    if (patch.textTransform)
      updates.uppercase = patch.textTransform === "uppercase";
    if (patch.align) updates.align = patch.align as TypographyState["align"];
    if (patch.valign)
      updates.verticalPosition =
        patch.valign === "middle"
          ? "center"
          : (patch.valign as TypographyState["verticalPosition"]);
    if (patch.stroke) {
      updates.hasStroke = true;
      updates.strokeColor = patch.stroke.color;
      updates.strokeWidth = patch.stroke.width;
    } else if (patch.stroke === undefined && "stroke" in patch) {
      updates.hasStroke = false;
    }
    if (patch.shadow) {
      updates.hasShadow = true;
      updates.shadowColor = patch.shadow.color;
      updates.shadowBlur = patch.shadow.blur;
      updates.shadowOffsetY = patch.shadow.offsetY ?? 2;
    } else if (patch.shadow === undefined && "shadow" in patch) {
      updates.hasShadow = false;
    }
    if (patch.background) {
      updates.hasBackground = true;
      updates.backgroundColor = patch.background.color;
      updates.backgroundPadding = patch.background.padding ?? 10;
      updates.backgroundRadius = patch.background.borderRadius ?? 8;
    } else if (patch.background === undefined && "background" in patch) {
      updates.hasBackground = false;
    }
    if (Object.keys(updates).length > 0) patchTypography(updates);
  };

  // ── Template application ───────────────────────────────────────────────────

  const handleClearCaptionTemplateSelection = () => {
    setSelectedTemplateId(null);
    selectStyle(null);
  };

  const handleApplyCaptionTemplate = async (template: TemplateDefinition) => {
    setSelectedTemplateId(template.id);
    selectStyle(template.id);
    setIsApplyingTemplate(true);
    try {
      // 1. Fetch full template payload if needed and available from API
      let fullPayload = template.templateData || template.lottieData;
      const revisionId =
        (template as any).revisionId ?? (template as any).revision?.revisionId;
      if (!fullPayload && (template as any).isCloud) {
        try {
          if ((template as any).isTextEffect) {
            fullPayload = await TextEffectsApi.getFullEffect(
              "caption",
              template.id,
              { revisionId },
            );
          } else {
            fullPayload = await TextEffectsApi.getTemplateData(
              "caption",
              template.id,
              { revisionId },
            );
          }
        } catch (e) {
          console.warn("[useCaptionsTab] Using local template payload:", e);
        }
      }

      const fullTemplate: TemplateDefinition = {
        ...template,
        templateData: fullPayload || template,
        lottieData: fullPayload || template,
      };

      if ((template as any).isTextEffect && fullPayload) {
        useEffectsStore.setState((state) => ({
          definitions: { ...state.definitions, [template.id]: fullPayload },
        }));
      }

      // 2. Register into useTemplateStore cache so renderers & bounds calculators resolve it instantly
      useTemplateStore.setState((state) => {
        const exists = state.templates.some((t) => t.id === template.id);
        const updatedTemplates = exists
          ? state.templates.map((t) =>
              t.id === template.id ? fullTemplate : t,
            )
          : [...state.templates, fullTemplate];
        return { templates: updatedTemplates };
      });

      // 3. Build comprehensive style patch covering typography, stroke, shadow, background & template
      const isEffect = !!(template as any).isTextEffect || !!fullPayload?.scene;
      const templatePatch = fullTemplate.patch as Partial<TextClip> | undefined;
      const captionPreset =
        templatePatch?.captionPreset ?? resolveCaptionPreset(fullTemplate);
      const patch: Partial<TextClip> = {
        ...(templatePatch || {}),
        ...captionPresetToTextClipPatch(captionPreset),
        templateId: undefined,
        templateDefinition: undefined,
        templateSnapshot: undefined,
        styleId: isEffect ? template.id : undefined,
        styleRevisionId: isEffect ? revisionId : undefined,
        styleContentHash: isEffect
          ? ((template as any).contentHash ?? fullPayload?.contentHash)
          : undefined,
        styleSnapshot: isEffect
          ? (fullPayload?.scene ?? (template as any).styleSnapshot)
          : undefined,
        styleDefinition: isEffect
          ? (fullPayload ?? (template as any).styleDefinition)
          : undefined,
        captionPreset,
      };

      // Sync plain-text controls to match this template for seamless round-trip editing
      syncTypographyFromPatch(patch);

      // Re-apply the new style to any caption clips that are already selected.
      // When no caption clips exist yet the style is still remembered for generation.
      const selectedCaptionIds = selectedClipIds.filter((id) =>
        timelineCaptionClips.some((clip) => clip.id === id),
      );
      if (selectedCaptionIds.length > 0) {
        const targetTrackId = getOrCreateTimelineCaptionTrackId();
        execute(
          new ApplyCaptionTrackStyleCommand(
            targetTrackId,
            patch,
            `Apply Caption Template: ${template.name || template.label || template.id}`,
            selectedCaptionIds,
          ),
        );
        toast.success(
          `Applied template: ${template.name || template.label || "Caption Template"}`,
        );
      }
    } catch (err: any) {
      console.error("[useCaptionsTab] Failed to apply caption template:", err);
      toast.error(err.message || "Failed to load template payload");
    } finally {
      setIsApplyingTemplate(false);
    }
  };

  // ── Plain-text customization ───────────────────────────────────────────────

  const handleTypographyChange = (patch: Partial<TypographyState>) => {
    // Merge into local state first, then broadcast the resulting TextClip patch.
    const next = { ...typography, ...patch };
    setTypography(next);

    // Build the TextClip patch from the merged state directly (not from stale closure).
    const clipPatch: Partial<TextClip> = {
      fontFamily: next.fontFamily,
      fontSize: next.fontSize,
      fontWeight: next.fontWeight,
      textTransform: next.uppercase ? "uppercase" : "none",
      color: next.fillColor,
      align: next.align,
      valign:
        next.verticalPosition === "center" ? "middle" : next.verticalPosition,
      stroke: next.hasStroke
        ? { color: next.strokeColor, width: next.strokeWidth }
        : undefined,
      shadow: next.hasShadow
        ? {
            color: next.shadowColor,
            blur: next.shadowBlur,
            offsetX: 0,
            offsetY: next.shadowOffsetY,
          }
        : undefined,
      background: next.hasBackground
        ? {
            color: next.backgroundColor,
            padding: next.backgroundPadding,
            borderRadius: next.backgroundRadius,
          }
        : undefined,
      styleId: undefined,
      styleRevisionId: undefined,
      styleContentHash: undefined,
      styleSnapshot: undefined,
      styleDefinition: undefined,
      templateId: undefined,
      templateDefinition: undefined,
      templateSnapshot: undefined,
      captionPreset: undefined,
      presetId: undefined,
    };

    broadcastStyleUpdate(clipPatch, "Customize Caption Typography");
  };

  const handleResetToDefault = () => {
    setSelectedTemplateId(null);
    setTypography(DEFAULT_TYPOGRAPHY);

    applyPlainTextCustomization({
      fontFamily: "Outfit Variable",
      fontSize: 34,
      fontWeight: 700,
      textTransform: "none",
      color: "#FFFFFF",
      stroke: { color: "#000000", width: 3 },
      shadow: { color: "rgba(0,0,0,0.85)", blur: 4, offsetX: 0, offsetY: 2 },
      background: undefined,
      styleId: undefined,
      styleRevisionId: undefined,
      styleContentHash: undefined,
      styleSnapshot: undefined,
      styleDefinition: undefined,
      templateId: undefined,
      templateDefinition: undefined,
      templateSnapshot: undefined,
      valign: "bottom",
      align: "center",
    });
  };

  // ── Import ─────────────────────────────────────────────────────────────────

  const importSubtitleText = async (
    text: string,
    format: "srt" | "vtt",
    historyLabel: string,
  ) => {
    setErrorMsg(null);
    try {
      if (
        !selectedTemplateId ||
        !captionTemplates.some((template) => template.id === selectedTemplateId)
      ) {
        throw new Error(
          "Choose a published caption style before importing captions.",
        );
      }
      if (selectedMediaClips.length === 0) {
        throw new Error(
          "Select one or more video or audio clips before importing captions.",
        );
      }
      const blocks = await parseSubtitlesAsync(text, format);

      if (blocks.length === 0) {
        throw new Error(
          "No subtitle blocks found. Please ensure the file is valid SRT or WebVTT.",
        );
      }

      const captionTrack = getOrCreateActiveTrack();
      const timelineTrackId = getOrCreateTimelineCaptionTrackId();

      const newCues: CaptionCue[] = blocks.map((block, idx) => ({
        id: `cue-${Date.now()}-${idx}`,
        startTicks: secondsToTicks(block.startTime),
        endTicks: secondsToTicks(block.endTime),
        text: block.text,
        styleVersion: 1,
      }));

      const activeTemplate =
        captionTemplates.find((t) => t.id === selectedTemplateId) ||
        captionTemplates[0];
      const isEffect = !!(activeTemplate as any)?.isTextEffect;
      const activeTemplatePatch = activeTemplate?.patch as
        | Partial<TextClip>
        | undefined;
      const captionPreset = activeTemplate
        ? activeTemplatePatch?.captionPreset ?? resolveCaptionPreset(activeTemplate)
        : undefined;
      const t = typography;

      // Create native timeline TextClips
      const importTargetClip = selectedMediaClips[0];
      const newClips: TextClip[] = blocks.map((block, idx) => {
        const clip = createTextClip({
          trackId: timelineTrackId,
          startTime: block.startTime,
          duration: Math.max(0.1, block.endTime - block.startTime),
          text: block.text,
          canvasWidth,
          canvasHeight,
          fontFamily: t.fontFamily,
          fontSize: t.fontSize,
          fontWeight: t.fontWeight,
          color: t.fillColor,
          position: t.verticalPosition,
          textRole: "caption",
          captionCueId: newCues[idx]?.id,
          templateId: undefined,
          templateDefinition: undefined,
          styleId: isEffect ? activeTemplate?.id : undefined,
          styleRevisionId: isEffect
            ? (activeTemplate as any)?.revisionId
            : undefined,
          styleContentHash: isEffect
            ? (activeTemplate as any)?.contentHash
            : undefined,
          styleSnapshot: isEffect
            ? (activeTemplate as any)?.styleSnapshot ||
              (activeTemplate as any)?.templateData?.scene
            : undefined,
          styleDefinition: isEffect
            ? (activeTemplate as any)?.styleDefinition ||
              (activeTemplate as any)?.templateData
            : undefined,
          captionPreset,
          stroke: t.hasStroke
            ? { color: t.strokeColor, width: t.strokeWidth }
            : undefined,
          background: t.hasBackground
            ? {
                color: t.backgroundColor,
                padding: t.backgroundPadding,
                borderRadius: t.backgroundRadius,
              }
            : undefined,
        });
        if (importTargetClip) clip.linkedClipId = importTargetClip.id;
        return clip;
      });

      const history = useHistoryStore.getState();
      history.beginTransaction(historyLabel);
      try {
        history.execute(
          new BatchUpdateCaptionCuesCommand(
            captionTrack,
            newCues,
            historyLabel,
          ),
        );
        history.execute(new BatchAddClipsCommand(newClips));
        history.commitTransaction();
      } catch (importErr) {
        history.rollbackTransaction();
        throw importErr;
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to parse captions.");
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const format = file.name.toLowerCase().endsWith(".vtt") ? "vtt" : "srt";
      await importSubtitleText(text, format, "Import Subtitles");
    } finally {
      // Reset the input value via the event target so the same file can be
      // re-imported if needed. The toolbar component owns the ref; resetting
      // via e.currentTarget is equivalent and avoids threading the ref here.
      e.currentTarget.value = "";
    }
  };

  // ── Export ─────────────────────────────────────────────────────────────────

  const handleExport = (format: "srt" | "vtt") => {
    if (!activeTrack || !cues.length) return;
    const content = format === "vtt" ? generateVtt(activeTrack) : generateSrt(activeTrack);

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `captions_${Date.now()}.${format}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // ── Manual cue add ─────────────────────────────────────────────────────────

  const handleAddManualCaption = () => {
    const playheadTime = (window as any)._lastPlayheadTime || 0;
    const duration = 2.0;
    const track = getOrCreateActiveTrack();
    const timelineTrackId = getOrCreateTimelineCaptionTrackId();
    const t = typography;

    const newCue: CaptionCue = {
      id: `cue-${Date.now()}`,
      startTicks: secondsToTicks(playheadTime),
      endTicks: secondsToTicks(playheadTime + duration),
      text: "New Caption Text",
      styleVersion: 1,
      timingSource: "typed",
    };
    const nextTrack: CaptionTrack = {
      ...track,
      cues: [...track.cues, newCue].sort((a, b) => a.startTicks - b.startTicks),
      syntheticWordTicksByCueId: {
        ...track.syntheticWordTicksByCueId,
        [newCue.id]: createSyntheticWordTicks(
          newCue.id,
          newCue.text,
          newCue.startTicks,
          newCue.endTicks,
        ),
      },
    };

    const activeTemplate =
      captionTemplates.find((tmpl) => tmpl.id === selectedTemplateId) ||
      captionTemplates[0];
    const isEffect = !!(activeTemplate as any)?.isTextEffect;

    const textClip = createTextClip({
      trackId: timelineTrackId,
      startTime: playheadTime,
      duration,
      text: "New Caption Text",
      canvasWidth,
      canvasHeight,
      fontFamily: t.fontFamily,
      fontSize: t.fontSize,
      fontWeight: t.fontWeight,
      color: t.fillColor,
      position: t.verticalPosition,
      textRole: "caption",
      captionCueId: newCue.id,
      templateId: isEffect ? undefined : activeTemplate?.id,
      templateDefinition: isEffect ? undefined : (activeTemplate as any),
      styleId: isEffect ? activeTemplate?.id : undefined,
      styleRevisionId: isEffect
        ? (activeTemplate as any)?.revisionId
        : undefined,
      styleContentHash: isEffect
        ? (activeTemplate as any)?.contentHash
        : undefined,
      styleSnapshot: isEffect
        ? (activeTemplate as any)?.styleSnapshot ||
          (activeTemplate as any)?.templateData?.scene
        : undefined,
      styleDefinition: isEffect
        ? (activeTemplate as any)?.styleDefinition ||
          (activeTemplate as any)?.templateData
        : undefined,
      stroke: t.hasStroke
        ? { color: t.strokeColor, width: t.strokeWidth }
        : undefined,
      shadow: t.hasShadow
        ? {
            color: t.shadowColor,
            blur: t.shadowBlur,
            offsetX: 0,
            offsetY: t.shadowOffsetY,
          }
        : undefined,
      background: t.hasBackground
        ? {
            color: t.backgroundColor,
            padding: t.backgroundPadding,
            borderRadius: t.backgroundRadius,
          }
        : undefined,
    });

    const history = useHistoryStore.getState();
    history.beginTransaction("Add Caption");
    try {
      history.execute(new UpdateCaptionTrackCommand(track, nextTrack, "Add Typed Caption"));
      history.execute(new AddClipCommand(textClip));
      history.commitTransaction();
    } catch (cueErr) {
      history.rollbackTransaction();
      throw cueErr;
    }
  };

  // ── Auto-generate ──────────────────────────────────────────────────────────

  /**
   * Runs the full Whisper transcription + segmentation pipeline.
   *
   * The generate panel owns its own visual state (isGenerating, progress,
   * activeJobId). We accept optional setter callbacks so the panel can drive
   * those states from inside this async function when it passes them down.
   * Callers that don't need fine-grained progress control may pass no-op stubs.
   */
  const handleAutoGenerate = async (
    progressSetter: (v: string | null) => void,
    activeJobIdSetter: (v: string | null) => void,
    pacingPreset: CaptionPacingPreset,
    useCustomTypography = false,
    kineticPresetId: string | null = null,
    reduceKineticMotion = false,
  ) => {
    const model = captionSettings.activeModel || "tiny";
    const language = captionSettings.language || "auto";
    const t = typography;

    const hasPublishedStyle =
      !useCustomTypography && !!selectedTemplateId &&
      captionTemplates.some((template) => template.id === selectedTemplateId);
    if (!hasPublishedStyle && !useCustomTypography && pacingPreset !== "kinetic") {
      setErrorMsg(
        "Choose a published caption style before generating captions.",
      );
      return;
    }
    const kineticStyle = pacingPreset === "kinetic"
      ? findCaptionMotionStyle(kineticPresetId)
      : undefined;
    if (pacingPreset === "kinetic" && !kineticStyle) {
      setErrorMsg(translate("captions.generate.reasonSelectKineticStyle"));
      return;
    }

    if (selectedMediaClips.length === 0) {
      setErrorMsg(
        "Select one or more video or audio clips before generating captions.",
      );
      return;
    }

    const modelState = captionSettings.models[model];
    if (modelState?.status !== "downloaded") {
      setErrorMsg(
        `Whisper model "${model}" is not downloaded yet. Please download it from Settings → Captions.`,
      );
      openSettingsModal("captions");
      return;
    }

    const generationFlow = nextFlowId();
    const generationStartedAt = performance.now();
    dlog.info(
      "text",
      "caption.generate.started",
      {
        sourceClipCount: selectedMediaClips.length,
        model,
        language,
        pacingPreset,
        hasPublishedStyle,
      },
      generationFlow,
    );
    setErrorMsg(null);
    progressSetter("Extracting timeline audio & running Whisper…");

    try {
      const generationProjectId = project?.id ?? null;
      const isSameProject = () =>
        useProjectStore.getState().project?.id === generationProjectId;

      const pendingCaptionTrack: CaptionTrack =
        activeTrack ?? {
          id: `caption-track-${Date.now()}`,
          captionModelVersion: CAPTION_MODEL_VERSION,
          name: "Captions",
          visible: true,
          locked: false,
          defaultStyle: { ...DEFAULT_CAPTION_STYLE },
          cues: [],
        };
      const captionTrack = activeTrack ?? pendingCaptionTrack;
      const timelineTrackId =
        timelineCaptionTrack?.id ?? `caption-timeline-${Date.now()}`;
      const activeTemplate = hasPublishedStyle
        ? captionTemplates.find((tmpl) => tmpl.id === selectedTemplateId)
        : undefined;
      const isEffect = !!(activeTemplate as any)?.isTextEffect;
      const generatedCues: CaptionCue[] = [];
      const generatedTimelineClips: TextClip[] = [];
      let transcribedWordCount = 0;
      let cuesOutsideSelectedRange = 0;
      let skippedUnreadyAssets = 0;
      let wasCancelled = false;
      let lastClipError: string | null = null;

      for (const mediaClip of selectedMediaClips) {
        if (useCaptionGenerationStore.getState().status === "cancelling") {
          wasCancelled = true;
          break;
        }
        const asset = mediaAssets.find(
          (a) => a.id === (mediaClip as any).mediaId,
        );
        if (!asset || !asset.path) {
          skippedUnreadyAssets += 1;
          continue;
        }

        const jobId = `caption-job-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}`;
        activeJobIdSetter(jobId);

        // Build a short, readable display name:
        // strip extension → strip trailing bracket IDs like [1120622...] → trim to 22 chars
        const rawName = asset.name || "media";
        const noExt = rawName.replace(/\.[^.]+$/, "");
        const cleaned = noExt.replace(/\s*\[[^\]]*\]\s*$/, "").trim();
        const displayName =
          cleaned.length > 22 ? `${cleaned.slice(0, 22)}…` : cleaned;

        let unlistenProgress: (() => void) | null = null;
        try {
          unlistenProgress = await listen<{
            jobId: string;
            progress: number;
          }>("caption_transcription_progress", (event) => {
            if (event.payload.jobId === jobId) {
              progressSetter(
                `Transcribing "${displayName}" (${event.payload.progress}%)…`,
              );
            }
          });
        } catch {
          // Tauri event listener unavailable in tests/mocks
        }

        try {
          if (useCaptionGenerationStore.getState().status === "cancelling") {
            wasCancelled = true;
            break;
          }
          progressSetter(`Transcribing "${displayName}"…`);
          const srcA = resolveSourceTimeFromMapping(
            (mediaClip as any).playbackMapping,
            (mediaClip as any).speed,
            0,
            (mediaClip as any).trimIn ?? 0,
            (mediaClip as any).trimOut ?? 0,
          );
          const srcB = resolveSourceTimeFromMapping(
            (mediaClip as any).playbackMapping,
            (mediaClip as any).speed,
            (mediaClip as any).duration ?? 0,
            (mediaClip as any).trimIn ?? 0,
            (mediaClip as any).trimOut ?? 0,
          );
          const clipSourceStartSec = Math.max(0, Math.min(srcA, srcB));
          const clipSourceEndSec = Math.max(clipSourceStartSec, Math.max(srcA, srcB));
          const sourceDurationSec = clipSourceEndSec - clipSourceStartSec;
          const sourceStartTicks = Math.round(clipSourceStartSec * 1_000_000);
          const sourceDurationTicks = sourceDurationSec > 0.05
            ? Math.round(sourceDurationSec * 1_000_000)
            : null;
          const sourceStartOffsetMs = Math.round(clipSourceStartSec * 1000);

          const rawSegments = await invoke<any[]>("generate_auto_captions", {
            videoPath: asset.path,
            modelSize: model,
            language: language === "auto" ? null : language,
            jobId,
            sourceStartTicks,
            durationTicks: sourceDurationTicks,
          });

          if (!isSameProject() || useCaptionGenerationStore.getState().status === "cancelling") {
            wasCancelled = true;
            break;
          }

          if (!rawSegments || rawSegments.length === 0) continue;

          // Flatten token-level word timestamps (shifted back to source-media coordinates)
          const allWords: InputWordTimestamp[] = [];
          rawSegments.forEach((seg) => {
            if (seg.words && seg.words.length > 0) {
              seg.words.forEach((w: any) => {
                allWords.push({
                  word: w.word,
                  startMs: (w.startMs ?? w.start_ms ?? 0) + sourceStartOffsetMs,
                  endMs: (w.endMs ?? w.end_ms ?? 0) + sourceStartOffsetMs,
                  probability: w.probability,
                });
              });
            } else {
              allWords.push({
                word: seg.text,
                startMs: (seg.startMs ?? seg.start_ms ?? 0) + sourceStartOffsetMs,
                endMs: (seg.endMs ?? seg.end_ms ?? 0) + sourceStartOffsetMs,
              });
            }
          });
          transcribedWordCount += allWords.length;
          dlog.info(
            "text",
            "caption.generate.transcription_complete",
            { segmentCount: rawSegments.length, wordCount: allWords.length },
            generationFlow,
          );

          // Build canonical Transcript and store in transcriptStore
          const transcriptId = `transcript-${asset.id}`;
          const transcriptWords: TranscriptWord[] = allWords.map((w, idx) => ({
            id: `word-${asset.id}-${idx}`,
            text: w.word,
            startMs: w.startMs,
            endMs: w.endMs,
            gapToNextMs: (w as any).gapToNextMs ?? 0,
            probability: w.probability,
          }));

          const transcript: Transcript = {
            id: transcriptId,
            sourceMediaId: asset.id,
            mediaId: asset.id,
            language: language || "auto",
            text: allWords.map((w) => w.word).join(" "),
            words: transcriptWords,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          useTranscriptStore.getState().setTranscript(transcript);

          // Run Smart NLE Segmentation with selected pacing preset
          progressSetter("Applying smart subtitle segmentation…");
          const segmentedCues = segmentWordTimestamps(allWords, {
            preset: kineticStyle?.mode === "word-highlight" ? "phrase" : pacingPreset,
            maxLines: 1,
            maxWordsPerCue:
              kineticStyle?.preferredWordsPerCue ??
              (pacingPreset === "word" ? 1 : pacingPreset === "kinetic" ? 3 : 5),
            ...(kineticStyle?.mode === "word-highlight" ? { maxCharsPerLine: 36 } : {}),
          });

          segmentedCues.forEach((sc, idx) => {
            const range = sourceRangeToClipTimeline(mediaClip, sc.startMs / 1000, sc.endMs / 1000);
            // Transcript timestamps are source-relative, including on retimed clips.
            if (range) {
              const finalStartSec = range.start;
              const finalDurationSec = range.end - range.start;
              const finalEndSec = finalStartSec + finalDurationSec;

              const cueId = `caption-${Date.now()}-${mediaClip.id}-${idx}`;
              const captionPreset = activeTemplate
                ? (activeTemplate.patch as Partial<TextClip> | undefined)
                    ?.captionPreset ?? resolveCaptionPreset(activeTemplate)
                : undefined;

              generatedCues.push({
                id: cueId,
                startTicks: secondsToTicks(finalStartSec),
                endTicks: secondsToTicks(finalEndSec),
                text: sc.text,
                styleVersion: 1,
                timingSource: "speech",
              });

              // Create native TextClip with word timestamps, transcriptId, and linkedClipId
              const textClip = createTextClip({
                ...(captionPreset
                  ? captionPresetToTextClipPatch(captionPreset)
                  : {}),
                trackId: timelineTrackId,
                startTime: finalStartSec,
                duration: finalDurationSec,
                text: sc.text,
                canvasWidth,
                canvasHeight,
                fontFamily: t.fontFamily,
                fontSize: t.fontSize,
                fontWeight: t.fontWeight,
                textTransform: t.uppercase ? "uppercase" : "none",
                color: t.fillColor,
                position: t.verticalPosition,
                textRole: "caption",
                captionCueId: cueId,
                templateId: undefined,
                templateDefinition: undefined,
                styleId: isEffect ? activeTemplate?.id : undefined,
                styleRevisionId: isEffect
                  ? (activeTemplate as any)?.revisionId
                  : undefined,
                styleContentHash: isEffect
                  ? (activeTemplate as any)?.contentHash
                  : undefined,
                styleSnapshot: isEffect
                  ? (activeTemplate as any)?.styleSnapshot ||
                    (activeTemplate as any)?.templateData?.scene
                  : undefined,
                styleDefinition: isEffect
                  ? (activeTemplate as any)?.styleDefinition ||
                    (activeTemplate as any)?.templateData
                  : undefined,
                captionPreset,
                words: sc.words.map((w) => ({
                  word: w.word,
                  start: w.start,
                  end: w.end,
                  probability: w.probability,
                })),
                stroke: t.hasStroke
                  ? { color: t.strokeColor, width: t.strokeWidth }
                  : undefined,
                shadow: t.hasShadow
                  ? {
                      color: t.shadowColor,
                      blur: t.shadowBlur,
                      offsetX: 0,
                      offsetY: t.shadowOffsetY,
                    }
                  : undefined,
                background: t.hasBackground
                  ? {
                      color: t.backgroundColor,
                      padding: t.backgroundPadding,
                      borderRadius: t.backgroundRadius,
                    }
                  : undefined,
              });

              textClip.transcriptId = transcriptId;
              textClip.linkedClipId = mediaClip.id;

              generatedTimelineClips.push(textClip);
            } else {
              cuesOutsideSelectedRange += 1;
            }
          });
        } catch (clipErr: any) {
          dlog.error(
            "text",
            "caption.generate.source_failed",
            {
              errorName:
                clipErr instanceof Error ? clipErr.name : typeof clipErr,
              cancelled: clipErr?.type === "Cancelled",
            },
            generationFlow,
          );
          if (clipErr?.type === "Cancelled") {
            wasCancelled = true;
            toast.info("Transcription cancelled");
            break;
          }
          const clipErrMsg =
            typeof clipErr === "string"
              ? clipErr
              : clipErr?.message || clipErr?.type || JSON.stringify(clipErr);
          lastClipError = clipErrMsg;
          toast.error(`Caption generation failed: ${clipErrMsg}`);
          console.error(
            `[useCaptionsTab] Transcription error for clip ${mediaClip.id}:`,
            clipErr,
          );
        } finally {
          if (unlistenProgress) unlistenProgress();
          activeJobIdSetter(null);
        }
      }

      if (!isSameProject() || wasCancelled || useCaptionGenerationStore.getState().status === "cancelling") {
        return;
      }

      if (generatedCues.length > 0) {
        // Enforce strict cross-clip non-overlap across all generated cues and timeline clips.
        const sortedCues = [...generatedCues].sort((a, b) => a.startTicks - b.startTicks);
        for (let i = 0; i < sortedCues.length - 1; i++) {
          if (sortedCues[i].endTicks > sortedCues[i + 1].startTicks) {
            sortedCues[i] = {
              ...sortedCues[i],
              endTicks: Math.max(sortedCues[i].startTicks + 40_000, sortedCues[i + 1].startTicks),
            };
          }
        }
        generatedTimelineClips.sort((a, b) => a.startTime - b.startTime);
        for (let i = 0; i < generatedTimelineClips.length - 1; i++) {
          const nextStart = generatedTimelineClips[i + 1].startTime;
          if (generatedTimelineClips[i].startTime + generatedTimelineClips[i].duration > nextStart) {
            generatedTimelineClips[i].duration = Math.max(
              0.04,
              nextStart - generatedTimelineClips[i].startTime,
            );
          }
        }
        const generatedTrack = {
          ...captionTrack,
          cues: sortedCues,
        };
        const kineticResult = kineticStyle
          ? applyGeneratedKineticCaptions(
              generatedTrack, generatedTimelineClips, applyReduceMotionToCaptionStyle(kineticStyle, reduceKineticMotion),
              canvasWidth, canvasHeight, project?.frameRate ?? 30,
              captionSpeechWords([...clips, ...generatedTimelineClips], { transcripts: useTimelineStore.getState().transcripts }),
            )
          : null;
        const history = useHistoryStore.getState();
        dlog.info(
          "text",
          "caption.generate.timeline_apply_started",
          {
            cueCount: generatedCues.length,
            projectionCount: generatedTimelineClips.length,
            linkedProjectionCount: generatedTimelineClips.filter(
              (clip) => Boolean(clip.captionCueId),
            ).length,
            addedCaptionTrack: !activeTrack,
            addedTimelineTrack: !timelineCaptionTrack,
          },
          generationFlow,
        );
        history.beginTransaction("Auto-Generate Captions");
        try {
          if (!activeTrack) {
            history.execute(
              new AddCaptionTrackCommand(pendingCaptionTrack, captionTracks),
            );
          }
          if (!timelineCaptionTrack) {
            const captionTimelineTrack: Track = {
              id: timelineTrackId,
              type: "text",
              name: "Captions",
              muted: false,
              locked: false,
              visible: true,
              height: 30,
            };
            history.execute(new AddTrackCommand(captionTimelineTrack));
          }
          history.execute(
            new BatchUpdateCaptionCuesCommand(
              captionTrack,
              generatedCues,
              "Auto-Generate Captions",
            ),
          );
          if (kineticResult) {
            history.execute(new UpdateCaptionTrackCommand(
              generatedTrack, kineticResult.track, "Apply Kinetic Caption Style",
            ));
          }
          history.execute(new BatchAddClipsCommand(kineticResult?.clips ?? generatedTimelineClips));
          history.commitTransaction();
          dlog.info(
            "text",
            "caption.generate.timeline_apply_completed",
            {
              cueCount: generatedCues.length,
              projectionCount: generatedTimelineClips.length,
              durationMs: Number(
                (performance.now() - generationStartedAt).toFixed(1),
              ),
            },
            generationFlow,
          );
        } catch (genErr) {
          history.rollbackTransaction();
          throw genErr;
        }
        setErrorMsg(null);
      } else if (wasCancelled) {
        setErrorMsg(null);
      } else if (lastClipError) {
        setErrorMsg(`Caption generation failed: ${lastClipError}`);
      } else if (skippedUnreadyAssets > 0 && transcribedWordCount === 0) {
        setErrorMsg(
          "Selected media is still loading or missing a local file path. Please wait a moment and try again.",
        );
      } else {
        dlog.warn(
          "text",
          "caption.generate.no_cues",
          {
            transcribedWordCount,
            cuesOutsideSelectedRange,
            skippedUnreadyAssets,
            wasCancelled,
          },
          generationFlow,
        );
        setErrorMsg(
          transcribedWordCount > 0 && cuesOutsideSelectedRange > 0
            ? "Speech was detected, but it falls outside the selected clip's trimmed range. Check the clip trim or select the full clip."
            : transcribedWordCount > 0
              ? "Speech was detected, but no caption cue fit the selected clip. Check the clip timing and pacing settings."
              : "No speech was detected in the selected media audio. Check that the source has an audible speech track.",
        );
      }
    } catch (err: any) {
      dlog.error(
        "text",
        "caption.generate.failed",
        {
          errorName: err instanceof Error ? err.name : typeof err,
          durationMs: Number(
            (performance.now() - generationStartedAt).toFixed(1),
          ),
        },
        generationFlow,
      );
      setErrorMsg(err.message || "Failed to generate captions.");
    } finally {
      progressSetter(null);
    }
  };

  // ── Cue mutations ──────────────────────────────────────────────────────────

  const handleCueTextChange = (cue: CaptionCue, text: string) => {
    if (!activeTrack) return;
    const group = activeTrack.kineticGroups?.find((item) => item.id === cue.groupId);
    if (group?.renderMode === "choreography") {
      const bar = timelineCaptionClips.find((item) => item.captionCueId === cue.id || item.captionCueIds?.includes(cue.id));
      if (!bar) return;
      const next = editCaptionTrack(activeTrack, { ...bar, captionCueId: cue.id, captionCueIds: [cue.id] },
        { type: "update", clipId: bar.id, text }, {
          width: canvasWidth, height: canvasHeight, fps: project?.frameRate ?? 30,
          speechWords: captionSpeechWords(clips, { transcripts: useTimelineStore.getState().transcripts }),
        });
      useHistoryStore.getState().execute(new UpdateCaptionTrackCommand(activeTrack, next, "Edit Caption"));
      return;
    }
    const updatedCue = { ...cue, text };
    let nextTrack: CaptionTrack | null =
      cue.timingSource === "typed"
        ? {
            ...activeTrack,
            cues: activeTrack.cues.map((item) =>
              item.id === cue.id ? updatedCue : item,
            ),
            syntheticWordTicksByCueId: {
              ...activeTrack.syntheticWordTicksByCueId,
              [cue.id]: createSyntheticWordTicks(
                cue.id,
                text,
                cue.startTicks,
                cue.endTicks,
              ),
            },
          }
        : null;

    let projectedText = text;
    let projectedStartTime = ticksToSeconds(cue.startTicks);
    let projectedDuration = ticksToSeconds(cue.endTicks - cue.startTicks);
    let kineticProjection: Partial<TextClip> = {};
    const kineticGroup = cue.groupId
      ? activeTrack.kineticGroups?.find((group) => group.id === cue.groupId)
      : undefined;
    if (kineticGroup) {
      const baseTrack: CaptionTrack = nextTrack ?? {
        ...activeTrack,
        cues: activeTrack.cues.map((item) => item.id === cue.id ? updatedCue : item),
      };
      const preset =
        findCaptionMotionStyle(kineticGroup.presetId) ??
        KINETIC_CAPTION_PACK[0];
      const run = createKineticCaptionRun(
        baseTrack,
        kineticGroup.cueIds,
        preset,
        canvasWidth,
        canvasHeight,
        project?.frameRate ?? 30,
        kineticGroup,
      );
      nextTrack = run.track;
      projectedText = run.text;
      projectedStartTime = ticksToSeconds(run.startTicks);
      projectedDuration = ticksToSeconds(run.endTicks - run.startTicks);
      kineticProjection = {
        captionGroupId: run.group.id,
        captionCueIds: run.cueIds,
        resolvedChoreography: run.group.resolvedChoreography,
        kineticOverrides: run.group.kineticOverrides,
      };
    }

    // Prefer stable identity; retain a timing fallback for older projects that
    // predate captionCueId on timeline projections.
    const matchingClip = timelineCaptionClips.find(
      (c) => c.captionCueId === cue.id || c.captionCueIds?.includes(cue.id),
    ) ?? timelineCaptionClips.find(
      (c) =>
        !c.captionCueId &&
        Math.abs(c.startTime - ticksToSeconds(cue.startTicks)) < 0.1,
    );

    if (matchingClip) {
      const history = useHistoryStore.getState();
      history.beginTransaction("Update Caption Cue");
      try {
        history.execute(
          nextTrack
            ? new UpdateCaptionTrackCommand(
                activeTrack,
                nextTrack,
                kineticGroup ? "Edit Kinetic Caption" : "Edit Typed Caption",
              )
            : new UpdateCaptionCueCommand(activeTrack, updatedCue),
        );
        history.execute(
          new UpdateClipCommand(matchingClip.id, matchingClip, {
            text: projectedText,
            startTime: projectedStartTime,
            duration: projectedDuration,
            ...kineticProjection,
            ...(kineticGroup ? {} : { captionCueId: cue.id }),
          } as Partial<TextClip>),
        );
        history.commitTransaction();
      } catch (err) {
        history.rollbackTransaction();
        throw err;
      }
    } else {
      execute(
        nextTrack
          ? new UpdateCaptionTrackCommand(
              activeTrack,
              nextTrack,
              kineticGroup ? "Edit Kinetic Caption" : "Edit Typed Caption",
            )
          : new UpdateCaptionCueCommand(activeTrack, updatedCue),
      );
    }
  };

  const handleCueDelete = (cueId: string) => {
    if (!activeTrack) return;
    const cue = activeTrack.cues.find((item) => item.id === cueId);
    const group = cue?.groupId
      ? activeTrack.kineticGroups?.find((item) => item.id === cue.groupId)
      : undefined;
    if (cue && group?.renderMode === "choreography") {
      const bar = timelineCaptionClips.find((item) => item.captionCueId === cueId || item.captionCueIds?.includes(cueId));
      if (!bar) return;
      const next = editCaptionTrack(activeTrack, { ...bar, captionCueId: cueId, captionCueIds: [cueId] },
        { type: "delete", clipId: bar.id }, {
          width: canvasWidth, height: canvasHeight, fps: project?.frameRate ?? 30,
          speechWords: captionSpeechWords(clips, { transcripts: useTimelineStore.getState().transcripts }),
        });
      useHistoryStore.getState().execute(new UpdateCaptionTrackCommand(activeTrack, next, "Delete Caption"));
      return;
    }
    if (!cue || !group) {
      execute(new RemoveCaptionCueCommand(activeTrack, cueId));
      return;
    }

    const remainingCueIds = group.cueIds.filter((id) => id !== cueId);
    const projection = timelineCaptionClips.find((clip) => clip.captionGroupId === group.id);
    const nextTrackBase: CaptionTrack = {
      ...activeTrack,
      cues: activeTrack.cues.filter((item) => item.id !== cueId),
      syntheticWordTicksByCueId: Object.fromEntries(
        Object.entries(activeTrack.syntheticWordTicksByCueId ?? {}).filter(([id]) => id !== cueId),
      ),
    };
    const history = useHistoryStore.getState();
    history.beginTransaction("Delete Caption Cue");
    try {
      if (remainingCueIds.length === 0) {
        const nextTrack: CaptionTrack = {
          ...nextTrackBase,
          kineticGroups: (activeTrack.kineticGroups ?? []).filter((item) => item.id !== group.id),
          directorDecisions: (activeTrack.directorDecisions ?? []).filter((item) => item.groupId !== group.id),
        };
        history.execute(new UpdateCaptionTrackCommand(activeTrack, nextTrack, "Delete Kinetic Caption"));
        if (projection) history.execute(new DeleteClipCommand(projection.id));
      } else {
        const preset =
          findCaptionMotionStyle(group.presetId) ??
          KINETIC_CAPTION_PACK[0];
        const run = createKineticCaptionRun(
          nextTrackBase,
          remainingCueIds,
          preset,
          canvasWidth,
          canvasHeight,
          project?.frameRate ?? 30,
          group,
        );
        history.execute(new UpdateCaptionTrackCommand(activeTrack, run.track, "Delete Caption Cue"));
        if (projection) {
          history.execute(
            new UpdateClipCommand(projection.id, projection, {
              text: run.text,
              startTime: ticksToSeconds(run.startTicks),
              duration: ticksToSeconds(run.endTicks - run.startTicks),
              captionCueIds: run.cueIds,
              resolvedChoreography: run.group.resolvedChoreography,
              kineticOverrides: run.group.kineticOverrides,
            } as Partial<TextClip>),
          );
        }
      }
      history.commitTransaction();
    } catch (error) {
      history.rollbackTransaction();
      throw error;
    }
  };

  const handleRunDirector = () => {
    const selectedCaptionClip = timelineCaptionClips.find((clip) =>
      selectedClipIds.includes(clip.id),
    );
    const associatedMediaClip = selectedCaptionClip?.linkedClipId
      ? clips.find((clip) => clip.id === selectedCaptionClip.linkedClipId)
      : undefined;
    const rangeClip =
      selectedMediaClips[0] ??
      (associatedMediaClip?.kind === "video" || associatedMediaClip?.kind === "audio"
        ? associatedMediaClip
        : undefined);
    if (!rangeClip) {
      setDirectorMessage(t("captions.director.reasonSelectMedia"));
      return;
    }
    if (!activeTrack || activeTrack.cues.length === 0) {
      setDirectorMessage(t("captions.director.reasonNoCaptions"));
      return;
    }
    const rangeStartTicks = secondsToTicks(rangeClip.startTime);
    const rangeEndTicks = secondsToTicks(rangeClip.startTime + rangeClip.duration);
    const result = runKineticDirector(
      activeTrack.cues,
      { startTicks: rangeStartTicks, endTicks: rangeEndTicks },
      directorIntensity,
    );
    setDirectorProposals(result.proposals);
    setDirectorMessage(
      result.proposals.length === 0
        ? "No moments reached the score floor in this range."
        : `${result.proposals.length} proposals • ${result.selectedSeconds.toFixed(1)} / ${result.budgetSeconds.toFixed(1)} s budget`,
    );
  };

  const handleAcceptDirectorProposals = (
    accepted: DirectorProposal[],
    kineticPresetId?: string,
  ) => {
    if (!activeTrack || accepted.length === 0) return;
    const style =
      findCaptionMotionStyle(kineticPresetId) ??
      KINETIC_CAPTION_PACK[0];
    const history = useHistoryStore.getState();
    let nextTrack = activeTrack;
    const newProjectionClips: TextClip[] = [];
    const decisions = [...(activeTrack.directorDecisions ?? [])];
    for (const proposal of accepted) {
      const run = createKineticCaptionRun(
        nextTrack,
        proposal.cueIds,
        style,
        canvasWidth,
        canvasHeight,
        project?.frameRate ?? 30,
      );
      nextTrack = run.track;
      const decisionId = `decision-${proposal.id}`;
      const decision = {
        id: decisionId,
        source: "director" as const,
        locked: false,
        score: proposal.score,
        reasonCodes: proposal.reasonCodes,
        directorVersion: "0.1.0",
        presetId: style.id,
        packId: run.group.packId,
        groupId: run.group.id,
        cueIds: run.group.cueIds,
      };
      decisions.push(decision);
      nextTrack = {
        ...nextTrack,
        directorDecisions: [
          ...(nextTrack.directorDecisions ?? []).filter((item) => item.id !== decision.id),
          decision,
        ],
      };
      const projection = createTextClip({
        trackId: getOrCreateTimelineCaptionTrackId(),
        startTime: ticksToSeconds(run.startTicks),
        duration: ticksToSeconds(run.endTicks - run.startTicks),
        text: run.text,
        canvasWidth,
        canvasHeight,
        fontFamily: style.fontFamily,
        fontSize: typography.fontSize,
        fontWeight: typography.fontWeight,
        color: typography.fillColor,
        position: typography.verticalPosition,
        textRole: "caption",
      });
      projection.captionGroupId = run.group.id;
      projection.captionCueIds = run.cueIds;
      projection.presetId = style.id;
      projection.templateId = run.templateSnapshot.metadata.id;
      projection.templateSnapshot = run.templateSnapshot;
      projection.wordTiming = { ...style.wordTiming, enabled: true };
      projection.resolvedChoreography = run.group.resolvedChoreography;
      projection.kineticOverrides = run.group.kineticOverrides;
      newProjectionClips.push(projection);
    }
    nextTrack = { ...nextTrack, directorDecisions: decisions };
    history.beginTransaction(accepted.length === 1 ? "Accept Director Proposal" : "Accept Director Range");
    try {
      history.execute(new UpdateCaptionTrackCommand(activeTrack, nextTrack, "Accept Director Proposals"));
      for (const clip of newProjectionClips) history.execute(new AddClipCommand(clip));
      history.commitTransaction();
      setDirectorProposals((proposals) => proposals.filter((item) => !accepted.includes(item)));
    } catch (error) {
      history.rollbackTransaction();
      throw error;
    }
  };

  // ── Return ─────────────────────────────────────────────────────────────────

  return {
    // Derived values
    activeTrack,
    cues,
    timelineCaptionClips,
    selectedCaptionText,
    selectedMediaClips,
    canvasWidth,
    canvasHeight,
    // Model state
    selectedModel,
    isModelDownloaded,
    captionSettings,
    // Catalog state
    captionTemplates,
    captionCatalogStatus,
    captionCatalogError,
    isLoadingTemplates,
    isApplyingTemplate,
    // Cross-cutting style state
    selectedTemplateId,
    // Typography state
    typography,
    // Error state
    errorMsg,
    // Callbacks
    seek,
    toggleSettingsModal: () => openSettingsModal("captions"),
    handleClearCaptionTemplateSelection,
    handleApplyCaptionTemplate,
    handleTypographyChange,
    handleResetToDefault,
    handleFileChange,
    handleExport,
    handleAddManualCaption,
    handleAutoGenerate,
    handleCueTextChange,
    handleCueDelete,
    directorIntensity,
    setDirectorIntensity,
    directorProposals,
    directorMessage,
    handleRunDirector,
    handleAcceptDirectorProposals,
  } as const;
}

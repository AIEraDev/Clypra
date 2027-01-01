import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";
import { useHistoryStore } from "@/store/historyStore";
import { useCaptionKineticPreviewStore } from "@/store/captionKineticPreviewStore";
import { UpdateCaptionTrackCommand } from "@/core/history/commands/CaptionCommands";
import { captionSpeechWords } from "@/features/subtitles/captionSpeechWords";
import { planKineticSelection } from "@/features/subtitles/kineticCaptionSelection";
import { applyReduceMotionToCaptionStyle, type KineticCaptionStyle } from "@/features/subtitles/kineticCaptions";
import { toast } from "@/lib/toast";
import i18n from "@/i18n/i18nInstance";

export function applySelectedCaptionMotion(style: KineticCaptionStyle, reduceMotion: boolean): boolean {
  const { captionTracks: tracks, clips, transcripts } = useTimelineStore.getState();
  const project = useProjectStore.getState().project;
  const next = planKineticSelection({
    tracks, clips, selectedIds: new Set(useUIStore.getState().selectedClipIds),
    style: applyReduceMotionToCaptionStyle(style, reduceMotion),
    width: project?.canvasWidth ?? 1920, height: project?.canvasHeight ?? 1080,
    fps: project?.frameRate ?? 30, speechWords: captionSpeechWords(clips, { transcripts }),
  });
  const changes = next.flatMap((after, i) => after !== tracks[i] ? [{ before: tracks[i], after }] : []);
  if (!changes.length) return false;
  const history = useHistoryStore.getState();
  history.beginTransaction("Apply caption style");
  try {
    useCaptionKineticPreviewStore.getState().clear();
    for (const { before, after } of changes)
      history.execute(new UpdateCaptionTrackCommand(before, after, "Apply caption style"));
    history.commitTransaction();
    return true;
  } catch (error) {
    history.rollbackTransaction();
    console.error("Caption style application failed", error);
    toast.error(i18n.t("captions.kineticApply.failed"));
    return false;
  }
}

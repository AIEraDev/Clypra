import { useEffect, useMemo, useState } from "react";
import { getPlaybackClock } from "@/core/playback";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import { useCaptionKineticPreviewStore } from "@/store/captionKineticPreviewStore";
import { UpdateCaptionTrackCommand } from "@/core/history/commands/CaptionCommands";
import { rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import { planKineticSelection } from "@/features/subtitles/kineticCaptionSelection";
import { captionSpeechWords } from "@/features/subtitles/captionSpeechWords";
import { applyReduceMotionToCaptionStyle, type KineticCaptionStyle } from "@/features/subtitles/kineticCaptions";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/Button";
import { toast } from "@/lib/toast";

export function KineticSelectionActions({ style, reduceMotion, onClose, onApplied }: {
  style: KineticCaptionStyle; reduceMotion: boolean; onClose: () => void; onApplied: () => void;
}) {
  const { t } = useI18n();
  const tracks = useTimelineStore((s) => s.captionTracks);
  const clips = useTimelineStore((s) => s.clips);
  const transcripts = useTimelineStore((s) => s.transcripts);
  const activeTrackId = useTimelineStore((s) => s.activeCaptionTrackId);
  const selected = useUIStore((s) => s.selectedClipIds);
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const project = useProjectStore((s) => s.project);
  const show = useCaptionKineticPreviewStore((s) => s.show);
  const clear = useCaptionKineticPreviewStore((s) => s.clear);
  const selectedCues = useMemo(() => {
    const ids = new Set<string>();
    for (const clip of clips) {
      if (clip.kind !== "text" || !selected.includes(clip.id)) continue;
      const caption = clip as import("@/types").TextClip;
      if (caption.textRole !== "caption") continue;
      for (const id of caption.captionCueIds?.length ? caption.captionCueIds : [caption.captionCueId])
        if (id) ids.add(id);
    }
    return ids;
  }, [clips, selected]);
  const options = useMemo(() => ({
    tracks, clips, selectedIds: new Set(selected),
    selectedCueIds: new Set([...selectedCues].filter((id) => !excluded.has(id))),
    style: applyReduceMotionToCaptionStyle(style, reduceMotion),
    width: project?.canvasWidth ?? 1920, height: project?.canvasHeight ?? 1080,
    fps: project?.frameRate ?? 30,
    speechWords: captionSpeechWords(clips, { transcripts }),
  }), [tracks, clips, selected, selectedCues, excluded, style, reduceMotion, project, transcripts]);
  const preview = useMemo(() => planKineticSelection(options), [options]);
  const hasSelection = preview.some((track, i) => track !== tracks[i]);
  useEffect(() => {
    if (!hasSelection) { clear(); return clear; }
    show(tracks, preview, rebuildCaptionProjections(clips, preview, options.width, options.height));
    const selectedBars = tracks.flatMap((track) => track.cues)
      .filter((cue) => selectedCues.has(cue.id) && !excluded.has(cue.id));
    const clock = getPlaybackClock();
    const previous = clock.getState().time;
    const target = selectedBars.find((cue) => previous * 1_000_000 >= cue.startTicks && previous * 1_000_000 < cue.endTicks) ?? selectedBars[0];
    const seekTo = target ? (target.startTicks + Math.min(200_000, (target.endTicks - target.startTicks) / 2)) / 1_000_000 : previous;
    const moved = Boolean(target && (previous * 1_000_000 < target.startTicks || previous * 1_000_000 >= target.endTicks));
    if (moved) clock.seek(seekTo, { keepPlaying: false });
    return () => {
      clear();
      if (moved && Math.abs(clock.getState().time - seekTo) < 0.05) clock.seek(previous, { keepPlaying: false });
    };
  }, [hasSelection, show, clear, tracks, preview, clips, selectedCues, excluded, options.width, options.height]);
  const apply = (wholeTrack: boolean) => {
    const current = useTimelineStore.getState();
    if (current.captionTracks !== tracks || current.clips !== clips) { clear(); onClose(); return; }
    const next = wholeTrack
      ? planKineticSelection({ ...options, trackId: activeTrackId ?? "__none__" }) : preview;
    const changes = next.flatMap((after, i) => after !== tracks[i] ? [{ before: tracks[i], after }] : []);
    if (!changes.length) return;
    const history = useHistoryStore.getState();
    history.beginTransaction("Apply kinetic caption style");
    try {
      for (const { before, after } of changes)
        history.execute(new UpdateCaptionTrackCommand(before, after, "Apply kinetic caption style"));
      history.commitTransaction();
      clear();
      onApplied();
      onClose();
    } catch (error) {
      history.rollbackTransaction();
      console.error("Kinetic caption apply failed", error);
      toast.error(t("captions.kineticApply.failed"));
    }
  };
  return <div className="space-y-2 rounded-md border border-border-default p-2">
    <p className="text-xs text-text-muted">{t("captions.kineticSelectionHint")}</p>
    {selectedCues.size > 1 && <div className="max-h-40 space-y-1 overflow-y-auto">
      {tracks.flatMap((track) => track.cues.filter((cue) => selectedCues.has(cue.id))).map((cue) =>
        <label key={cue.id} className="flex items-center gap-2 text-xs text-text-primary">
          <input type="checkbox" checked={!excluded.has(cue.id)} onChange={(event) => {
            const checked = event.target.checked;
            setExcluded((before) => {
              const next = new Set(before);
              if (checked) next.delete(cue.id); else next.add(cue.id);
              return next;
            });
          }} />
          <span className="truncate">{cue.text}</span>
        </label>)}
    </div>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" disabled={!hasSelection} onClick={() => apply(false)}>{t("captions.design.apply")}</Button>
      <Button type="button" size="sm" variant="secondary" disabled={!activeTrackId} onClick={() => apply(true)}>{t("captions.applyToTrack")}</Button>
      <Button type="button" size="sm" variant="secondary" onClick={() => { clear(); onClose(); }}>{t("common.actions.cancel")}</Button>
    </div>
  </div>;
}

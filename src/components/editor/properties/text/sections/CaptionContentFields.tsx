import { useEffect, useRef } from "react";
import type { TextClip } from "@/types";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";
import { useHistoryStore } from "@/store/historyStore";
import { UpdateCaptionTrackCommand } from "@/core/history/commands/CaptionCommands";
import { editCaptionTrack } from "@/core/captions/captionBarEdits";
import { captionSpeechWords } from "@/features/subtitles/captionSpeechWords";
import { useI18n } from "@/i18n";
import { ConvertKineticGroupsButton } from "@/components/editor/sidebar/tabs/captions/ConvertKineticGroupsButton";

/** Each cue remains independently editable, even when a kinetic bar represents a group. */
export function CaptionContentFields({ clip }: { clip: TextClip }) {
  const { t } = useI18n();
  const tracks = useTimelineStore((s) => s.captionTracks);
  const clips = useTimelineStore((s) => s.clips);
  const selected = useUIStore((s) => s.selectedClipIds);
  const editing = useRef(false);
  const finish = () => {
    if (editing.current) {
      editing.current = false;
      useHistoryStore.getState().commitTransaction();
    }
  };
  useEffect(() => () => {
    if (editing.current) {
      editing.current = false;
      useHistoryStore.getState().commitTransaction();
    }
  }, []);

  const bars = clips.filter((item): item is TextClip =>
    item.kind === "text" && (item as TextClip).textRole === "caption" &&
    !((item as TextClip).captionDetached) && (item.id === clip.id || selected.includes(item.id)));
  const ids = new Set(bars.flatMap((bar) => bar.captionCueIds?.length ? bar.captionCueIds : bar.captionCueId ? [bar.captionCueId] : []));
  const cues = tracks.flatMap((track) => track.cues.filter((cue) => ids.has(cue.id)).map((cue) => ({ track, cue })))
    .sort((a, b) => a.cue.startTicks - b.cue.startTicks);

  const change = (cueId: string, text: string) => {
    const state = useTimelineStore.getState();
    const track = state.captionTracks.find((item) => item.cues.some((cue) => cue.id === cueId));
    const bar = state.clips.find((item): item is TextClip => item.kind === "text" &&
      (item as TextClip).textRole === "caption" &&
      ((item as TextClip).captionCueId === cueId || (item as TextClip).captionCueIds?.includes(cueId) === true));
    if (!track || track.locked || !bar) return;
    const project = useProjectStore.getState().project;
    const next = editCaptionTrack(track, { ...bar, captionCueId: cueId, captionCueIds: [cueId] },
      { type: "update", clipId: bar.id, text }, {
        width: project?.canvasWidth ?? 1920, height: project?.canvasHeight ?? 1080,
        fps: project?.frameRate ?? 30, speechWords: captionSpeechWords(state.clips, { transcripts: state.transcripts }),
      });
    if (next === track) return;
    const history = useHistoryStore.getState();
    if (!editing.current) { history.beginTransaction(t("properties.text.plainTextContent")); editing.current = true; }
    history.execute(new UpdateCaptionTrackCommand(track, next, t("properties.text.plainTextContent")));
  };
  return <div className="space-y-2">
    {cues.map(({ cue, track }, index) => <label key={cue.id} className="block space-y-1">
      <span className="text-xs text-text-secondary">{t("properties.text.plainTextContent")} {index + 1}</span>
      <textarea value={cue.text} disabled={track.locked} rows={2}
        onFocus={() => { /* A transaction starts on the first edit. */ }}
        onBlur={finish} onChange={(event) => change(cue.id, event.target.value)}
        className="w-full resize-y rounded-lg border border-border-default bg-surface-input p-2 text-xs text-text-primary outline-none focus:border-accent-primary" />
    </label>)}
    <ConvertKineticGroupsButton onConverted={() => undefined} />
  </div>;
}

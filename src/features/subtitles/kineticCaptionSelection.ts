import type { Clip, TextClip } from "@/types";
import type { CaptionTrack, KineticCaptionGroup } from "@/types/captions";
import { createKineticCaptionRun } from "./kineticCaptionGroups";
import { applyReduceMotionToCaptionStyle, findCaptionMotionStyle, type KineticCaptionStyle } from "./kineticCaptions";
import type { CaptionSpeechWord } from "./captionSpeechWords";
import { partitionCaptionRun } from "./partitionCaptionRun";
import { generateId } from "@/lib/utils/id";

/** Legacy picker target resolution, retained while the development flag is off. */
export function resolveKineticCaptionTargets(
  captions: TextClip[], selectedIds: ReadonlySet<string>, selectedMediaIds: ReadonlySet<string>,
  activeCueIds: ReadonlySet<string>,
): TextClip[] {
  if (selectedIds.size === 0) return captions.filter((clip) =>
    [clip.captionCueId, ...(clip.captionCueIds ?? [])].some((id) => id && activeCueIds.has(id)));
  const selected = captions.filter((clip) => selectedIds.has(clip.id));
  return selected.length ? selected : captions.filter((clip) => clip.linkedClipId && selectedMediaIds.has(clip.linkedClipId));
}

interface SelectionOptions {
  tracks: CaptionTrack[];
  clips: Clip[];
  selectedIds: ReadonlySet<string>;
  style: KineticCaptionStyle;
  width: number;
  height: number;
  fps: number;
  trackId?: string;
  selectedCueIds?: ReadonlySet<string>;
  speechWords?: readonly CaptionSpeechWord[];
}

/** Plan only. No timeline mutation or history entry occurs until the caller commits. */
export function planKineticSelection(options: SelectionOptions): CaptionTrack[] {
  const { tracks, clips, selectedIds, style, width, height, fps, trackId, speechWords } = options;
  const selected = new Set<string>();
  for (const clip of clips) {
    if (clip.kind !== "text" || !selectedIds.has(clip.id)) continue;
    const text = clip as TextClip;
    if (text.textRole === "caption" && !text.captionDetached)
      for (const id of text.captionCueIds?.length ? text.captionCueIds : [text.captionCueId])
        if (id) selected.add(id);
  }
  if (options.selectedCueIds) {
    for (const id of [...selected]) if (!options.selectedCueIds.has(id)) selected.delete(id);
  }
  return tracks.map((original) => {
    if (original.locked) return original;
    const chosen = new Set(original.cues.filter((cue) => trackId ? original.id === trackId : selected.has(cue.id))
      .map((cue) => cue.id));
    if (!chosen.size) return original;
    const affected = (original.kineticGroups ?? []).filter((group) => group.cueIds.some((id) => chosen.has(id)));
    const affectedIds = new Set(affected.map((group) => group.id));
    let next: CaptionTrack = { ...original,
      cues: original.cues.map((cue) => cue.groupId && affectedIds.has(cue.groupId) ? { ...cue, groupId: undefined } : cue),
      kineticGroups: (original.kineticGroups ?? []).filter((group) => !affectedIds.has(group.id)),
      directorDecisions: (original.directorDecisions ?? []).filter((decision) => !affectedIds.has(decision.groupId)),
    };
    const solve = (ids: string[], preset: KineticCaptionStyle, previous?: KineticCaptionGroup) => {
      const sourceBounds = clips.find((clip): clip is TextClip => {
        if (clip.kind !== "text") return false;
        const text = clip as TextClip;
        if (text.textRole !== "caption") return false;
        const cueIds = text.captionCueIds?.length ? text.captionCueIds : [text.captionCueId];
        return cueIds.some((id) => id && ids.includes(id));
      });
      const run = createKineticCaptionRun(next, ids, preset, width, height, fps, previous, speechWords, sourceBounds);
      next = run.track;
    };
    // Preserve the unselected contiguous portions of any replaced group.
    for (const group of affected) {
      const preset = findCaptionMotionStyle(group.presetId);
      if (!preset) continue;
      let run: string[] = [];
      let retainedOriginal = false;
      const flush = () => {
        if (!run.length) return;
        const previous = !retainedOriginal ? group : { ...group, id: `kinetic-${group.id}-${run[0]}` };
        retainedOriginal = true;
        solve(run, preset, previous);
        run = [];
      };
      for (const id of group.cueIds) {
        if (chosen.has(id)) flush();
        else run.push(id);
      }
      flush();
    }
    // Each contiguous selection becomes one group. Never bridge an unselected cue.
    let run: string[] = [];
    const flush = () => {
      if (!run.length) return;
      const partitions = style.mode === "word-highlight"
        ? partitionCaptionRun(original.cues.filter((cue) => run.includes(cue.id))) : [run];
      for (const part of partitions) {
        const owner = affected.find((group) => part.every((id) => group.cueIds.includes(id)));
        const ownerStyle = findCaptionMotionStyle(owner?.presetId);
        if (owner && style.mode === "word-highlight" && ownerStyle && ownerStyle.mode !== "word-highlight") {
          const whole = part.length === owner.cueIds.length;
          const revealStyle = owner.resolvedChoreography.beats.every((beat) =>
            beat.inDurationTicks === 0 && beat.outDurationTicks === 0)
            ? applyReduceMotionToCaptionStyle(ownerStyle, true) : ownerStyle;
          solve(part, revealStyle, { ...owner, id: whole ? owner.id : generateId("kinetic-group"),
            revealReducedMotion: revealStyle !== ownerStyle || Boolean(owner.revealReducedMotion),
            highlightStyleId: style.id, highlightReducedMotion: Boolean(style.wordTiming.reduceMotion) });
          continue;
        }
        if (owner && style.mode !== "word-highlight" &&
          (ownerStyle?.mode === "word-highlight" || findCaptionMotionStyle(owner.highlightStyleId)?.mode === "word-highlight")) {
          const whole = part.length === owner.cueIds.length;
          solve(part, style, { ...owner, id: whole ? owner.id : generateId("kinetic-group"),
            highlightStyleId: ownerStyle?.mode === "word-highlight" ? ownerStyle.id : owner.highlightStyleId,
            revealReducedMotion: Boolean(style.wordTiming.reduceMotion),
            highlightReducedMotion: owner.highlightReducedMotion ?? Boolean(ownerStyle?.wordTiming.reduceMotion) });
          continue;
        }
        const previous = affected.find((group) => group.presetId === style.id &&
          group.cueIds.length === part.length && group.cueIds.every((id, i) => id === part[i]));
        solve(part, style, previous);
      }
      run = [];
    };
    for (const cue of original.cues) {
      if (chosen.has(cue.id)) {
        // Keep distinct existing styles when composing highlight and reveal.
        const owner = affected.find((group) => group.cueIds.includes(cue.id));
        const previousOwner = run.length ? affected.find((group) => group.cueIds.includes(run[0])) : owner;
        if (run.length && owner?.id !== previousOwner?.id) flush();
        run.push(cue.id);
      }
      else flush();
    }
    flush();
    for (const decision of original.directorDecisions ?? []) {
      if (!affectedIds.has(decision.groupId)) continue;
      const owner = next.kineticGroups?.find((group) => group.id === decision.groupId);
      if (owner) next.directorDecisions = [...(next.directorDecisions ?? []),
        { ...decision, source: "user", cueIds: owner.cueIds }];
    }
    return next;
  });
}

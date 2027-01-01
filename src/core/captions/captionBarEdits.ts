import type { Clip, TextClip, Track } from "@/types";
import type { CaptionTrack } from "@/types/captions";
import { createSyntheticWordTicks, secondsToTicks, type CaptionWordTick } from "@/types/captions";
import type { Command } from "@/core/history/Command";
import { generateCommandId } from "@/core/history/Command";
import { generateId } from "@/lib/utils/id";
import { isCaptionProjection, rebuildCaptionProjections } from "./captionOwnership";
import { syncCaptionProjection } from "./captionProjection";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { findCaptionMotionStyle } from "@/features/subtitles/kineticCaptions";
import { reconcileCaptionWords } from "@/features/subtitles/reconcileCaptionWords";
import { speechWordsForCue, type CaptionSpeechWord } from "@/features/subtitles/captionSpeechWords";
import { RippleDeleteRangeCommand } from "@/core/history/commands/RippleDeleteRangeCommand";

export type CaptionBarEdit =
  | { type: "move"; clipId: string; startTime: number; trackId?: string }
  | { type: "trim"; clipId: string; leftDelta: number; duration: number }
  | { type: "split"; clipId: string; time: number }
  | { type: "update"; clipId: string; text?: string; fontFamily?: string; startTime?: number; duration?: number }
  | { type: "delete"; clipId: string };

interface CaptionState {
  clips: Clip[];
  tracks?: Track[];
  captionTracks: CaptionTrack[];
  epoch: number;
}
interface Dimensions { width: number; height: number; fps: number;
  speechWords?: readonly CaptionSpeechWord[] }
type EditableCommand = Command & { getCaptionEdit?: () => CaptionBarEdit | undefined };

/** Merge adjacent cues within one choreography group as a single track edit. */
export function mergeKineticCaptionCues(track: CaptionTrack, leftId: string, rightId: string, dimensions: Dimensions): CaptionTrack {
  const index = track.cues.findIndex((cue) => cue.id === leftId);
  const left = track.cues[index];
  const right = track.cues[index + 1];
  if (!left || right?.id !== rightId || !left.groupId || left.groupId !== right.groupId) return track;
  const group = track.kineticGroups?.find((item) => item.id === left.groupId);
  const style = findCaptionMotionStyle(group?.presetId);
  if (!group || group.renderMode !== "choreography" || !style) return track;
  const words = (cue: typeof left) => track.syntheticWordTicksByCueId?.[cue.id] ??
    (speechWordsForCue(dimensions.speechWords, cue)
      .map((word) => ({ ...word, cueId: cue.id })) ?? []);
  const synthetic = { ...track.syntheticWordTicksByCueId };
  synthetic[leftId] = [...words(left), ...words(right)].map((word) => ({ ...word, cueId: leftId }));
  delete synthetic[rightId];
  const cueIds = group.cueIds.filter((id) => id !== rightId);
  const next: CaptionTrack = { ...track,
    cues: track.cues.filter((cue) => cue.id !== rightId).map((cue) => cue.id === leftId
      ? { ...cue, text: [left.text, right.text].filter(Boolean).join(" "), endTicks: Math.max(left.endTicks, right.endTicks) } : cue),
    syntheticWordTicksByCueId: synthetic,
    kineticGroups: track.kineticGroups?.map((item) => item.id === group.id ? { ...item, cueIds } : item),
    directorDecisions: track.directorDecisions?.map((item) => item.groupId === group.id ? { ...item, cueIds } : item),
  };
  return createKineticCaptionRun(next, cueIds, style, dimensions.width, dimensions.height, dimensions.fps, group,
    dimensions.speechWords).track;
}

export function editCaptionTrack(track: CaptionTrack, clip: TextClip, edit: CaptionBarEdit, dimensions: Dimensions): CaptionTrack {
  const ids = new Set(clip.captionCueIds?.length ? clip.captionCueIds : [clip.captionCueId]);
  const members = track.cues.filter((cue) => ids.has(cue.id));
  if (!members.length) return track;
  const first = members[0];
  const last = members[members.length - 1];
  const start = first.startTicks;
  const end = last.endTicks;
  const synthetic = { ...track.syntheticWordTicksByCueId };
  let cues = [...track.cues];
  let groups = [...(track.kineticGroups ?? [])];
  let decisions = [...(track.directorDecisions ?? [])];
  const choreography = groups.some((group) =>
    group.renderMode === "choreography" && group.cueIds.some((id) => ids.has(id)));
  const affectedGroupIds = new Set(groups.filter((group) => group.cueIds.some((id) => ids.has(id))).map((g) => g.id));
  const wordsFor = (cue: typeof first): CaptionWordTick[] => synthetic[cue.id] ??
    (speechWordsForCue(dimensions.speechWords, cue).length
      ? speechWordsForCue(dimensions.speechWords, cue)
        .map((word) => ({ ...word, cueId: cue.id })) : undefined) ??
    createSyntheticWordTicks(cue.id, cue.text, cue.startTicks, cue.endTicks);
  if (choreography) for (const cue of members) synthetic[cue.id] = wordsFor(cue);

  if (edit.type === "delete") {
    cues = cues.filter((cue) => !ids.has(cue.id));
    for (const id of ids) if (id) delete synthetic[id];
    groups = groups.flatMap((group) => {
      const cueIds = group.cueIds.filter((id) => !ids.has(id));
      return cueIds.length ? [{ ...group, cueIds }] : [];
    });
    decisions = decisions.filter((decision) => groups.some((group) => group.id === decision.groupId))
      .map((decision) => ({ ...decision, cueIds: decision.cueIds.filter((id) => !ids.has(id)) }));
  } else if (edit.type === "split") {
    const tick = secondsToTicks(edit.time);
    const member = members.find((cue) => tick > cue.startTicks && tick < cue.endTicks);
    if (!member) return track;
    const rightId = generateId("caption-cue");
    const timed = choreography ? wordsFor(member) : undefined;
    const words = member.text.trim().split(/\s+/u).filter(Boolean);
    const ratio = (tick - member.startTicks) / (member.endTicks - member.startTicks);
    const cut = words.length > 1 ? Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio))) : words.length;
    const leftWords = timed?.filter((word) => (word.startTicks + word.endTicks) / 2 < tick);
    const rightWords = timed?.filter((word) => (word.startTicks + word.endTicks) / 2 >= tick);
    cues = cues.flatMap((cue) => cue.id === member.id ? [
      { ...cue, endTicks: tick, text: leftWords ? leftWords.map((w) => w.text).join(" ") : words.slice(0, cut).join(" ") },
      { ...cue, id: rightId, startTicks: tick, text: rightWords ? rightWords.map((w) => w.text).join(" ") : words.slice(cut).join(" ") },
    ] : [cue]);
    if (synthetic[member.id]) {
      const ticks = synthetic[member.id];
      synthetic[member.id] = ticks.filter((word) => (word.startTicks + word.endTicks) / 2 < tick)
        .map((word) => ({ ...word, endTicks: Math.min(tick, word.endTicks) }));
      synthetic[rightId] = ticks.filter((word) => (word.startTicks + word.endTicks) / 2 >= tick)
        .map((word, index) => ({ ...word, id: choreography ? word.id : `tw_${rightId}_${index}`, cueId: rightId, startTicks: Math.max(tick, word.startTicks) }));
    }
    groups = groups.map((group) => ({ ...group, cueIds: group.cueIds.flatMap((id) => id === member.id ? [id, rightId] : [id]) }));
    decisions = decisions.map((decision) => ({ ...decision, cueIds: decision.cueIds.flatMap((id) => id === member.id ? [id, rightId] : [id]) }));
    ids.add(rightId);
  } else if (edit.type === "move") {
    const delta = secondsToTicks(edit.startTime) - start;
    cues = cues.map((cue) => ids.has(cue.id) ? { ...cue, startTicks: cue.startTicks + delta, endTicks: cue.endTicks + delta } : cue);
    for (const id of ids) if (id && synthetic[id]) synthetic[id] = synthetic[id].map((word) => ({
      ...word, startTicks: word.startTicks + delta, endTicks: word.endTicks + delta,
    }));
  } else {
    const newStart = edit.type === "trim" ? start + Math.round(edit.leftDelta * 1_000_000)
      : edit.startTime === undefined ? start : secondsToTicks(edit.startTime);
    const newEnd = edit.type === "trim" ? newStart + Math.round(edit.duration * 1_000_000)
      : edit.duration === undefined ? end + newStart - start : newStart + Math.round(edit.duration * 1_000_000);
    if (newStart < 0 || newEnd <= newStart) return track;
    const moving = edit.type === "update" && (edit.duration === undefined || newEnd - newStart === end - start);
    const delta = newStart - start;
    const editedTexts = new Map<string, string>();
    if (edit.type === "update" && edit.text !== undefined) {
      if (members.length === 1) editedTexts.set(first.id, edit.text);
      else {
      const words = edit.text.trim().split(/\s+/u).filter(Boolean);
      let offset = 0;
      members.forEach((member, index) => {
        const count = index === members.length - 1 ? words.length - offset :
          Math.min(words.length - offset, member.text.trim().split(/\s+/u).filter(Boolean).length);
        editedTexts.set(member.id, words.slice(offset, offset + count).join(" "));
        offset += count;
      });
      }
    }
    cues = cues.flatMap((cue) => {
      if (!ids.has(cue.id)) return [cue];
      if (!moving && (cue.endTicks <= newStart || cue.startTicks >= newEnd)) return [];
      const a = moving ? cue.startTicks + delta :
        cue.id === first.id ? newStart : Math.max(newStart, cue.startTicks);
      const b = moving ? cue.endTicks + delta :
        cue.id === last.id ? newEnd : Math.min(newEnd, cue.endTicks);
      return [{ ...cue, startTicks: a, endTicks: Math.max(a + 1, b),
        ...(edit.type === "update" && edit.fontFamily !== undefined
          ? { styleOverride: { ...cue.styleOverride, fontFamily: edit.fontFamily } } : {}),
        ...(editedTexts.has(cue.id) ? { text: editedTexts.get(cue.id)! } : {}) }];
    });
    const remaining = new Set(cues.map((cue) => cue.id));
    for (const id of Object.keys(synthetic)) if (!remaining.has(id)) delete synthetic[id];
    groups = groups.flatMap((group) => {
      const cueIds = group.cueIds.filter((id) => remaining.has(id));
      return cueIds.length ? [{ ...group, cueIds }] : [];
    });
    decisions = decisions.filter((decision) => groups.some((group) => group.id === decision.groupId))
      .map((decision) => ({ ...decision, cueIds: decision.cueIds.filter((id) => remaining.has(id)) }));
    for (const id of ids) {
      if (!id || !synthetic[id]) continue;
      synthetic[id] = synthetic[id].map((word) => ({ ...word,
        startTicks: Math.max(newStart, word.startTicks + (moving ? delta : 0)),
        endTicks: Math.min(newEnd, word.endTicks + (moving ? delta : 0)),
      })).filter((word) => word.endTicks > word.startTicks);
    }
    for (const cue of cues) {
      if (editedTexts.has(cue.id) && choreography) {
        const original = members.find((item) => item.id === cue.id);
        synthetic[cue.id] = reconcileCaptionWords(cue.id, cue.text, cue.startTicks, cue.endTicks,
          original ? wordsFor(original) : []);
      } else if (editedTexts.has(cue.id) && cue.timingSource === "typed")
        synthetic[cue.id] = createSyntheticWordTicks(cue.id, cue.text, cue.startTicks, cue.endTicks);
    }
  }
  cues.sort((a, b) => a.startTicks - b.startTicks);
  if (choreography) {
    // Retime can move a cue across another group. Split at every discontinuity.
    for (const group of [...groups]) {
      if (!affectedGroupIds.has(group.id)) continue;
      const members = new Set(group.cueIds);
      const runs: string[][] = [];
      let run: string[] = [];
      for (const cue of cues) {
        if (members.has(cue.id)) run.push(cue.id);
        else if (run.length) { runs.push(run); run = []; }
      }
      if (run.length) runs.push(run);
      groups = groups.filter((item) => item.id !== group.id);
      for (const [index, cueIds] of runs.entries()) {
        const id = index === 0 ? group.id : generateId("kinetic-group");
        groups.push({ ...group, id, cueIds });
        affectedGroupIds.add(id);
        cues = cues.map((cue) => cueIds.includes(cue.id) ? { ...cue, groupId: id } : cue);
      }
      decisions = decisions.flatMap((decision) => decision.groupId !== group.id ? [decision] :
        runs.length ? [{ ...decision, cueIds: runs[0] }] : []);
    }
  }
  let next: CaptionTrack = { ...track, cues,
    kineticGroups: groups, directorDecisions: decisions, syntheticWordTicksByCueId: synthetic };
  // Solve affected groups once; preserve the stored group identity and sparse overrides.
  for (const group of groups) {
    if (!group.cueIds.some((id) => ids.has(id)) && !(choreography && affectedGroupIds.has(group.id))) continue;
    const style = findCaptionMotionStyle(group.presetId);
    if (!style) continue;
    const run = createKineticCaptionRun(next, group.cueIds, style, dimensions.width, dimensions.height, dimensions.fps, group, dimensions.speechWords);
    next = group.convertedToText
      ? { ...run.track, kineticGroups: run.track.kineticGroups?.map((item) =>
          item.id === group.id ? { ...item, convertedToText: true } : item) }
      : run.track;
  }
  return next;
}

class RestoreCaptionBarsCommand implements Command {
  readonly id = generateCommandId();
  readonly timestamp = Date.now();
  readonly label = "Restore caption bars";
  readonly undoable = true;
  constructor(private readonly tracks: CaptionTrack[], private readonly bars: Clip[],
    private readonly inverseTracks: CaptionTrack[], private readonly inverseBars: Clip[],
    private readonly dimensions: Dimensions, private readonly lanes?: Track[], private readonly inverseLanes?: Track[]) {}
  apply(state: CaptionState): CaptionState {
    const clips = [...state.clips.filter((clip) => !isCaptionProjection(clip)), ...this.bars];
    return { ...state, ...(this.lanes ? { tracks: this.lanes } : {}), captionTracks: this.tracks, clips: rebuildCaptionProjections(clips, this.tracks,
      this.dimensions.width, this.dimensions.height), epoch: state.epoch + 1 };
  }
  invert(): Command {
    return new RestoreCaptionBarsCommand(this.inverseTracks, this.inverseBars, this.tracks, this.bars, this.dimensions,
      this.inverseLanes, this.lanes);
  }
}

/** Remove a caption lane only when this edit emptied it and no other clips or caption tracks use it. */
function pruneEmptiedCaptionLanes(state: CaptionState, captions: CaptionTrack[], clips: Clip[]): Pick<CaptionState, "captionTracks" | "tracks"> {
  if (!state.tracks) return { captionTracks: captions };
  const emptied = new Set(state.captionTracks.filter((track) => track.cues.length > 0 &&
    captions.find((next) => next.id === track.id)?.cues.length === 0 && track.timelineTrackId).map((track) => track.id));
  if (!emptied.size) return { captionTracks: captions, tracks: state.tracks };
  const remaining = captions.filter((track) => !emptied.has(track.id));
  const lanes = new Set(state.captionTracks.filter((track) => emptied.has(track.id)).map((track) => track.timelineTrackId));
  return { captionTracks: remaining, tracks: state.tracks.filter((lane) =>
    !lanes.has(lane.id) || clips.some((clip) => clip.trackId === lane.id) ||
    remaining.some((track) => track.timelineTrackId === lane.id)) };
}

class EditCaptionBarsCommand implements Command {
  readonly id = generateCommandId();
  readonly timestamp = Date.now();
  readonly undoable = true;
  readonly label: string;
  private inverse?: Command;
  private forward?: RestoreCaptionBarsCommand;
  constructor(private readonly edit: CaptionBarEdit, private readonly dimensions: Dimensions, label: string) { this.label = label; }
  apply(state: CaptionState): CaptionState {
    if (this.forward) return this.forward.apply(state);
    const clip = state.clips.find((item) => item.id === this.edit.clipId);
    if (!clip || !isCaptionProjection(clip)) return state;
    const tracks = state.captionTracks.map((track) =>
      track.cues.some((cue) => cue.id === clip.captionCueId)
        ? editCaptionTrack(track, clip, this.edit, this.dimensions) : track);
    const bars = state.clips.filter(isCaptionProjection);
    const next = rebuildCaptionProjections(state.clips, tracks, this.dimensions.width, this.dimensions.height);
    this.inverse = new RestoreCaptionBarsCommand(state.captionTracks, bars, tracks,
      next.filter(isCaptionProjection), this.dimensions);
    this.forward = new RestoreCaptionBarsCommand(tracks, next.filter(isCaptionProjection),
      state.captionTracks, bars, this.dimensions);
    return { ...state, captionTracks: tracks, clips: next, epoch: state.epoch + 1 };
  }
  invert(): Command { if (!this.inverse) throw new Error("Caption edit has not been applied"); return this.inverse; }
}

/** Delete any number of selected caption bars in one track edit per caption track. */
export class DeleteCaptionBarsCommand implements Command {
  readonly id = generateCommandId();
  readonly timestamp = Date.now();
  readonly label = "Delete caption bars";
  readonly undoable = true;
  private dimensions: Dimensions = { width: 1920, height: 1080, fps: 30 };
  private inverse?: Command;
  private forward?: Command;
  constructor(private readonly clipIds: readonly string[]) {}
  setCaptionDimensions(dimensions: Dimensions) { this.dimensions = dimensions; }
  apply(state: CaptionState): CaptionState {
    if (this.forward) return this.forward.apply(state);
    const selectedIds = new Set(this.clipIds);
    const selected = state.clips.filter(isCaptionProjection).filter((clip) => selectedIds.has(clip.id));
    const tracks = state.captionTracks.map((track) => {
      const cueIds = new Set(track.cues.map((cue) => cue.id));
      const bars = selected.filter((clip) => clip.captionCueId && cueIds.has(clip.captionCueId));
      if (!bars.length) return track;
      const ids = [...new Set(bars.flatMap((clip) => clip.captionCueIds?.length ? clip.captionCueIds : [clip.captionCueId])
        .filter((id): id is string => Boolean(id)))];
      return editCaptionTrack(track, { ...bars[0]!, captionCueIds: ids },
        { type: "delete", clipId: bars[0]!.id }, this.dimensions);
    });
    const clips = rebuildCaptionProjections(state.clips, tracks, this.dimensions.width, this.dimensions.height);
    const pruned = pruneEmptiedCaptionLanes(state, tracks, clips);
    const bars = state.clips.filter(isCaptionProjection);
    const nextBars = clips.filter(isCaptionProjection);
    this.inverse = new RestoreCaptionBarsCommand(state.captionTracks, bars, pruned.captionTracks, nextBars,
      this.dimensions, state.tracks, pruned.tracks);
    this.forward = new RestoreCaptionBarsCommand(pruned.captionTracks, nextBars, state.captionTracks, bars,
      this.dimensions, pruned.tracks, state.tracks);
    return { ...state, ...pruned, clips, epoch: state.epoch + 1 };
  }
  invert(): Command { if (!this.inverse) throw new Error("Caption deletion has not been applied"); return this.inverse; }
}

/** Restore the track owner alongside the inverse timeline operation. */
class RestoreRippleCaptionTracksCommand implements Command {
  readonly id = generateCommandId();
  readonly timestamp = Date.now();
  readonly label = "Restore ripple caption tracks";
  readonly undoable = true;
  constructor(private readonly inner: Command, private readonly tracks: CaptionTrack[],
    private readonly inverseTracks: CaptionTrack[]) {}
  apply(state: CaptionState): CaptionState {
    return { ...this.inner.apply(state), captionTracks: this.tracks };
  }
  invert(): Command {
    return new RestoreRippleCaptionTracksCommand(this.inner.invert(), this.inverseTracks, this.tracks);
  }
}

/** Ripple can remove caption projections and move surviving ones, including on other tracks. */
class CaptionOwnedRippleDeleteCommand implements Command {
  readonly id: string;
  readonly timestamp: number;
  readonly label: string;
  readonly undoable = true;
  private before?: CaptionTrack[];
  private after?: CaptionTrack[];
  private afterLanes?: Track[];
  constructor(private readonly inner: Command, private readonly dimensions: Dimensions) {
    this.id = inner.id;
    this.timestamp = inner.timestamp;
    this.label = inner.label;
  }
  apply(state: CaptionState): CaptionState {
    const next = this.inner.apply(state) as CaptionState;
    if (this.after) return { ...next, ...(this.afterLanes ? { tracks: this.afterLanes } : {}), captionTracks: this.after };
    this.before = state.captionTracks;
    const remaining = new Map(next.clips.map((clip) => [clip.id, clip]));
    const bars = state.clips.filter(isCaptionProjection);
    const tracks = state.captionTracks.map((original) => {
      let track = original;
      const cueIds = new Set(original.cues.map((cue) => cue.id));
      const cueIdsFor = (bar: TextClip) => bar.captionCueIds?.length ? bar.captionCueIds : [bar.captionCueId];
      const belongs = (bar: TextClip) => Boolean(bar.captionCueId && cueIds.has(bar.captionCueId));
      const removed = bars.filter((bar) => belongs(bar) && !remaining.has(bar.id));
      if (removed.length) {
        const ids = [...new Set(removed.flatMap(cueIdsFor).filter((id): id is string => Boolean(id)))];
        if (ids.length) track = editCaptionTrack(track, { ...removed[0]!, captionCueId: ids[0], captionCueIds: ids },
          { type: "delete", clipId: removed[0]!.id }, this.dimensions);
      }
      const moves = new Map<number, TextClip[]>();
      for (const bar of bars) {
        if (!belongs(bar)) continue;
        const moved = remaining.get(bar.id);
        if (!moved) continue;
        const delta = Math.round((moved.startTime - bar.startTime) * 1_000_000);
        if (delta) {
          const shifted = moves.get(delta) ?? [];
          shifted.push(bar);
          moves.set(delta, shifted);
        }
      }
      for (const [delta, moved] of moves) {
        const ids = new Set(moved.flatMap(cueIdsFor).filter((id): id is string => Boolean(id)));
        const first = track.cues.find((cue) => ids.has(cue.id));
        if (!first) continue;
        track = editCaptionTrack(track, { ...moved[0]!, captionCueId: first.id, captionCueIds: [...ids] },
          { type: "move", clipId: moved[0]!.id, startTime: (first.startTicks + delta) / 1_000_000 }, this.dimensions);
      }
      return track;
    });
    const pruned = pruneEmptiedCaptionLanes(state, tracks, next.clips);
    this.after = tracks.every((track, index) => track === state.captionTracks[index]) ? state.captionTracks : pruned.captionTracks;
    if (pruned.tracks && next.tracks) {
      const retained = new Set(next.tracks.map((track) => track.id));
      this.afterLanes = pruned.tracks.filter((track) => retained.has(track.id));
    }
    return { ...next, ...(this.afterLanes ? { tracks: this.afterLanes } : {}), captionTracks: this.after };
  }
  invert(): Command {
    if (!this.before || !this.after) throw new Error("Ripple caption edit has not been applied");
    return new RestoreRippleCaptionTracksCommand(this.inner.invert(), this.before, this.after);
  }
}

/** Translate timeline gestures into a single caption-track history entry. */
export function captionOwnedCommand(command: Command, state: CaptionState, dimensions: Dimensions): Command {
  if (command instanceof RippleDeleteRangeCommand) return new CaptionOwnedRippleDeleteCommand(command, dimensions);
  const edit = (command as EditableCommand).getCaptionEdit?.();
  if (!edit || !state.clips.some((clip) => clip.id === edit.clipId && isCaptionProjection(clip))) return command;
  if (edit.type === "delete") {
    const deletion = new DeleteCaptionBarsCommand([edit.clipId]);
    deletion.setCaptionDimensions(dimensions);
    return deletion;
  }
  return new EditCaptionBarsCommand(edit, dimensions, command.label);
}

/** Preserve the pre-ownership clip-to-cue synchronization behind the release kill switch. */
class LegacyCaptionSyncCommand implements Command {
  readonly id: string;
  readonly timestamp: number;
  readonly label: string;
  readonly undoable: boolean;
  constructor(private readonly inner: Command) {
    this.id = inner.id;
    this.timestamp = inner.timestamp;
    this.label = inner.label;
    this.undoable = inner.undoable;
  }
  apply(state: CaptionState): CaptionState {
    const next = this.inner.apply(state) as CaptionState;
    let tracks: CaptionTrack[] | undefined = next.captionTracks;
    const previous = new Map(state.clips.map((clip) => [clip.id, clip]));
    for (const clip of next.clips) {
      if (clip.kind !== "text" || !isCaptionProjection(clip)) continue;
      const old = previous.get(clip.id);
      if (old === clip) continue;
      tracks = syncCaptionProjection(tracks, clip);
    }
    return tracks === next.captionTracks ? next : { ...next, captionTracks: tracks ?? [] };
  }
  invert(): Command { return new LegacyCaptionSyncCommand(this.inner.invert()); }
  merge(next: Command): Command | null {
    const merged = this.inner.merge?.(next instanceof LegacyCaptionSyncCommand ? next.inner : next);
    return merged ? new LegacyCaptionSyncCommand(merged) : null;
  }
}

export function legacyCaptionSynchronizedCommand(command: Command): Command {
  return new LegacyCaptionSyncCommand(command);
}

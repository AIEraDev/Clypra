import type { Clip, TextClip } from "@/types";
import type { CaptionTrack } from "@/types/captions";
import { createSyntheticWordTicks, secondsToTicks } from "@/types/captions";
import type { Command } from "@/core/history/Command";
import { generateCommandId } from "@/core/history/Command";
import { generateId } from "@/lib/utils/id";
import { isCaptionProjection, rebuildCaptionProjections } from "./captionOwnership";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { KINETIC_CAPTION_PACK } from "@/features/subtitles/kineticCaptions";

export type CaptionBarEdit =
  | { type: "move"; clipId: string; startTime: number; trackId?: string }
  | { type: "trim"; clipId: string; leftDelta: number; duration: number }
  | { type: "split"; clipId: string; time: number }
  | { type: "update"; clipId: string; text?: string; startTime?: number; duration?: number }
  | { type: "delete"; clipId: string };

interface CaptionState {
  clips: Clip[];
  captionTracks: CaptionTrack[];
  epoch: number;
}
interface Dimensions { width: number; height: number; fps: number }
type EditableCommand = Command & { getCaptionEdit?: () => CaptionBarEdit | undefined };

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
    const words = member.text.trim().split(/\s+/u).filter(Boolean);
    const ratio = (tick - member.startTicks) / (member.endTicks - member.startTicks);
    const cut = words.length > 1 ? Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio))) : words.length;
    cues = cues.flatMap((cue) => cue.id === member.id ? [
      { ...cue, endTicks: tick, text: words.slice(0, cut).join(" ") },
      { ...cue, id: rightId, startTicks: tick, text: words.slice(cut).join(" ") },
    ] : [cue]);
    if (synthetic[member.id]) {
      const ticks = synthetic[member.id];
      synthetic[member.id] = ticks.filter((word) => (word.startTicks + word.endTicks) / 2 < tick)
        .map((word) => ({ ...word, endTicks: Math.min(tick, word.endTicks) }));
      synthetic[rightId] = ticks.filter((word) => (word.startTicks + word.endTicks) / 2 >= tick)
        .map((word, index) => ({ ...word, id: `tw_${rightId}_${index}`, cueId: rightId, startTicks: Math.max(tick, word.startTicks) }));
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
      const words = edit.text.trim().split(/\s+/u).filter(Boolean);
      let offset = 0;
      members.forEach((member, index) => {
        const count = index === members.length - 1 ? words.length - offset :
          Math.min(words.length - offset, member.text.trim().split(/\s+/u).filter(Boolean).length);
        editedTexts.set(member.id, words.slice(offset, offset + count).join(" "));
        offset += count;
      });
    }
    cues = cues.flatMap((cue) => {
      if (!ids.has(cue.id)) return [cue];
      if (!moving && (cue.endTicks <= newStart || cue.startTicks >= newEnd)) return [];
      const a = moving ? cue.startTicks + delta :
        cue.id === first.id ? newStart : Math.max(newStart, cue.startTicks);
      const b = moving ? cue.endTicks + delta :
        cue.id === last.id ? newEnd : Math.min(newEnd, cue.endTicks);
      return [{ ...cue, startTicks: a, endTicks: Math.max(a + 1, b),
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
      if (editedTexts.has(cue.id) && cue.timingSource === "typed")
        synthetic[cue.id] = createSyntheticWordTicks(cue.id, cue.text, cue.startTicks, cue.endTicks);
    }
  }
  let next: CaptionTrack = { ...track, cues: cues.sort((a, b) => a.startTicks - b.startTicks),
    kineticGroups: groups, directorDecisions: decisions, syntheticWordTicksByCueId: synthetic };
  // Solve affected groups once; preserve the stored group identity and sparse overrides.
  for (const group of groups) {
    if (!group.cueIds.some((id) => ids.has(id))) continue;
    const style = KINETIC_CAPTION_PACK.find((item) => item.id === group.presetId);
    if (!style) continue;
    const run = createKineticCaptionRun(next, group.cueIds, style, dimensions.width, dimensions.height, dimensions.fps, group);
    next = run.track;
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
    private readonly dimensions: Dimensions) {}
  apply(state: CaptionState): CaptionState {
    const clips = [...state.clips.filter((clip) => !isCaptionProjection(clip)), ...this.bars];
    return { ...state, captionTracks: this.tracks, clips: rebuildCaptionProjections(clips, this.tracks,
      this.dimensions.width, this.dimensions.height), epoch: state.epoch + 1 };
  }
  invert(): Command {
    return new RestoreCaptionBarsCommand(this.inverseTracks, this.inverseBars, this.tracks, this.bars, this.dimensions);
  }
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

/** Translate timeline gestures into a single caption-track history entry. */
export function captionOwnedCommand(command: Command, state: CaptionState, dimensions: Dimensions): Command {
  const edit = (command as EditableCommand).getCaptionEdit?.();
  if (!edit || !state.clips.some((clip) => clip.id === edit.clipId && isCaptionProjection(clip))) return command;
  return new EditCaptionBarsCommand(edit, dimensions, command.label);
}

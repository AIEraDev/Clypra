import type { Clip, TextClip } from "@/types";
import type { CaptionTrack, CaptionWordTick } from "@/types/captions";
import { TICKS_PER_SECOND } from "@/types/captions";
import { resolveClipSourceTime, sourceTimeToClipTimeline } from "@/core/timeline/sourceTime";
import { isCaptionProjection, rebuildCaptionProjections } from "./captionOwnership";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { findCaptionMotionStyle } from "@/features/subtitles/kineticCaptions";
import type { Command } from "@/core/history/Command";
import type { CaptionSpeechWord } from "@/features/subtitles/captionSpeechWords";
import { generateId } from "@/lib/utils/id";

type SourceClip = Pick<Clip, "startTime" | "duration" | "trimIn" | "trimOut" | "speed" | "playbackMapping">;
interface CaptionState {
  clips: Clip[];
  captionTracks: CaptionTrack[];
  epoch: number;
}
interface Dimensions { width: number; height: number; fps: number; speechWords?: readonly CaptionSpeechWord[] }

function sourceAt(clip: SourceClip, local: number): number {
  return resolveClipSourceTime(clip, clip.startTime + local).sourceTime;
}

export function retimeLinkedCaptions(state: CaptionState, before: Clip, after: Clip, dimensions: Dimensions): CaptionState {
  // A freeze has no invertible source-time range. Keep existing cues until playback resumes.
  if (before.playbackMapping?.kind === "freeze" || after.playbackMapping?.kind === "freeze") return state;
  if (before.kind !== "video" && before.kind !== "audio") return state;
  const linked = state.clips.filter((clip): clip is TextClip =>
    isCaptionProjection(clip) && clip.linkedClipId === before.id);
  const ids = new Set(linked.flatMap((clip) => clip.captionCueIds?.length ? clip.captionCueIds : clip.captionCueId ? [clip.captionCueId] : []));
  if (!ids.size) return state;
  const mapTick = (tick: number) => Math.round((sourceTimeToClipTimeline(after,
    sourceAt(before, tick / TICKS_PER_SECOND - before.startTime)) ?? after.startTime) * TICKS_PER_SECOND);
  const speechWords = dimensions.speechWords?.map((word) => {
    if (!word.cueIds.some((id) => ids.has(id))) return word;
    const a = mapTick(word.startTicks), b = mapTick(word.endTicks);
    return { ...word, startTicks: Math.min(a, b), endTicks: Math.max(a, b) };
  });
  const tracks = state.captionTracks.map((track) => {
    if (!track.cues.some((cue) => ids.has(cue.id))) return track;
    const synthetic: Record<string, CaptionWordTick[]> = { ...track.syntheticWordTicksByCueId };
    let cues = track.cues.map((cue) => {
      if (!ids.has(cue.id)) return cue;
      const a = mapTick(cue.startTicks), b = mapTick(cue.endTicks);
      if (synthetic[cue.id]) synthetic[cue.id] = synthetic[cue.id].map((word) => {
        const x = mapTick(word.startTicks), y = mapTick(word.endTicks);
        return { ...word, startTicks: Math.min(x, y), endTicks: Math.max(x, y) };
      });
      return { ...cue, startTicks: Math.min(a, b), endTicks: Math.max(Math.min(a, b) + 1, Math.max(a, b)) };
    }).sort((a, b) => a.startTicks - b.startTicks);
    let groups = [...(track.kineticGroups ?? [])];
    let decisions = [...(track.directorDecisions ?? [])];
    // Retiming can interleave this group with another caption run.
    for (const group of [...groups]) {
      if (!group.cueIds.some((id) => ids.has(id))) continue;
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
        cues = cues.map((cue) => cueIds.includes(cue.id) ? { ...cue, groupId: id } : cue);
      }
      decisions = decisions.flatMap((decision) => decision.groupId !== group.id ? [decision] :
        runs.length ? [{ ...decision, cueIds: runs[0] }] : []);
    }
    let next: CaptionTrack = { ...track, cues, kineticGroups: groups,
      directorDecisions: decisions, syntheticWordTicksByCueId: synthetic };
    for (const group of groups) {
      if (!group.cueIds.some((id) => ids.has(id)) || group.convertedToText) continue;
      const style = findCaptionMotionStyle(group.presetId);
      if (!style) continue;
      next = createKineticCaptionRun(next, group.cueIds, style, dimensions.width, dimensions.height,
        dimensions.fps, group, speechWords).track;
    }
    return next;
  });
  return { ...state, captionTracks: tracks, clips: rebuildCaptionProjections(state.clips, tracks, dimensions.width, dimensions.height) };
}

/** Keep the media speed edit and its caption retiming in the same undo step. */
export class LinkedCaptionSpeedCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean;
  private before?: { tracks: CaptionTrack[]; bars: Clip[] };
  private after?: { tracks: CaptionTrack[]; bars: Clip[] };
  constructor(private readonly inner: Command, private readonly clipId: string,
    private readonly dimensions: Dimensions,
    snapshots?: { before: { tracks: CaptionTrack[]; bars: Clip[] }; after: { tracks: CaptionTrack[]; bars: Clip[] } }) {
    this.id = inner.id; this.label = inner.label; this.timestamp = inner.timestamp; this.undoable = inner.undoable;
    this.before = snapshots?.before; this.after = snapshots?.after;
  }
  apply(state: CaptionState): CaptionState {
    const next = this.inner.apply(state) as CaptionState;
    if (this.after) return { ...next, captionTracks: this.after.tracks,
      clips: [...next.clips.filter((clip) => !isCaptionProjection(clip)), ...this.after.bars] };
    const before = state.clips.find((clip) => clip.id === this.clipId);
    const after = next.clips.find((clip) => clip.id === this.clipId);
    const result = before && after ? retimeLinkedCaptions(next, before, after, this.dimensions) : next;
    this.before = { tracks: state.captionTracks, bars: state.clips.filter(isCaptionProjection) };
    this.after = { tracks: result.captionTracks, bars: result.clips.filter(isCaptionProjection) };
    return result;
  }
  invert(): Command {
    if (!this.before || !this.after) throw new Error("Speed command has not been applied");
    return new LinkedCaptionSpeedCommand(this.inner.invert(), this.clipId, this.dimensions,
      { before: this.after, after: this.before });
  }
}

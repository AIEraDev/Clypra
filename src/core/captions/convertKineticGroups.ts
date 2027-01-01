import type { Clip, TextClip, Track } from "@/types";
import { TICKS_PER_SECOND, type CaptionTrack } from "@/types/captions";
import type { Command } from "@/core/history/Command";
import { generateCommandId } from "@/core/history/Command";
import { generateId } from "@/lib/utils/id";
import { captionGroupForClip, isCaptionProjection, rebuildCaptionProjections, resolveCaptionRenderClip } from "./captionOwnership";

interface CaptionState {
  clips: Clip[];
  tracks: Track[];
  captionTracks: CaptionTrack[];
  epoch: number;
}

/** Resolve selection through canonical cue membership, never through stale bar metadata. */
export function selectedKineticGroups(clips: Clip[], tracks: CaptionTrack[], selected: readonly string[]): Set<string> {
  const ids = new Set<string>();
  for (const clip of clips) {
    if (!selected.includes(clip.id) || !isCaptionProjection(clip)) continue;
    const group = captionGroupForClip(clip, tracks);
    const track = tracks.find((item) => item.kineticGroups?.some((g) => g.id === group?.id));
    if (group && !group.convertedToText && track && !track.locked) ids.add(group.id);
  }
  return ids;
}

class RestoreConversion implements Command {
  readonly id = generateCommandId();
  readonly timestamp = Date.now();
  readonly label = "Convert kinetic groups to text";
  readonly undoable = true;
  constructor(private readonly tracks: CaptionTrack[], private readonly clips: Clip[], private readonly lanes: Track[],
    private readonly inverseTracks: CaptionTrack[], private readonly inverseClips: Clip[], private readonly inverseLanes: Track[]) {}
  apply(state: CaptionState): CaptionState {
    return { ...state, captionTracks: this.tracks, clips: this.clips, tracks: this.lanes, epoch: state.epoch + 1 };
  }
  invert(): Command { return new RestoreConversion(this.inverseTracks, this.inverseClips, this.inverseLanes, this.tracks, this.clips, this.lanes); }
}

/** Freeze the evaluated group appearance into independently editable text clips. */
export class ConvertKineticGroupsCommand implements Command {
  readonly id = generateCommandId();
  readonly timestamp = Date.now();
  readonly label = "Convert kinetic groups to text";
  readonly undoable = true;
  readonly createdClipIds: string[] = [];
  private forward?: RestoreConversion;
  private inverse?: Command;
  constructor(private readonly groupIds: ReadonlySet<string>, private readonly width: number, private readonly height: number) {}
  apply(state: CaptionState): CaptionState {
    if (this.forward) return this.forward.apply(state);
    const additions: TextClip[] = [];
    const converted = new Set<string>();
    const lanes = [...state.tracks];
    for (const track of state.captionTracks) {
      if (track.locked) continue;
      let textLaneId: string | undefined;
      for (const group of track.kineticGroups ?? []) {
        if (!this.groupIds.has(group.id) || group.convertedToText || !group.cueIds.length) continue;
        const bar = state.clips.find((clip): clip is TextClip =>
          isCaptionProjection(clip) && captionGroupForClip(clip, state.captionTracks)?.id === group.id);
        const first = track.cues.find((cue) => cue.id === group.cueIds[0]);
        const last = track.cues.find((cue) => cue.id === group.cueIds[group.cueIds.length - 1]);
        if (!bar || !first || !last || last.endTicks <= first.startTicks) continue;
        const resolved = resolveCaptionRenderClip(bar, state.captionTracks);
        const { captionCueId: _cue, captionCueIds: _cues, captionGroupId: _group,
          captionPlanHash: _hash, captionDetached: _detached, linkedClipId: _linked,
          transcriptId: _transcript, ...presentation } = resolved;
        if (!textLaneId) {
          textLaneId = generateId("text-track");
          const sourceLane = state.tracks.find((lane) => lane.id === bar.trackId);
          lanes.push({ id: textLaneId, type: "text", name: sourceLane?.name ?? track.name,
            visible: sourceLane?.visible ?? true, locked: false, muted: false, height: sourceLane?.height ?? 40 });
        }
        additions.push({ ...structuredClone(presentation), id: generateId("text-clip"), trackId: textLaneId,
          textRole: "title", convertedKinetic: true, presetId: group.presetId,
          convertedKineticBounds: { x: resolved.x, y: resolved.y, width: resolved.width,
            height: resolved.height, rotation: resolved.rotation },
          startTime: first.startTicks / TICKS_PER_SECOND,
          duration: (last.endTicks - first.startTicks) / TICKS_PER_SECOND,
          resolvedChoreography: structuredClone(group.resolvedChoreography),
          kineticOverrides: structuredClone(group.kineticOverrides),
        });
        this.createdClipIds.push(additions[additions.length - 1].id);
        converted.add(group.id);
      }
    }
    const tracks = state.captionTracks.map((track) => ({ ...track,
      ...(track.kineticGroups ? { kineticGroups: track.kineticGroups.map((group) =>
        converted.has(group.id) ? { ...group, convertedToText: true } : group) } : {}) }));
    const clips = [...rebuildCaptionProjections(state.clips, tracks, this.width, this.height), ...additions];
    this.forward = new RestoreConversion(tracks, clips, lanes, state.captionTracks, state.clips, state.tracks);
    this.inverse = this.forward.invert();
    return this.forward.apply(state);
  }
  invert(): Command {
    if (!this.inverse) throw new Error("Conversion has not been applied");
    return this.inverse;
  }
}

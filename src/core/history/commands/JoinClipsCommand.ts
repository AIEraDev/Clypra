import type { Clip } from "@/types";
import type { Command } from "../Command";
import { generateCommandId } from "../Command";

interface TimelineState {
  clips: Clip[];
  epoch: number;
}

function cloneClip(clip: Clip): Clip {
  if (typeof structuredClone === "function") return structuredClone(clip);
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeTimedValues<T extends { time: number }>(left: T[] | undefined, right: T[] | undefined, offset: number): T[] | undefined {
  if (!left && !right) return undefined;
  return [...(left ?? []), ...(right ?? []).map((value) => ({ ...value, time: value.time + offset }))]
    .sort((a, b) => a.time - b.time);
}

function mergeLocalValues<T extends { localTime: number }>(left: T[] | undefined, right: T[] | undefined, offset: number): T[] | undefined {
  if (!left && !right) return undefined;
  return [...(left ?? []), ...(right ?? []).map((value) => ({ ...value, localTime: value.localTime + offset }))]
    .sort((a, b) => a.localTime - b.localTime);
}

function mergeVisualKeyframes(
  left: Clip["visualKeyframes"],
  right: Clip["visualKeyframes"],
  offset: number,
): Clip["visualKeyframes"] | undefined {
  const properties = new Set<string>([
    ...Object.keys(left ?? {}),
    ...Object.keys(right ?? {}),
  ]);
  if (properties.size === 0) return undefined;

  const result: Record<string, unknown> = {};
  for (const property of properties) {
    const values = mergeTimedValues(
      left?.[property as keyof NonNullable<Clip["visualKeyframes"]>],
      right?.[property as keyof NonNullable<Clip["visualKeyframes"]>],
      offset,
    );
    if (values) result[property] = values;
  }
  return result as Clip["visualKeyframes"];
}

function mergeClips(left: Clip, right: Clip): Clip {
  const duration = left.duration + right.duration;
  const audio = left.audio
    ? {
        ...left.audio,
        ...(right.audio?.fadeOut ? { fadeOut: right.audio.fadeOut } : {}),
      }
    : right.audio;
  return cloneClip({
    ...left,
    duration,
    trimOut: right.trimOut,
    fadeOut: right.fadeOut,
    fadeOutCurve: right.fadeOutCurve,
    volumeKeyframes: mergeTimedValues(left.volumeKeyframes, right.volumeKeyframes, left.duration),
    markers: mergeLocalValues(left.markers, right.markers, left.duration),
    visualKeyframes: mergeVisualKeyframes(left.visualKeyframes, right.visualKeyframes, left.duration),
    audio,
  });
}

export class JoinClipsCommand implements Command {
  readonly id = generateCommandId();
  readonly label = "Join Clips";
  readonly timestamp = Date.now();
  readonly undoable = true;
  private readonly left: Clip;
  private readonly right: Clip;
  private readonly joined: Clip;
  private readonly insertIndex: number;

  constructor(left: Clip, right: Clip, insertIndex: number) {
    this.left = cloneClip(left);
    this.right = cloneClip(right);
    this.joined = mergeClips(left, right);
    this.insertIndex = insertIndex;
  }

  apply(state: TimelineState): TimelineState {
    const clips = state.clips.filter((clip) => clip.id !== this.left.id && clip.id !== this.right.id);
    clips.splice(Math.min(this.insertIndex, clips.length), 0, cloneClip(this.joined));
    return { ...state, clips, epoch: state.epoch + 1 };
  }

  invert(): Command {
    return new RestoreJoinedClipsCommand(this.left, this.right, this.joined, this.insertIndex, this);
  }

  toJSON(): Record<string, unknown> {
    return { type: "JoinClips", left: this.left, right: this.right, insertIndex: this.insertIndex };
  }

  static validate(left: Clip | undefined, right: Clip | undefined, trackLocked: boolean): string | null {
    if (!left || !right) return "Select two clips to join";
    if (trackLocked) return "Cannot join clips on a locked track";
    if (left.trackId !== right.trackId) return "Clips must be on the same track";
    if (left.mediaId !== right.mediaId || left.kind !== right.kind) return "Clips must come from the same source";
    if (Math.abs(left.startTime + left.duration - right.startTime) > 0.001) return "Clips must be adjacent";
    if (Math.abs(left.trimOut - right.trimIn) > 0.001) return "Source ranges are not contiguous";
    if (!sameValue(left.playbackMapping, right.playbackMapping) || (left.speed ?? 1) !== (right.speed ?? 1)) {
      return "Clips must use the same playback speed";
    }
    return null;
  }
}

class RestoreJoinedClipsCommand implements Command {
  readonly id = generateCommandId();
  readonly label = "Restore Joined Clips";
  readonly timestamp = Date.now();
  readonly undoable = true;

  constructor(
    private readonly left: Clip,
    private readonly right: Clip,
    private readonly joined: Clip,
    private readonly insertIndex: number,
    private readonly forward: JoinClipsCommand,
  ) {}

  apply(state: TimelineState): TimelineState {
    const clips = state.clips.filter((clip) => clip.id !== this.joined.id);
    clips.splice(Math.min(this.insertIndex, clips.length), 0, cloneClip(this.left), cloneClip(this.right));
    return { ...state, clips, epoch: state.epoch + 1 };
  }

  invert(): Command {
    return this.forward;
  }
}

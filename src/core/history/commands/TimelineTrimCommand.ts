import type { Clip } from "@/types";
import type { Gap } from "@/types/gap";
import type { Command } from "../Command";
import { generateCommandId } from "../Command";
import type { CaptionTrack } from "@/types/captions";
import { editCaptionTrack } from "@/core/captions/captionBarEdits";
import type { TextClip } from "@/types";

interface TimelineState {
  clips: Clip[];
  gaps: Gap[];
  captionTracks?: CaptionTrack[];
  epoch: number;
}

function cloneClipSnapshot(clip: Clip): Clip {
  if (typeof structuredClone === "function") return structuredClone(clip);
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

function cloneClips(clips: Clip[]): Clip[] {
  return clips.map(cloneClipSnapshot);
}

function cloneGaps(gaps: Gap[]): Gap[] {
  return gaps.map((gap) => ({
    ...gap,
    metadata: gap.metadata ? { ...gap.metadata } : gap.metadata,
  }));
}

/** Atomic history entry for a completed standard or ripple trim gesture. */
export class TimelineTrimCommand implements Command {
  readonly id = generateCommandId();
  readonly label = "Trim Clip";
  readonly timestamp = Date.now();
  readonly undoable = true;

  private dimensions = { width: 1920, height: 1080, fps: 30 };
  private beforeTracks?: CaptionTrack[];
  private afterTracks?: CaptionTrack[];
  setCaptionDimensions(dimensions: { width: number; height: number; fps: number }) { this.dimensions = dimensions; }

  private readonly beforeClips: Clip[];
  private readonly afterClips: Clip[];
  private readonly beforeGaps: Gap[];
  private readonly afterGaps: Gap[];

  constructor(
    beforeClips: Clip[],
    afterClips: Clip[],
    beforeGaps: Gap[],
    afterGaps: Gap[],
  ) {
    this.beforeClips = cloneClips(beforeClips);
    this.afterClips = cloneClips(afterClips);
    this.beforeGaps = cloneGaps(beforeGaps);
    this.afterGaps = cloneGaps(afterGaps);
  }

  apply(state: TimelineState): TimelineState {
    if (!this.beforeTracks && state.captionTracks) this.beforeTracks = state.captionTracks;
    let captionTracks = this.afterTracks ?? state.captionTracks;
    if (!this.afterTracks && captionTracks) {
      for (const before of this.beforeClips) {
        const after = this.afterClips.find((clip) => clip.id === before.id);
        const caption = before as TextClip;
        if (!after || caption.textRole !== "caption" || caption.captionDetached ||
          (before.startTime === after.startTime && before.duration === after.duration)) continue;
        captionTracks = captionTracks.map((track) => track.cues.some((cue) => cue.id === caption.captionCueId)
          ? editCaptionTrack(track, caption, { type: "update", clipId: before.id,
              startTime: after.startTime, duration: after.duration }, this.dimensions) : track);
      }
      this.afterTracks = captionTracks;
    }
    return {
      ...state,
      clips: cloneClips(this.afterClips),
      gaps: cloneGaps(this.afterGaps),
      captionTracks,
      epoch: state.epoch + 1,
    };
  }

  invert(): TimelineTrimCommand {
    const inverse = new TimelineTrimCommand(this.afterClips, this.beforeClips, this.afterGaps, this.beforeGaps);
    inverse.dimensions = this.dimensions;
    inverse.beforeTracks = this.afterTracks;
    inverse.afterTracks = this.beforeTracks;
    return inverse;
  }

  toJSON(): Record<string, unknown> {
    return {
      type: "TimelineTrim",
      beforeClips: this.beforeClips,
      afterClips: this.afterClips,
      beforeGaps: this.beforeGaps,
      afterGaps: this.afterGaps,
    };
  }

  static fromJSON(data: Record<string, any>): TimelineTrimCommand {
    return new TimelineTrimCommand(
      data.beforeClips ?? [],
      data.afterClips ?? [],
      data.beforeGaps ?? [],
      data.afterGaps ?? [],
    );
  }
}

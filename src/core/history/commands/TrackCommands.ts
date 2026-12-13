/**
 * Track Commands
 *
 * Commands for adding and removing tracks.
 */

import type { Command } from "../Command";
import { generateCommandId } from "../Command";
import type { Track, TrackHeightPreset, Clip } from "@/types";
import { getSafeTrackInsertionIndex, resolvePrimaryVideoTrackId, TRACK_HEIGHT_PRESETS } from "@/lib/timeline/trackTypeConfig";

interface TimelineState {
  tracks: Track[];
  clips: Clip[];
  mainVideoTrackId: string | null;
  epoch: number;
}

/**
 * Add Track Command
 */
export class AddTrackCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  constructor(
    private readonly track: Track,
    private readonly index?: number,
  ) {
    this.id = generateCommandId();
    this.label = "Add Track";
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    const tracks = [...state.tracks];

    if (this.index !== undefined) {
      const clamped = getSafeTrackInsertionIndex(tracks, this.track.type, this.index, state.mainVideoTrackId);
      tracks.splice(clamped, 0, this.track);
    } else if (this.track.type !== "audio" && state.mainVideoTrackId) {
      const clamped = getSafeTrackInsertionIndex(tracks, this.track.type, tracks.length, state.mainVideoTrackId);
      tracks.splice(clamped, 0, this.track);
    } else {
      tracks.push(this.track);
    }

    return {
      ...state,
      tracks,
      mainVideoTrackId: resolvePrimaryVideoTrackId(tracks, state.mainVideoTrackId) ?? (this.track.type === "video" ? this.track.id : null),
      epoch: state.epoch + 1, // ✅ Epoch increment inside command
    };
  }

  invert(): Command {
    return new DeleteTrackCommand(this.track.id);
  }

  toJSON(): Record<string, any> {
    return {
      type: "AddTrack",
      track: this.track,
      index: this.index,
    };
  }

  static fromJSON(data: Record<string, any>): AddTrackCommand {
    return new AddTrackCommand(data.track, data.index);
  }
}

/**
 * Delete Track Command
 */
export class DeleteTrackCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  private deletedTrack: Track | null = null;
  private deletedClips: Clip[] = [];
  private trackIndex: number = -1;

  constructor(private readonly trackId: string) {
    this.id = generateCommandId();
    this.label = "Delete Track";
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    // Store deleted track and clips for undo
    this.deletedTrack = state.tracks.find((t) => t.id === this.trackId) || null;
    this.deletedClips = state.clips.filter((c) => c.trackId === this.trackId);
    this.trackIndex = state.tracks.findIndex((t) => t.id === this.trackId);

    return {
      ...state,
      tracks: state.tracks.filter((t) => t.id !== this.trackId),
      clips: state.clips.filter((c) => c.trackId !== this.trackId),
      epoch: state.epoch + 1, // ✅ Epoch increment inside command
    };
  }

  invert(): Command {
    if (!this.deletedTrack) {
      throw new Error("Cannot invert DeleteTrackCommand: no deleted track stored");
    }
    return new RestoreTrackCommand(this.deletedTrack, this.deletedClips, this.trackIndex);
  }

  toJSON(): Record<string, any> {
    return {
      type: "DeleteTrack",
      trackId: this.trackId,
      deletedTrack: this.deletedTrack,
      deletedClips: this.deletedClips,
      trackIndex: this.trackIndex,
    };
  }

  static fromJSON(data: Record<string, any>): DeleteTrackCommand {
    const cmd = new DeleteTrackCommand(data.trackId);
    cmd.deletedTrack = data.deletedTrack;
    cmd.deletedClips = data.deletedClips;
    cmd.trackIndex = data.trackIndex;
    return cmd;
  }
}

/**
 * Restore Track Command (inverse of delete)
 */
class RestoreTrackCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  constructor(
    private readonly track: Track,
    private readonly clips: Clip[],
    private readonly index: number,
  ) {
    this.id = generateCommandId();
    this.label = "Restore Track";
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    const tracks = [...state.tracks];
    const insertIndex = Math.max(0, Math.min(this.index, tracks.length));
    tracks.splice(insertIndex, 0, this.track);

    return {
      ...state,
      tracks,
      clips: [...state.clips, ...this.clips],
      epoch: state.epoch + 1, // ✅ Epoch increment inside command
    };
  }

  invert(): Command {
    return new DeleteTrackCommand(this.track.id);
  }

  toJSON(): Record<string, any> {
    return {
      type: "RestoreTrack",
      track: this.track,
      clips: this.clips,
      index: this.index,
    };
  }
}

/**
 * Toggle Track Property Command
 *
 * For toggling lock, mute, solo, and visibility.
 */
export class ToggleTrackPropertyCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  constructor(
    private readonly trackId: string,
    private readonly property: "locked" | "muted" | "solo" | "visible",
  ) {
    this.id = generateCommandId();
    this.label = `Toggle Track ${property.charAt(0).toUpperCase() + property.slice(1)}`;
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    return {
      ...state,
      tracks: state.tracks.map((track) => (track.id === this.trackId ? { ...track, [this.property]: !track[this.property] } : track)),
      epoch: state.epoch + 1, // ✅ Epoch increment inside command
    };
  }

  invert(): Command {
    // Toggle is self-inverting
    return new ToggleTrackPropertyCommand(this.trackId, this.property);
  }

  toJSON(): Record<string, any> {
    return {
      type: "ToggleTrackProperty",
      trackId: this.trackId,
      property: this.property,
    };
  }

  static fromJSON(data: Record<string, any>): ToggleTrackPropertyCommand {
    return new ToggleTrackPropertyCommand(data.trackId, data.property);
  }
}

/** Set a persisted small/medium/large row height for one track. */
export class SetTrackHeightCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable = true;

  private previousHeight: number | null = null;
  private previousPreset: TrackHeightPreset | undefined;

  constructor(
    private readonly trackId: string,
    private readonly preset: TrackHeightPreset,
  ) {
    this.id = generateCommandId();
    this.label = `Set Track Height: ${preset.charAt(0).toUpperCase()}${preset.slice(1)}`;
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    const track = state.tracks.find((candidate) => candidate.id === this.trackId);
    if (track) {
      this.previousHeight = track.height;
      this.previousPreset = track.heightPreset;
    }

    return {
      ...state,
      tracks: state.tracks.map((candidate) =>
        candidate.id === this.trackId
          ? { ...candidate, height: TRACK_HEIGHT_PRESETS[this.preset], heightPreset: this.preset }
          : candidate,
      ),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    return new RestoreTrackHeightCommand(
      this.trackId,
      this.previousHeight,
      this.previousPreset,
    );
  }

  toJSON(): Record<string, unknown> {
    return { type: "SetTrackHeight", trackId: this.trackId, preset: this.preset };
  }
}

class RestoreTrackHeightCommand implements Command {
  readonly id = generateCommandId();
  readonly label = "Restore Track Height";
  readonly timestamp = Date.now();
  readonly undoable = true;

  constructor(
    private readonly trackId: string,
    private readonly height: number | null,
    private readonly preset: TrackHeightPreset | undefined,
  ) {}

  apply(state: TimelineState): TimelineState {
    const height = this.height;
    if (height === null) return state;
    return {
      ...state,
      tracks: state.tracks.map((track) =>
        track.id === this.trackId
          ? { ...track, height, heightPreset: this.preset }
          : track,
      ),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    throw new Error("RestoreTrackHeightCommand is an internal history inverse");
  }
}

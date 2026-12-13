import type { Clip } from "@/types";
import type { Command } from "../Command";
import { generateCommandId } from "../Command";

export type PasteAttributeCategory = "colorGrade" | "transform" | "effects" | "audio";

interface TimelineState {
  clips: Clip[];
  epoch: number;
}

interface ClipSnapshot {
  before: Clip;
  after: Clip;
}

function cloneClip(clip: Clip): Clip {
  if (typeof structuredClone === "function") return structuredClone(clip);
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

function pickAttributes(source: Clip, categories: readonly PasteAttributeCategory[]): Partial<Clip> {
  const selected = new Set(categories);
  const attributes: Partial<Clip> = {};

  if (selected.has("colorGrade")) {
    Object.assign(attributes, { adjustments: source.adjustments, colorGrade: source.colorGrade, filter: source.filter });
  }
  if (selected.has("transform")) {
    Object.assign(attributes, {
      x: source.x, y: source.y, width: source.width, height: source.height,
      opacity: source.opacity, rotation: source.rotation, blendMode: source.blendMode,
      fitMode: source.fitMode, aspectRatioLocked: source.aspectRatioLocked,
    });
  }
  if (selected.has("effects")) {
    Object.assign(attributes, {
      effects: source.effects, overlays: source.overlays, chromaKey: source.chromaKey,
      motion: source.motion, motionBlur: source.motionBlur, stickerSettings: source.stickerSettings,
    });
  }
  if (selected.has("audio")) {
    Object.assign(attributes, {
      volume: source.volume, fadeIn: source.fadeIn, fadeOut: source.fadeOut,
      fadeInCurve: source.fadeInCurve, fadeOutCurve: source.fadeOutCurve,
      volumeKeyframes: source.volumeKeyframes, audioFX: source.audioFX, audio: source.audio,
    });
  }

  return attributes;
}

export class PasteAttributesCommand implements Command {
  readonly id: string = generateCommandId();
  readonly label = "Paste Attributes";
  readonly timestamp: number = Date.now();
  readonly undoable = true;
  private readonly snapshots: ClipSnapshot[];

  constructor(
    source: Clip,
    targets: Clip[],
    readonly categories: readonly PasteAttributeCategory[],
  ) {
    const attributes = pickAttributes(source, categories);
    this.snapshots = targets.map((target) => ({
      before: cloneClip(target),
      after: cloneClip({ ...target, ...attributes }),
    }));
  }

  private static fromSnapshots(
    snapshots: ClipSnapshot[],
    categories: readonly PasteAttributeCategory[],
  ): PasteAttributesCommand {
    const command = Object.create(PasteAttributesCommand.prototype) as PasteAttributesCommand;
    Object.assign(command, { id: generateCommandId(), timestamp: Date.now(), snapshots, categories });
    return command;
  }

  apply(state: TimelineState): TimelineState {
    const byId = new Map(this.snapshots.map((snapshot) => [snapshot.after.id, snapshot.after]));
    return {
      ...state,
      clips: state.clips.map((clip) => {
        const replacement = byId.get(clip.id);
        return replacement ? cloneClip(replacement) : clip;
      }),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    return PasteAttributesCommand.fromSnapshots(
      this.snapshots.map((snapshot) => ({ before: cloneClip(snapshot.after), after: cloneClip(snapshot.before) })),
      this.categories,
    );
  }

  toJSON(): Record<string, unknown> {
    return { type: "PasteAttributes", categories: [...this.categories], snapshots: this.snapshots };
  }
}

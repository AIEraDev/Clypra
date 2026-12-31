import {
  KINETIC_TICKS_PER_SECOND,
  createIntroPopV1Template,
  solveKineticChoreography,
} from "@clypra-studio/engine";
import type { CaptionTrack, KineticCaptionGroup } from "@/types/captions";
import type { BeatOverrideDelta } from "@clypra-studio/engine";
import { generateId } from "@/lib/utils/id";
import type { KineticCaptionStyle } from "./kineticCaptions";

export interface KineticCaptionRun {
  track: CaptionTrack;
  group: KineticCaptionGroup;
  cueIds: string[];
  text: string;
  startTicks: number;
  endTicks: number;
  templateSnapshot: ReturnType<typeof createIntroPopV1Template>;
}

/** Solve one contiguous cue run once and store that plan on its track group. */
export function createKineticCaptionRun(
  sourceTrack: CaptionTrack,
  cueIds: string[],
  style: KineticCaptionStyle,
  canvasWidth: number,
  canvasHeight: number,
  fps: number,
  existingGroup?: Pick<KineticCaptionGroup, "id" | "kineticOverrides">,
): KineticCaptionRun {
  const ids = [...new Set(cueIds)];
  const ordered = sourceTrack.cues.filter((cue) => ids.includes(cue.id));
  if (ordered.length === 0 || ordered.length !== ids.length) {
    throw new Error("A kinetic caption group needs existing cues from one track.");
  }
  const sourceOrder = sourceTrack.cues.map((cue) => cue.id);
  const indexes = ordered.map((cue) => sourceOrder.indexOf(cue.id));
  if (indexes.some((index, i) => i > 0 && index !== indexes[i - 1] + 1)) {
    throw new Error("Kinetic caption group cues must form a contiguous run.");
  }

  const groupId = existingGroup?.id ?? generateId("kinetic-group");
  const startTicks = ordered[0].startTicks;
  const endTicks = ordered[ordered.length - 1].endTicks;
  if (endTicks <= startTicks) throw new Error("Kinetic caption group timing is invalid.");
  const text = ordered.map((cue) => cue.text.trim()).filter(Boolean).join(" ");
  const templateSnapshot = createIntroPopV1Template();
  const choreography = templateSnapshot.document.choreography;
  if (!choreography) throw new Error("The retained kinetic renderer has no choreography spec.");

  const resolvedChoreography = solveKineticChoreography(
    choreography,
    {
      text,
      targetDurationTicks: endTicks - startTicks,
      canvasWidth,
      canvasHeight,
      fps,
      accentColor: style.highlightColor,
      fontFamily: style.fontFamily,
    },
    {
      templateId: templateSnapshot.metadata.id,
      requiredCapabilities: templateSnapshot.document.requiredCapabilities,
      optionalCapabilities: templateSnapshot.document.optionalCapabilities,
    },
  );

  const group: KineticCaptionGroup = {
    id: groupId,
    cueIds: ordered.map((cue) => cue.id),
    packId: "kinetic-captions-v1",
    presetId: style.id,
    rendererVersion: templateSnapshot.revision.rendererVersion,
    resolvedChoreography,
    kineticOverrides: (existingGroup?.kineticOverrides ?? {}) as Record<string, BeatOverrideDelta>,
  };
  const replacedGroupIds = new Set(
    ordered.map((cue) => cue.groupId).filter((id): id is string => Boolean(id)),
  );
  const replacedCueIds = new Set(
    sourceTrack.kineticGroups
      ?.filter((candidate) => replacedGroupIds.has(candidate.id))
      .flatMap((candidate) => candidate.cueIds) ?? [],
  );
  const retainedGroups = (sourceTrack.kineticGroups ?? []).filter(
    (candidate) => !replacedGroupIds.has(candidate.id),
  );
  const cues = sourceTrack.cues.map((cue) => {
    if (ordered.some((member) => member.id === cue.id)) return { ...cue, groupId };
    if (replacedCueIds.has(cue.id)) return { ...cue, groupId: undefined };
    return cue;
  });
  const directorDecisions = (sourceTrack.directorDecisions ?? []).filter(
    (decision) => !replacedGroupIds.has(decision.groupId),
  );
  return {
    track: {
      ...sourceTrack,
      cues,
      kineticGroups: [...retainedGroups, group],
      directorDecisions,
    },
    group,
    cueIds: group.cueIds,
    text,
    startTicks,
    endTicks,
    templateSnapshot,
  };
}

export function ticksToGroupDurationSeconds(startTicks: number, endTicks: number): number {
  return (endTicks - startTicks) / KINETIC_TICKS_PER_SECOND;
}

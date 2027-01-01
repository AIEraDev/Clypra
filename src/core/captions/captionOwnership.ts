import type { Clip, TextClip, Track } from "@/types";
import type { CaptionCue, CaptionTrack, KineticCaptionGroup, Transcript } from "@/types/captions";
import { createTextClip } from "@/lib/text/textClip";
import i18n from "@/i18n/i18nInstance";
import { CAPTION_MODEL_VERSION, DEFAULT_CAPTION_STYLE, TICKS_PER_SECOND } from "@/types/captions";
import { transcriptTimelineWords } from "@/features/subtitles/transcriptTimelineWords";
import { normalizeTrackOrderForMainVideo } from "@/lib/timeline/trackTypeConfig";

export const captionProjectionId = (cueId: string) => `caption-projection-${cueId}`;
const planHashes = new WeakMap<object, string>();
export function captionPlanHash(plan: object): string {
  const cached = planHashes.get(plan);
  if (cached) return cached;
  let hash = 2166136261;
  for (const char of JSON.stringify(plan)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const value = (hash >>> 0).toString(36);
  planHashes.set(plan, value);
  return value;
}
export const isCaptionProjection = (clip: Clip): clip is TextClip =>
  clip.kind === "text" && (clip as TextClip).textRole === "caption" && !(clip as TextClip).captionDetached;

const normalizedText = (text: string) => text.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en");
export const LEGACY_CAPTION_MATCH_TOLERANCE_TICKS = 150_000;

interface CaptionIndex {
  cues: Map<string, { track: CaptionTrack; cue: CaptionCue }>;
  groups: Map<string, KineticCaptionGroup>;
}
const indexes = new WeakMap<CaptionTrack[], CaptionIndex>();
function indexCaptionTracks(tracks: CaptionTrack[]): CaptionIndex {
  const cached = indexes.get(tracks);
  if (cached) return cached;
  const index: CaptionIndex = { cues: new Map(), groups: new Map() };
  for (const track of tracks) {
    for (const cue of track.cues) index.cues.set(cue.id, { track, cue });
    for (const group of track.kineticGroups ?? []) index.groups.set(group.id, group);
  }
  indexes.set(tracks, index);
  return index;
}
export function captionGroupForClip(clip: TextClip, tracks: CaptionTrack[]): KineticCaptionGroup | undefined {
  if (!isCaptionProjection(clip)) return undefined;
  const index = indexCaptionTracks(tracks);
  if (clip.captionGroupId) {
    const explicit = index.groups.get(clip.captionGroupId);
    if (explicit && (!clip.captionCueIds?.length ||
      clip.captionCueIds.some((id) => explicit.cueIds.includes(id)))) return explicit;
  }
  const ids = [...new Set([...(clip.captionCueIds ?? []), ...(clip.captionCueId ? [clip.captionCueId] : [])])];
  const cue = ids.map((id) => index.cues.get(id)?.cue).find(Boolean);
  return cue?.groupId ? index.groups.get(cue.groupId) : undefined;
}

/** Associate each caption track with a stable timeline lane on load. */
export function ensureCaptionLanes(
  captions: CaptionTrack[],
  lanes: Track[],
  clips: Clip[],
  mainVideoTrackId?: string | null,
) {
  const nextLanes = [...lanes];
  const tracks = captions.map((track) => {
    const existing = clips.find((clip) => isCaptionProjection(clip) &&
      track.cues.some((cue) => cue.id === clip.captionCueId));
    const laneId = track.timelineTrackId ?? existing?.trackId ?? `caption-lane-${track.id}`;
    if (!nextLanes.some((lane) => lane.id === laneId)) {
      nextLanes.push({ id: laneId, type: "text", name: track.name, visible: track.visible,
        locked: track.locked, muted: false, height: 40 });
    }
    return { ...track, timelineTrackId: laneId };
  });
  return { tracks, lanes: normalizeTrackOrderForMainVideo(nextLanes, mainVideoTrackId) };
}

/** Resolve render payload from the owning track, even if a materialized bar is stale. */
export function resolveCaptionRenderClip(
  clip: TextClip, tracks: CaptionTrack[], transcripts?: Record<string, Transcript>, clips: Clip[] = [],
): TextClip {
  if (!isCaptionProjection(clip)) return clip;
  const group = captionGroupForClip(clip, tracks);
  const track = group
    ? tracks.find((item) => item.kineticGroups?.some((candidate) => candidate.id === group.id))
    : clip.captionCueId ? indexCaptionTracks(tracks).cues.get(clip.captionCueId)?.track : undefined;
  const cue = track
    ? (group?.cueIds.map((id) => track.cues.find((item) => item.id === id)).find(Boolean) ??
      (clip.captionCueId ? track.cues.find((item) => item.id === clip.captionCueId) : undefined))
    : undefined;
  if (!track || !cue) return clip;
  const members = group ? group.cueIds.map((id) => track.cues.find((item) => item.id === id))
    .filter((item): item is CaptionCue => Boolean(item)) : [cue];
  const start = members[0].startTicks;
  const end = members[members.length - 1].endTicks;
  const synthetic = members.flatMap((member) => track.syntheticWordTicksByCueId?.[member.id] ?? []);
  const source = clip.linkedClipId ? clips.find((item) => item.id === clip.linkedClipId) : undefined;
  const transcript = clip.transcriptId ? transcripts?.[clip.transcriptId] : undefined;
  const speechWords = transcript && (source ? transcriptTimelineWords(source, transcript) :
    transcript.words.map((word) => ({ word, start: word.startMs / 1000, end: word.endMs / 1000 })))
    .filter((range) => range.end * TICKS_PER_SECOND > start && range.start * TICKS_PER_SECOND < end);
  const words = synthetic.length ? synthetic.map((word) => ({
    word: word.text, start: Math.max(0, (word.startTicks - start) / TICKS_PER_SECOND),
    end: Math.max(0, (word.endTicks - start) / TICKS_PER_SECOND),
    probability: word.probability,
  })) : speechWords?.map((range) => {
    return { word: range.word.text, start: Math.max(0, range.start - start / TICKS_PER_SECOND),
      end: Math.min((end - start) / TICKS_PER_SECOND, range.end - start / TICKS_PER_SECOND),
      probability: range.word.probability };
  }).sort((a, b) => a.start - b.start);
  return { ...clip, ...(cue.styleOverride?.fontFamily ? { fontFamily: cue.styleOverride.fontFamily, fontId: undefined } : {}),
    captionCueId: cue.id, captionCueIds: members.map((item) => item.id),
    captionGroupId: group?.id, text: members.map((item) => item.text).join(" "),
    startTime: start / TICKS_PER_SECOND, duration: (end - start) / TICKS_PER_SECOND,
    words, resolvedChoreography: group?.resolvedChoreography, kineticOverrides: group?.kineticOverrides };
}

/** Rebuild bars from canonical cues. Existing bars contribute presentation and media links only. */
export function rebuildCaptionProjections(
  clips: Clip[], tracks: CaptionTrack[], canvasWidth = 1920, canvasHeight = 1080,
): Clip[] {
  const existing = clips.filter(isCaptionProjection);
  const other = clips.filter((clip) => !isCaptionProjection(clip));
  const projections: TextClip[] = [];
  for (const track of tracks) {
    const used = new Set<string>();
    for (const cue of track.cues) {
      if (used.has(cue.id)) continue;
      const group = cue.groupId ? track.kineticGroups?.find((g) => g.id === cue.groupId) : undefined;
      const members = group
        ? group.cueIds.map((id) => track.cues.find((item) => item.id === id)).filter((c): c is CaptionCue => Boolean(c))
        : [cue];
      if (!members.length) continue;
      members.forEach((member) => used.add(member.id));
      if (group?.convertedToText) continue;
      const first = members[0];
      const last = members[members.length - 1];
      const base = existing.find((clip) => clip.captionCueId === first.id && clip.id !== captionProjectionId(first.id)) ??
        existing.find((clip) => clip.captionCueId === first.id) ??
        existing.find((clip) => clip.captionGroupId && clip.captionGroupId === group?.id);
      const trackId = track.timelineTrackId ?? base?.trackId ?? existing.find((clip) =>
        track.cues.some((item) => item.id === clip.captionCueId))?.trackId;
      if (!trackId || last.endTicks <= first.startTicks) continue;
      const text = members.map((member) => member.text).join(" ");
      const startTime = first.startTicks / TICKS_PER_SECOND;
      const duration = (last.endTicks - first.startTicks) / TICKS_PER_SECOND;
      const presentation = base ?? createTextClip({
        trackId, startTime, duration, text, canvasWidth, canvasHeight, textRole: "caption",
      });
      const groupFont = group?.renderMode === "choreography"
        ? group.resolvedChoreography.beats[0]?.style.fontFamily : undefined;
      const fontFamily = first.styleOverride?.fontFamily || groupFont;
      const projected: TextClip = {
        ...presentation, id: captionProjectionId(first.id), trackId, startTime, duration, text,
        ...(fontFamily ? { fontFamily, fontId: undefined } : {}),
        trimIn: 0, trimOut: duration,
        textRole: "caption", captionCueId: first.id, captionCueIds: members.map((m) => m.id),
        captionGroupId: group?.id, resolvedChoreography: undefined, kineticOverrides: undefined,
        words: undefined,
        captionPlanHash: group?.renderMode === "choreography" ? captionPlanHash(group.resolvedChoreography) : undefined,
        ...(group?.renderMode === "choreography" ? {
          templateId: undefined, templateSnapshot: undefined, wordTiming: undefined,
        } : {}),
      };
      projections.push(projected);
    }
  }
  return [...other, ...projections];
}

export type CaptionMigrationReason = "linked" | "matched" | "no-cue-track" | "time-mismatch" | "text-mismatch" | "ambiguous" | "detached";
export interface CaptionMigrationCounts { linked: number; healed: number; synthesized: number; detached: number }

/** Match only unique exact normalized text with both boundaries within 150 ms. */
export function migrateCaptionOwnership(clips: Clip[], tracks: CaptionTrack[]) {
  const nextTracks = tracks.map((track) => ({ ...track,
    ...(track.kineticGroups ? { kineticGroups: track.kineticGroups.map((group) =>
      group.solverVersion || !group.resolvedChoreography.solverVersion ? group :
        { ...group, solverVersion: group.resolvedChoreography.solverVersion }) } : {}),
  }));
  const originalCueIds = new Set(tracks.flatMap((track) => track.cues.map((cue) => cue.id)));
  const counts: CaptionMigrationCounts = { linked: 0, healed: 0, synthesized: 0, detached: 0 };
  const reasons: Array<{ clipId: string; reason: CaptionMigrationReason }> = [];
  const claimed = new Set<string>();
  const migrated = clips.map((clip): Clip => {
    if (clip.kind !== "text") return clip;
    const text = clip as TextClip;
    if (text.textRole !== "caption") {
      if (text.captionDetached) {
        counts.detached++;
        reasons.push({ clipId: clip.id, reason: "detached" });
      }
      return clip;
    }
    const direct = nextTracks.find((track) => track.cues.some((cue) => cue.id === text.captionCueId));
    if (direct) {
      counts.linked++;
      reasons.push({ clipId: clip.id, reason: "linked" });
      if (text.captionCueId) claimed.add(text.captionCueId);
      direct.timelineTrackId ??= clip.trackId;
      if (!text.captionDetached) return text;
      const { captionDetached: _detached, ...managed } = text;
      return managed;
    }
    const start = Math.round(clip.startTime * TICKS_PER_SECOND);
    const end = Math.round((clip.startTime + clip.duration) * TICKS_PER_SECOND);
    const matches = nextTracks.flatMap((track) => track.cues
      .filter((cue) => originalCueIds.has(cue.id) && !claimed.has(cue.id) && normalizedText(cue.text) === normalizedText(text.text) &&
        Math.abs(cue.startTicks - start) <= LEGACY_CAPTION_MATCH_TOLERANCE_TICKS &&
        Math.abs(cue.endTicks - end) <= LEGACY_CAPTION_MATCH_TOLERANCE_TICKS)
      .map((cue) => ({ track, cue })));
    if (matches.length === 1) {
      const { track, cue } = matches[0];
      claimed.add(cue.id);
      track.timelineTrackId ??= clip.trackId;
      counts.healed++;
      reasons.push({ clipId: clip.id, reason: "matched" });
      return { ...text, captionCueId: cue.id, captionDetached: false } as TextClip;
    }
    const hasCues = originalCueIds.size > 0;
    const hasTimeMatch = nextTracks.some((track) => track.cues.some((cue) =>
      originalCueIds.has(cue.id) && Math.abs(cue.startTicks - start) <= LEGACY_CAPTION_MATCH_TOLERANCE_TICKS &&
      Math.abs(cue.endTicks - end) <= LEGACY_CAPTION_MATCH_TOLERANCE_TICKS));
    const reason: CaptionMigrationReason = !hasCues ? "no-cue-track" :
      matches.length > 1 ? "ambiguous" : hasTimeMatch ? "text-mismatch" : "time-mismatch";
    reasons.push({ clipId: clip.id, reason });
    // Preserve every caption, including unmatched legacy bars, in its original lane.
    let track = nextTracks.find((item) => item.timelineTrackId === text.trackId);
    if (!track) {
      track = { id: `migrated-caption-track-${text.trackId}`, timelineTrackId: text.trackId,
        captionModelVersion: CAPTION_MODEL_VERSION, name: i18n.t("captions.title"), visible: true,
        locked: false, defaultStyle: { ...DEFAULT_CAPTION_STYLE }, cues: [] };
      nextTracks.push(track);
    }
    const cueId = `migrated-cue-${text.id}`;
    const cue: CaptionCue = { id: cueId, startTicks: start, endTicks: end, text: text.text,
      styleVersion: 1, source: "migrated-from-clip" };
    track.cues = [...track.cues, cue];
    if (text.words?.length) {
      track.syntheticWordTicksByCueId = { ...track.syntheticWordTicksByCueId,
        [cueId]: text.words.map((word, i) => ({
          id: `${cueId}-word-${i}`, cueId, text: word.word,
          startTicks: start + Math.round(word.start * TICKS_PER_SECOND),
          endTicks: start + Math.round(word.end * TICKS_PER_SECOND),
          probability: word.probability,
        })) };
    }
    claimed.add(cueId);
    counts.synthesized++;
    return { ...text, captionCueId: cueId, captionDetached: false } as TextClip;
  });
  for (const clip of migrated) {
    if (!isCaptionProjection(clip) || !clip.captionCueId || !clip.resolvedChoreography) continue;
    const track = nextTracks.find((item) => item.cues.some((cue) => cue.id === clip.captionCueId));
    const cue = track?.cues.find((item) => item.id === clip.captionCueId);
    if (!track || !cue || (cue.groupId && track.kineticGroups?.some((g) => g.id === cue.groupId))) continue;
    const id = clip.captionGroupId ?? `legacy-kinetic-${cue.id}`;
    const cueIds = (clip.captionCueIds?.length ? clip.captionCueIds : [cue.id])
      .filter((key) => track.cues.some((item) => item.id === key));
    track.cues = track.cues.map((item) => cueIds.includes(item.id) ? { ...item, groupId: id } : item);
    track.kineticGroups = [...(track.kineticGroups ?? []), {
      id, cueIds, packId: "kinetic-captions-v1", presetId: clip.presetId ?? "kinetic-spring-pop",
      rendererVersion: "1.7.0", resolvedChoreography: clip.resolvedChoreography,
      solverVersion: clip.resolvedChoreography.solverVersion,
      kineticOverrides: clip.kineticOverrides ?? {},
    }];
  }
  return { clips: migrated, tracks: nextTracks, counts, reasons };
}

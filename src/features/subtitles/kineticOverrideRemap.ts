import type { BeatOverrideDelta, ResolvedChoreographyPlan } from "@clypra-studio/engine";

const tokens = (text: string) => new Set(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+|[^\s]/gu) ?? []);
const intersection = (a: Set<string>, b: Set<string>) => [...a].filter((value) => b.has(value)).length;

/** Interim desktop remap. The shared solver still owns beat IDs. */
export function remapKineticOverrides(
  previous: ResolvedChoreographyPlan, next: ResolvedChoreographyPlan,
  overrides: Record<string, BeatOverrideDelta>, previousWords: Record<string, string[]> = {},
  nextWords: Record<string, string[]> = {},
): { overrides: Record<string, BeatOverrideDelta>; orphaned: Record<string, BeatOverrideDelta> } {
  const mapped: Record<string, BeatOverrideDelta> = {};
  const orphaned: Record<string, BeatOverrideDelta> = {};
  const used = new Set<string>();
  const known = new Set(previous.beats.map((beat) => beat.beatId));
  for (const [id, delta] of Object.entries(overrides)) if (!known.has(id)) orphaned[id] = delta;
  for (const old of previous.beats) {
    const delta = overrides[old.beatId];
    if (!delta) continue;
    let target = next.beats.find((beat) => beat.beatId === old.beatId && !used.has(beat.beatId));
    if (!target) {
      const oldIds = new Set(previousWords[old.beatId] ?? []);
      const oldTokens = tokens(old.text);
      const candidates = next.beats.filter((beat) => !used.has(beat.beatId)).map((beat) => {
        const ids = new Set(nextWords[beat.beatId] ?? []);
        const words = tokens(beat.text);
        const common = intersection(oldTokens, words);
        const score = oldIds.size && ids.size
          ? intersection(oldIds, ids) / Math.max(oldIds.size, ids.size)
          : Math.abs(old.ordinal - beat.ordinal) <= 1
            ? common / Math.max(1, oldTokens.size + words.size - common) : 0;
        return { beat, score, threshold: oldIds.size && ids.size ? 0.5 : 0.6 };
      }).filter(({ score, threshold }) => score >= threshold)
        .sort((a, b) => b.score - a.score || a.beat.ordinal - b.beat.ordinal ||
          a.beat.beatId.localeCompare(b.beat.beatId));
      target = candidates[0]?.beat;
    }
    if (target) {
      mapped[target.beatId] = delta;
      used.add(target.beatId);
    } else orphaned[old.beatId] = delta;
  }
  return { overrides: mapped, orphaned: Object.fromEntries(Object.entries(orphaned).slice(-128)) };
}

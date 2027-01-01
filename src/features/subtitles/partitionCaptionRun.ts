import type { CaptionCue } from "@/types/captions";

/** Bound re-solves to a short run, preferring a pause near the limit. A single
 * unusually long cue remains intact because cue timing belongs to the track.
 */
export function partitionCaptionRun(cues: readonly CaptionCue[]): string[][] {
  const groups: string[][] = [];
  let pending: CaptionCue[] = [];
  const count = (cue: CaptionCue) => (cue.text.match(/\S+/gu) ?? []).length;
  const exceeds = (items: CaptionCue[], cue: CaptionCue) =>
    items.length > 0 && (cue.endTicks - items[0].startTicks > 30_000_000 ||
      items.reduce((sum, item) => sum + count(item), 0) + count(cue) > 60);
  for (const cue of cues) {
    while (exceeds(pending, cue)) {
      let split = pending.length;
      let bestGap = 0;
      for (let i = Math.max(1, Math.floor(pending.length / 2)); i < pending.length; i++) {
        const gap = pending[i].startTicks - pending[i - 1].endTicks;
        if (gap > bestGap) { bestGap = gap; split = i; }
      }
      groups.push(pending.slice(0, split).map((item) => item.id));
      pending = pending.slice(split);
    }
    pending.push(cue);
  }
  if (pending.length) groups.push(pending.map((cue) => cue.id));
  return groups;
}

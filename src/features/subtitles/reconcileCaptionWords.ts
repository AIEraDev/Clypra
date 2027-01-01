import type { CaptionWordTick } from "@/types/captions";
import { generateId } from "@/lib/utils/id";

const key = (word: string) => word.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") || word;

/** Keep surviving word identities and interpolate only inserted words. */
export function reconcileCaptionWords(
  cueId: string, text: string, start: number, end: number, previous: readonly CaptionWordTick[],
): CaptionWordTick[] {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  if (!words.length || end <= start) return [];
  const rows = Array.from({ length: previous.length + 1 }, () => new Uint32Array(words.length + 1));
  for (let i = previous.length - 1; i >= 0; i--)
    for (let j = words.length - 1; j >= 0; j--)
      rows[i][j] = key(previous[i].text) === key(words[j])
        ? 1 + rows[i + 1][j + 1] : Math.max(rows[i + 1][j], rows[i][j + 1]);
  const matched = new Map<number, CaptionWordTick>();
  for (let i = 0, j = 0; i < previous.length && j < words.length;) {
    if (key(previous[i].text) === key(words[j])) { matched.set(j++, previous[i++]); }
    else if (rows[i + 1][j] >= rows[i][j + 1]) i++;
    else j++;
  }
  const result: CaptionWordTick[] = [];
  for (let i = 0; i < words.length;) {
    const existing = matched.get(i);
    if (existing) {
      const a = Math.max(start, result[result.length - 1]?.endTicks ?? start, Math.min(end, existing.startTicks));
      const b = Math.max(a, Math.min(end, existing.endTicks));
      result.push({ ...existing, cueId, text: words[i], startTicks: a, endTicks: b });
      i++;
      continue;
    }
    let j = i + 1;
    while (j < words.length && !matched.has(j)) j++;
    const a = result[result.length - 1]?.endTicks ?? start;
    const b = Math.max(a, Math.min(end, matched.get(j)?.startTicks ?? end));
    for (let k = i; k < j; k++) result.push({
      id: generateId("caption-word"), cueId, text: words[k],
      startTicks: a + Math.floor((b - a) * (k - i) / (j - i)),
      endTicks: a + Math.floor((b - a) * (k - i + 1) / (j - i)),
    });
    i = j;
  }
  return result;
}

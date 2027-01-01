import type { TextClip } from "@/types";

/** Resolve the card's target without expanding a nonempty timeline selection. */
export function resolveKineticCaptionTargets(
  captions: TextClip[],
  selectedIds: ReadonlySet<string>,
  selectedMediaIds: ReadonlySet<string>,
  activeCueIds: ReadonlySet<string>,
): TextClip[] {
  if (selectedIds.size === 0) {
    return captions.filter((clip) =>
      [clip.captionCueId, ...(clip.captionCueIds ?? [])].some(
        (id) => id && activeCueIds.has(id),
      ),
    );
  }
  const selectedCaptions = captions.filter((clip) => selectedIds.has(clip.id));
  return selectedCaptions.length
    ? selectedCaptions
    : captions.filter((clip) => clip.linkedClipId && selectedMediaIds.has(clip.linkedClipId));
}

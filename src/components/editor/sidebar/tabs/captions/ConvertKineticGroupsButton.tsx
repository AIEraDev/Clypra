import { Button } from "@/components/ui/Button";
import { useI18n } from "@/i18n";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import { useProjectStore } from "@/store/projectStore";
import { useCaptionKineticPreviewStore } from "@/store/captionKineticPreviewStore";
import { ConvertKineticGroupsCommand, selectedKineticGroups } from "@/core/captions/convertKineticGroups";

export function ConvertKineticGroupsButton({ onConverted }: { onConverted: () => void }) {
  const { t } = useI18n();
  const clips = useTimelineStore((s) => s.clips);
  const tracks = useTimelineStore((s) => s.captionTracks);
  const selected = useUIStore((s) => s.selectedClipIds);
  const groups = selectedKineticGroups(clips, tracks, selected);
  if (!groups.size) return null;
  return <Button onClick={() => {
    const project = useProjectStore.getState().project;
    useCaptionKineticPreviewStore.getState().clear();
    const command = new ConvertKineticGroupsCommand(
      groups, project?.canvasWidth ?? 1920, project?.canvasHeight ?? 1080,
    );
    useHistoryStore.getState().execute(command);
    const ui = useUIStore.getState();
    ui.clearSelection();
    for (const id of command.createdClipIds) ui.toggleClipSelection(id);
    onConverted();
  }}>{t("captions.convertToTextLayers")}</Button>;
}

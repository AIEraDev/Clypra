import React from "react";
import { Gauge } from "lucide-react";
import { VolumeIcon } from "@/components/ui/icons";
import {
  ContextMenu,
  type ContextMenuGroup,
  type ContextMenuItem,
} from "@/components/ui/ContextMenu";
import { useClipCommands } from "@/core/commands";
import { useI18n } from "@/i18n";

export interface ClipContextMenuProps {
  clickedClipId: string | null;
  clickedTrackId?: string | null;
  position: { x: number; y: number };
  onClose: () => void;
  onRename?: (clipId: string) => void;
}

/**
 * Maps a resolved command to a flat ContextMenuItem.
 */
function toMenuItem(
  resolved: ReturnType<
    typeof useClipCommands
  >["groupedCommands"][number]["items"][number],
  t: (k: string) => string,
  clickedClipId: string | null,
  onRename: ((id: string) => void) | undefined,
  executeCommand: (id: string) => void,
): ContextMenuItem {
  return {
    id: resolved.command.id,
    label: t(resolved.command.label),
    icon: resolved.command.icon,
    shortcut: resolved.shortcutLabel,
    danger: resolved.command.danger,
    disabled: !resolved.isEnabled,
    disabledReason: resolved.disabledReason
      ? t(resolved.disabledReason)
      : undefined,
    onClick: () => {
      if (resolved.command.id === "clip.rename" && clickedClipId && onRename) {
        onRename(clickedClipId);
      } else {
        executeCommand(resolved.command.id);
      }
    },
  };
}

export const ClipContextMenu: React.FC<ClipContextMenuProps> = ({
  clickedClipId,
  clickedTrackId,
  position,
  onClose,
  onRename,
}) => {
  const { t } = useI18n();
  const { groupedCommands, executeCommand } = useClipCommands(
    clickedClipId,
    clickedTrackId,
  );

  const groups: ContextMenuGroup[] = [];

  for (const grp of groupedCommands) {
    // ── Speed group → single submenu trigger ─────────────────────────────────
    if (grp.group === "speed") {
      const visibleItems = grp.items.filter((r) => r.isVisible);
      if (visibleItems.length === 0) continue;

      // Any item enabled → trigger is enabled
      const anyEnabled = visibleItems.some((r) => r.isEnabled);

      const subItems: ContextMenuItem[] = visibleItems.map((r) =>
        toMenuItem(r, t, clickedClipId, onRename, executeCommand),
      );

      // Find the group that already exists or start a new one for speed
      // Speed trigger goes at the end of the previous group, with a divider before the submenu trigger
      const lastGroup = groups[groups.length - 1];
      const target = lastGroup ?? { items: [] };
      if (!lastGroup) groups.push(target);

      target.items.push({
        id: "submenu:speed",
        testId: "submenu-trigger-speed",
        label: t("Speed"),
        icon: Gauge,
        disabled: !anyEnabled,
        subItems,
        onClick: () => {}, // required by interface; actual action is via subItems
      });
      continue;
    }

    // ── Audio group → single submenu trigger ─────────────────────────────────
    if (grp.group === "audio") {
      const visibleItems = grp.items.filter((r) => r.isVisible);
      if (visibleItems.length === 0) continue;

      const anyEnabled = visibleItems.some((r) => r.isEnabled);

      const subItems: ContextMenuItem[] = visibleItems.map((r) =>
        toMenuItem(r, t, clickedClipId, onRename, executeCommand),
      );

      const lastGroup = groups[groups.length - 1];
      const target = lastGroup ?? { items: [] };
      if (!lastGroup) groups.push(target);

      target.items.push({
        id: "submenu:audio",
        testId: "submenu-trigger-audio",
        label: t("Audio"),
        icon: VolumeIcon,
        disabled: !anyEnabled,
        subItems,
        onClick: () => {},
      });
      continue;
    }

    // ── All other groups: flat items (filter invisible) ───────────────────────
    const visibleItems = grp.items.filter((r) => r.isVisible);
    if (visibleItems.length === 0) continue;

    groups.push({
      items: visibleItems.map((r) =>
        toMenuItem(r, t, clickedClipId, onRename, executeCommand),
      ),
    });
  }

  return <ContextMenu groups={groups} position={position} onClose={onClose} />;
};

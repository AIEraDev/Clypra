import React, { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useI18n } from "@/i18n";
import { clipboardService } from "@/core/clipboard/clipboardService";
import type { PasteAttributeCategory } from "@/core/history/commands/PasteAttributesCommand";
import { useUIStore } from "@/store/uiStore";

const CATEGORIES: readonly PasteAttributeCategory[] = ["colorGrade", "transform", "effects", "audio"];

export const PasteAttributesDialog: React.FC = () => {
  const { t } = useI18n();
  const isOpen = useUIStore((state) => state.pasteAttributesDialogOpen);
  const selectedClipIds = useUIStore((state) => state.selectedClipIds);
  const setOpen = useUIStore((state) => state.setPasteAttributesDialogOpen);
  const [selected, setSelected] = useState<Set<PasteAttributeCategory>>(() => new Set(CATEGORIES));

  const toggle = (category: PasteAttributeCategory) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  const apply = () => {
    clipboardService.pasteAttributes(selectedClipIds, [...selected]);
    setOpen(false);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => setOpen(false)}
      title={t("timeline.pasteAttributes.title")}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t("common.actions.cancel")}</Button>
          <Button onClick={apply} disabled={selected.size === 0}>{t("timeline.pasteAttributes.apply")}</Button>
        </>
      }
    >
      <div className="p-5 space-y-3">
        <p className="text-xs text-text-muted">{t("timeline.pasteAttributes.description")}</p>
        {CATEGORIES.map((category) => (
          <label key={category} className="flex items-center gap-3 rounded-lg border border-border-default px-3 py-2.5 text-sm text-text-primary cursor-pointer hover:bg-surface-hover">
            <input
              type="checkbox"
              checked={selected.has(category)}
              onChange={() => toggle(category)}
              className="accent-accent-primary"
            />
            {t(`timeline.pasteAttributes.${category}`)}
          </label>
        ))}
      </div>
    </Modal>
  );
};

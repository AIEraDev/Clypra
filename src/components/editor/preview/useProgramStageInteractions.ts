import { useCallback } from "react";
import { isProtectedInteractiveElement } from "@/core/selection/selectionCoordinator";

interface UseProgramStageInteractionsParams {
  isPanning: boolean;
  spacePressed: boolean;
  clearSelection: () => void;
}

/**
 * Handles pointer-capture background deselection on the Program Monitor stage,
 * respecting pan mode and protected interactive overlay elements (Phase 2).
 */
export function useProgramStageInteractions({
  isPanning,
  spacePressed,
  clearSelection,
}: UseProgramStageInteractionsParams) {
  const handlePreviewPointerDownCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (isPanning || spacePressed) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (isProtectedInteractiveElement(target)) return;
      clearSelection();
    },
    [clearSelection, isPanning, spacePressed],
  );

  return { handlePreviewPointerDownCapture };
}

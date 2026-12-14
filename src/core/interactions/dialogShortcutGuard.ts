/**
 * dialogShortcutGuard.ts
 *
 * Central guard that prevents global timeline/editor shortcuts (including macOS
 * native menu-bar Undo/Redo accelerators) from mutating the project while a
 * native OS file dialog or a built-in modal dialog is open.
 */

import { useUIStore } from "@/store/uiStore";

let nativeDialogDepth = 0;

/** Returns true while a native OS dialog (e.g. Save/Open sheet) is open or the window lacks focus. */
export function isNativeDialogOrUnfocused(): boolean {
  if (nativeDialogDepth > 0) return true;
  if (typeof document !== "undefined" && typeof document.hasFocus === "function") {
    return !document.hasFocus();
  }
  return false;
}

/**
 * Wraps an async native dialog call (such as `@tauri-apps/plugin-dialog` `save`/`open`)
 * so editor shortcuts remain blocked for the entire lifetime of the dialog.
 */
export async function withNativeDialogGuard<T>(fn: () => Promise<T>): Promise<T> {
  nativeDialogDepth += 1;
  try {
    return await fn();
  } finally {
    nativeDialogDepth = Math.max(0, nativeDialogDepth - 1);
  }
}

/**
 * Returns true when any native OS dialog or built-in modal dialog is open
 * and global editor shortcuts should be suppressed.
 */
export function isDialogBlockingEditorShortcuts(): boolean {
  if (isNativeDialogOrUnfocused()) return true;

  const ui = useUIStore.getState();
  if (
    ui.showExportModal ||
    ui.showNewProjectModal ||
    ui.showSettingsModal ||
    ui.showTransferModal ||
    ui.showAccountModal ||
    ui.pasteAttributesDialogOpen
  ) {
    return true;
  }

  if (typeof document !== "undefined") {
    return Boolean(document.querySelector('[aria-modal="true"]'));
  }

  return false;
}

/** Test-only reset for `nativeDialogDepth`. */
export function _resetNativeDialogDepthForTests(): void {
  nativeDialogDepth = 0;
}

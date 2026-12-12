/**
 * Production event suppressor (extracted from App.tsx).
 *
 * In packaged Tauri builds (non-dev + Tauri runtime) the webview must not
 * surface the browser's native context menu or the DevTools inspector
 * shortcuts. The contextmenu branch only calls `preventDefault()` — it never
 * calls `stopPropagation()` / `stopImmediatePropagation()` — so React-level
 * `onContextMenu` handlers (clip menus, gap menus, media bin menus) still
 * receive the event and open their custom menus. Only the native menu is
 * suppressed. Keep this contract intact: suppressing propagation here would
 * kill every custom context menu in production builds.
 *
 * Extracted into its own module so the regression suite can mount the exact
 * production handler (see
 * src/components/editor/__tests__/contextMenuSuppressor.test.tsx).
 */
import { platform } from "@/core/platform";

export function installProductionEventSuppressors(): () => void {
  if (import.meta.env.DEV || !platform.isTauri()) return () => undefined;

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    const isMetaOrCtrl = event.metaKey || event.ctrlKey;
    const isDevtoolsCombo =
      isMetaOrCtrl &&
      event.shiftKey &&
      (key === "i" || key === "j" || key === "c");
    const isInspectorKey = key === "f12";

    if (isDevtoolsCombo || isInspectorKey) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  window.addEventListener("contextmenu", onContextMenu, true);
  window.addEventListener("keydown", onKeyDown, true);

  return () => {
    window.removeEventListener("contextmenu", onContextMenu, true);
    window.removeEventListener("keydown", onKeyDown, true);
  };
}

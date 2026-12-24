/**
 * lutStore.ts
 *
 * Per-session LUT library. Stores imported .cube LUTs by id so the LUT
 * Name dropdown in VideoAdjustTab can be populated from the library.
 *
 * Entries are kept in memory for the session; `lutId` and `lutPath` are
 * persisted on `clip.colorGrade` so reopening a project can automatically
 * reload the `.cube` file into the Rust GPU `LutCache`.
 */

import { create } from "zustand";
import { isTauriRuntime } from "@/lib/platform/tauri";

export interface LutEntry {
  /** Stable id — used as the lutId in the GPU pipeline */
  id: string;
  /** Human-readable name derived from the file stem */
  name: string;
  /** Absolute filesystem path to the .cube file */
  path: string;
  /** LUT size (typically 17, 33, or 65) */
  size: number;
}

interface LutStore {
  entries: LutEntry[];
  addEntry: (entry: LutEntry) => void;
  removeEntry: (id: string) => void;
}

export const useLutStore = create<LutStore>((set) => ({
  entries: [],
  addEntry: (entry) =>
    set((s) => ({
      entries: s.entries.some((e) => e.id === entry.id)
        ? s.entries
        : [...s.entries, entry],
    })),
  removeEntry: (id) =>
    set((s) => ({ entries: s.entries.filter((e) => e.id !== id) })),
}));

const inFlightReloads = new Map<string, Promise<boolean>>();

/**
 * Reload a persisted `.cube` LUT into both Rust `LutCache` and `useLutStore`
 * when a saved clip references a `lutId` + `lutPath` that isn't loaded yet.
 */
export async function reloadLutIfMissing(
  lutId: string,
  lutPath: string,
): Promise<boolean> {
  if (!lutId || !lutPath || !isTauriRuntime()) return false;
  if (useLutStore.getState().entries.some((e) => e.id === lutId)) return true;

  const existing = inFlightReloads.get(lutId);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const info = await invoke<{ id: string; title: string; size: number }>(
        "load_lut_cube",
        { lutId, filePath: lutPath },
      );
      const stem =
        lutPath
          .split(/[/\\]/)
          .pop()
          ?.replace(/\.cube$/i, "") ?? lutId;
      useLutStore.getState().addEntry({
        id: info.id,
        name: info.title || stem,
        path: lutPath,
        size: info.size,
      });
      return true;
    } catch (err) {
      console.warn("[lutStore] Failed to auto-reload LUT:", lutId, err);
      return false;
    } finally {
      inFlightReloads.delete(lutId);
    }
  })();

  inFlightReloads.set(lutId, promise);
  return promise;
}

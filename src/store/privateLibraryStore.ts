/**
 * Private Library Store (Release 5)
 *
 * Local-first storage and optional cloud sync for user-authored
 * text effects and text templates.
 *
 * Guarantees:
 * - Editor works 100% offline and without an account.
 * - Every saved effect/template is validated using @clypra-studio/engine.
 * - Items marked `syncMode: "device-only"` are NEVER uploaded to clypra-api.
 * - Offline edits to `syncMode: "cloud-sync"` items stay queued (`pendingSync: true`)
 *   and flush without loss when signed in and online.
 */

import { create } from "zustand";
import {
  formatValidationErrors,
  validateTextEffectDefinition,
  validateTextTemplateArtifact,
  type TextTemplateArtifact,
} from "@clypra-studio/engine";
import { getApiBaseUrl, getApiHeaders } from "@/lib/api/apiUtils";
import { useAccountStore } from "./accountStore";

export type PrivateLibraryKind = "text-effect" | "text-template";
export type PrivateLibrarySyncMode = "device-only" | "cloud-sync";

export interface PrivateLibraryItem {
  id: string;
  kind: PrivateLibraryKind;
  name: string;
  category: string;
  payload: Record<string, unknown>;
  syncMode: PrivateLibrarySyncMode;
  pendingSync: boolean;
  updatedAt: string;
  deletedAt: string | null;
}

const STORAGE_KEY = "clypra.privateLibrary.v1";

function loadItems(): PrivateLibraryItem[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PrivateLibraryItem[]) : [];
  } catch {
    return [];
  }
}

function saveItems(items: PrivateLibraryItem[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function validatePrivateCreation(
  kind: PrivateLibraryKind,
  payload: unknown,
):
  | { valid: true; id: string; name: string; category: string }
  | { valid: false; error: string } {
  if (!payload || typeof payload !== "object") {
    return { valid: false, error: "Creation payload must be a JSON object" };
  }

  if (kind === "text-effect") {
    const p = payload as Record<string, any>;
    if (!p.id || typeof p.id !== "string" || !/^[a-z0-9-_]+$/i.test(p.id)) {
      return { valid: false, error: "Effect id must be an alphanumeric slug (e.g. my-neon-glow)" };
    }
    if (!p.name || typeof p.name !== "string" || !p.name.trim()) {
      return { valid: false, error: "Effect name is required" };
    }
    if (!p.category || typeof p.category !== "string") {
      return { valid: false, error: "Effect category is required" };
    }
    const result = validateTextEffectDefinition(payload);
    if (!result.success) {
      return {
        valid: false,
        error: formatValidationErrors(result.error)[0] || "Text effect validation failed",
      };
    }
    return {
      valid: true,
      id: p.id,
      name: p.name.trim(),
      category: String(p.category).toLowerCase(),
    };
  }

  const p = payload as Record<string, any>;
  if (!p.document || typeof p.document !== "object" || !p.document.canvas?.width) {
    return { valid: false, error: "Template document.canvas.width/height are required" };
  }
  let diagnostics;
  try {
    diagnostics = validateTextTemplateArtifact(payload as TextTemplateArtifact);
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : "Text template validation failed",
    };
  }
  const errors = diagnostics.filter((d) => d.severity === "error");
  if (errors.length > 0) {
    return {
      valid: false,
      error: errors.map((e) => e.message).join("; "),
    };
  }
  const meta = p.metadata ?? {};
  const id = String(meta.id ?? "");
  if (!id || !/^[a-z0-9-_]+$/i.test(id)) {
    return { valid: false, error: "Template metadata.id must be an alphanumeric slug" };
  }
  return {
    valid: true,
    id,
    name: String(meta.label ?? meta.name ?? id),
    category: String(meta.category ?? "callout").toLowerCase(),
  };
}

export interface PrivateLibraryStore {
  items: PrivateLibraryItem[];
  syncing: boolean;
  lastSyncedAt: string | null;
  syncError: string | null;

  saveItem: (input: {
    kind: PrivateLibraryKind;
    payload: Record<string, unknown>;
    syncMode?: PrivateLibrarySyncMode;
  }) => { ok: true; item: PrivateLibraryItem } | { ok: false; error: string };

  setSyncMode: (
    kind: PrivateLibraryKind,
    id: string,
    syncMode: PrivateLibrarySyncMode,
  ) => Promise<void>;

  deleteItem: (kind: PrivateLibraryKind, id: string) => Promise<void>;

  syncNow: () => Promise<{ ok: boolean; syncedCount: number; error?: string }>;

  clearCloudBindingsOnAccountDelete: () => void;
}

export const usePrivateLibraryStore = create<PrivateLibraryStore>((set, get) => ({
  items: loadItems(),
  syncing: false,
  lastSyncedAt: null,
  syncError: null,

  saveItem: ({ kind, payload, syncMode = "device-only" }) => {
    const validation = validatePrivateCreation(kind, payload);
    if (!validation.valid) {
      return { ok: false, error: validation.error };
    }

    const now = new Date().toISOString();
    const item: PrivateLibraryItem = {
      id: validation.id,
      kind,
      name: validation.name,
      category: validation.category,
      payload: structuredClone(payload),
      syncMode,
      pendingSync: syncMode === "cloud-sync",
      updatedAt: now,
      deletedAt: null,
    };

    const nextItems = [
      item,
      ...get().items.filter((existing) => !(existing.kind === kind && existing.id === item.id)),
    ];
    saveItems(nextItems);
    set({ items: nextItems });

    if (syncMode === "cloud-sync" && useAccountStore.getState().token) {
      void get().syncNow();
    }

    return { ok: true, item };
  },

  setSyncMode: async (kind, id, nextMode) => {
    const current = get().items.find((i) => i.kind === kind && i.id === id && !i.deletedAt);
    if (!current || current.syncMode === nextMode) return;

    const now = new Date().toISOString();
    const updated: PrivateLibraryItem = {
      ...current,
      syncMode: nextMode,
      pendingSync: nextMode === "cloud-sync",
      updatedAt: now,
    };
    const nextItems = get().items.map((i) =>
      i.kind === kind && i.id === id ? updated : i,
    );
    saveItems(nextItems);
    set({ items: nextItems });

    const token = useAccountStore.getState().token;
    if (!token) return;

    if (nextMode === "device-only") {
      // Remove from cloud while preserving the local copy on this device
      try {
        await fetch(`${getApiBaseUrl()}/private-library/${kind}/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: {
            ...getApiHeaders(),
            Authorization: `Bearer ${token}`,
          },
        });
      } catch {
        // Non-fatal: device copy remains intact
      }
    } else {
      await get().syncNow();
    }
  },

  deleteItem: async (kind, id) => {
    const existing = get().items.find((i) => i.kind === kind && i.id === id);
    if (!existing) return;

    if (existing.syncMode === "device-only") {
      const nextItems = get().items.filter((i) => !(i.kind === kind && i.id === id));
      saveItems(nextItems);
      set({ items: nextItems });
      return;
    }

    const now = new Date().toISOString();
    const nextItems = get().items.map((i) =>
      i.kind === kind && i.id === id
        ? { ...i, deletedAt: now, updatedAt: now, pendingSync: true }
        : i,
    );
    saveItems(nextItems);
    set({ items: nextItems });

    if (useAccountStore.getState().token) {
      await get().syncNow();
    }
  },

  syncNow: async () => {
    const token = useAccountStore.getState().token;
    if (!token) {
      return { ok: false, syncedCount: 0, error: "Sign in to sync your private library" };
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { ok: false, syncedCount: 0, error: "Offline — changes stay queued on this device" };
    }

    set({ syncing: true, syncError: null });
    try {
      // Strictly filter to cloud-sync items — device-only items are NEVER uploaded.
      const queuedCloudItems = get().items.filter(
        (item) => item.syncMode === "cloud-sync" && item.pendingSync,
      );

      const res = await fetch(`${getApiBaseUrl()}/private-library/sync`, {
        method: "POST",
        headers: {
          ...getApiHeaders(),
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          items: queuedCloudItems.map((item) => ({
            id: item.id,
            kind: item.kind,
            payload: item.payload,
            updatedAt: item.updatedAt,
            deletedAt: item.deletedAt,
          })),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error || "Sync failed";
        set({ syncing: false, syncError: msg });
        return { ok: false, syncedCount: 0, error: msg };
      }

      const syncedKeys = new Set<string>(
        (Array.isArray(data?.synced) ? data.synced : []).map(
          (r: any) => `${r.kind}:${r.id}`,
        ),
      );
      const serverItems = Array.isArray(data?.serverItems) ? data.serverItems : [];

      const byKey = new Map<string, PrivateLibraryItem>();
      for (const local of get().items) {
        const key = `${local.kind}:${local.id}`;
        if (local.syncMode === "device-only") {
          byKey.set(key, local);
          continue;
        }
        if (syncedKeys.has(key)) {
          if (!local.deletedAt) {
            byKey.set(key, { ...local, pendingSync: false });
          }
        } else {
          byKey.set(key, local);
        }
      }

      for (const srv of serverItems) {
        const key = `${srv.kind}:${srv.id}`;
        const existing = byKey.get(key);
        if (existing?.syncMode === "device-only") continue;
        if (existing?.pendingSync) continue;
        if (srv.deletedAt) {
          byKey.delete(key);
          continue;
        }
        byKey.set(key, {
          id: String(srv.id),
          kind: srv.kind,
          name: String(srv.name),
          category: String(srv.category),
          payload: srv.payload ?? {},
          syncMode: "cloud-sync",
          pendingSync: false,
          updatedAt: String(srv.updatedAt),
          deletedAt: null,
        });
      }

      const merged = Array.from(byKey.values()).sort(
        (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
      );
      saveItems(merged);
      set({
        items: merged,
        syncing: false,
        lastSyncedAt: data?.serverTime || new Date().toISOString(),
        syncError: null,
      });

      return { ok: true, syncedCount: syncedKeys.size };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error during sync";
      set({ syncing: false, syncError: msg });
      return { ok: false, syncedCount: 0, error: msg };
    }
  },

  clearCloudBindingsOnAccountDelete: () => {
    const nextItems = get()
      .items.filter((i) => !i.deletedAt)
      .map((i) =>
        i.syncMode === "cloud-sync"
          ? { ...i, syncMode: "device-only" as const, pendingSync: false }
          : i,
      );
    saveItems(nextItems);
    set({ items: nextItems, lastSyncedAt: null, syncError: null });
  },
}));

/**
 * projectBackup.ts
 *
 * Release 10e (Project backup) & 10b (Crash / full-disk recovery resilience):
 * Keeps the last N versions of a project so an edit that goes wrong can be
 * undone after the app has closed, and handles full-disk QuotaExceededError
 * gracefully without corrupting prior backups.
 */

export interface ProjectBackupEntry {
  id: string;
  projectId: string;
  label: string;
  createdAt: string;
  snapshotJson: string;
}

export interface BackupStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const BACKUP_KEY_PREFIX = "clypra.projectBackups.v1:";

export const DEFAULT_MAX_BACKUPS = 5;

function getDefaultStorage(): BackupStorage | null {
  if (typeof localStorage !== "undefined") return localStorage;
  return null;
}

export function listProjectBackups(
  projectId: string,
  storage: BackupStorage | null = getDefaultStorage(),
): ProjectBackupEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(`${BACKUP_KEY_PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ProjectBackupEntry[]) : [];
  } catch {
    return [];
  }
}

/**
 * Save a new versioned backup snapshot, keeping at most `maxBackups` versions.
 * If storage throws (e.g. full disk / QuotaExceededError), returns `{ ok: false }`
 * without corrupting the previously saved backups.
 */
export function saveProjectBackup(
  projectId: string,
  snapshot: unknown,
  options: {
    label?: string;
    maxBackups?: number;
    storage?: BackupStorage | null;
  } = {},
): { ok: boolean; entry?: ProjectBackupEntry; error?: string } {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  if (!storage) {
    return { ok: false, error: "Storage unavailable" };
  }

  const maxBackups = Math.max(1, options.maxBackups ?? DEFAULT_MAX_BACKUPS);
  const existing = listProjectBackups(projectId, storage);
  const entry: ProjectBackupEntry = {
    id: `bak-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    projectId,
    label: options.label ?? "Autosave Backup",
    createdAt: new Date().toISOString(),
    snapshotJson: JSON.stringify(snapshot),
  };

  const next = [entry, ...existing].slice(0, maxBackups);

  try {
    storage.setItem(`${BACKUP_KEY_PREFIX}${projectId}`, JSON.stringify(next));
    return { ok: true, entry };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Disk full or storage quota exceeded",
    };
  }
}

/**
 * Restore a specific backup version by id (or the latest backup if omitted).
 */
export function restoreProjectBackup<T = unknown>(
  projectId: string,
  backupId?: string,
  storage: BackupStorage | null = getDefaultStorage(),
): T | null {
  const backups = listProjectBackups(projectId, storage);
  const target = backupId
    ? backups.find((b) => b.id === backupId)
    : backups[0];
  if (!target) return null;
  try {
    return JSON.parse(target.snapshotJson) as T;
  } catch {
    return null;
  }
}

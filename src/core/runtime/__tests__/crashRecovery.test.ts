import { describe, it, expect, vi, beforeEach } from "vitest";
import { saveSnapshot, getSnapshot, clearSnapshot, hasSnapshot, type RecoverySnapshot } from "../CrashRecoveryService";
import type { Project } from "@/types";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack, type KineticCaptionGroup } from "@/types/captions";

// Mock IndexedDB
const mockDBStorage = new Map<any, any>();

class MockIDBRequest {
  result: any;
  error: any = null;
  onsuccess: ((event?: any) => void) | null = null;
  onerror: ((event?: any) => void) | null = null;
}

class MockIDBOpenDBRequest extends MockIDBRequest {
  onupgradeneeded: ((event: any) => void) | null = null;
}

const mockStore = {
  put: vi.fn((value, key) => {
    const req = new MockIDBRequest();
    setTimeout(() => {
      mockDBStorage.set(key, value);
      req.result = key;
      req.onsuccess?.();
    }, 0);
    return req as any;
  }),
  get: vi.fn((key) => {
    const req = new MockIDBRequest();
    setTimeout(() => {
      req.result = mockDBStorage.get(key);
      req.onsuccess?.();
    }, 0);
    return req as any;
  }),
  delete: vi.fn((key) => {
    const req = new MockIDBRequest();
    setTimeout(() => {
      mockDBStorage.delete(key);
      req.result = undefined;
      req.onsuccess?.();
    }, 0);
    return req as any;
  }),
};

const mockTransaction = {
  objectStore: () => mockStore,
  oncomplete: null as any,
  onerror: null as any,
};

const mockDB = {
  objectStoreNames: {
    contains: () => true,
  },
  transaction: () => {
    setTimeout(() => {
      mockTransaction.oncomplete?.();
    }, 0);
    return mockTransaction;
  },
  close: vi.fn(),
};

globalThis.indexedDB = {
  open: vi.fn(() => {
    const req = new MockIDBOpenDBRequest();
    setTimeout(() => {
      req.result = mockDB;
      req.onsuccess?.({ target: req } as any);
    }, 0);
    return req as any;
  }),
} as any;

describe("Crash Recovery Service", () => {
  beforeEach(() => {
    mockDBStorage.clear();
    vi.clearAllMocks();
  });

  const mockSnapshot: RecoverySnapshot = {
    savedAt: new Date().toISOString(),
    project: { id: "project-1", name: "Recoverable Project" } as Project,
    mediaAssets: [],
    tracks: [],
    clips: [],
    captionTracks: [{
      id: "captions-1",
      captionModelVersion: 1,
      name: "Captions",
      visible: true,
      locked: false,
      defaultStyle: DEFAULT_CAPTION_STYLE,
      cues: [{
        id: "cue-1",
        groupId: "kinetic-1",
        startTicks: 0,
        endTicks: 900_000,
        text: "Saved kinetic caption",
        styleVersion: 1,
        source: "migrated-from-clip",
      }],
      kineticGroups: [{
        id: "kinetic-1",
        cueIds: ["cue-1"],
        packId: "kinetic-captions-v1",
        presetId: "spring-pop",
        rendererVersion: "1.7.0",
        solverVersion: "1.2.0",
        resolvedChoreography: { beats: [] } as unknown as KineticCaptionGroup["resolvedChoreography"],
        kineticOverrides: {},
      }],
    } as CaptionTrack],
    transitions: [],
  };

  it("should write snapshot to IndexedDB and read it back successfully", async () => {
    // Initially should be no snapshot
    expect(await hasSnapshot()).toBe(false);
    expect(await getSnapshot()).toBeNull();

    // Save snapshot
    await saveSnapshot(mockSnapshot);
    expect(mockStore.put).toHaveBeenCalledWith(mockSnapshot, "activeProject");

    // Retrieve snapshot
    expect(await hasSnapshot()).toBe(true);
    const retrieved = await getSnapshot();
    expect(retrieved).toEqual(mockSnapshot);
    expect(retrieved?.captionTracks?.[0]?.kineticGroups?.[0]?.presetId).toBe("spring-pop");
  });

  it("should clear the stored snapshot from database on clean project close", async () => {
    await saveSnapshot(mockSnapshot);
    expect(await hasSnapshot()).toBe(true);

    await clearSnapshot();
    expect(mockStore.delete).toHaveBeenCalledWith("activeProject");
    expect(await hasSnapshot()).toBe(false);
  });
});

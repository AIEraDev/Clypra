import { describe, it, expect } from "vitest";
import {
  shouldGenerateProxy,
  resolvePlaybackMediaPath,
  resolveExportMediaPath,
} from "../proxyMedia";
import {
  findMissingMediaAssets,
  relinkMissingMedia,
} from "../missingMediaRelink";
import {
  saveProjectBackup,
  listProjectBackups,
  restoreProjectBackup,
  type BackupStorage,
} from "../projectBackup";

function createMemoryStorage(failOnWrite = false): BackupStorage & { fail: boolean } {
  const map = new Map<string, string>();
  const store = {
    fail: failOnWrite,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (store.fail) throw new Error("QuotaExceededError: disk full");
      map.set(k, v);
    },
  };
  return store;
}

describe("Release 10: Big projects and reliability (10a, 10b, 10c, 10e)", () => {
  it("10a: uses proxies for 4K/long playback and ALWAYS uses originals for export", () => {
    const clip4k = {
      id: "a1",
      type: "video" as const,
      path: "/media/interview_4k.mov",
      proxyPath: "/cache/proxies/a1_720p.mp4",
      proxyStatus: "ready" as const,
      width: 3840,
      height: 2160,
      duration: 60,
    };
    const short1080 = {
      id: "a2",
      type: "video" as const,
      path: "/media/broll_1080.mp4",
      width: 1920,
      height: 1080,
      duration: 12,
    };

    expect(shouldGenerateProxy(clip4k)).toBe(true);
    expect(shouldGenerateProxy(short1080)).toBe(false);
    expect(resolvePlaybackMediaPath(clip4k, true)).toBe("/cache/proxies/a1_720p.mp4");
    expect(resolveExportMediaPath(clip4k)).toBe("/media/interview_4k.mov");
  });

  it("10c: relinks a moved file once and fixes every clip + sibling files in the same folder", () => {
    const assets = [
      { id: "m1", name: "camA.mp4", path: "/old/camA.mp4" },
      { id: "m2", name: "camB.mp4", path: "/old/camB.mp4" },
    ];
    const clips = [
      { id: "c1", mediaId: "m1" },
      { id: "c2", mediaId: "m1" },
      { id: "c3", mediaId: "m2" },
    ];

    const missing = findMissingMediaAssets(assets, clips, new Set());
    expect(missing).toHaveLength(2);
    expect(missing[0].affectedClipIds).toEqual(["c1", "c2"]);

    const relinked = relinkMissingMedia(
      assets,
      clips,
      "m1",
      "/new/shoot/camA.mp4",
      new Set(["/new/shoot/camA.mp4", "/new/shoot/camB.mp4"]),
    );
    expect(relinked.relinkedAssetIds).toEqual(["m1", "m2"]);
    expect(relinked.fixedClipIds).toEqual(["c1", "c2", "c3"]);
    expect(relinked.assets[1].path).toBe("/new/shoot/camB.mp4");
  });

  it("10b & 10e: maintains rolling backups and recovers cleanly after a full-disk write failure", () => {
    const storage = createMemoryStorage(false);
    for (let i = 1; i <= 7; i++) {
      const res = saveProjectBackup("proj-1", { actionCount: i }, { maxBackups: 5, storage });
      expect(res.ok).toBe(true);
    }

    const backups = listProjectBackups("proj-1", storage);
    expect(backups).toHaveLength(5);
    expect(restoreProjectBackup<{ actionCount: number }>("proj-1", undefined, storage)).toEqual({
      actionCount: 7,
    });

    // Simulate full disk during action #8 — must fail safely without corrupting action #7
    storage.fail = true;
    const fullDiskRes = saveProjectBackup("proj-1", { actionCount: 8 }, { storage });
    expect(fullDiskRes.ok).toBe(false);
    expect(restoreProjectBackup<{ actionCount: number }>("proj-1", undefined, storage)).toEqual({
      actionCount: 7,
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAsset } from "../../../types";

const mockInvoke = vi.fn();
const mockSetPaused = vi.fn().mockResolvedValue(undefined);

vi.mock("../../../lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
  getOrCreateEditProxy: (...args: unknown[]) => mockInvoke(...args),
  setEditProxyPaused: (...args: unknown[]) => mockSetPaused(...args),
}));

vi.mock("../../../lib/platform/pathConversion", () => ({
  toNativePath: (p: string) => p.replace(/^file:\/\//, ""),
}));

import {
  clearProxyRegistry,
  ensureEditProxiesForAssets,
  getProxyStatusSummary,
  invalidateReadyProxy,
  isProxyEditingActive,
  isProxyPlaybackYielded,
  registerReadyProxyForTest,
  resolvePreviewVideoPath,
  setProxyEditingActive,
  setProxyPlaybackYield,
  shouldAutoGenerateProxy,
  subscribeProxyRegistry,
} from "../proxyRegistry";

function makeAsset(overrides: Partial<MediaAsset>): MediaAsset {
  return {
    id: "asset-1",
    name: "clip.mp4",
    path: "/media/clip.mp4",
    type: "video",
    duration: 30,
    size: 1024,
    ...overrides,
  };
}

describe("proxyRegistry", () => {
  beforeEach(() => {
    clearProxyRegistry();
    setProxyEditingActive(false);
    mockInvoke.mockReset();
    mockSetPaused.mockClear();
  });

  afterEach(() => {
    clearProxyRegistry();
    setProxyEditingActive(false);
  });

  it("returns original path when proxy mode is disabled even if proxy is ready", () => {
    registerReadyProxyForTest("/media/4k.mp4", "/cache/proxies/intra_abc.mp4");
    setProxyEditingActive(false);
    expect(isProxyEditingActive()).toBe(false);
    expect(resolvePreviewVideoPath("/media/4k.mp4")).toBe("/media/4k.mp4");
  });

  it("resolves ready proxy path when proxy mode is enabled", () => {
    registerReadyProxyForTest("/media/4k.mp4", "/cache/proxies/intra_abc.mp4");
    setProxyEditingActive(true);
    expect(resolvePreviewVideoPath("/media/4k.mp4")).toBe(
      "/cache/proxies/intra_abc.mp4",
    );
    expect(resolvePreviewVideoPath("/media/unproxied.mp4")).toBe(
      "/media/unproxied.mp4",
    );
  });

  it("skips non-video and unhydrated empty paths (Invariant 4) and notifies on completion", async () => {
    mockInvoke.mockResolvedValueOnce("/cache/proxies/intra_123.mp4");
    const listener = vi.fn();
    const unsub = subscribeProxyRegistry(listener);

    const assets: MediaAsset[] = [
      makeAsset({ id: "v1", path: "/media/4k.mp4", type: "video" }),
      makeAsset({ id: "v-empty", path: "", type: "video" }),
      makeAsset({ id: "a1", path: "/media/vo.wav", type: "audio" }),
      makeAsset({ id: "i1", path: "/media/img.png", type: "image" }),
    ];

    setProxyEditingActive(true);
    ensureEditProxiesForAssets(assets, "540p", "auto");

    await vi.waitFor(() => {
      expect(resolvePreviewVideoPath("/media/4k.mp4", true, "540p")).toBe(
        "/cache/proxies/intra_123.mp4",
      );
    });

    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith("/media/4k.mp4", 540);
    expect(getProxyStatusSummary(assets, "540p", "auto")).toEqual({
      total: 1,
      ready: 1,
      generating: 0,
      failed: 0,
    });
    // 720p variant is isolated from 540p
    expect(resolvePreviewVideoPath("/media/4k.mp4", true, "720p")).toBe(
      "/media/4k.mp4",
    );
    expect(listener).toHaveBeenCalled();
    unsub();
  });

  it("clears in-memory proxy mappings on clearProxyRegistry", () => {
    registerReadyProxyForTest("/media/4k.mp4", "/cache/proxies/intra_abc.mp4");
    setProxyEditingActive(true);
    clearProxyRegistry();
    expect(resolvePreviewVideoPath("/media/4k.mp4")).toBe("/media/4k.mp4");
  });

  it("does not deadlock when switching projects while a previous proxy job is still in flight", async () => {
    let resolveProjectA!: (v: string) => void;
    const projectAPromise = new Promise<string>((r) => {
      resolveProjectA = r;
    });
    mockInvoke
      .mockReturnValueOnce(projectAPromise)
      .mockResolvedValueOnce("/cache/proxies/intra_projectB.mp4");

    setProxyEditingActive(true);
    ensureEditProxiesForAssets(
      [makeAsset({ id: "a", path: "/media/projectA-4k.mp4", width: 3840, height: 2160 })],
      "720p",
      "auto",
    );

    // User closes Project A before its proxy finishes, then opens Project B
    clearProxyRegistry();
    ensureEditProxiesForAssets(
      [makeAsset({ id: "b", path: "/media/projectB-4k.mp4", width: 3840, height: 2160 })],
      "720p",
      "auto",
    );

    await vi.waitFor(() => {
      expect(resolvePreviewVideoPath("/media/projectB-4k.mp4", true, "720p")).toBe(
        "/cache/proxies/intra_projectB.mp4",
      );
    });

    // Late completion of Project A must not pollute Project B's registry
    resolveProjectA("/cache/proxies/intra_projectA.mp4");
    await Promise.resolve();
    expect(resolvePreviewVideoPath("/media/projectA-4k.mp4", true, "720p")).toBe(
      "/media/projectA-4k.mp4",
    );
  });

  it("auto-generates proxies for 4K+ and long (>=60s) videos while skipping short <=1080p clips", () => {
    expect(
      shouldAutoGenerateProxy(
        makeAsset({ width: 3840, height: 2160, duration: 10 }),
      ),
    ).toBe(true);
    expect(
      shouldAutoGenerateProxy(
        makeAsset({ width: 1920, height: 1080, duration: 120 }),
      ),
    ).toBe(true);
    expect(
      shouldAutoGenerateProxy(
        makeAsset({ width: 1920, height: 1080, duration: 15 }),
      ),
    ).toBe(false);
    expect(
      shouldAutoGenerateProxy(
        makeAsset({ type: "audio", width: 0, height: 0, duration: 300 }),
      ),
    ).toBe(false);
  });

  it("defers queued proxy generation while live playback is active and resumes once idle", async () => {
    mockInvoke.mockResolvedValueOnce("/cache/proxies/intra_yield.mp4");
    setProxyEditingActive(true);

    // Live playback starts before proxy encode is dispatched
    setProxyPlaybackYield(true, 10);
    expect(isProxyPlaybackYielded()).toBe(true);
    expect(mockSetPaused).toHaveBeenCalledWith(true);

    ensureEditProxiesForAssets(
      [makeAsset({ id: "v-yield", path: "/media/4k-yield.mp4", width: 3840, height: 2160 })],
      "540p",
      "auto",
    );

    // Must not start FFmpeg while playback is active
    await Promise.resolve();
    expect(mockInvoke).not.toHaveBeenCalled();

    // Pause playback -> resumes after short idle grace
    setProxyPlaybackYield(false, 10);
    await vi.waitFor(() => {
      expect(resolvePreviewVideoPath("/media/4k-yield.mp4", true, "540p")).toBe(
        "/cache/proxies/intra_yield.mp4",
      );
    });
    expect(isProxyPlaybackYielded()).toBe(false);
    expect(mockSetPaused).toHaveBeenCalledWith(false);
  });

  it("invalidates a corrupt/missing proxy, falls back to source, and counts it as failed", () => {
    const asset = makeAsset({
      id: "v-corrupt",
      path: "/media/4k-corrupt.mp4",
      width: 3840,
      height: 2160,
    });
    registerReadyProxyForTest(asset.path, "/cache/proxies/intra_bad.mp4", "540p");
    expect(resolvePreviewVideoPath(asset.path, true, "540p")).toBe(
      "/cache/proxies/intra_bad.mp4",
    );
    expect(getProxyStatusSummary([asset], "540p", "auto")).toEqual({
      total: 1,
      ready: 1,
      generating: 0,
      failed: 0,
    });

    invalidateReadyProxy(asset.path, "540p");
    expect(resolvePreviewVideoPath(asset.path, true, "540p")).toBe(asset.path);
    expect(getProxyStatusSummary([asset], "540p", "auto")).toEqual({
      total: 1,
      ready: 0,
      generating: 0,
      failed: 1,
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VideoEffectsApi } from "../videoEffectsApi";

describe("VideoEffectsApi preview Object URL lifecycle", () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    VideoEffectsApi.clearLocalCache();
  });

  afterEach(() => {
    VideoEffectsApi.clearLocalCache();
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it("caches Object URLs per effect and revokes exact tracked URLs on clearLocalCache", async () => {
    let urlCounter = 0;
    const createSpy = vi.fn(() => `blob:effect-preview-${++urlCounter}`);
    const revokeSpy = vi.fn();
    URL.createObjectURL = createSpy as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeSpy as unknown as typeof URL.revokeObjectURL;

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => new Blob(["preview-bytes"], { type: "video/mp4" }),
    }) as unknown as typeof fetch;

    const first = await VideoEffectsApi.getEffectPreviewObjectURL("glow", "retro");
    const second = await VideoEffectsApi.getEffectPreviewObjectURL("glow", "retro");

    expect(first).toBe("blob:effect-preview-1");
    expect(second).toBe(first);
    expect(createSpy).toHaveBeenCalledTimes(1);

    VideoEffectsApi.clearLocalCache();
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith("blob:effect-preview-1");
    // Must never create a throwaway URL during cleanup
    expect(createSpy).toHaveBeenCalledTimes(1);
  });
});

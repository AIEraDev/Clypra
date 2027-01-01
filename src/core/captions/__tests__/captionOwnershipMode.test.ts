import { afterEach, describe, expect, it, vi } from "vitest";
import { isCaptionOwnershipEnabled } from "../captionOwnershipMode";

describe("caption ownership release switch", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("defaults on in development builds", () => {
    vi.stubEnv("VITE_CLYPRA_CAPTION_OWNERSHIP", "");
    vi.stubEnv("DEV", true);
    vi.stubEnv("MODE", "development");
    expect(isCaptionOwnershipEnabled()).toBe(true);
  });

  it("defaults off in stable release builds and on in performance builds", () => {
    vi.stubEnv("VITE_CLYPRA_CAPTION_OWNERSHIP", "");
    vi.stubEnv("DEV", false);
    vi.stubEnv("MODE", "production");
    expect(isCaptionOwnershipEnabled()).toBe(false);
    vi.stubEnv("MODE", "perf");
    expect(isCaptionOwnershipEnabled()).toBe(true);
  });

  it("honors an explicit one-line override in either build mode", () => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_CLYPRA_CAPTION_OWNERSHIP", "0");
    expect(isCaptionOwnershipEnabled()).toBe(false);
    vi.stubEnv("VITE_CLYPRA_CAPTION_OWNERSHIP", "1");
    expect(isCaptionOwnershipEnabled()).toBe(true);
  });
});

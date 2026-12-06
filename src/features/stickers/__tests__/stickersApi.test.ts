import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StickersApi } from "../api/stickersApi";
import { resolveSticker } from "../providers/stickerProviders";
import { migrateLegacyStickerRef } from "../types";

describe("StickersApi starter fallback & deduplication", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("returns only catalog stickers when catalog loads (no duplicate starter names)", async () => {
    const catalogStickers = [
      {
        id: "reaction-golden-star",
        name: "Golden Star",
        category: "reaction",
        tags: ["star"],
        kind: "lottie",
        animated: true,
        thumbnailUrl: "/thumb1.svg",
        lottieUrl: "/star.json",
      },
      {
        id: "reaction-pulsing-heart",
        name: "Pulsing Heart",
        category: "reaction",
        tags: ["heart"],
        kind: "lottie",
        animated: true,
        thumbnailUrl: "/thumb2.svg",
        lottieUrl: "/heart.json",
      },
    ];

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ schemaVersion: 1, stickers: catalogStickers }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const result = await StickersApi.getStickersIndex();
    expect(result).toHaveLength(2);
    expect(result.map((s) => s.id)).toEqual([
      "reaction-golden-star",
      "reaction-pulsing-heart",
    ]);
    const names = result.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("falls back to bundled starters only when catalog is unreachable", async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error("Network error: ECONNREFUSED")) as unknown as typeof fetch;

    const result = await StickersApi.getStickersIndex();
    expect(result.length).toBe(10);
    expect(result.every((s) => s.id.startsWith("starter-"))).toBe(true);
  });

  it("resolves saved projects with starter-* refs via bundledProvider even when catalog is online", async () => {
    const ref = migrateLegacyStickerRef("starter-pulsing-heart", "lottie")!;
    expect(ref.providerId).toBe("bundled");
    const res = await resolveSticker(ref);
    expect(res.kind).toBe("local");
    if (res.kind === "local" && res.artifact.kind === "lottie") {
      expect(res.artifact.localAnimationPath).toBe("bundled://starter-pulsing-heart.json");
    } else {
      throw new Error("Expected local lottie artifact");
    }
  });
});

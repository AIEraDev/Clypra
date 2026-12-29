import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { BodyMaskCache } from "../segmentation/maskCache";
import {
  applyReleaseGateToSegmentationConfig,
  getBodySegmentationConfig,
  resetBodySegmentationConfigForTests,
} from "../segmentation/segmentationConfig";
import {
  getLastBodySegmentationStatus,
  isLiveSegmentationWorkerEnabled,
  makeBodyMaskCacheKey,
  resetBodySegmentationClientStateForTests,
  segmentBodyMask,
} from "../segmentation/bodySegmentationWorkerClient";
import { toast } from "@/lib/toast";

function createMockImageData(width = 1, height = 1): ImageData {
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
    colorSpace: "srgb",
  } as ImageData;
}

describe("Body Effects — ML Segmentation & Mask Cache Safety", () => {
  // ─── 1. BODY MASK CACHE LRU EVICTION ─────────────────────────────────────
  describe("BodyMaskCache", () => {
    let cache: BodyMaskCache;

    beforeEach(() => {
      // Max 3 entries for testing LRU behavior
      cache = new BodyMaskCache(3);
    });

    it("should return null for non-existent cache keys", () => {
      expect(cache.get("missing-key")).toBeNull();
    });

    it("should cache and retrieve ImageData instances", () => {
      const mockImageData = createMockImageData(1, 1);
      cache.set("key-1", mockImageData);
      expect(cache.get("key-1")).toBe(mockImageData);
    });

    it("should evict oldest unused entry when cache capacity is exceeded (LRU)", () => {
      const img1 = createMockImageData(1, 1);
      const img2 = createMockImageData(1, 1);
      const img3 = createMockImageData(1, 1);
      const img4 = createMockImageData(1, 1);

      cache.set("key-1", img1);
      cache.set("key-2", img2);
      cache.set("key-3", img3);

      // Access key-1 so key-2 becomes the oldest item
      cache.get("key-1");

      // Insert key-4 -> should evict key-2
      cache.set("key-4", img4);

      expect(cache.get("key-1")).toBe(img1);
      expect(cache.get("key-2")).toBeNull(); // Evicted!
      expect(cache.get("key-3")).toBe(img3);
      expect(cache.get("key-4")).toBe(img4);
    });

    it("should clear all cached entries when clear() is invoked", () => {
      cache.set("k1", createMockImageData(1, 1));
      cache.clear();
      expect(cache.get("k1")).toBeNull();
    });

    it("should track cache hits and misses without changing LRU behavior", () => {
      cache.set("key-1", createMockImageData(1, 1));
      expect(cache.get("key-1")).not.toBeNull();
      expect(cache.get("missing")).toBeNull();
      expect(cache.getMetrics()).toMatchObject({ hits: 1, misses: 1, entryCount: 1 });
    });
  });

  // ─── 2. SEGMENTATION CONFIG, RELEASE GATE & OFFLINE BEHAVIOR ─────────────
  describe("getBodySegmentationConfig & release gate", () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      resetBodySegmentationConfigForTests();
      resetBodySegmentationClientStateForTests();
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      vi.restoreAllMocks();
    });

    it("falls back safely with offline reason when remote config fetch fails in dev", async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Network Error"));

      const config = await getBodySegmentationConfig();
      expect(config.runtime).toBe("heuristic");
      expect(config.gateReason).toBe("offline-unavailable");
    });

    it("blocks remote model/runtime/WASM URLs in release builds", async () => {
      const blocked = applyReleaseGateToSegmentationConfig(
        {
          runtime: "mediapipe",
          modelUrl: "https://storage.googleapis.com/mediapipe-models/selfie_segmenter.tflite",
          runtimeScriptUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.mjs",
          wasmBaseUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm",
        },
        true,
      );
      expect(blocked.releaseGateBlocked).toBe(true);
      expect(blocked.gateReason).toBe("remote-url-blocked");
      expect(blocked.modelUrl).toBeUndefined();
      expect(blocked.runtimeScriptUrl).toBeUndefined();
      expect(blocked.wasmBaseUrl).toBeUndefined();
      expect(blocked.releaseGateViolations).toEqual([
        "remote-model-url",
        "remote-runtime-url",
        "remote-wasm-url",
      ]);

      const releaseConfig = await getBodySegmentationConfig({ isRelease: true });
      expect(releaseConfig.releaseGateBlocked).toBe(true);
      expect(releaseConfig.modelUrl).toBeUndefined();
      expect(isLiveSegmentationWorkerEnabled(false)).toBe(false);
      expect(isLiveSegmentationWorkerEnabled(true)).toBe(true);
    });

    it("surfaces a visible warning (not silent) when offline config fails in live worker", async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Offline"));
      const warnSpy = vi.spyOn(toast, "warning").mockReturnValue("toast-1");
      const mockCtx = {
        drawImage: vi.fn(),
        getImageData: vi.fn(() => createMockImageData(4, 4)),
      };
      const fakeCanvas = {
        width: 4,
        height: 4,
        getContext: vi.fn(() => mockCtx),
      };
      const origCreateElement = document.createElement.bind(document);
      vi.spyOn(document, "createElement").mockImplementation((tag: string) =>
        tag === "canvas" ? (fakeCanvas as unknown as HTMLCanvasElement) : origCreateElement(tag),
      );
      const origOffscreen = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
      (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;
      try {
        const res = await segmentBodyMask(fakeCanvas as unknown as HTMLCanvasElement, {
          clipId: "clip-offline-1",
          effectId: "fx-offline-1",
          renderer: "body_glow",
          width: 4,
          height: 4,
          time: 0.2,
        });
        expect(res).toBeNull();
        expect(warnSpy).toHaveBeenCalledWith("bodyEffects.liveWorkerOffline");
        expect(getLastBodySegmentationStatus().reason).toBe("offline-unavailable");
      } finally {
        (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = origOffscreen;
      }
    });
  });

  // ─── 3. CACHE KEY GENERATION & FRAME PRECISION ───────────────────────────
  describe("makeBodyMaskCacheKey", () => {
    it("should round frame time to 1/24s precision to avoid duplicate masks on micro-time differences", () => {
      const key1 = makeBodyMaskCacheKey({
        clipId: "clip-1",
        effectId: "neon-body",
        renderer: "body-glow",
        width: 1920,
        height: 1080,
        time: 1.001,
      });

      const key2 = makeBodyMaskCacheKey({
        clipId: "clip-1",
        effectId: "neon-body",
        renderer: "body-glow",
        width: 1920,
        height: 1080,
        time: 1.003,
      });

      // Both times within same 24fps frame duration -> generate identical cache keys
      expect(key1).toBe(key2);
    });
  });
});

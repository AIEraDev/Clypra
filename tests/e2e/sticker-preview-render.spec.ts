import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { test, expect } from "@playwright/test";
import { installTauriMock } from "./mocks/tauriMock";

test("StickerRasterizerWorkerClient renders non-empty pixels for starter Lottie stickers in Web Worker", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await installTauriMock(page);
  await page.goto("/");
  await page.waitForLoadState("domcontentloaded");

  const results = await page.evaluate(async () => {
    const { StickerRasterizerWorkerClient } = await import(
      "/src/core/render/stickerRasterizerWorkerClient.ts"
    );
    const client = new StickerRasterizerWorkerClient();
    const { STARTER_STICKERS } = await import("/src/features/stickers/starterStickers.ts");
    const stickerIds = STARTER_STICKERS.map((s: any) => s.id);
    const output: Array<{ id: string; ok: boolean; nonZeroAlpha: number; nonZeroRgb: number; reason?: string }> = [];

    try {
      for (const stickerId of stickerIds) {
        const layer = {
          layerType: "media" as const,
          layerId: `test-${stickerId}`,
          clipId: `test-${stickerId}`,
          clipKind: "sticker" as const,
          mediaType: "image" as const,
          sourcePath: `bundled://${stickerId}.json`,
          stickerFormat: "lottie" as const,
          stickerSourceId: stickerId,
          stickerAnimationPath: `bundled://${stickerId}.json`,
          stickerFrame: 9,
          stickerLoop: true,
          x: 760,
          y: 340,
          width: 400,
          height: 400,
          rotation: 0,
          opacity: 1,
          zIndex: 10,
          blendMode: "normal" as const,
          sourceTime: 0.3,
          time: 0.3,
          duration: 5,
          inTime: 0,
          outTime: 5,
        };
        try {
          const res = await client.render(layer as any, "interactive-preview");
          if (!res) {
            output.push({ id: stickerId, ok: false, nonZeroAlpha: 0, nonZeroRgb: 0, reason: "null" });
            continue;
          }
          let nonZeroAlpha = 0;
          let nonZeroRgb = 0;
          for (let i = 0; i < res.rgba.length; i += 4) {
            if (res.rgba[i + 3] > 0) nonZeroAlpha++;
            if (res.rgba[i] > 0 || res.rgba[i + 1] > 0 || res.rgba[i + 2] > 0) nonZeroRgb++;
          }
          output.push({ id: stickerId, ok: true, nonZeroAlpha, nonZeroRgb });
        } catch (err) {
          output.push({
            id: stickerId,
            ok: false,
            nonZeroAlpha: 0,
            nonZeroRgb: 0,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return output;
    } finally {
      client.dispose();
    }
  });

  for (const r of results) {
    expect(r.ok, `${r.id} failed: ${r.reason ?? ""}`).toBe(true);
    expect(r.nonZeroAlpha, `${r.id} had 0 visible pixels`).toBeGreaterThan(100);
    expect(r.nonZeroRgb, `${r.id} had 0 RGB pixels`).toBeGreaterThan(100);
  }
});

test("Catalog Track A Lottie stickers resolve and rasterize non-empty pixels in Web Worker", async ({
  page,
}) => {
  const apiDir = resolve(process.cwd(), "../clypra-api");
  const manifestsDir = join(apiDir, "data/stickers");
  const assetsDir = join(apiDir, "data/stickers-assets");
  test.skip(!existsSync(manifestsDir) || !existsSync(assetsDir), "clypra-api catalog not present");

  const catalogItems = readdirSync(manifestsDir)
    .filter((f) => f.endsWith(".json") && f !== "index.json")
    .map((file) => {
      const manifest = JSON.parse(readFileSync(join(manifestsDir, file), "utf8"));
      const lottie = JSON.parse(
        readFileSync(join(assetsDir, manifest.files.primary.r2Key), "utf8"),
      );
      return { id: manifest.id as string, lottie };
    });

  await installTauriMock(page);
  await page.goto("/");
  await page.waitForLoadState("domcontentloaded");

  const results = await page.evaluate(async (items) => {
    const worker = new Worker(
      new URL("/src/workers/stickerRasterizer.worker.ts", window.location.origin),
      { type: "module" },
    );
    const run = (id: string, animationData: unknown) =>
      new Promise<{ id: string; ok: boolean; nonZeroAlpha: number; error?: string }>((res) => {
        const reqId = `catalog-${id}`;
        const timer = setTimeout(
          () => res({ id, ok: false, nonZeroAlpha: 0, error: "timeout" }),
          5000,
        );
        const onMsg = (ev: MessageEvent) => {
          if (ev.data?.id !== reqId) return;
          clearTimeout(timer);
          worker.removeEventListener("message", onMsg);
          if (ev.data.type !== "STICKER_FRAME_READY") {
            res({ id, ok: false, nonZeroAlpha: 0, error: ev.data.error });
            return;
          }
          const rgba = new Uint8ClampedArray(ev.data.buffer);
          let nonZeroAlpha = 0;
          for (let i = 3; i < rgba.length; i += 4) {
            if (rgba[i] > 0) nonZeroAlpha++;
          }
          res({ id, ok: true, nonZeroAlpha });
        };
        worker.addEventListener("message", onMsg);
        worker.postMessage({
          type: "RENDER_STICKER_FRAME",
          id: reqId,
          stickerSourceId: id,
          animationData,
          frame: 15,
          width: 200,
          height: 200,
        });
      });

    const out = [];
    for (const item of items) {
      out.push(await run(item.id, item.lottie));
    }
    worker.terminate();
    return out;
  }, catalogItems);

  expect(results.length).toBeGreaterThanOrEqual(15);
  for (const r of results) {
    expect(r.ok, `${r.id} failed: ${r.error ?? ""}`).toBe(true);
    expect(r.nonZeroAlpha, `${r.id} rendered 0 visible pixels`).toBeGreaterThan(50);
  }
});

/**
 * Normalizes Lottie animation JSON so `lottie-web`'s `CanvasRenderer` can render
 * hand-authored or simplified Lottie payloads reliably:
 * 1. Ensures every layer has finite `ip`, `op`, and `st` bounds (otherwise
 *    `BaseRenderer.checkLayers` evaluates `NaN <= num - st` -> `false` and skips
 *    building/rendering the layer).
 * 2. Ensures every non-hold animated keyframe (`a === 1`, `k: [...]`) has
 *    `o` / `i` easing handles and `e` end values when followed by another keyframe
 *    (otherwise `lottie-web` throws `TypeError` reading `keyData.o.x` / `keyData.i.x`).
 */

function normalizeKeyframes(node: unknown): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      normalizeKeyframes(item);
    }
    return;
  }

  const record = node as Record<string, unknown>;
  if (record.a === 1 && Array.isArray(record.k)) {
    const keyframes = record.k;
    for (let idx = 0; idx < keyframes.length - 1; idx++) {
      const kf = keyframes[idx];
      const nextKf = keyframes[idx + 1];
      if (!kf || typeof kf !== "object" || !nextKf || typeof nextKf !== "object") {
        continue;
      }
      const kfObj = kf as Record<string, unknown>;
      const nextObj = nextKf as Record<string, unknown>;
      if (kfObj.h === 1) continue;

      if (kfObj.e === undefined && nextObj.s !== undefined) {
        kfObj.e = Array.isArray(nextObj.s) ? [...nextObj.s] : nextObj.s;
      }
      if (!kfObj.o || typeof kfObj.o !== "object") {
        kfObj.o = { x: 0.42, y: 0 };
      }
      if (!kfObj.i || typeof kfObj.i !== "object") {
        kfObj.i = { x: 0.58, y: 1 };
      }
    }
  }

  for (const value of Object.values(record)) {
    if (value && typeof value === "object") {
      normalizeKeyframes(value);
    }
  }
}

function normalizeLayers(
  layers: unknown,
  defaultIp: number,
  defaultOp: number,
): void {
  if (!Array.isArray(layers)) return;
  for (const item of layers) {
    if (!item || typeof item !== "object") continue;
    const layer = item as Record<string, unknown>;
    if (typeof layer.ip !== "number" || !Number.isFinite(layer.ip)) {
      layer.ip = defaultIp;
    }
    if (typeof layer.op !== "number" || !Number.isFinite(layer.op)) {
      layer.op = defaultOp;
    }
    if (typeof layer.st !== "number" || !Number.isFinite(layer.st)) {
      layer.st = defaultIp;
    }
    normalizeKeyframes(layer.ks);
    normalizeKeyframes(layer.shapes);
  }
}

export function normalizeLottieAnimationData<T = Record<string, unknown>>(
  animationData: unknown,
): T {
  const parsed = (
    typeof animationData === "string"
      ? JSON.parse(animationData)
      : JSON.parse(JSON.stringify(animationData))
  ) as Record<string, unknown>;

  if (parsed && typeof parsed === "object") {
    const compIp =
      typeof parsed.ip === "number" && Number.isFinite(parsed.ip)
        ? parsed.ip
        : 0;
    const compOp =
      typeof parsed.op === "number" && Number.isFinite(parsed.op)
        ? parsed.op
        : 60;
    normalizeLayers(parsed.layers, compIp, compOp);

    if (Array.isArray(parsed.assets)) {
      for (const asset of parsed.assets) {
        if (asset && typeof asset === "object" && "layers" in asset) {
          normalizeLayers(
            (asset as Record<string, unknown>).layers,
            compIp,
            compOp,
          );
        }
      }
    }
  }

  return parsed as T;
}

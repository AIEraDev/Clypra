import {
  renderTextEffectToCanvas,
  defaultConfig,
  mergeSceneIntoConfig,
} from "@clypra-studio/engine";

const loadedFonts = new Set();

async function ensureGoogleFont(family, weight) {
  if (!family) return;
  const clean = String(family).replace(/['"]/g, "").trim();
  if (!clean) return;
  const key = `${clean}:${weight || 700}`;
  if (loadedFonts.has(key)) return;
  loadedFonts.add(key);

  const systemFonts = new Set([
    "Arial", "Helvetica", "Times New Roman", "Georgia", "Verdana",
    "Courier New", "Impact", "system-ui", "sans-serif", "serif", "monospace"
  ]);
  if (systemFonts.has(clean)) return;

  try {
    const w = Number(weight) || 700;
    const weights = Array.from(new Set([400, 700, 800, 900, w])).sort((a, b) => a - b).join(";");
    const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(clean)}:wght@${weights}&display=swap`;
    if (!document.querySelector(`link[href="${href}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      document.head.appendChild(link);
    }
    const fontPromise = document.fonts
      ? Promise.all([
          document.fonts.load(`${w} 96px "${clean}"`).catch(() => null),
          document.fonts.ready.catch(() => null),
        ])
      : Promise.resolve();
    const timeout = new Promise((res) => setTimeout(res, 2500));
    await Promise.race([fontPromise, timeout]);
  } catch (_) {
    // Graceful fallback if offline
  }
}

function cropTransparentCanvas(srcCanvas, padPx = 14) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const ctx = srcCanvas.getContext("2d");
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOff + x * 4 + 3] > 6) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return srcCanvas;
  }
  minX = Math.max(0, minX - padPx);
  minY = Math.max(0, minY - padPx);
  maxX = Math.min(w - 1, maxX + padPx);
  maxY = Math.min(h - 1, maxY + padPx);
  const cw = Math.max(1, maxX - minX + 1);
  const ch = Math.max(1, maxY - minY + 1);
  const out = document.createElement("canvas");
  out.width = cw;
  out.height = ch;
  out.getContext("2d").drawImage(srcCanvas, minX, minY, cw, ch, 0, 0, cw, ch);
  return out;
}

function emitResult(reqId, dataUrl, width, height, err) {
  try {
    if (window.ClypraHost && typeof window.ClypraHost.onRendered === "function") {
      window.ClypraHost.onRendered(reqId, dataUrl || "", width || 0, height || 0, err || "");
      return;
    }
  } catch (_) {}
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.clypraHost) {
      window.webkit.messageHandlers.clypraHost.postMessage({
        id: reqId,
        dataUrl: dataUrl || "",
        width: width || 0,
        height: height || 0,
        error: err || "",
      });
    }
  } catch (_) {}
}

window.renderClypraEffect = async function (reqId, rawJsonStr, textOverride, canvasW, canvasH) {
  try {
    const raw = typeof rawJsonStr === "string" ? JSON.parse(rawJsonStr) : rawJsonStr;
    const w = Number(canvasW) > 0 ? Number(canvasW) : (Number(raw.canvasWidth) || 1280);
    const h = Number(canvasH) > 0 ? Number(canvasH) : (Number(raw.canvasHeight) || 720);

    const fontFamily =
      (raw.scene && raw.scene.text && raw.scene.text.fontFamily) ||
      raw.fontFamily ||
      (raw.font && raw.font.family) ||
      "Inter";
    const fontWeight =
      (raw.scene && raw.scene.text && raw.scene.text.fontWeight) ||
      raw.fontWeight ||
      (raw.font && raw.font.weight) ||
      700;

    await ensureGoogleFont(fontFamily, fontWeight);

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);

    const hasCanonicalScene = raw.scene && Array.isArray(raw.scene.effectLayers);
    let source;
    if (hasCanonicalScene) {
      const scene = JSON.parse(JSON.stringify(raw.scene));
      scene.canvas = scene.canvas || { width: w, height: h, background: "transparent" };
      scene.canvas.width = w;
      scene.canvas.height = h;
      scene.text = scene.text || {};
      if (textOverride && String(textOverride).trim().length > 0) {
        scene.text.content = String(textOverride);
      }
      source = scene;
    } else {
      const base = mergeSceneIntoConfig
        ? mergeSceneIntoConfig({ ...defaultConfig, ...raw })
        : { ...defaultConfig, ...raw };
      base.canvasWidth = w;
      base.canvasHeight = h;
      if (textOverride && String(textOverride).trim().length > 0) {
        base.text = String(textOverride);
      }
      source = base;
    }

    renderTextEffectToCanvas(ctx, {
      source,
      context: {
        environment: "studio",
        time: 0,
        width: w,
        height: h,
      },
    });

    const cropped = cropTransparentCanvas(canvas, 16);
    const dataUrl = cropped.toDataURL("image/png");
    emitResult(reqId, dataUrl, cropped.width, cropped.height, "");
  } catch (e) {
    emitResult(reqId, "", 0, 0, String((e && e.message) || e));
  }
};

// Notify native host as soon as the JS bundle is initialized
try {
  if (window.ClypraHost && typeof window.ClypraHost.onReady === "function") {
    window.ClypraHost.onReady();
  }
} catch (_) {}
try {
  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.clypraHost) {
    window.webkit.messageHandlers.clypraHost.postMessage({ ready: true });
  }
} catch (_) {}

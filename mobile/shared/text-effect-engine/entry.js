import {
  renderTextEffectToCanvas,
  defaultConfig,
  mergeSceneIntoConfig,
} from "@clypra-studio/engine";

const loadedFonts = new Set();

// Exact port of desktop src/core/fonts/bundledFontAssets.ts — 0ms local offline fonts
const BUNDLED_FAMILIES = new Set([
  "inter", "inter variable", "montserrat", "montserrat variable",
  "geist", "geist variable", "space grotesk", "space grotesk variable",
  "roboto", "roboto variable", "outfit", "outfit variable",
  "roboto condensed", "roboto condensed variable", "open sans", "open sans variable",
  "raleway", "raleway variable", "oswald", "oswald variable",
  "playfair display", "playfair display variable", "nunito", "nunito variable",
  "dancing script", "dancing script variable", "lato", "anton",
  "bebas neue", "poppins", "permanent marker", "bangers",
  "press start 2p", "pacifico",
]);

async function ensureGoogleFont(family, weight) {
  if (!family) return false;
  const clean = String(family).replace(/['"]/g, "").trim();
  if (!clean) return false;
  const key = `${clean}:${weight || 400}`;
  if (loadedFonts.has(key)) return true;

  const w = Number(weight) || 700;
  // Fast path: 0ms local bundled @font-face (declared in fonts.css)
  if (BUNDLED_FAMILIES.has(clean.toLowerCase())) {
    if (document.fonts) {
      await Promise.race([
        Promise.all([
          document.fonts.load(`${w} 96px "${clean}"`).catch(() => null),
          document.fonts.load(`400 96px "${clean}"`).catch(() => null),
        ]),
        new Promise((r) => setTimeout(r, 800)),
      ]);
    }
    loadedFonts.add(key);
    return true;
  }

  const systemFonts = new Set([
    "Arial", "Helvetica", "Times New Roman", "Georgia", "Verdana",
    "Courier New", "Impact", "system-ui", "sans-serif", "serif", "monospace"
  ]);
  if (systemFonts.has(clean)) {
    loadedFonts.add(key);
    return true;
  }

  const weights = Array.from(new Set([400, 500, 600, 700, 800, 900, w])).sort((a, b) => a - b).join(";");
  const urls = [
    `https://fonts.googleapis.com/css2?family=${encodeURIComponent(clean)}:wght@${weights}&display=swap`,
    `https://fonts.googleapis.com/css2?family=${encodeURIComponent(clean)}&display=swap`,
  ];

  // Deterministic FontFace loading: fetches CSS, parses every @font-face TTF/WOFF2 URL,
  // awaits face.load(), and registers it directly into document.fonts before canvas draw.
  // Eliminates the <link> microtask race that caused system-font fallback caching on WebView/WKWebView.
  for (const href of urls) {
    try {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
      const res = await fetch(href, controller ? { signal: controller.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (!res.ok) continue;
      const css = await res.text();
      const blocks = css.match(/@font-face\s*\{[^}]+\}/g) || [];
      if (blocks.length === 0) continue;

      let loadedAny = false;
      const tasks = blocks.map(async (block) => {
        const urlMatch = block.match(/url\(([^)]+)\)/);
        if (!urlMatch) return;
        const fontUrl = urlMatch[1].replace(/['"]/g, "").trim();
        const weightMatch = block.match(/font-weight:\s*(\d+)/);
        const styleMatch = block.match(/font-style:\s*(\w+)/);
        const faceWeight = weightMatch ? weightMatch[1] : "400";
        const faceStyle = styleMatch ? styleMatch[1] : "normal";
        // Register exact declared weight AND requested weight so `900 140px "Bangers"` hits immediately!
        const face = new FontFace(clean, `url(${fontUrl})`, { weight: faceWeight, style: faceStyle });
        await face.load();
        document.fonts.add(face);
        if (String(w) !== faceWeight) {
          const aliasFace = new FontFace(clean, `url(${fontUrl})`, { weight: String(w), style: faceStyle });
          await aliasFace.load();
          document.fonts.add(aliasFace);
        }
        loadedAny = true;
      });
      await Promise.race([
        Promise.allSettled(tasks),
        new Promise((r) => setTimeout(r, 5000)),
      ]);
      if (loadedAny) {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready.catch(() => null);
        }
        loadedFonts.add(key);
        return true;
      }
    } catch (_) {
      // Try next URL / fallback stylesheet
    }
  }

  // Secondary fallback: inject <link> and wait explicitly for onload + font load
  try {
    const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(clean)}&display=swap`;
    await new Promise((resolve) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      const t = setTimeout(resolve, 4000);
      link.onload = () => { clearTimeout(t); resolve(); };
      link.onerror = () => { clearTimeout(t); resolve(); };
      document.head.appendChild(link);
    });
    if (document.fonts) {
      await Promise.race([
        Promise.all([
          document.fonts.load(`400 96px "${clean}"`).catch(() => null),
          document.fonts.load(`${w} 96px "${clean}"`).catch(() => null),
          document.fonts.ready.catch(() => null),
        ]),
        new Promise((r) => setTimeout(r, 3000)),
      ]);
    }
  } catch (_) {}
  return false;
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

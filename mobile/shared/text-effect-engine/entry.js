import {
  renderTextEffectToCanvas,
  defaultConfig,
  mergeSceneIntoConfig,
  renderTextTemplateToCanvas,
  resolveTextTemplateArtifact,
  resolveTemplateControlValues,
} from "@clypra-studio/engine";
import {
  renderCaptionToCanvas,
  getCaptionPreset,
} from "@clypra-studio/engine/captions";

const loadedFonts = new Set();
const failedFonts = new Set();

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
  if (failedFonts.has(key)) return false;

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

  // Short-circuit remote Google Font fetches immediately when offline so renders/exports never stall.
  if (
    globalThis.__clypraOffline === true ||
    (typeof navigator !== "undefined" && navigator.onLine === false)
  ) {
    return false;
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
  failedFonts.add(key);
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

// =========================================================================
// Animated Text Templates — exact @clypra-studio/engine parity
// =========================================================================
const artifactCache = new Map();
const MAX_ARTIFACT_CACHE = 16;
let tplCanvas = null;
let tplCtx = null;

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `${s.length}:${h.toString(16)}`;
}

function getOrResolveArtifact(rawJsonStr) {
  const key = typeof rawJsonStr === "string" ? hashStr(rawJsonStr) : "";
  if (key && artifactCache.has(key)) {
    return artifactCache.get(key);
  }
  const raw = typeof rawJsonStr === "string" ? JSON.parse(rawJsonStr) : rawJsonStr;
  const artifact = resolveTextTemplateArtifact(raw);
  if (!artifact) {
    throw new Error("Template does not contain a renderable text-template artifact");
  }
  if (key) {
    if (artifactCache.size >= MAX_ARTIFACT_CACHE) {
      const oldest = artifactCache.keys().next().value;
      artifactCache.delete(oldest);
    }
    artifactCache.set(key, artifact);
  }
  return artifact;
}

function collectTemplateFonts(artifact) {
  const out = [];
  const visit = (nodes) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (node && node.type === "text" && node.style && node.style.fontFamily) {
        out.push({
          family: String(node.style.fontFamily).replace(/['"]/g, "").trim(),
          weight: Number(node.style.fontWeight) || 700,
        });
      }
      if (node && Array.isArray(node.children)) visit(node.children);
    }
  };
  visit(artifact && artifact.document && artifact.document.nodes);
  return out;
}

function measureFixedTemplateBounds(artifact, controlValues) {
  const docW = Math.max(1, Math.round(Number(artifact?.document?.canvas?.width) || 1920));
  const docH = Math.max(1, Math.round(Number(artifact?.document?.canvas?.height) || 1080));
  const nodes = artifact?.document?.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { minX: 0, minY: 0, width: docW, height: docH, docW, docH };
  }

  const textOverrides = new Map();
  if (controlValues && Array.isArray(artifact.controls)) {
    for (const ctrl of artifact.controls) {
      if (ctrl?.target?.nodeId && ctrl?.target?.propertyPath === "text") {
        const val = controlValues[ctrl.id];
        if (typeof val === "string" && val.trim().length > 0) {
          textOverrides.set(ctrl.target.nodeId, val);
        }
      }
    }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const node of nodes) {
    if (!node || node.visible === false) continue;
    const nx = typeof node.x === "number" && Number.isFinite(node.x) ? node.x : 0;
    const ny = typeof node.y === "number" && Number.isFinite(node.y) ? node.y : 0;
    const fs = typeof node.style?.fontSize === "number" && Number.isFinite(node.style.fontSize) ? node.style.fontSize : 48;
    const ls = typeof node.style?.letterSpacing === "number" && Number.isFinite(node.style.letterSpacing) ? node.style.letterSpacing : 0;
    const lh = typeof node.style?.lineHeight === "number" && Number.isFinite(node.style.lineHeight) ? node.style.lineHeight : 1.3;
    const pad = node.backgroundPanel || node.style || {};
    const pL = Number(pad.paddingLeft || 0);
    const pR = Number(pad.paddingRight ?? pL);
    const pT = Number(pad.paddingTop || 0);
    const pB = Number(pad.paddingBottom ?? pT);

    let nw = typeof node.width === "number" && Number.isFinite(node.width) && node.width > 0 ? node.width : 0;
    let nh = typeof node.height === "number" && Number.isFinite(node.height) && node.height > 0 ? node.height : 0;
    if (nw <= 0 || nh <= 0) {
      const txt = textOverrides.get(node.id) ?? String(node.text ?? "Template");
      const lines = txt.split(/\r?\n/);
      const maxLen = Math.max(1, ...lines.map((l) => l.length));
      if (nw <= 0) nw = maxLen * fs * 0.62 + Math.max(0, maxLen - 1) * ls;
      if (nh <= 0) nh = Math.max(1, lines.length) * fs * lh;
    }

    // Reserve full resting bounds for text/shape; include generous slide/scale headroom
    const bx = nx - pL;
    const by = ny - pT;
    const bw = nw + pL + pR;
    const bh = nh + pT + pB;
    minX = Math.min(minX, bx);
    minY = Math.min(minY, by);
    maxX = Math.max(maxX, bx + bw);
    maxY = Math.max(maxY, by + bh);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX <= minX || maxY <= minY) {
    return { minX: 0, minY: 0, width: docW, height: docH, docW, docH };
  }

  // Fixed motion-safe padding so slide-in/scale-in/glow/shadows never clip or jump between frames
  const rawW = maxX - minX;
  const rawH = maxY - minY;
  const padX = Math.max(56, Math.round(rawW * 0.14));
  const padY = Math.max(48, Math.round(rawH * 0.24));
  const fx = minX - padX;
  const fy = minY - padY;
  const fw = rawW + padX * 2;
  const fh = rawH + padY * 2;
  return { minX: fx, minY: fy, width: fw, height: fh, docW, docH };
}

window.renderClypraTemplateFrame = async function (
  reqId,
  rawTemplateJson,
  controlValuesJson,
  timeSec,
  clipDurationSec,
  targetMaxW,
  targetMaxH
) {
  try {
    const artifact = getOrResolveArtifact(rawTemplateJson);
    const fonts = collectTemplateFonts(artifact);
    if (fonts.length > 0) {
      await Promise.all(fonts.map((f) => ensureGoogleFont(f.family, f.weight)));
    }

    let overrides = {};
    if (controlValuesJson && String(controlValuesJson).trim().length > 0) {
      const parsed = typeof controlValuesJson === "string" ? JSON.parse(controlValuesJson) : controlValuesJson;
      if (parsed && typeof parsed === "object") overrides = parsed;
    }

    const layerTexts = {};
    const layerColors = {};
    const layerFontFamilies = {};
    if (Array.isArray(artifact.controls)) {
      for (const c of artifact.controls) {
        if (!c || !Object.prototype.hasOwnProperty.call(overrides, c.id)) continue;
        const val = overrides[c.id];
        const nodeId = c.target && c.target.nodeId;
        const path = c.target && c.target.propertyPath;
        if (!nodeId) continue;
        if (c.type === "text" && path === "text") layerTexts[nodeId] = String(val ?? "");
        else if (c.type === "color" && path === "style.textColor") layerColors[nodeId] = String(val ?? "");
        else if (c.type === "font" && path === "style.fontFamily") layerFontFamilies[nodeId] = String(val ?? "");
      }
    }

    const controlValues = resolveTemplateControlValues
      ? resolveTemplateControlValues(artifact, {
          templateControlValues: overrides,
          customization: { layerTexts, layerColors, layerFontFamilies },
        })
      : { ...overrides };

    const bounds = measureFixedTemplateBounds(artifact, controlValues);
    const maxW = Math.max(120, Math.min(1280, Number(targetMaxW) || 720));
    const maxH = Math.max(80, Math.min(720, Number(targetMaxH) || 405));
    const scale = Math.min(maxW / Math.max(1, bounds.width), maxH / Math.max(1, bounds.height));
    const outW = Math.max(16, Math.round(bounds.width * scale));
    const outH = Math.max(16, Math.round(bounds.height * scale));
    const uniformW = Math.max(16, Math.round(bounds.docW * scale));
    const uniformH = Math.max(16, Math.round(bounds.docH * scale));
    const offX = -bounds.minX * scale;
    const offY = -bounds.minY * scale;

    if (!tplCanvas) {
      tplCanvas = document.createElement("canvas");
      tplCtx = tplCanvas.getContext("2d", { alpha: true });
    }
    if (tplCanvas.width !== outW || tplCanvas.height !== outH) {
      tplCanvas.width = outW;
      tplCanvas.height = outH;
    }
    tplCtx.setTransform(1, 0, 0, 1, 0, 0);
    tplCtx.clearRect(0, 0, outW, outH);

    const authoredDur = Math.max(0.2, Number(artifact?.timing?.duration) || 3.5);
    const clipDur = Number(clipDurationSec) > 0.05 ? Number(clipDurationSec) : authoredDur;
    const t = Math.max(0, Math.min(clipDur, Number(timeSec) || 0));

    tplCtx.save();
    tplCtx.translate(offX, offY);
    renderTextTemplateToCanvas(tplCtx, {
      artifact,
      context: {
        environment: "preview",
        time: t,
        clipDuration: clipDur,
        width: uniformW,
        height: uniformH,
        controlValues,
      },
    });
    tplCtx.restore();

    const dataUrl = tplCanvas.toDataURL("image/png");
    emitResult(reqId, dataUrl, outW, outH, "");
  } catch (e) {
    emitResult(reqId, "", 0, 0, String((e && e.message) || e));
  }
};

// =========================================================================
// Word-Timed Animated Captions — exact @clypra-studio/engine/captions parity
// =========================================================================
let capCanvas = null;
let capCtx = null;

function effectSpecToCaptionPreset(raw) {
  if (!raw || typeof raw !== "object") {
    return getCaptionPreset("karaoke-pop");
  }
  // Already a canonical CaptionPresetDefinition
  if (raw.activeColor && raw.inactiveColor && raw.verticalAlign) {
    return { ...getCaptionPreset("karaoke-pop"), ...raw };
  }
  // Desktop textEffectToCaptionTemplate() parity for live /captions/{id}/revisions/{rev}
  const hasPill = Boolean(raw.panelEnabled);
  const bgColor = hasPill ? (raw.panelColor || "rgba(0,0,0,0.75)") : undefined;
  const bgRadius = hasPill ? (Number(raw.panelRadius) || 8) : 0;
  const bgPadX = hasPill ? (Number(raw.panelPaddingX) || 14) : 10;
  const bgPadY = hasPill ? (Number(raw.panelPaddingY) || 8) : 8;
  const textColor = raw.fillColor || "#FFFFFF";
  const tags = new Set(Array.isArray(raw.tags) ? raw.tags : []);
  const firstGlow = Array.isArray(raw.glowLayers) ? raw.glowLayers.find((g) => g && g.enabled) : null;
  const activeColor = raw.captionActiveColor
    || raw.strokeColorSecondary
    || (firstGlow && firstGlow.color)
    || (tags.has("yellow") ? "#FACC15" : undefined)
    || (tags.has("gold") ? "#FBBF24" : undefined)
    || (tags.has("cyan") ? "#22D3EE" : undefined)
    || (tags.has("lime") ? "#A3E635" : undefined)
    || (tags.has("magenta") ? "#E879F9" : undefined)
    || (tags.has("coral") ? "#FB7185" : undefined)
    || (tags.has("rose") ? "#FDA4AF" : undefined)
    || (tags.has("blue") ? "#60A5FA" : undefined)
    || (tags.has("red") || tags.has("alert") ? "#F87171" : undefined)
    || raw.fillColor
    || "#FACC15";
  const activeBackgroundColor = raw.captionActiveBackgroundColor
    || (tags.has("broadcast") && tags.has("alert") ? "#EF4444" : undefined)
    || (tags.has("broadcast") && tags.has("news") && !tags.has("alert") ? "#2563EB" : undefined);
  const activeWordAnim = tags.has("neon")
    ? "glow"
    : (tags.has("kinetic") || tags.has("karaoke") || tags.has("creator") ? "pop" : "none");

  return {
    id: raw.id || "cloud-caption",
    name: raw.name || "Caption Style",
    fontFamily: raw.fontFamily || "Outfit Variable",
    fontWeight: typeof raw.fontWeight === "number" ? raw.fontWeight : 800,
    fontStyle: raw.fontStyle === "italic" ? "italic" : "normal",
    fontSize: Math.max(36, Math.min(72, Number(raw.fontSize) || 54)),
    letterSpacing: Number(raw.letterSpacing) || 0,
    lineHeight: Number(raw.lineHeight) || 1.24,
    textTransform: raw.textTransform === "none" ? "none" : (tags.has("minimal") || tags.has("clean") ? "none" : "uppercase"),
    textAlign: "center",
    verticalAlign: "middle",
    inactiveColor: textColor,
    inactiveOpacity: 0.88,
    activeColor,
    activeScale: tags.has("kinetic") || tags.has("creator") || tags.has("karaoke") || tags.has("neon") ? 1.05 : 1.02,
    activeWordAnim,
    ...(activeBackgroundColor ? {
      activeBackgroundColor,
      activeBackgroundPaddingX: 10,
      activeBackgroundPaddingY: 4,
      activeBackgroundBorderRadius: 6,
    } : {}),
    strokeEnabled: Boolean(raw.strokeEnabled),
    strokeColor: raw.strokeColor || "#000000",
    strokeWidth: Number(raw.strokeWidth) || 3,
    shadowEnabled: raw.shadowEnabled !== undefined ? Boolean(raw.shadowEnabled) : true,
    shadowColor: raw.shadowColor || "rgba(0,0,0,0.8)",
    shadowBlur: Number(raw.shadowBlur) || 6,
    shadowOffsetX: Number(raw.shadowOffsetX) || 0,
    shadowOffsetY: Number(raw.shadowOffsetY) || 2,
    backgroundEnabled: hasPill,
    backgroundColor: bgColor,
    backgroundPaddingX: bgPadX,
    backgroundPaddingY: bgPadY,
    backgroundBorderRadius: bgRadius,
    glowEnabled: tags.has("neon") || Boolean(firstGlow),
    glowColor: (firstGlow && firstGlow.color) || activeColor,
    glowBlur: tags.has("neon") || firstGlow ? Math.max(12, Number(firstGlow && firstGlow.blur) || 16) : 0,
  };
}

function buildAutoWords(text, durationMs) {
  const tokens = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalWeight = tokens.reduce((sum, w) => sum + Math.max(2, w.length), 0);
  const dur = Math.max(tokens.length * 140, Number(durationMs) || tokens.length * 360);
  let cursor = 0;
  return tokens.map((word, idx) => {
    const share = (Math.max(2, word.length) / totalWeight) * dur;
    const end = idx === tokens.length - 1 ? dur : cursor + share;
    const out = { id: `w-${idx}`, text: word, startMs: Math.round(cursor), endMs: Math.round(end) };
    cursor = end;
    return out;
  });
}

function measureSpacedText(ctx, text, letterSpacing) {
  if (!text) return 0;
  const ls = Number(letterSpacing) || 0;
  if (ls === 0 || text.length <= 1) return ctx.measureText(text).width;
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    total += ctx.measureText(text[i]).width;
    if (i < text.length - 1) total += ls;
  }
  return total;
}

function drawSpacedText(ctx, text, x, y, letterSpacing, mode) {
  const ls = Number(letterSpacing) || 0;
  if (ls === 0 || text.length <= 1) {
    if (mode === "stroke") ctx.strokeText(text, x, y);
    else ctx.fillText(text, x, y);
    return;
  }
  let cursor = x;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (mode === "stroke") ctx.strokeText(ch, cursor, y);
    else ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + ls;
  }
}

function drawRoundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, rad);
  } else {
    ctx.rect(x, y, w, h);
  }
}

function drawBalancedCaptionCue(ctx, { words, activeWordIndex, preset, canvasWidth, canvasHeight }) {
  if (!words || words.length === 0) return;
  const fontSize = Math.max(24, Math.min(58, Math.round((Number(preset.fontSize) || 48) * 0.78)));
  const fontStyle = preset.fontStyle === "italic" ? "italic" : "normal";
  const fontWeight = Number(preset.fontWeight) || 800;
  const fontFamily = preset.fontFamily || "Outfit Variable";
  const letterSpacing = Number(preset.letterSpacing) || 0;
  const lineHeightPx = fontSize * (Number(preset.lineHeight) || 1.28);

  ctx.save();
  ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;

  const transformWord = (t) =>
    preset.textTransform === "uppercase"
      ? t.toUpperCase()
      : preset.textTransform === "lowercase"
        ? t.toLowerCase()
        : t;

  // Deterministic, strictly equal inter-word gap across EVERY word pair on both WebView & WKWebView.
  const baseSpaceW = ctx.measureText(" ").width;
  const strokeW = preset.strokeEnabled ? Math.max(1, Number(preset.strokeWidth) || 3) : 0;
  const activeBgPadX = preset.activeBackgroundColor ? (Number(preset.activeBackgroundPaddingX) || 8) : 0;
  const activeBgPadY = preset.activeBackgroundColor ? (Number(preset.activeBackgroundPaddingY) || 4) : 0;
  const wordGap = Math.round(
    Math.max(fontSize * 0.42, baseSpaceW * 1.55) + strokeW * 0.85 + activeBgPadX * 0.75
  );

  const maxLineW = Math.max(240, canvasWidth * 0.88);
  const lines = [];
  let cur = [];
  let curW = 0;

  for (let i = 0; i < words.length; i++) {
    const label = transformWord(words[i].text);
    const width = measureSpacedText(ctx, label, letterSpacing);
    const nextW = cur.length === 0 ? width : curW + wordGap + width;
    if (cur.length > 0 && (nextW > maxLineW || cur.length >= 6)) {
      lines.push({ items: cur, width: curW });
      cur = [{ idx: i, label, width }];
      curW = width;
    } else {
      cur.push({ idx: i, label, width });
      curW = nextW;
    }
  }
  if (cur.length > 0) lines.push({ items: cur, width: curW });

  const totalH = lines.length * lineHeightPx;
  const startY = (canvasHeight - totalH) / 2;

  // 1. Optional container pill background per line
  if (preset.backgroundEnabled && preset.backgroundColor) {
    const padX = Number(preset.backgroundPaddingX) || 16;
    const padY = Number(preset.backgroundPaddingY) || 8;
    const radius = Number(preset.backgroundBorderRadius) || 10;
    ctx.fillStyle = preset.backgroundColor;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const lx = preset.textAlign === "left"
        ? canvasWidth * 0.06
        : preset.textAlign === "right"
          ? canvasWidth * 0.94 - line.width
          : (canvasWidth - line.width) / 2;
      const ly = startY + li * lineHeightPx;
      drawRoundRectPath(ctx, lx - padX, ly - padY / 2, line.width + padX * 2, lineHeightPx + padY, radius);
      ctx.fill();
    }
  }

  // 2. Render each word with exact uniform `wordGap` (zero double-multiplied scale-pop collisions!)
  const activeScaleCap = Math.max(1.0, Math.min(1.06, Number(preset.activeScale) || 1.0));

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const lineX = preset.textAlign === "left"
      ? canvasWidth * 0.06
      : preset.textAlign === "right"
        ? canvasWidth * 0.94 - line.width
        : (canvasWidth - line.width) / 2;
    const cy = startY + li * lineHeightPx + lineHeightPx / 2;
    let cursorX = lineX;

    for (let wi = 0; wi < line.items.length; wi++) {
      const item = line.items[wi];
      const isActive = item.idx === activeWordIndex;
      ctx.save();

      if (isActive && preset.activeBackgroundColor) {
        ctx.fillStyle = preset.activeBackgroundColor;
        const radius = Number(preset.activeBackgroundBorderRadius) || 6;
        drawRoundRectPath(
          ctx,
          cursorX - activeBgPadX,
          cy - lineHeightPx / 2 - activeBgPadY / 2,
          item.width + activeBgPadX * 2,
          lineHeightPx + activeBgPadY,
          radius
        );
        ctx.fill();
      }

      if (isActive && activeScaleCap > 1.001) {
        const wcx = cursorX + item.width / 2;
        ctx.translate(wcx, cy);
        ctx.scale(activeScaleCap, activeScaleCap);
        ctx.translate(-wcx, -cy);
      }

      ctx.globalAlpha = isActive ? 1.0 : (Number(preset.inactiveOpacity) || 0.88);
      if (isActive && preset.glowEnabled && preset.glowColor) {
        ctx.shadowColor = preset.glowColor;
        ctx.shadowBlur = Number(preset.glowBlur) || 16;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
      } else if (preset.shadowEnabled && preset.shadowColor) {
        ctx.shadowColor = preset.shadowColor;
        ctx.shadowBlur = Number(preset.shadowBlur) || 6;
        ctx.shadowOffsetX = Number(preset.shadowOffsetX) || 0;
        ctx.shadowOffsetY = Number(preset.shadowOffsetY) || 2;
      } else {
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
      }

      if (strokeW > 0) {
        ctx.strokeStyle = preset.strokeColor || "#000000";
        ctx.lineWidth = strokeW;
        drawSpacedText(ctx, item.label, cursorX, cy, letterSpacing, "stroke");
      }

      ctx.fillStyle = isActive ? (preset.activeColor || "#FACC15") : (preset.inactiveColor || "#FFFFFF");
      drawSpacedText(ctx, item.label, cursorX, cy, letterSpacing, "fill");
      ctx.restore();

      cursorX += item.width + wordGap;
    }
  }
  ctx.restore();
}

window.renderClypraCaptionFrame = async function (
  reqId,
  cueText,
  styleJsonStr,
  activeWordIndex,
  durationMs,
  targetMaxW,
  targetMaxH
) {
  try {
    let rawStyle = null;
    if (styleJsonStr && String(styleJsonStr).trim().length > 0) {
      rawStyle = typeof styleJsonStr === "string" ? JSON.parse(styleJsonStr) : styleJsonStr;
    }
    const basePreset = (typeof rawStyle === "string" || !rawStyle)
      ? getCaptionPreset(rawStyle || "karaoke-pop")
      : effectSpecToCaptionPreset(rawStyle);

    // Force centered alignment inside our tight sub-canvas; mobile gizmo owns canvas placement.
    const preset = {
      ...basePreset,
      verticalAlign: "middle",
      textAlign: basePreset.textAlign || "center",
    };

    await ensureGoogleFont(preset.fontFamily, preset.fontWeight);

    const w = Math.max(320, Math.min(1080, Number(targetMaxW) || 820));
    const h = Math.max(120, Math.min(420, Number(targetMaxH) || 240));
    if (!capCanvas) {
      capCanvas = document.createElement("canvas");
      capCtx = capCanvas.getContext("2d", { alpha: true });
    }
    if (capCanvas.width !== w || capCanvas.height !== h) {
      capCanvas.width = w;
      capCanvas.height = h;
    }
    capCtx.setTransform(1, 0, 0, 1, 0, 0);
    capCtx.clearRect(0, 0, w, h);

    const words = buildAutoWords(cueText, durationMs);
    const safeIdx = words.length === 0 ? -1 : Math.max(-1, Math.min(words.length - 1, Number(activeWordIndex)));

    drawBalancedCaptionCue(capCtx, {
      words,
      activeWordIndex: safeIdx,
      preset,
      canvasWidth: w,
      canvasHeight: h,
    });

    const cropped = cropTransparentCanvas(capCanvas, 18);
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

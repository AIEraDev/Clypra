/* Shared renderer for the ten desktop caption highlight presets on mobile. */
(function () {
  "use strict";

  const originalRender = window.renderClypraCaptionFrame;
  if (typeof originalRender !== "function") return;

  function emit(reqId, dataUrl, width, height, error) {
    try {
      if (window.ClypraHost && typeof window.ClypraHost.onRendered === "function") {
        window.ClypraHost.onRendered(reqId, dataUrl || "", width || 0, height || 0, error || "");
        return;
      }
    } catch (_) {}
    try {
      const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.clypraHost;
      if (handler) handler.postMessage({ id: reqId, dataUrl: dataUrl || "", width: width || 0, height: height || 0, error: error || "" });
    } catch (_) {}
  }

  function roundedRect(ctx, x, y, width, height, radius) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, width, height, r);
    else ctx.rect(x, y, width, height);
  }

  function cropTransparent(canvas, padding) {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return canvas;
    const { width, height } = canvas;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let minX = width; let minY = height; let maxX = -1; let maxY = -1;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] > 2) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    }
    if (maxX < minX || maxY < minY) return canvas;
    const left = Math.max(0, minX - padding); const top = Math.max(0, minY - padding);
    const right = Math.min(width, maxX + padding + 1); const bottom = Math.min(height, maxY + padding + 1);
    const cropped = document.createElement("canvas"); cropped.width = right - left; cropped.height = bottom - top;
    const croppedCtx = cropped.getContext("2d");
    if (!croppedCtx) return canvas;
    croppedCtx.drawImage(canvas, left, top, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height);
    return cropped;
  }

  function drawHighlight(ctx, item, centerY, lineHeight, treatment) {
    const isBox = treatment.kind === "pill" || treatment.kind === "block" || treatment.kind === "inverted" || treatment.kind === "outline";
    const padX = isBox ? 4 : 1;
    const padY = isBox ? 2 : 0;
    const left = item.x - padX;
    const boxHeight = isBox ? item.fontSize * 1.06 + padY * 2 : lineHeight;
    const top = isBox ? centerY - boxHeight / 2 : centerY - lineHeight / 2 - padY / 2;
    const width = item.width + padX * 2;
    const height = isBox ? boxHeight : lineHeight + padY;
    ctx.save();
    ctx.lineJoin = "round";
    switch (treatment.kind) {
      case "underline":
        ctx.strokeStyle = treatment.color;
        ctx.lineWidth = Math.max(2, item.fontSize * 0.065);
        ctx.beginPath(); ctx.moveTo(left, centerY + lineHeight * 0.36); ctx.lineTo(left + width, centerY + lineHeight * 0.36); ctx.stroke();
        break;
      case "double-underline":
        ctx.strokeStyle = treatment.color; ctx.lineWidth = Math.max(1.5, item.fontSize * 0.035);
        for (const y of [centerY + lineHeight * 0.30, centerY + lineHeight * 0.40]) {
          ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke();
        }
        break;
      case "marker":
        ctx.fillStyle = treatment.color; roundedRect(ctx, left, top + height * 0.66, width, height * 0.28, item.fontSize * 0.04); ctx.fill();
        break;
      case "pill":
      case "block":
        ctx.fillStyle = treatment.color;
        roundedRect(ctx, left, top, width, height, treatment.kind === "pill" ? height / 2 : item.fontSize * 0.08);
        ctx.fill();
        break;
      case "outline":
        ctx.strokeStyle = treatment.color; ctx.lineWidth = Math.max(2, item.fontSize * 0.055);
        roundedRect(ctx, left, top, width, height, item.fontSize * 0.09); ctx.stroke();
        break;
      case "baseline":
        ctx.fillStyle = treatment.color;
        ctx.fillRect(left, centerY + lineHeight * 0.38, width, Math.max(3, item.fontSize * 0.14));
        break;
      case "glow":
        ctx.shadowColor = treatment.color; ctx.shadowBlur = Math.max(8, item.fontSize * 0.48);
        ctx.fillStyle = treatment.color; ctx.fillRect(left, centerY - 1, width, 2);
        break;
      case "inverted":
        ctx.fillStyle = treatment.color; roundedRect(ctx, left, top, width, height, item.fontSize * 0.07); ctx.fill();
        break;
      default:
        break;
    }
    ctx.restore();
  }

  window.renderClypraCaptionFrame = async function (reqId, cueText, styleJson, activeWordIndex, durationMs, targetMaxW, targetMaxH) {
    let raw;
    try { raw = typeof styleJson === "string" ? JSON.parse(styleJson || "{}") : styleJson || {}; }
    catch (error) { emit(reqId, "", 0, 0, String(error)); return; }
    const treatment = raw && raw.highlightTreatment;
    if (treatment && treatment.kind === "word-color") {
      return originalRender(reqId, cueText, styleJson, activeWordIndex, durationMs, targetMaxW, targetMaxH);
    }

    // Desktop-parity Plain caption renderer (handles Broadcast Red, Frosted Glass, etc.)
    // Bypasses frozen 1.6.0's inflated wordGap (1.55x + strokeW*0.85), hardcoded 6-word
    // line cap, and tag-fabricated activeColor/activeBackgroundColor/scale.
    if (!treatment) {
      try {
        const width = Math.max(320, Math.min(1080, Number(targetMaxW) || 820));
        const height = Math.max(120, Math.min(420, Number(targetMaxH) || 240));
        const rawFontSize = Number(raw.fontSize) || 48;
        // Scale authored 1080p fontSize proportionally to the offscreen canvas width.
        const fontSize = Math.max(22, Math.min(68, Math.round(rawFontSize * (width / 1080) * 1.15)));
        const fontWeight = typeof raw.fontWeight === "number" ? raw.fontWeight : 700;
        const fontFamily = String(raw.fontFamily || "Outfit Variable").replace(/[\"']/g, "");
        if (document.fonts && typeof document.fonts.load === "function") {
          await Promise.race([
            document.fonts.load(`${fontWeight} ${fontSize}px "${fontFamily}"`),
            new Promise((resolve) => setTimeout(resolve, 800)),
          ]);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { alpha: true });
        if (!ctx) throw new Error("Could not create caption canvas context");

        const rawText = String(cueText || "").trim();
        if (!rawText) { emit(reqId, "", 0, 0, "Caption text is empty"); return; }
        const tags = new Set(Array.isArray(raw.tags) ? raw.tags : []);
        const textTransform = raw.textTransform === "none"
          ? "none"
          : (tags.has("minimal") || tags.has("clean") ? "none" : "uppercase");
        const displayText = textTransform === "uppercase"
          ? rawText.toLocaleUpperCase()
          : (textTransform === "lowercase" ? rawText.toLocaleLowerCase() : rawText);

        const letterSpacing = Number(raw.letterSpacing) || 0;
        const rawTextClean = rawText.replace(/[\r\n]+/gu, " ");
        const displayTextClean = (textTransform === "uppercase"
          ? rawTextClean.toLocaleUpperCase()
          : (textTransform === "lowercase" ? rawTextClean.toLocaleLowerCase() : rawTextClean));
        const words = displayTextClean.split(/\s+/u).filter(Boolean);
        const maxLineW = Math.max(240, width * 0.88);
        const MAX_LINES = 2;
        const wrapLines = (fs) => {
          ctx.font = `${raw.fontStyle === "italic" ? "italic " : ""}${fontWeight} ${fs}px "${fontFamily}", sans-serif`;
          const m = (str) => ctx.measureText(str).width + Math.max(0, str.length - 1) * letterSpacing;
          const out = [];
          let cur = "";
          for (let i = 0; i < words.length; i += 1) {
            const candidate = cur ? `${cur} ${words[i]}` : words[i];
            if (cur && m(candidate) > maxLineW) {
              out.push({ text: cur, width: m(cur) });
              cur = words[i];
            } else {
              cur = candidate;
            }
          }
          if (cur) out.push({ text: cur, width: m(cur) });
          return out;
        };
        // Keep fontSize constant across all caption clips (segmenter splits long statements).
        // Only shrink as a last resort if a single unbreakable word exceeds maxLineW.
        let effectiveFontSize = fontSize;
        ctx.font = `${raw.fontStyle === "italic" ? "italic " : ""}${fontWeight} ${effectiveFontSize}px "${fontFamily}", sans-serif`;
        const widestWordW = words.reduce((m, w) => Math.max(m, ctx.measureText(w).width), 0);
        if (widestWordW > maxLineW && widestWordW > 0) {
          effectiveFontSize = Math.max(18, Math.floor(effectiveFontSize * (maxLineW / widestWordW)));
        }
        let lines = wrapLines(effectiveFontSize);
        if (lines.length > MAX_LINES) {
          const head = lines[0];
          const mergedText = lines.slice(1).map((l) => l.text).join(" ");
          const m = (str) => ctx.measureText(str).width + Math.max(0, str.length - 1) * letterSpacing;
          lines = [head, { text: mergedText, width: m(mergedText) }];
        }
        const lineHeightPx = effectiveFontSize * (Number(raw.lineHeight) || 1.24);
        ctx.font = `${raw.fontStyle === "italic" ? "italic " : ""}${fontWeight} ${effectiveFontSize}px "${fontFamily}", sans-serif`;
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        ctx.lineJoin = "round";
        ctx.miterLimit = 2;

        const totalH = lines.length * lineHeightPx;
        const startY = (height - totalH) / 2;
        const scaleRatio = width / 1080;

        // 1. Unified background panel box + border matching desktop (panelColor, panelOpacity, panelStroke*)
        const hasBg = Boolean(raw.backgroundEnabled || raw.panelEnabled);
        const bgColor = raw.panelColor || raw.backgroundColor;
        if (hasBg && bgColor && lines.length > 0) {
          const padX = Math.max(8, (Number(raw.panelPaddingX ?? raw.backgroundPaddingX) || 14) * scaleRatio * 1.15);
          const padY = Math.max(4, (Number(raw.panelPaddingY ?? raw.backgroundPaddingY) || 8) * scaleRatio * 1.15);
          const radius = Math.max(0, (Number(raw.panelRadius ?? raw.backgroundBorderRadius) || 6) * scaleRatio * 1.15);
          const maxW = lines.reduce((m, l) => Math.max(m, l.width), 0);
          const rx = (width - maxW) / 2 - padX;
          const ry = startY - padY * 0.55;
          const rw = maxW + padX * 2;
          const rh = totalH + padY * 1.1;
          const clampedRadius = Math.min(radius, rw / 2, rh / 2);
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, (Number(raw.panelOpacity ?? 100)) / 100));
          ctx.fillStyle = bgColor;
          roundedRect(ctx, rx, ry, rw, rh, clampedRadius);
          ctx.fill();
          if (raw.panelStrokeEnabled && raw.panelStrokeColor) {
            ctx.globalAlpha = 1;
            ctx.strokeStyle = raw.panelStrokeColor;
            ctx.lineWidth = Math.max(1, (Number(raw.panelStrokeWidth) || 2) * scaleRatio * 1.15);
            roundedRect(ctx, rx, ry, rw, rh, clampedRadius);
            ctx.stroke();
          }
          ctx.restore();
        }

        // 2. Uniform static text (no fabricated activeColor/yellow first word, no scaling)
        const fillColor = raw.fillColor || raw.inactiveColor || "#FFFFFF";
        const strokeWidth = raw.strokeEnabled ? Math.max(1, (Number(raw.strokeWidth) || 3) * scaleRatio * 1.15) : 0;
        const drawSpaced = (str, x, y, mode) => {
          if (Math.abs(letterSpacing) < 0.05) {
            if (mode === "stroke") ctx.strokeText(str, x, y);
            else ctx.fillText(str, x, y);
            return;
          }
          let cx = x;
          for (let i = 0; i < str.length; i += 1) {
            const ch = str[i];
            if (mode === "stroke") ctx.strokeText(ch, cx, y);
            else ctx.fillText(ch, cx, y);
            cx += ctx.measureText(ch).width + letterSpacing;
          }
        };

        for (let li = 0; li < lines.length; li += 1) {
          const line = lines[li];
          const lx = (width - line.width) / 2;
          const cy = startY + li * lineHeightPx + lineHeightPx / 2;
          ctx.save();
          if (raw.shadowEnabled !== false) {
            ctx.shadowColor = raw.shadowColor || "rgba(0,0,0,0.85)";
            ctx.shadowBlur = Number(raw.shadowBlur) || 4;
            ctx.shadowOffsetX = Number(raw.shadowOffsetX) || 0;
            ctx.shadowOffsetY = Number(raw.shadowOffsetY) || 2;
          }
          if (strokeWidth > 0) {
            ctx.shadowColor = "transparent";
            ctx.shadowBlur = 0;
            ctx.strokeStyle = raw.strokeColor || "#000000";
            ctx.lineWidth = strokeWidth;
            drawSpaced(line.text, lx, cy, "stroke");
          }
          ctx.fillStyle = fillColor;
          drawSpaced(line.text, lx, cy, "fill");
          ctx.restore();
        }

        const cropped = cropTransparent(canvas, 14);
        emit(reqId, cropped.toDataURL("image/png"), cropped.width, cropped.height, "");
      } catch (error) {
        emit(reqId, "", 0, 0, String((error && error.message) || error));
      }
      return;
    }

    try {
      const width = Math.max(320, Math.min(1080, Number(targetMaxW) || 820));
      const height = Math.max(120, Math.min(420, Number(targetMaxH) || 240));
      const fontSize = Math.max(24, Math.min(58, Math.round((Number(raw.fontSize) || 54) * 0.78)));
      const fontWeight = Number(raw.fontWeight) || 800;
      const fontFamily = String(raw.fontFamily || "Outfit Variable").replace(/[\"']/g, "");
      if (document.fonts && typeof document.fonts.load === "function") {
        await Promise.race([document.fonts.load(`${fontWeight} ${fontSize}px "${fontFamily}"`), new Promise((resolve) => setTimeout(resolve, 800))]);
      }
      const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) throw new Error("Could not create caption canvas context");
      const words = String(cueText || "").trim().split(/\s+/u).filter(Boolean);
      if (words.length === 0) { emit(reqId, "", 0, 0, "Caption text is empty"); return; }
      const active = Math.max(-1, Math.min(words.length - 1, Number(activeWordIndex) || 0));
      const letterSpacing = Number(raw.letterSpacing) || 0;
      ctx.font = `${raw.fontStyle === "italic" ? "italic " : ""}${fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
      ctx.textBaseline = "middle"; ctx.textAlign = "left"; ctx.lineJoin = "round"; ctx.miterLimit = 2;
      const transform = (word) => raw.textTransform === "uppercase" ? word.toLocaleUpperCase() : raw.textTransform === "lowercase" ? word.toLocaleLowerCase() : word;
      const MAX_HL_LINES = 2;
      const layoutHighlight = (fs) => {
        const lh = fs * (Number(raw.lineHeight) || 1.28);
        const g = Math.max(fs * 0.42, fs * 0.16);
        ctx.font = `${raw.fontStyle === "italic" ? "italic " : ""}${fontWeight} ${fs}px "${fontFamily}", sans-serif`;
        const meas = words.map((word) => {
          const text = transform(word);
          return { text, width: ctx.measureText(text).width + Math.max(0, text.length - 1) * letterSpacing, fontSize: fs };
        });
        const out = []; let curLine = []; let lw = 0;
        for (let index = 0; index < meas.length; index += 1) {
          const item = meas[index]; const next = curLine.length ? lw + g + item.width : item.width;
          if (curLine.length && (next > width * 0.88 || curLine.length >= 6)) { out.push({ items: curLine, width: lw }); curLine = []; lw = 0; }
          item.index = index; item.x = 0; lw = curLine.length ? lw + g + item.width : item.width; curLine.push(item);
        }
        if (curLine.length) out.push({ items: curLine, width: lw });
        return { lines: out, lineHeight: lh, gap: g };
      };
      // Keep fontSize constant across all caption clips (only shrink for a single giant word).
      let hlFontSize = fontSize;
      ctx.font = `${raw.fontStyle === "italic" ? "italic " : ""}${fontWeight} ${hlFontSize}px "${fontFamily}", sans-serif`;
      const maxHlWordW = words.reduce((m, w) => Math.max(m, ctx.measureText(transform(w)).width), 0);
      if (maxHlWordW > width * 0.88 && maxHlWordW > 0) {
        hlFontSize = Math.max(18, Math.floor(hlFontSize * ((width * 0.88) / maxHlWordW)));
      }
      let layout = layoutHighlight(hlFontSize);
      if (layout.lines.length > MAX_HL_LINES) {
        const merged = layout.lines.slice(1).flatMap((l) => l.items);
        const mergedW = merged.reduce((sum, it, i) => sum + it.width + (i > 0 ? layout.gap : 0), 0);
        layout.lines = [layout.lines[0], { items: merged, width: mergedW }];
      }
      const { lines, lineHeight, gap } = layout;
      ctx.font = `${raw.fontStyle === "italic" ? "italic " : ""}${fontWeight} ${hlFontSize}px "${fontFamily}", sans-serif`;
      const startY = (height - lines.length * lineHeight) / 2;
      const strokeWidth = raw.strokeEnabled ? Math.max(1, Number(raw.strokeWidth) || 3) : 0;
      lines.forEach((entry, lineIndex) => {
        let x = (width - entry.width) / 2; const centerY = startY + lineIndex * lineHeight + lineHeight / 2;
        entry.items.forEach((item) => {
          item.x = x;
          if (item.index === active) drawHighlight(ctx, item, centerY, lineHeight, treatment);
          const isActive = item.index === active;
          ctx.save(); ctx.globalAlpha = isActive ? 1 : (Number(raw.inactiveOpacity) || 0.88);
          if (isActive && treatment.textColor) ctx.fillStyle = treatment.textColor;
          else ctx.fillStyle = isActive ? (raw.activeColor || treatment.color || "#FFD166") : (raw.inactiveColor || "#FFFFFF");
          if (isActive && treatment.kind === "glow") { ctx.shadowColor = treatment.color; ctx.shadowBlur = Math.max(8, fontSize * 0.48); }
          else if (raw.shadowEnabled !== false) { ctx.shadowColor = raw.shadowColor || "rgba(0,0,0,0.8)"; ctx.shadowBlur = Number(raw.shadowBlur) || 6; ctx.shadowOffsetY = Number(raw.shadowOffsetY) || 2; }
          if (strokeWidth > 0 && !(isActive && (treatment.kind === "inverted" || treatment.kind === "block"))) {
            ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
            ctx.strokeStyle = raw.strokeColor || "#000000"; ctx.lineWidth = strokeWidth; ctx.strokeText(item.text, x, centerY);
          }
          ctx.fillText(item.text, x, centerY);
          ctx.restore(); x += item.width + gap;
        });
      });
      const cropped = cropTransparent(canvas, 18);
      emit(reqId, cropped.toDataURL("image/png"), cropped.width, cropped.height, "");
    } catch (error) { emit(reqId, "", 0, 0, String((error && error.message) || error)); }
  };
})();

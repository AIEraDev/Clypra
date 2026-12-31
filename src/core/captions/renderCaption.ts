import {
  CaptionEngine,
  renderCaptionToCanvas,
  type CaptionRenderOptions,
  type CaptionRenderResult,
} from "@clypra-studio/engine";

/**
 * The engine wraps words to fit but does not interpret authored newlines.
 * Render each authored line at its own anchor while retaining word timing.
 * Both the worker and main-thread fallback use this entry point.
 */
export function renderEditorCaption(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  options: CaptionRenderOptions,
): CaptionRenderResult {
  const { cue, preset, canvasWidth, canvasHeight, scale = 1, positionYRatio = 0.85 } = options;
  const textLines = cue.text.split(/\r?\n/u);
  // Keep short generated phrases on one line even in a narrow clip. The
  // engine has a five-word limit and otherwise wraps by measured width.
  // Preserve the authored style; fit its raster only when it would wrap.
  ctx.save();
  ctx.font = `${preset.fontStyle} ${preset.fontWeight} ${Math.round(preset.fontSize * scale)}px "${preset.fontFamily}", sans-serif`;
  const display = (text: string) => preset.textTransform === "uppercase"
    ? text.toUpperCase()
    : preset.textTransform === "lowercase" ? text.toLowerCase() : text;
  const widest = Math.max(0, ...textLines.map((line) => ctx.measureText(display(line.trim())).width));
  ctx.restore();
  const availableWidth = Math.max(200, canvasWidth * 0.85);
  const fitScale = widest > availableWidth
    ? scale * (availableWidth / widest) * 0.98
    : scale;
  if (textLines.length <= 1) return renderCaptionToCanvas(ctx, { ...options, scale: fitScale });

  let wordOffset = 0;
  const groups = textLines.map((text) => {
    const count = text.trim().split(/\s+/u).filter(Boolean).length;
    const start = wordOffset;
    const words = cue.words.slice(start, start + count);
    wordOffset += count;
    const lineCue = { ...cue, text, words };
    const activeWordIndex = options.activeWordIndex >= start && options.activeWordIndex < wordOffset
      ? options.activeWordIndex - start
      : -1;
    const lineCount = words.length
      ? CaptionEngine.computeLayout(ctx, lineCue, activeWordIndex, preset, canvasWidth, canvasHeight, fitScale, positionYRatio).lines.length
      : 1;
    return { lineCue, activeWordIndex, lineCount, start };
  });
  // Inconsistent word metadata should not silently discard caption content.
  if (wordOffset !== cue.words.length) return renderCaptionToCanvas(ctx, options);

  const lineHeight = Math.round(preset.fontSize * fitScale) * preset.lineHeight;
  const totalLines = groups.reduce((sum, group) => sum + group.lineCount, 0);
  let lineIndex = 0;
  const results: CaptionRenderResult[] = [];
  for (const group of groups) {
    const anchor = positionYRatio * canvasHeight +
      (lineIndex + group.lineCount / 2 - totalLines / 2) * lineHeight;
    if (group.lineCue.words.length) {
      const result = renderCaptionToCanvas(ctx, {
        ...options,
        scale: fitScale,
        cue: group.lineCue,
        activeWordIndex: group.activeWordIndex,
        positionYRatio: anchor / canvasHeight,
      });
      results.push({
        ...result,
        wordBoxes: result.wordBoxes.map((box) => ({ ...box, wordIndex: box.wordIndex + group.start })),
        lines: result.lines.map((line) => ({
          ...line,
          lineIndex: line.lineIndex + lineIndex,
          words: line.words.map((box) => ({ ...box, wordIndex: box.wordIndex + group.start })),
        })),
      });
    }
    lineIndex += group.lineCount;
  }
  if (!results.length) return renderCaptionToCanvas(ctx, options);
  const x = Math.min(...results.map((result) => result.bounds.x));
  const y = Math.min(...results.map((result) => result.bounds.y));
  const right = Math.max(...results.map((result) => result.bounds.x + result.bounds.width));
  const bottom = Math.max(...results.map((result) => result.bounds.y + result.bounds.height));
  return {
    bounds: { x, y, width: right - x, height: bottom - y },
    wordBoxes: results.flatMap((result) => result.wordBoxes),
    lines: results.flatMap((result) => result.lines),
  };
}

/**
 * softwareBlur.ts
 *
 * Deterministic, worker-safe, premultiplied-alpha 3-pass separable box blur
 * (approximating a Gaussian blur in O(W * H) time independent of radius).
 *
 * Used by textRasterizer.ts (and mirrored in @clypra-studio/engine) so per-glyph
 * blur renders identically across macOS WKWebView (where ctx.filter is
 * unsupported), Windows WebView2, OffscreenCanvas Workers, and export.
 */

const MAX_BLUR_RADIUS = 64;

/**
 * Quantizes a blur radius to 0.5px steps so glyph blur caches achieve high
 * hit rates without visible stepping.
 */
export function quantizeBlurRadius(radius: number): number {
  if (!Number.isFinite(radius) || radius <= 0) return 0;
  return Math.min(MAX_BLUR_RADIUS, Math.round(radius * 2) / 2);
}

/**
 * Horizontal 1D box blur pass on a flat Uint32/Float32 premultiplied buffer.
 */
function boxBlurH(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  r: number,
): void {
  const iarr = 1 / (r + r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let ti = row * 4;
    let li = ti;
    let ri = ti + r * 4;

    const fvR = src[ti];
    const fvG = src[ti + 1];
    const fvB = src[ti + 2];
    const fvA = src[ti + 3];

    const lvIdx = (row + w - 1) * 4;
    const lvR = src[lvIdx];
    const lvG = src[lvIdx + 1];
    const lvB = src[lvIdx + 2];
    const lvA = src[lvIdx + 3];

    let valR = (r + 1) * fvR;
    let valG = (r + 1) * fvG;
    let valB = (r + 1) * fvB;
    let valA = (r + 1) * fvA;

    for (let j = 0; j < r; j++) {
      const idx = (row + Math.min(j, w - 1)) * 4;
      valR += src[idx];
      valG += src[idx + 1];
      valB += src[idx + 2];
      valA += src[idx + 3];
    }

    for (let j = 0; j <= r; j++) {
      const rIdx = Math.min(ri, lvIdx);
      valR += src[rIdx] - fvR;
      valG += src[rIdx + 1] - fvG;
      valB += src[rIdx + 2] - fvB;
      valA += src[rIdx + 3] - fvA;
      ri += 4;

      if (j < w) {
        dst[ti] = valR * iarr;
        dst[ti + 1] = valG * iarr;
        dst[ti + 2] = valB * iarr;
        dst[ti + 3] = valA * iarr;
        ti += 4;
      }
    }

    for (let j = r + 1; j < w - r; j++) {
      valR += src[ri] - src[li];
      valG += src[ri + 1] - src[li + 1];
      valB += src[ri + 2] - src[li + 2];
      valA += src[ri + 3] - src[li + 3];
      ri += 4;
      li += 4;

      dst[ti] = valR * iarr;
      dst[ti + 1] = valG * iarr;
      dst[ti + 2] = valB * iarr;
      dst[ti + 3] = valA * iarr;
      ti += 4;
    }

    for (let j = Math.max(r + 1, w - r); j < w; j++) {
      valR += lvR - src[li];
      valG += lvG - src[li + 1];
      valB += lvB - src[li + 2];
      valA += lvA - src[li + 3];
      li += 4;

      dst[ti] = valR * iarr;
      dst[ti + 1] = valG * iarr;
      dst[ti + 2] = valB * iarr;
      dst[ti + 3] = valA * iarr;
      ti += 4;
    }
  }
}

/**
 * Vertical 1D box blur pass on a flat Float32 premultiplied buffer.
 */
function boxBlurV(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  r: number,
): void {
  const iarr = 1 / (r + r + 1);
  const stride = w * 4;
  for (let x = 0; x < w; x++) {
    let ti = x * 4;
    let li = ti;
    let ri = ti + r * stride;

    const fvR = src[ti];
    const fvG = src[ti + 1];
    const fvB = src[ti + 2];
    const fvA = src[ti + 3];

    const lvIdx = ((h - 1) * w + x) * 4;
    const lvR = src[lvIdx];
    const lvG = src[lvIdx + 1];
    const lvB = src[lvIdx + 2];
    const lvA = src[lvIdx + 3];

    let valR = (r + 1) * fvR;
    let valG = (r + 1) * fvG;
    let valB = (r + 1) * fvB;
    let valA = (r + 1) * fvA;

    for (let j = 0; j < r; j++) {
      const idx = (Math.min(j, h - 1) * w + x) * 4;
      valR += src[idx];
      valG += src[idx + 1];
      valB += src[idx + 2];
      valA += src[idx + 3];
    }

    for (let j = 0; j <= r; j++) {
      const rIdx = Math.min(ri, lvIdx);
      valR += src[rIdx] - fvR;
      valG += src[rIdx + 1] - fvG;
      valB += src[rIdx + 2] - fvB;
      valA += src[rIdx + 3] - fvA;
      ri += stride;

      if (j < h) {
        dst[ti] = valR * iarr;
        dst[ti + 1] = valG * iarr;
        dst[ti + 2] = valB * iarr;
        dst[ti + 3] = valA * iarr;
        ti += stride;
      }
    }

    for (let j = r + 1; j < h - r; j++) {
      valR += src[ri] - src[li];
      valG += src[ri + 1] - src[li + 1];
      valB += src[ri + 2] - src[li + 2];
      valA += src[ri + 3] - src[li + 3];
      ri += stride;
      li += stride;

      dst[ti] = valR * iarr;
      dst[ti + 1] = valG * iarr;
      dst[ti + 2] = valB * iarr;
      dst[ti + 3] = valA * iarr;
      ti += stride;
    }

    for (let j = Math.max(r + 1, h - r); j < h; j++) {
      valR += lvR - src[li];
      valG += lvG - src[li + 1];
      valB += lvB - src[li + 2];
      valA += lvA - src[li + 3];
      li += stride;

      dst[ti] = valR * iarr;
      dst[ti + 1] = valG * iarr;
      dst[ti + 2] = valB * iarr;
      dst[ti + 3] = valA * iarr;
      ti += stride;
    }
  }
}

/**
 * Applies a deterministic 3-pass separable Gaussian-approximation blur
 * in-place to an RGBA `Uint8ClampedArray` buffer using premultiplied alpha.
 */
export function applySoftwareBlurRGBA(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  const clampedRadius = Math.min(MAX_BLUR_RADIUS, Math.max(0, radius));
  if (clampedRadius < 0.25 || width <= 1 || height <= 1) return;

  // Convert Gaussian sigma (~radius) to 3-pass box radii:
  // ideal box width = sqrt((12 * sigma^2 / n) + 1)
  const sigma = clampedRadius;
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal =
    (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) /
    (-4 * wl - 4);
  const m = Math.round(mIdeal);

  const len = width * height * 4;
  const bufA = new Float32Array(len);
  const bufB = new Float32Array(len);

  // Premultiply RGB by alpha so transparent pixels do not bleed black fringes
  for (let i = 0; i < len; i += 4) {
    const a = data[i + 3] / 255;
    bufA[i] = data[i] * a;
    bufA[i + 1] = data[i + 1] * a;
    bufA[i + 2] = data[i + 2] * a;
    bufA[i + 3] = data[i + 3];
  }

  for (let pass = 0; pass < n; pass++) {
    const boxW = pass < m ? wl : wu;
    const r = Math.max(1, (boxW - 1) >> 1);
    boxBlurH(bufA, bufB, width, height, r);
    boxBlurV(bufB, bufA, width, height, r);
  }

  // Unpremultiply back to straight RGBA
  for (let i = 0; i < len; i += 4) {
    const a = bufA[i + 3];
    if (a > 0.5) {
      const invA = 255 / a;
      data[i] = Math.min(255, Math.max(0, Math.round(bufA[i] * invA)));
      data[i + 1] = Math.min(255, Math.max(0, Math.round(bufA[i + 1] * invA)));
      data[i + 2] = Math.min(255, Math.max(0, Math.round(bufA[i + 2] * invA)));
      data[i + 3] = Math.min(255, Math.max(0, Math.round(a)));
    } else {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 0;
    }
  }
}

/**
 * Applies `applySoftwareBlurRGBA` in-place to a 2D canvas context.
 */
export function blurCanvasInPlace(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  radius: number,
): void {
  const qRadius = quantizeBlurRadius(radius);
  if (qRadius <= 0 || width <= 1 || height <= 1) return;
  const img = ctx.getImageData(0, 0, width, height);
  applySoftwareBlurRGBA(img.data, width, height, qRadius);
  ctx.putImageData(img, 0, 0);
}

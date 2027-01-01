export interface PreviewBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PreviewCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Tight bounding box around visible pixels of a rendered caption frame. */
export function opaquePixelBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold = 8,
): PreviewBounds | null {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] >= alphaThreshold) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < left || bottom < top) return null;
  return { left, top, right: right + 1, bottom: bottom + 1 };
}

/** One fixed 3:2 crop around the settled phrase so words build without camera drift. */
export function stableRevealCrop(
  sourceWidth: number,
  sourceHeight: number,
  bounds: PreviewBounds | null,
  targetAspect: number,
  marginRatio = 0.1,
): PreviewCrop {
  let width: number;
  let height: number;
  let centerX: number;
  let centerY: number;
  if (bounds) {
    const boundsWidth = Math.max(1, bounds.right - bounds.left);
    const boundsHeight = Math.max(1, bounds.bottom - bounds.top);
    width = boundsWidth * (1 + marginRatio * 2);
    height = boundsHeight * (1 + marginRatio * 2);
    centerX = (bounds.left + bounds.right) / 2;
    centerY = (bounds.top + bounds.bottom) / 2;
  } else {
    width = sourceWidth;
    height = sourceHeight;
    centerX = sourceWidth / 2;
    centerY = sourceHeight / 2;
  }
  if (width / height < targetAspect) {
    width = height * targetAspect;
  } else {
    height = width / targetAspect;
  }
  const fit = Math.min(1, sourceWidth / width, sourceHeight / height);
  width *= fit;
  height *= fit;
  const x = Math.max(0, Math.min(sourceWidth - width, centerX - width / 2));
  const y = Math.max(0, Math.min(sourceHeight - height, centerY - height / 2));
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

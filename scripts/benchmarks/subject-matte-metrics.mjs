function assertMask(mask, width, height, location) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(location + " dimensions must be positive integers");
  }
  if (!mask || typeof mask.length !== "number" || mask.length !== width * height) {
    throw new Error(location + " length must equal width × height");
  }
  for (let index = 0; index < mask.length; index += 1) {
    if (!Number.isFinite(mask[index]) || mask[index] < 0 || mask[index] > 255) {
      throw new Error(location + " values must be finite alpha values from 0 to 255");
    }
  }
}

function assertPair(reference, candidate, width, height) {
  assertMask(reference, width, height, "reference");
  assertMask(candidate, width, height, "candidate");
}

function foreground(value, threshold = 128) {
  return value >= threshold;
}

function boundaryMap(mask, width, height, threshold = 128) {
  const boundaries = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!foreground(mask[index], threshold)) continue;
      const outside =
        x === 0 ||
        x === width - 1 ||
        y === 0 ||
        y === height - 1 ||
        !foreground(mask[index - 1], threshold) ||
        !foreground(mask[index + 1], threshold) ||
        !foreground(mask[index - width], threshold) ||
        !foreground(mask[index + width], threshold);
      if (outside) boundaries[index] = 1;
    }
  }
  return boundaries;
}

function hasBoundaryNear(boundaries, width, height, x, y, tolerance) {
  for (let offsetY = -tolerance; offsetY <= tolerance; offsetY += 1) {
    for (let offsetX = -tolerance; offsetX <= tolerance; offsetX += 1) {
      if (Math.max(Math.abs(offsetX), Math.abs(offsetY)) > tolerance) continue;
      const neighborX = x + offsetX;
      const neighborY = y + offsetY;
      if (
        neighborX >= 0 &&
        neighborX < width &&
        neighborY >= 0 &&
        neighborY < height &&
        boundaries[neighborY * width + neighborX] === 1
      ) {
        return true;
      }
    }
  }
  return false;
}

export function softAlphaIoU(reference, candidate, width, height) {
  assertPair(reference, candidate, width, height);
  let intersection = 0;
  let union = 0;
  for (let index = 0; index < reference.length; index += 1) {
    const referenceAlpha = reference[index] / 255;
    const candidateAlpha = candidate[index] / 255;
    intersection += Math.min(referenceAlpha, candidateAlpha);
    union += Math.max(referenceAlpha, candidateAlpha);
  }
  return union === 0 ? 1 : intersection / union;
}

export function thresholdedIoU(reference, candidate, width, height, threshold = 128) {
  assertPair(reference, candidate, width, height);
  let intersection = 0;
  let union = 0;
  for (let index = 0; index < reference.length; index += 1) {
    const referenceForeground = foreground(reference[index], threshold);
    const candidateForeground = foreground(candidate[index], threshold);
    if (referenceForeground && candidateForeground) intersection += 1;
    if (referenceForeground || candidateForeground) union += 1;
  }
  return union === 0 ? 1 : intersection / union;
}

export function boundaryFScore(
  reference,
  candidate,
  width,
  height,
  tolerancePx,
  threshold = 128,
) {
  if (!Number.isInteger(tolerancePx) || tolerancePx < 0) {
    throw new Error("boundary tolerance must be a non-negative integer");
  }
  assertPair(reference, candidate, width, height);
  const referenceBoundaries = boundaryMap(reference, width, height, threshold);
  const candidateBoundaries = boundaryMap(candidate, width, height, threshold);
  let referenceCount = 0;
  let candidateCount = 0;
  let matchedReference = 0;
  let matchedCandidate = 0;
  for (let index = 0; index < referenceBoundaries.length; index += 1) {
    if (referenceBoundaries[index] === 1) referenceCount += 1;
    if (candidateBoundaries[index] === 1) candidateCount += 1;
  }
  if (referenceCount === 0 && candidateCount === 0) return 1;
  if (referenceCount === 0 || candidateCount === 0) return 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (candidateBoundaries[index] === 1 && hasBoundaryNear(referenceBoundaries, width, height, x, y, tolerancePx)) {
        matchedCandidate += 1;
      }
      if (referenceBoundaries[index] === 1 && hasBoundaryNear(candidateBoundaries, width, height, x, y, tolerancePx)) {
        matchedReference += 1;
      }
    }
  }
  const precision = matchedCandidate / candidateCount;
  const recall = matchedReference / referenceCount;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}

export function edgeBandAlphaError(reference, candidate, width, height, bandWidthPx) {
  if (!Number.isInteger(bandWidthPx) || bandWidthPx < 1) {
    throw new Error("edge band width must be a positive integer");
  }
  assertPair(reference, candidate, width, height);
  const boundaries = boundaryMap(reference, width, height);
  let error = 0;
  let samples = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!hasBoundaryNear(boundaries, width, height, x, y, bandWidthPx)) continue;
      const index = y * width + x;
      error += Math.abs(reference[index] - candidate[index]) / 255;
      samples += 1;
    }
  }
  return samples === 0 ? 0 : error / samples;
}

export function falseArea(reference, candidate, width, height, threshold = 128) {
  assertPair(reference, candidate, width, height);
  let falseForeground = 0;
  let falseBackground = 0;
  for (let index = 0; index < reference.length; index += 1) {
    const referenceForeground = foreground(reference[index], threshold);
    const candidateForeground = foreground(candidate[index], threshold);
    if (candidateForeground && !referenceForeground) falseForeground += 1;
    if (!candidateForeground && referenceForeground) falseBackground += 1;
  }
  const total = reference.length;
  return {
    falseForegroundFraction: falseForeground / total,
    falseBackgroundFraction: falseBackground / total,
  };
}

export function temporalFlickerScore(referenceFrames, candidateFrames, width, height) {
  if (!Array.isArray(referenceFrames) || !Array.isArray(candidateFrames) || referenceFrames.length !== candidateFrames.length) {
    throw new Error("referenceFrames and candidateFrames must have the same length");
  }
  if (referenceFrames.length < 2) return 0;
  let totalResidualChange = 0;
  let samples = 0;
  for (let frameIndex = 1; frameIndex < referenceFrames.length; frameIndex += 1) {
    const previousReference = referenceFrames[frameIndex - 1];
    const currentReference = referenceFrames[frameIndex];
    const previousCandidate = candidateFrames[frameIndex - 1];
    const currentCandidate = candidateFrames[frameIndex];
    assertPair(previousReference, previousCandidate, width, height);
    assertPair(currentReference, currentCandidate, width, height);
    for (let index = 0; index < width * height; index += 1) {
      const referenceChange = (currentReference[index] - previousReference[index]) / 255;
      const candidateChange = (currentCandidate[index] - previousCandidate[index]) / 255;
      totalResidualChange += Math.abs(candidateChange - referenceChange);
      samples += 1;
    }
  }
  return samples === 0 ? 0 : totalResidualChange / samples;
}

export function summarizeHigherIsBetter(values) {
  if (!Array.isArray(values) || values.length === 0 || values.some((value) => !Number.isFinite(value))) {
    throw new Error("values must contain at least one finite number");
  }
  const sorted = [...values].sort((left, right) => left - right);
  const quantile = (probability) => sorted[Math.min(sorted.length - 1, Math.floor(probability * sorted.length))];
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  return {
    median,
    worst10Percent: quantile(0.1),
  };
}

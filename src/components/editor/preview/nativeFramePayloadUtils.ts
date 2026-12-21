import type {
  NativeEffectLayerSnapshot,
  NativeFrameRequest,
} from "@/lib/platform/nativeCore";

/**
 * Build a scheduler identity without serializing large RGBA payloads on every
 * animation frame. The raster asset id is content-addressed by the Studio
 * text inputs, so excluding the bytes here cannot alias two visible assets.
 */
export function getNativeFrameRequestKey(request: NativeFrameRequest): string {
  // Match NativeFrameRequest::cache_key on the Rust side. These fields identify
  // scheduling/cancellation, not rendered pixels; retaining them here prevents
  // a frame decoded during lookahead or a previous seek generation from being
  // reused by the visible request.
  const {
    generation: _generation,
    mode: _mode,
    scrubVelocityPxPerSecond: _scrubVelocityPxPerSecond,
    requestedAtMs: _requestedAtMs,
    ...cacheIdentity
  } = request;

  if (!request.project.rasterLayers?.length)
    return JSON.stringify(cacheIdentity);

  return JSON.stringify({
    ...cacheIdentity,
    project: {
      ...request.project,
      rasterLayers: request.project.rasterLayers.map(
        ({ rgba: _rgba, ...layer }) => layer,
      ),
    },
  });
}

/**
 * Returns `true` when `buffer` is the 12-byte "UNCH" sentinel returned by
 * Rust when the current playback frame is identical to the last delivered one.
 *
 * Wire format (little-endian):
 *   bytes 0–3  : magic 0x55 0x4E 0x43 0x48  ("UNCH")
 *   bytes 4–11 : frame_index as LE u64
 */
export function isUnchangedFramePayload(
  buffer: ArrayBuffer | null | undefined,
): boolean {
  if (!buffer || typeof buffer.byteLength !== "number" || buffer.byteLength !== 12)
    return false;
  const view = new Uint8Array(buffer);
  return (
    view[0] === 0x55 && view[1] === 0x4e && view[2] === 0x43 && view[3] === 0x48
  );
}

/**
 * Returns `true` when `buffer` is a compact `JPG1` interactive frame payload
 * returned by Rust for non-Full quality scrub/drag requests.
 *
 * Wire format (little-endian):
 *   bytes 0–3  : magic 0x4A 0x50 0x47 0x31 ("JPG1")
 *   bytes 4–7  : width as LE u32
 *   bytes 8–11 : height as LE u32
 *   bytes 12.. : baseline JPEG image bytes
 */
export function isJpg1FramePayload(
  buffer: ArrayBuffer | null | undefined,
): boolean {
  if (!buffer || typeof buffer.byteLength !== "number" || buffer.byteLength <= 12)
    return false;
  const view = new Uint8Array(buffer, 0, 4);
  return (
    view[0] === 0x4a &&
    view[1] === 0x50 &&
    view[2] === 0x47 &&
    view[3] === 0x31
  );
}

/**
 * Validate the native frame transport without inspecting pixel content.
 */
export function isRenderableNativePreviewFrame(
  rgba: ArrayBuffer | null | undefined,
  width: number,
  height: number,
): boolean {
  if (!rgba || typeof rgba.byteLength !== "number") return false;
  // Accept the lightweight UNCH sentinel (12 bytes) — the frontend retains the
  // existing canvas content for that case, so no RGBA bytes are needed.
  if (isUnchangedFramePayload(rgba)) return true;
  if (isJpg1FramePayload(rgba)) return width > 0 && height > 0;
  return width > 0 && height > 0 && rgba.byteLength === width * height * 4;
}

export function isExpectedStaleNativePreviewError(error: unknown): boolean {
  if (
    error instanceof DOMException &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  ) {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return /native preview frame request is stale|request cancelled|request superseded|aborted/i.test(
    msg,
  );
}

/**
 * Test helper for Step 6 proof-of-concept:
 * Build a test effect layer targeting the synthetic ProRes 4444 fixture.
 */
export function buildTestEffectLayer(
  currentFrame: number,
  frameRate = 30,
  assetPath = "/Users/AIEraDev/Documents/clypra-family/clypra/tests/fixtures/test-effect-fixture.mov",
): NativeEffectLayerSnapshot {
  const effectFrame =
    Math.floor((currentFrame * 30) / Math.max(1, frameRate)) % 60;
  return {
    layerId: "test-effect-overlay",
    assetPath,
    frame: effectFrame,
    zIndex: 100,
    opacity: 1.0,
    transform: { tx: 0, ty: 0, sx: 1, sy: 1, rotation: 0 },
  };
}

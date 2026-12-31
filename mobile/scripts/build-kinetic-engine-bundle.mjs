#!/usr/bin/env node
/**
 * Reproducible M1 build recipe for `studio-text-engine-1.7.0.js`.
 *
 * Keeps the frozen 1.6.0 `studio-text-engine.js` untouched for the 1.0 store
 * release and emits a NEW versioned artefact `studio-text-engine-1.7.0.js`
 * bundled directly from `clypra-packages` commit `7179629`.
 *
 * Usage:
 *   node mobile/scripts/build-kinetic-engine-bundle.mjs
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const packagesWt = "/Users/AIEraDev/Documents/clypra-family/worktrees/clypra-packages-kinetic-v1";
const esbuildBin =
  "/Users/AIEraDev/Documents/clypra-family/worktrees/clypra-packages-kinetic-v1/node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/bin/esbuild";
const FROZEN_COMMIT = "7fa9a2a";

const tmpDir = "/tmp/clypra-m1-bundle-build";
const entryFile = path.join(tmpDir, "kinetic-mobile-entry.mjs");
const outShared = path.join(repoRoot, "mobile/shared/text-effect-engine/studio-text-engine-1.7.0.js");
const outIos = path.join(repoRoot, "mobile/ios-prototype/Resources/text-effect-engine/studio-text-engine-1.7.0.js");
const outAndroid = path.join(
  repoRoot,
  "mobile/android-prototype/app/src/main/assets/text-effect-engine/studio-text-engine-1.7.0.js",
);

rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(tmpDir, { recursive: true });

// Verify frozen commit exists and extract dist build from that exact commit.
const headSha = execFileSync("git", ["-C", packagesWt, "rev-parse", "--short", FROZEN_COMMIT], {
  encoding: "utf8",
}).trim();
if (!headSha.startsWith(FROZEN_COMMIT)) {
  throw new Error(`Expected frozen commit ${FROZEN_COMMIT}, got ${headSha}`);
}

const tempWt = path.join(tmpDir, "pkg-wt");
execFileSync("git", ["-C", packagesWt, "worktree", "add", "--detach", tempWt, FROZEN_COMMIT], {
  stdio: "inherit",
});
execFileSync("ln", [
  "-s",
  path.join(packagesWt, "packages/clypra-engine/node_modules"),
  path.join(tempWt, "packages/clypra-engine/node_modules"),
]);
try {
  execFileSync(
    path.join(packagesWt, "packages/clypra-engine/node_modules/.bin/tsup"),
    [],
    { cwd: path.join(tempWt, "packages/clypra-engine"), stdio: "inherit" },
  );

  const engineDist = path.join(tempWt, "packages/clypra-engine/dist/index.js");
  const entrySource = `
// Build commit: ${FROZEN_COMMIT}
import * as Engine from ${JSON.stringify(engineDist)};

export const BUNDLE_ENGINE_COMMIT = ${JSON.stringify(FROZEN_COMMIT)};
export const BUNDLE_RENDERER_VERSION = Engine.TEXT_TEMPLATE_RENDERER_VERSION;
export const MOBILE_MAX_BLUR_FRACTION_OF_WIDTH = 0.012;
export const BLUR_SIGMA_PER_RADIUS = 3 / 8;
export const BLUR_PADDING_MULTIPLIER = 1.25;
export const MIN_TRANSPARENT_PAD_PX = 2;
export const PIXEL_CENTER_CONVENTION = "geometric-half-extent";

export function getClientKineticCapabilities() {
  const hasSegmenter =
    typeof Intl !== "undefined" && typeof Intl.Segmenter === "function";
  return {
    "text.retainedLayers": true,
    "text.gpuBlur": true,
    "text.behindSubject.clymatte": false,
    "text.springBezier": true,
    "text.graphemeTracking": hasSegmenter,
    "text.spans": true,
    "text.wordTimingsCanonical": false,
    maxBlurFractionOfWidth: MOBILE_MAX_BLUR_FRACTION_OF_WIDTH,
  };
}

/**
 * Single batched call: solves choreography and precomputes per-frame
 * evaluatePlanAt transforms for the entire clip at export/preview fps.
 * Zero per-frame JS round-trips during native rendering loops.
 */
export function solveAndEvaluateBatch(request) {
  const req = typeof request === "string" ? JSON.parse(request) : request;
  const tpl = req.template || Engine.createIntroPopV1Template();
  const spec = req.choreography || tpl.document?.choreography || Engine.defaultIntroPopChoreographySpec();
  const fps = Number.isFinite(req.fps) && req.fps > 0 ? req.fps : 30;
  const durationTicks = Math.max(0, Math.round(req.targetDurationTicks || 5_000_000));
  const plan = Engine.solveKineticChoreography(
    spec,
    {
      text: String(req.text ?? tpl.document?.nodes?.[0]?.text ?? ""),
      targetDurationTicks: durationTicks,
      canvasWidth: Number(req.canvasWidth) || 1920,
      canvasHeight: Number(req.canvasHeight) || 1080,
      fps,
      fontFamily: req.fontFamily,
      accentColor: req.accentColor,
      baseColor: req.baseColor,
      speed: req.speed,
      emphasisIntensity: req.emphasisIntensity,
      placementMode: req.placementMode,
      // M1 mobile rule: behind-subject is capability-gated OFF on mobile.
      behindSubjectEnabled: false,
      overrides: req.overrides,
      seed: req.seed,
    },
    {
      templateId: tpl.metadata?.id || "kinetic-intro-pop-v1",
      requiredCapabilities: tpl.document?.requiredCapabilities,
      optionalCapabilities: tpl.document?.optionalCapabilities,
    },
  );
  const frameCount = Math.max(1, Math.ceil((durationTicks / Engine.KINETIC_TICKS_PER_SECOND) * fps));
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const tTicks = Math.round((i / fps) * Engine.KINETIC_TICKS_PER_SECOND);
    frames.push(Engine.evaluatePlanAt(plan, tTicks, fps));
  }
  return {
    bundleCommit: BUNDLE_ENGINE_COMMIT,
    rendererVersion: BUNDLE_RENDERER_VERSION,
    pixelCenterConvention: PIXEL_CENTER_CONVENTION,
    blurSigmaPerRadius: BLUR_SIGMA_PER_RADIUS,
    maxBlurFractionOfWidth: MOBILE_MAX_BLUR_FRACTION_OF_WIDTH,
    capabilities: getClientKineticCapabilities(),
    plan,
    frameCount,
    fps,
    frames,
  };
}

/** Rasterizes a single retained beat bitmap ONCE at export scale with blur padding. */
export function renderKineticBeatToCanvas(ctx, beat, outputWidthPx, outputHeightPx) {
  const maxBlurPx = Math.min(MOBILE_MAX_BLUR_FRACTION_OF_WIDTH, beat.motion.blurInFraction || 0) * outputWidthPx;
  const padPx = Math.max(MIN_TRANSPARENT_PAD_PX, Math.ceil(maxBlurPx * BLUR_PADDING_MULTIPLIER));
  const boxW = Math.max(16, Math.round(beat.placement.maxWidth * outputWidthPx));
  const boxH = Math.max(16, Math.round(beat.placement.maxHeight * outputHeightPx));
  const totalW = boxW + padPx * 2;
  const totalH = boxH + padPx * 2;
  const fontSize = Math.max(12, Math.round(beat.style.fontSizeFractionOfHeight * outputHeightPx));
  const node = {
    id: beat.beatId,
    type: "text",
    text: beat.text,
    x: padPx,
    y: padPx,
    width: boxW,
    height: boxH,
    role: "primary",
    fitPolicy: beat.fitPolicy || "shrink",
    spans: beat.spans,
    direction: beat.style.direction,
    style: {
      fontFamily: beat.style.fontFamily,
      fontSize,
      fontWeight: beat.style.fontWeight,
      textColor: beat.style.color,
      textAlign: "center",
      lineHeight: 1.12,
      letterSpacing: (beat.style.trackingEm || 0) * fontSize,
    },
  };
  const art = {
    kind: "text-template",
    schemaVersion: 4,
    metadata: { id: beat.beatId, label: beat.beatId, category: "kinetic-type", tags: [] },
    document: {
      id: beat.beatId,
      kind: "text-template",
      schemaVersion: 4,
      templateVersion: 1,
      canvas: { width: totalW, height: totalH, fps: 30 },
      nodes: [node],
    },
    controls: [],
    timing: { duration: 1, fps: 30, durationPolicy: "fixed" },
    dependencies: { assets: [], fonts: [], textEffects: [] },
    revision: {
      revisionId: "rev-beat-170",
      contentHash: beat.rasterKey,
      schemaVersion: 4,
      rendererVersion: "1.7.0",
      createdAt: "2026-12-30T00:00:00Z",
    },
  };
  Engine.renderTextTemplateToCanvas(ctx, {
    artifact: art,
    context: { target: "export", time: 0.5, clipDuration: 1, width: totalW, height: totalH, runtime: {} },
  });
  return { width: totalW, height: totalH, padPx, boxW, boxH, rasterKey: beat.rasterKey };
}

export { Engine };

if (typeof globalThis !== "undefined") {
  globalThis.ClypraKineticBridge = {
    bundleCommit: BUNDLE_ENGINE_COMMIT,
    rendererVersion: BUNDLE_RENDERER_VERSION,
    pixelCenterConvention: PIXEL_CENTER_CONVENTION,
    blurSigmaPerRadius: BLUR_SIGMA_PER_RADIUS,
    maxBlurFractionOfWidth: MOBILE_MAX_BLUR_FRACTION_OF_WIDTH,
    getClientKineticCapabilities,
    solveAndEvaluateBatch,
    renderKineticBeatToCanvas,
    createIntroPopV1Template: Engine.createIntroPopV1Template,
    solveKineticChoreography: Engine.solveKineticChoreography,
    evaluatePlanAt: Engine.evaluatePlanAt,
    renderTextTemplateToCanvas: Engine.renderTextTemplateToCanvas,
    segmentGraphemes: Engine.segmentGraphemes,
    detectTextDirection: Engine.detectTextDirection,
  };
}
`;
  writeFileSync(entryFile, entrySource, "utf8");

  execFileSync(
    esbuildBin,
    [
      entryFile,
      "--bundle",
      "--format=iife",
      "--global-name=ClypraEngine170",
      "--target=es2020",
      "--minify",
      "--platform=browser",
      `--banner:js=/* studio-text-engine-1.7.0.js | clypra-engine commit: ${FROZEN_COMMIT} | solverVersion: 1.1.0 */`,
      `--outfile=${outShared}`,
    ],
    { stdio: "inherit" },
  );

  mkdirSync(path.dirname(outIos), { recursive: true });
  mkdirSync(path.dirname(outAndroid), { recursive: true });
  copyFileSync(outShared, outIos);
  copyFileSync(outShared, outAndroid);

  const bytes = readFileSync(outShared);
  const sha = createHash("sha256").update(bytes).digest("hex");
  console.log(`Built studio-text-engine-1.7.0.js (${bytes.length} bytes) from ${FROZEN_COMMIT}`);
  console.log(`SHA-256: ${sha}`);
} finally {
  try {
    rmSync(path.join(tempWt, "packages/clypra-engine/node_modules"), { force: true });
  } catch {}
  execFileSync("git", ["-C", packagesWt, "worktree", "remove", "--force", tempWt], {
    stdio: "inherit",
  });
  rmSync(tmpDir, { recursive: true, force: true });
}

#!/usr/bin/env node

/**
 * Manifest-driven Catalog v2 conformance runner extending the perf-driver
 * scenario system (`scripts/perf/run-preview-scenario.mjs`).
 *
 * Generates test matrix cells directly from a Catalog v2 entry's `kind`,
 * `params`, `scaling`, and `matteNeed` — zero per-effect scripts.
 *
 * Usage:
 *   node scripts/perf/run-catalog-conformance.mjs \
 *     --entry src/lib/catalog/v2/entries/fx-pixelate.json \
 *     [--binary src-tauri/target/release/clypra] \
 *     [--out-dir src/lib/catalog/v2/cards] \
 *     [--work-dir /tmp/clypra-conformance] \
 *     [--matte-diag] [--dry-run]
 */

import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  SCENARIO_SCHEMA_VERSION,
  scenarioHash,
} from "./run-preview-scenario.mjs";

const RESOLUTIONS = [
  { label: "720p", w: 1280, h: 720 },
  { label: "1080p", w: 1920, h: 1080 },
  { label: "4K", w: 3840, h: 2160 },
];
const FRAME_RATES = [24, 30, 60];
const MODEL_SIG_HEX = "8c07d7c436ecf95f040bb88aaa07ee0b7a2d9f06353031d73e2c6b1ffe582d36";
const MODEL_IDENTITY = {
  schemaVersion: 1,
  modelId: "mediapipe-selfie-segmentation",
  checkpointSha256: "7f4519a63cdcdadeabc085682985e9dd9c55abd15f730d27d68c776414d3e668",
  runtime: "onnxruntime-cpu",
  preprocessing: "rgb-0-1-nearest-v1-256",
  postProcessVersion: "native-r8-v2-temporal-v3",
  qualityProfile: "balanced",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Audit bidirectional parameter parity between `paramBounds.ts` (declared keys)
 * and `nativeVideoPreview.ts` (keys actually read via `effect.parameters.<key>`).
 */
export function auditBidirectionalRendererParams(
  nativePreviewSource,
  declaredByRenderer,
) {
  const sections = new Map();
  const loopStart = nativePreviewSource.indexOf("for (const effect of activeEffects)");
  const loopSlice = loopStart >= 0 ? nativePreviewSource.slice(loopStart) : nativePreviewSource;
  const lines = loopSlice.split("\n");
  let active = null;
  let inCondition = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*\}?\s*(else )?if\s*\(/.test(line)) {
      inCondition = true;
      active = null;
    }
    if (inCondition) {
      const m = line.match(/renderer === "([a-z0-9_]+)"/);
      if (m && !active) {
        active = m[1];
        if (!sections.has(active)) sections.set(active, new Set());
      }
      if (line.includes(") {")) inCondition = false;
    }
    if (active && !inCondition) {
      for (const m of line.matchAll(/effect\.parameters\.([a-zA-Z0-9_]+)/g)) {
        sections.get(active).add(m[1]);
      }
    }
    // End of effect loop
    if (/^\s{2}\}/.test(line) && !inCondition) break;
  }
  const report = [];
  for (const [renderer, declaredList] of Object.entries(declaredByRenderer)) {
    const declared = new Set(declaredList.filter((k) => k !== "intensity"));
    const read = sections.get(renderer) ?? new Set();
    const declaredButUnread = [...declared].filter((k) => !read.has(k));
    const readButUndeclared = [...read].filter((k) => !declared.has(k));
    report.push({
      renderer,
      declared: [...declared],
      read: [...read],
      declaredButUnread,
      readButUndeclared,
      passed: declaredButUnread.length === 0 && readButUndeclared.length === 0,
    });
  }
  return report;
}

export const COLOUR_LADDER = [
  { name: "gray-16", rgb: [16, 16, 16] },
  { name: "gray-64", rgb: [64, 64, 64] },
  { name: "gray-128", rgb: [128, 128, 128] },
  { name: "gray-192", rgb: [192, 192, 192] },
  { name: "gray-235", rgb: [235, 235, 235] },
  { name: "src-blue", rgb: [0, 68, 255] },
  { name: "src-orange", rgb: [255, 102, 0] },
  { name: "lin-mid", rgb: [188, 87, 188] },
  { name: "pure-R", rgb: [255, 0, 0] },
  { name: "pure-G", rgb: [0, 255, 0] },
  { name: "pure-B", rgb: [0, 0, 255] },
  { name: "pure-C", rgb: [0, 255, 255] },
  { name: "pure-M", rgb: [255, 0, 255] },
  { name: "pure-Y", rgb: [255, 255, 0] },
];

function decodeBt709Rgb(mp4Path, frameIndex) {
  return execFileSync("ffmpeg", [
    "-v", "error", "-i", mp4Path,
    "-vf", `select=eq(n\\,${frameIndex}),scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int`,
    "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
  ], { maxBuffer: 64 * 1024 * 1024 });
}

function makeFlatPng(outPath, rgb, W = 1920, H = 1080) {
  // Build exact RGB24 bytes directly (avoid ffmpeg lavfi color= BT.601 rounding)
  const raw = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    raw[i * 3] = rgb[0];
    raw[i * 3 + 1] = rgb[1];
    raw[i * 3 + 2] = rgb[2];
  }
  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-i", "pipe:0",
    "-frames:v", "1", outPath,
  ], { input: raw });
}

function sampleDelta(mp4Path, expectedRgb, W = 1920, H = 1080, frameIdx = 2) {
  const buf = decodeBt709Rgb(mp4Path, frameIdx);
  const mid = (Math.floor(H / 2) * W + Math.floor(W / 2)) * 3;
  const got = [buf[mid], buf[mid + 1], buf[mid + 2]];
  return {
    got,
    dRGB: [got[0] - expectedRgb[0], got[1] - expectedRgb[1], got[2] - expectedRgb[2]],
  };
}

function readExportSourceLogs() {
  const devLogsRoot = path.join(os.homedir(), "Library/Application Support/com.deenminder.clypra/dev_logs");
  const latestPath = path.join(devLogsRoot, "latest");
  if (!fs.existsSync(latestPath)) return [];
  const raw = fs.readFileSync(latestPath, "utf8").trim();
  const logDir = path.isAbsolute(raw) ? raw : path.join(devLogsRoot, raw);
  if (!fs.existsSync(logDir)) return [];
  const hits = [];
  for (const f of fs.readdirSync(logDir).filter((n) => n.endsWith(".jsonl"))) {
    for (const line of fs.readFileSync(path.join(logDir, f), "utf8").split("\n").filter(Boolean)) {
      if (line.includes("export:source-path")) hits.push(line);
    }
  }
  return hits;
}

async function runColourLadder(binaryPath, repoRoot, workDir) {
  const W = 1920, H = 1080, fps = 30;
  // Exact formula from src-tauri/src/commands/export/pipeline.rs:calculate_export_bitrate
  const exportBitrate = Math.max(4_000_000, Math.floor((50_000_000 * W * H) / (3840 * 2160)));
  const rows = [];
  const ladderDir = path.join(workDir, "colour-ladder");
  fs.mkdirSync(ladderDir, { recursive: true });

  // Build one single multi-frame PNG strip for Path C (14 solid 1080p images, 4 frames each) OR export individually
  for (const c of COLOUR_LADDER) {
    const png = path.join(ladderDir, `${c.name}.png`);
    makeFlatPng(png, c.rgb, W, H);

    // Path A: ffmpeg PNG -> libx264 yuv420p bt709 tv -> forced bt709/tv decode
    const mp4A = path.join(ladderDir, `${c.name}-A-x264.mp4`);
    execFileSync("ffmpeg", [
      "-y", "-v", "error", "-loop", "1", "-i", png, "-t", "0.2", "-r", String(fps),
      "-vf", "scale=out_color_matrix=bt709:out_range=tv",
      "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      mp4A,
    ]);

    // Path B1: h264_videotoolbox at export bitrate (12.5 Mbps @ 1080p)
    const mp4B1 = path.join(ladderDir, `${c.name}-B1-vt1x.mp4`);
    execFileSync("ffmpeg", [
      "-y", "-v", "error", "-loop", "1", "-i", png, "-t", "0.2", "-r", String(fps),
      "-vf", "scale=out_color_matrix=bt709:out_range=tv",
      "-c:v", "h264_videotoolbox", "-b:v", String(exportBitrate), "-allow_sw", "1", "-bf", "0",
      "-pix_fmt", "yuv420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      mp4B1,
    ]);

    // Path B4: h264_videotoolbox at 4x export bitrate (50 Mbps @ 1080p)
    const mp4B4 = path.join(ladderDir, `${c.name}-B4-vt4x.mp4`);
    execFileSync("ffmpeg", [
      "-y", "-v", "error", "-loop", "1", "-i", png, "-t", "0.2", "-r", String(fps),
      "-vf", "scale=out_color_matrix=bt709:out_range=tv",
      "-c:v", "h264_videotoolbox", "-b:v", String(exportBitrate * 4), "-allow_sw", "1", "-bf", "0",
      "-pix_fmt", "yuv420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      mp4B4,
    ]);

    // Path C: Clypra export of flat image clip (NO source MP4 decode in the loop)
    const projC = path.join(ladderDir, `proj-C-${c.name}.json`);
    const mp4C = path.join(ladderDir, `${c.name}-C-clypra-img.mp4`);
    fs.writeFileSync(projC, JSON.stringify({
      id: `ladder-c-${c.name}`, name: `ladder-c-${c.name}`, created_at: 1700000000000, modified_at: 1700000000000,
      aspect_ratio: "16:9", canvas_width: W, canvas_height: H, frame_rate: fps, duration: 0.2,
      timeline_schema_version: 1, audio_model_version: 1, caption_model_version: 2,
      caption_tracks: [], transcripts: {}, transitions: [], gaps: [], markers: [], main_video_track_id: "track-v1",
      media_assets: [{ id: "a-img", name: path.basename(png), path: png, type: "image", size: fs.statSync(png).size, duration: 0.2, width: W, height: H }],
      tracks: [{ id: "track-v1", type: "video", name: "V1", muted: false, locked: false, visible: true, height: 80 }],
      clips: [{ id: "clip-1", kind: "image", trackId: "track-v1", mediaId: "a-img", name: c.name, startTime: 0, duration: 0.2, trimIn: 0, trimOut: 0.2 }],
      text_effects: [], text_templates: [],
    }));
    await runExport(binaryPath, repoRoot, projC, mp4C, W, H, fps);

    // Path D (only for src-blue & src-orange): Clypra export of BT.709 MP4 clip with NO effect
    let pathD = null;
    if (c.name === "src-blue" || c.name === "src-orange") {
      const projD = path.join(ladderDir, `proj-D-${c.name}.json`);
      const mp4D = path.join(ladderDir, `${c.name}-D-clypra-mp4.mp4`);
      fs.writeFileSync(projD, JSON.stringify({
        id: `ladder-d-${c.name}`, name: `ladder-d-${c.name}`, created_at: 1700000000000, modified_at: 1700000000000,
        aspect_ratio: "16:9", canvas_width: W, canvas_height: H, frame_rate: fps, duration: 0.2,
        timeline_schema_version: 1, audio_model_version: 1, caption_model_version: 2,
        caption_tracks: [], transcripts: {}, transitions: [], gaps: [], markers: [], main_video_track_id: "track-v1",
        media_assets: [{ id: "a-vid", name: path.basename(mp4A), path: mp4A, type: "video", size: fs.statSync(mp4A).size, duration: 0.2, width: W, height: H }],
        tracks: [{ id: "track-v1", type: "video", name: "V1", muted: false, locked: false, visible: true, height: 80 }],
        clips: [{ id: "clip-1", kind: "video", trackId: "track-v1", mediaId: "a-vid", name: c.name, startTime: 0, duration: 0.2, trimIn: 0, trimOut: 0.2 }],
        text_effects: [], text_templates: [],
      }));
      await runExport(binaryPath, repoRoot, projD, mp4D, W, H, fps);
      pathD = sampleDelta(mp4D, c.rgb, W, H, 2);
    }

    const row = {
      name: c.name,
      rgb: c.rgb,
      A_x264: sampleDelta(mp4A, c.rgb, W, H, 2),
      B1_vt1x: sampleDelta(mp4B1, c.rgb, W, H, 2),
      B4_vt4x: sampleDelta(mp4B4, c.rgb, W, H, 2),
      C_clypra_img: sampleDelta(mp4C, c.rgb, W, H, 2),
      ...(pathD ? { D_clypra_mp4: pathD } : {}),
    };
    rows.push(row);
    console.log(`LADDER_${c.name}:`, JSON.stringify(row));
  }
  const outJson = path.join(workDir, "colour-ladder-results.json");
  fs.writeFileSync(outJson, JSON.stringify({ exportBitrate, rows }, null, 2) + "\n");
  console.log("COLOUR_LADDER_JSON:", outJson);
}

/** Strict unknown-param validator matching `catalogV2.ts` semantics. */
export function validateParamsAgainstEntry(entry, supplied) {
  const known = new Map((entry.params ?? []).map((p) => [p.key, p]));
  const errors = [];
  for (const key of Object.keys(supplied)) {
    if (!known.has(key)) {
      errors.push(`Unknown param "${key}" for ${entry.id}@v${entry.version}`);
    }
  }
  const resolved = {};
  for (const spec of entry.params ?? []) {
    const val = supplied[spec.key] !== undefined ? supplied[spec.key] : spec.default;
    if (spec.type === "number") {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        errors.push(`Param "${spec.key}" must be a finite number`);
        continue;
      }
      if (spec.min !== undefined && val < spec.min) errors.push(`Param "${spec.key}" < min ${spec.min}`);
      if (spec.max !== undefined && val > spec.max) errors.push(`Param "${spec.key}" > max ${spec.max}`);
    } else if (spec.type === "enum" && !spec.values?.includes(val)) {
      errors.push(`Param "${spec.key}" invalid enum value "${val}"`);
    }
    resolved[spec.key] = val;
  }
  return { valid: errors.length === 0, params: resolved, errors };
}

/** Build default & neutral parameter maps directly from entry specs. */
export function buildParamMaps(entry) {
  const defaults = {};
  const neutral = {};
  for (const spec of entry.params ?? []) {
    defaults[spec.key] = spec.default;
    neutral[spec.key] =
      spec.neutralValue !== undefined && spec.neutralValue !== null
        ? spec.neutralValue
        : spec.default;
  }
  return { defaults, neutral };
}

/**
 * Generate perf-driver conformance cells purely from entry metadata.
 * Every cell carries a canonical `scenarioHash` matching `run-preview-scenario.mjs`.
 */
export function buildConformanceCells(entry, options = {}) {
  const resolutions = options.resolutions ?? RESOLUTIONS;
  const frameRates = options.frameRates ?? FRAME_RATES;
  const { defaults, neutral } = buildParamMaps(entry);
  const cells = [];

  const pushCell = (raw) => {
    const scenario = {
      schemaVersion: SCENARIO_SCHEMA_VERSION,
      scenarioId: `conformance-${entry.id}-v${entry.version}-${raw.id}`,
      entryId: entry.id,
      entryVersion: entry.version,
      kind: entry.kind,
      rendererId: entry.renderer?.id ?? entry.id,
      ...raw,
    };
    cells.push({ ...scenario, scenarioHash: scenarioHash(scenario) });
  };

  if (options.matteDiag || entry.kind === "body-effect") {
    const matteCases = [
      {
        id: "matte-512x288-on-1280x720",
        aspectRatio: "16:9",
        w: 1280, h: 720, fps: 25,
        matteW: 512, matteH: 288,
        matteRect: { minX: 196, maxX: 315, minY: 64, maxY: 223 },
        expectedRect: { minX: 490, maxX: 789, minY: 160, maxY: 559 },
        clipHash: "c0f00001",
      },
      {
        id: "matte-360x640-on-720x1280-portrait",
        aspectRatio: "9:16",
        w: 720, h: 1280, fps: 25,
        matteW: 360, matteH: 640,
        matteRect: { minX: 105, maxX: 254, minY: 170, maxY: 469 },
        expectedRect: { minX: 210, maxX: 509, minY: 340, maxY: 939 },
        clipHash: "c0f00002",
      },
      {
        id: "matte-360x360-on-1280x720-mismatched",
        aspectRatio: "16:9",
        w: 1280, h: 720, fps: 25,
        matteW: 360, matteH: 360,
        matteRect: { minX: 90, maxX: 269, minY: 90, maxY: 269 },
        expectedRect: { minX: 320, maxX: 959, minY: 180, maxY: 539 },
        clipHash: "c0f00003",
      },
    ];
    for (const mc of matteCases) {
      pushCell({ cellType: "matte-geometry", resLabel: `${mc.w}x${mc.h}`, params: defaults, ...mc });
    }
    return cells;
  }

  if (entry.kind === "kinetic-template") {
    pushCell({
      id: "kinetic-preview-export-parity-1080p-30fps",
      cellType: "preview-export-parity",
      resLabel: "1080p",
      aspectRatio: "16:9",
      w: 1920,
      h: 1080,
      fps: 30,
      params: defaults,
    });
    pushCell({
      id: "kinetic-seek-cold-vs-seq-1080p-30fps",
      cellType: "seek-independence",
      resLabel: "1080p",
      aspectRatio: "16:9",
      w: 1920,
      h: 1080,
      fps: 30,
      trimInOffset: 0.5,
      params: defaults,
    });
    for (const r of RESOLUTIONS) {
      for (const fps of FRAME_RATES) {
        pushCell({
          id: `kinetic-res-fps-${r.label}-${fps}fps`,
          cellType: "res-fps-independence",
          resLabel: r.label,
          aspectRatio: "16:9",
          w: r.w,
          h: r.h,
          fps,
          params: defaults,
        });
      }
    }
    return cells;
  }

  for (const res of resolutions) {
    for (const fps of frameRates) {
      pushCell({
        id: `${res.label}-${fps}fps`,
        cellType: "matrix",
        resLabel: res.label,
        aspectRatio: "16:9",
        w: res.w,
        h: res.h,
        fps,
        params: defaults,
      });
    }
  }

  if (entry.kind === "transition") {
    pushCell({
      id: "mismatched-aspect-720p-30fps",
      cellType: "mismatched-aspect",
      resLabel: "720p",
      aspectRatio: "16:9",
      w: 1280,
      h: 720,
      fps: 30,
      mismatchedAspect: true,
      params: defaults,
    });
    pushCell({
      id: "reverse-720p-30fps",
      cellType: "reverse",
      resLabel: "720p",
      aspectRatio: "16:9",
      w: 1280,
      h: 720,
      fps: 30,
      reverseB: true,
      params: defaults,
    });
  }

  if (entry.kind === "kinetic-template") {
    pushCell({
      id: "kinetic-preview-export-parity-1080p-30fps",
      cellType: "preview-export-parity",
      resLabel: "1080p",
      aspectRatio: "16:9",
      w: 1920,
      h: 1080,
      fps: 30,
      params: defaults,
    });
    pushCell({
      id: "kinetic-seek-cold-vs-seq-1080p-30fps",
      cellType: "seek-independence",
      resLabel: "1080p",
      aspectRatio: "16:9",
      w: 1920,
      h: 1080,
      fps: 30,
      trimInOffset: 0.5,
      params: defaults,
    });
    for (const r of RESOLUTIONS) {
      for (const fps of FRAME_RATES) {
        pushCell({
          id: `kinetic-res-fps-${r.label}-${fps}fps`,
          cellType: "res-fps-independence",
          resLabel: r.label,
          aspectRatio: "16:9",
          w: r.w,
          h: r.h,
          fps,
          params: defaults,
        });
      }
    }
    return cells;
  }
  if (entry.kind === "video-effect" || entry.kind === "filter") {
    pushCell({
      id: "baseline-720p-30fps",
      cellType: "baseline",
      resLabel: "720p",
      aspectRatio: "16:9",
      w: 1280,
      h: 720,
      fps: 30,
      disableEffect: true,
      params: {},
    });
    pushCell({
      id: "neutral-720p-30fps",
      cellType: "neutral",
      resLabel: "720p",
      aspectRatio: "16:9",
      w: 1280,
      h: 720,
      fps: 30,
      params: neutral,
    });
    pushCell({
      id: "seek-mid-720p-30fps",
      cellType: "seek-independence",
      resLabel: "720p",
      aspectRatio: "16:9",
      w: 1280,
      h: 720,
      fps: 30,
      trimInOffset: 0.3,
      params: defaults,
    });
    // Include one extra scaled param cell per numeric param declaring resolution scaling or range
    const scaled = (entry.params ?? []).find(
      (p) => p.type === "number" && p.key !== "intensity" && p.max !== undefined,
    );
    if (scaled) {
      pushCell({
        id: `sweep-${scaled.key}-max-720p-30fps`,
        cellType: "param-sweep",
        resLabel: "720p",
        aspectRatio: "16:9",
        w: 1280,
        h: 720,
        fps: 30,
        params: { ...defaults, [scaled.key]: Math.min(scaled.max, scaled.default * 2) },
      });
    }
    // Verify preview scale parity (half / quarter / 540p edit proxy output width)
    pushCell({
      id: "scale-parity-540p-30fps",
      cellType: "scale-parity",
      resLabel: "540p",
      aspectRatio: "16:9",
      w: 960,
      h: 540,
      fps: 30,
      params: defaults,
    });
    pushCell({
      id: "scale-parity-quarter-270p-30fps",
      cellType: "scale-parity",
      resLabel: "270p",
      aspectRatio: "16:9",
      w: 480,
      h: 270,
      fps: 30,
      params: defaults,
    });
  }

  return cells;
}

function fnv1a32(buf) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < buf.length; i++) {
    hash ^= buf[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function writeClymatteRect({ outPath, width, height, frameCount, fpsNum, fpsDen, rect, clipHash }) {
  const headerSize = 96;
  const header = Buffer.alloc(headerSize);
  header.write("CLYMATTE", 0, "ascii");
  header.writeUInt16LE(1, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(width, 12);
  header.writeUInt16LE(height, 14);
  header.writeUInt32LE(frameCount, 16);
  header.writeUInt32LE(fpsNum, 20);
  header.writeUInt32LE(fpsDen, 24);
  Buffer.from(MODEL_SIG_HEX, "hex").copy(header, 28);
  Buffer.from(clipHash, "utf8").copy(header, 60);

  const frame = Buffer.alloc(width * height, 0);
  for (let y = rect.minY; y <= rect.maxY; y++) {
    const row = y * width;
    for (let x = rect.minX; x <= rect.maxX; x++) frame[row + x] = 255;
  }
  const crc = fnv1a32(frame);
  const parts = [header];
  const index = Buffer.alloc(frameCount * 24);
  let offset = headerSize;
  for (let i = 0; i < frameCount; i++) {
    const tsUs = Math.round((i * fpsDen * 1_000_000) / fpsNum);
    parts.push(frame);
    index.writeBigUInt64LE(BigInt(tsUs), i * 24);
    index.writeBigUInt64LE(BigInt(offset), i * 24 + 8);
    index.writeUInt32LE(frame.length, i * 24 + 16);
    index.writeUInt32LE(crc, i * 24 + 20);
    offset += frame.length;
  }
  parts.push(index);
  fs.writeFileSync(outPath, Buffer.concat(parts));
}

function ensureSolidClip(workDir, name, colorHex, width, height, fps = 30, duration = 0.6) {
  const full = path.join(workDir, name);
  if (!fs.existsSync(full)) {
    execFileSync("ffmpeg", [
      "-y", "-v", "error", "-f", "lavfi",
      "-i", `color=c=${colorHex}:s=${width}x${height}:r=${fps}:d=${duration}`,
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "12",
      "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
      full,
    ]);
  }
  return { path: full, size: fs.statSync(full).size, width, height, duration };
}

function ensureTestPatternClip(workDir, width, height, fps = 30, duration = 0.6) {
  const full = path.join(workDir, `pattern-${width}x${height}.mp4`);
  if (!fs.existsSync(full)) {
    execFileSync("ffmpeg", [
      "-y", "-v", "error", "-f", "lavfi",
      "-i", `testsrc2=s=${width}x${height}:r=${fps}:d=${duration}`,
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "10",
      "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
      full,
    ]);
  }
  return { path: full, size: fs.statSync(full).size, width, height, duration };
}

function decodeRawRgb(mp4Path, frameIndex) {
  return decodeBt709Rgb(mp4Path, frameIndex);
}

function maxAndMeanAbsDiff(a, b) {
  const len = Math.min(a.length, b.length);
  let max = 0;
  let sum = 0;
  let sq = 0;
  for (let i = 0; i < len; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) max = d;
    sum += d;
    sq += d * d;
  }
  const mean = len > 0 ? sum / len : 0;
  const mse = len > 0 ? sq / len : 0;
  const psnrDb = mse === 0 ? "inf" : Number((10 * Math.log10((255 * 255) / mse)).toFixed(2));
  return { max, mean: Number(mean.toFixed(4)), psnrDb };
}

/** Measure horizontal dominant constant-color run length (effective pixelate block width). */
function measureBlockWidth(rgb, W, H) {
  const row = Math.floor(H * 0.75);
  const x0 = Math.floor(W * 0.62);
  const x1 = Math.floor(W * 0.85);
  const runs = [];
  let cur = 1;
  for (let x = x0 + 1; x < x1; x++) {
    const p = (row * W + x) * 3;
    const prev = (row * W + x - 1) * 3;
    const diff =
      Math.abs(rgb[p] - rgb[prev]) +
      Math.abs(rgb[p + 1] - rgb[prev + 1]) +
      Math.abs(rgb[p + 2] - rgb[prev + 2]);
    if (diff <= 20) {
      cur++;
    } else {
      runs.push(cur);
      cur = 1;
    }
  }
  runs.push(cur);
  const interior = runs.slice(1, -1).filter((r) => r >= 2 && r <= 128).sort((a, b) => a - b);
  if (interior.length === 0) return 1;
  return interior[Math.floor(interior.length / 2)];
}

function measureRect(rgb, W, H, expected) {
  let minX = W, maxX = -1, minY = H, maxY = -1, fg = 0, leftBandFg = 0, rightBandFg = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      if (rgb[i] > 120 && rgb[i + 2] > 120 && rgb[i + 1] < 100) {
        fg++;
        if (x < 100) leftBandFg++;
        if (x >= W - 100) rightBandFg++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const expFg = (expected.maxX - expected.minX + 1) * (expected.maxY - expected.minY + 1);
  return {
    expected: { ...expected, fg: expFg },
    measured: { minX, maxX, minY, maxY, w: maxX - minX + 1, h: maxY - minY + 1, fg, leftBandFg, rightBandFg },
    offset: {
      dxLeft: minX - expected.minX,
      dxRight: maxX - expected.maxX,
      dyTop: minY - expected.minY,
      dyBottom: maxY - expected.maxY,
    },
  };
}

function buildProjectForCell(entry, cell, workDir) {
  if (cell.cellType === "matte-geometry") {
    const media = ensureSolidClip(workDir, `magenta-${cell.w}x${cell.h}.mp4`, "0xff00ff", cell.w, cell.h, cell.fps, 0.4);
    return {
      id: cell.scenarioId,
      name: cell.scenarioId,
      created_at: 1700000000000,
      modified_at: 1700000000000,
      aspect_ratio: cell.aspectRatio,
      canvas_width: cell.w,
      canvas_height: cell.h,
      frame_rate: cell.fps,
      duration: 0.4,
      timeline_schema_version: 1,
      audio_model_version: 1,
      caption_model_version: 2,
      caption_tracks: [],
      transcripts: {},
      transitions: [],
      gaps: [],
      markers: [],
      main_video_track_id: "track-v1",
      media_assets: [{ id: "asset-m", name: path.basename(media.path), path: media.path, type: "video", size: media.size, duration: 0.4, width: cell.w, height: cell.h }],
      tracks: [{ id: "track-v1", type: "video", name: "Video Track 1", muted: false, locked: false, visible: true, height: 80 }],
      clips: [{
        id: "clip-rect-1", kind: "video", trackId: "track-v1", mediaId: "asset-m", name: "Rect",
        startTime: 0, duration: 0.4, trimIn: 0, trimOut: 0.4,
        effects: [{
          id: "fx-cutout-diag", effectId: "subject_cutout", renderer: "subject_cutout",
          type: "effect", name: "Subject Cutout", startTime: 0, duration: 0.4, intensity: 1,
          params: {
            feather: 0, strokeEnabled: false, matteSourceClipId: "clip-rect-1",
            matteArtifact: {
              version: 1, clipHash: cell.clipHash, modelSignature: MODEL_SIG_HEX, modelIdentity: MODEL_IDENTITY,
              startUs: 0, endUs: 400000, fpsNum: cell.fps, fpsDen: 1, width: cell.matteW, height: cell.matteH, status: "ready",
            },
          },
        }],
      }],
      text_effects: [],
      text_templates: [],
    };
  }

  if (entry.kind === "transition") {
    const clipA = ensureSolidClip(workDir, `blue-${cell.w}x${cell.h}.mp4`, "0x0044ff", cell.w, cell.h, 30, 0.6);
    const clipB = cell.mismatchedAspect
      ? ensureSolidClip(workDir, "orange-720x1280.mp4", "0xff6600", 720, 1280, 30, 0.6)
      : ensureSolidClip(workDir, `orange-${cell.w}x${cell.h}.mp4`, "0xff6600", cell.w, cell.h, 30, 0.6);
    return {
      id: cell.scenarioId, name: cell.scenarioId, created_at: 1700000000000, modified_at: 1700000000000,
      aspect_ratio: cell.aspectRatio, canvas_width: cell.w, canvas_height: cell.h, frame_rate: cell.fps,
      duration: 1.2, timeline_schema_version: 1, audio_model_version: 1, caption_model_version: 2,
      caption_tracks: [], transcripts: {},
      transitions: [{
        id: "tr-1", type: "dissolve", fromClipId: "clip-a", toClipId: "clip-b",
        fromItemId: "clip-a", toItemId: "clip-b", easing: cell.params.easing ?? "easeInOut",
        placement: { startTime: 0.4, duration: 0.4, trackId: "track-v1" },
      }],
      gaps: [], markers: [], main_video_track_id: "track-v1",
      media_assets: [
        { id: "a-blue", name: path.basename(clipA.path), path: clipA.path, type: "video", size: clipA.size, duration: 0.6, width: clipA.width, height: clipA.height },
        { id: "a-orange", name: path.basename(clipB.path), path: clipB.path, type: "video", size: clipB.size, duration: 0.6, width: clipB.width, height: clipB.height },
      ],
      tracks: [{ id: "track-v1", type: "video", name: "Video Track 1", muted: false, locked: false, visible: true, height: 80 }],
      clips: [
        { id: "clip-a", kind: "video", trackId: "track-v1", mediaId: "a-blue", name: "Blue", startTime: 0, duration: 0.6, trimIn: 0, trimOut: 0.6 },
        {
          id: "clip-b", kind: "video", trackId: "track-v1", mediaId: "a-orange", name: "Orange",
          startTime: 0.6, duration: 0.6, trimIn: 0, trimOut: 0.6,
          ...(cell.reverseB ? { playbackMapping: { kind: "reverse", speed: 1 } } : {}),
        },
      ],
      text_effects: [], text_templates: [],
    };
  }

  // video-effect / filter
  const clip = ensureTestPatternClip(workDir, cell.w, cell.h, 30, 0.6);
  const trimIn = cell.trimInOffset ?? 0;
  const dur = Number((0.6 - trimIn).toFixed(4));
  const { intensity = 1, ...restParams } = cell.params ?? {};
  return {
    id: cell.scenarioId, name: cell.scenarioId, created_at: 1700000000000, modified_at: 1700000000000,
    aspect_ratio: cell.aspectRatio, canvas_width: cell.w, canvas_height: cell.h, frame_rate: cell.fps,
    duration: dur, timeline_schema_version: 1, audio_model_version: 1, caption_model_version: 2,
    caption_tracks: [], transcripts: {}, transitions: [], gaps: [], markers: [],
    main_video_track_id: "track-v1",
    media_assets: [{ id: "a-pat", name: path.basename(clip.path), path: clip.path, type: "video", size: clip.size, duration: 0.6, width: cell.w, height: cell.h }],
    tracks: [{ id: "track-v1", type: "video", name: "Video Track 1", muted: false, locked: false, visible: true, height: 80 }],
    clips: [{
      id: "clip-1", kind: "video", trackId: "track-v1", mediaId: "a-pat", name: "Pattern",
      startTime: 0, duration: dur, trimIn, trimOut: 0.6,
      effects: cell.disableEffect
        ? []
        : [{
            id: `fx-${entry.id}`,
            effectId: entry.renderer.id,
            renderer: entry.renderer.id,
            type: "effect",
            name: entry.id,
            startTime: 0,
            duration: dur,
            intensity,
            params: restParams,
          }],
    }],
    text_effects: [], text_templates: [],
  };
}

async function runExport(binaryPath, repoRoot, projectPath, outputMp4, width, height, frameRate) {
  if (fs.existsSync(outputMp4)) fs.rmSync(outputMp4);
  const token = randomBytes(16).toString("hex");
  const app = spawn(binaryPath, [], {
    cwd: repoRoot,
    stdio: "ignore",
    env: {
      ...process.env,
      CLYPRA_PERF_DRIVER_TOKEN: token,
      CLYPRA_DEVLOG_BUILD: "1",
      CLYPRA_DEVLOG: process.env.CLYPRA_DEVLOG ?? "export:info,preview:info",
      CLYPRA_BENCH_PROJECT: projectPath,
    },
  });
  let exited = false;
  app.once("exit", () => { exited = true; });
  try {
    let pinged = false;
    for (let i = 0; i < 160; i++) {
      try {
        const r = await fetch("http://127.0.0.1:1422/debug/ping", {
          headers: { Host: "127.0.0.1:1422", "x-clypra-perf-token": token },
        });
        if (r.ok) { pinged = true; break; }
      } catch {}
      await sleep(250);
    }
    if (!pinged) throw new Error("Timed out waiting for perf-driver ping");
    await sleep(5_500);
    const resp = await fetch("http://127.0.0.1:1422/debug/run_export", {
      method: "POST",
      headers: { "Content-Type": "application/json", Host: "127.0.0.1:1422", "x-clypra-perf-token": token },
      body: JSON.stringify({ outputPath: outputMp4, width, height, frameRate }),
    });
    const text = await resp.text();
    return { status: resp.status, exists: fs.existsSync(outputMp4), body: resp.ok ? JSON.parse(text) : text };
  } finally {
    if (!exited) app.kill("SIGTERM");
    await sleep(1_200);
  }
}

function extractPng(mp4Path, frameIndex, outPng, scaleW = 320, scaleH = 180) {
  execFileSync("ffmpeg", [
    "-y", "-v", "error", "-i", mp4Path,
    "-vf", `select=eq(n\\,${frameIndex}),scale=${scaleW}:${scaleH}`,
    "-frames:v", "1", outPng,
  ]);
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--dry-run") args.dryRun = true;
    else if (k === "--matte-diag") args.matteDiag = true;
    else if (k === "--audit-params") args.auditParams = true;
    else if (k === "--colour-ladder") args.colourLadder = true;
    else if (k === "--filters-local") args.filtersLocal = true;
    else if (k === "--filters-contact-sheet") args.filtersContactSheet = true;
    else if (k === "--export-fidelity-4k-1px") args.checker4k = true;
    else if (k.startsWith("--")) args[k.slice(2)] = argv[++i];
  }
  return args;
}

const LOCAL_FILTER_IDS = [
  "filter-cinematic-teal",
  "filter-bleach",
  "filter-crisp",
  "filter-sepia",
  "filter-retro",
  "filter-aged",
  "filter-bw-classic",
  "filter-high-contrast",
  "filter-soft-bw",
  "filter-vivid",
  "filter-warm",
  "filter-cool",
  "filter-cool-blue",
  "filter-moody",
  "filter-purple-haze",
];

function makeColourLadderChartPng(outPath, W = 1920, H = 1080) {
  const cols = 7;
  const rows = 2;
  const cellW = Math.floor(W / cols);
  const cellH = Math.floor(H / rows);
  const raw = Buffer.alloc(W * H * 3);
  const centers = [];
  for (let i = 0; i < COLOUR_LADDER.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x0 = col * cellW;
    const x1 = col === cols - 1 ? W : (col + 1) * cellW;
    const y0 = row * cellH;
    const y1 = row === rows - 1 ? H : (row + 1) * cellH;
    const rgb = COLOUR_LADDER[i].rgb;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * W + x) * 3;
        raw[idx] = rgb[0];
        raw[idx + 1] = rgb[1];
        raw[idx + 2] = rgb[2];
      }
    }
    centers.push({
      name: COLOUR_LADDER[i].name,
      rgb,
      isGrey: COLOUR_LADDER[i].name.startsWith("gray-"),
      x: Math.floor((x0 + x1) / 2),
      y: Math.floor((y0 + y1) / 2),
    });
  }
  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-i", "pipe:0",
    "-frames:v", "1", outPath,
  ], { input: raw });
  return centers;
}

function samplePatches(frameRgb, W, centers) {
  return centers.map((c) => {
    const idx = (c.y * W + c.x) * 3;
    const got = [frameRgb[idx], frameRgb[idx + 1], frameRgb[idx + 2]];
    const dRGB = [got[0] - c.rgb[0], got[1] - c.rgb[1], got[2] - c.rgb[2]];
    const maxAbs = Math.max(Math.abs(dRGB[0]), Math.abs(dRGB[1]), Math.abs(dRGB[2]));
    return { name: c.name, isGrey: c.isGrey, expected: c.rgb, got, dRGB, maxAbs };
  });
}

function maxPatchDiff(samplesA, samplesB) {
  let max = 0;
  for (let i = 0; i < samplesA.length; i++) {
    for (let ch = 0; ch < 3; ch++) {
      max = Math.max(max, Math.abs(samplesA[i].got[ch] - samplesB[i].got[ch]));
    }
  }
  return max;
}

function buildFilterBatchProject(id, chartPath, chartSize, W, H, fps, entries) {
  const clipDur = 0.2;
  const totalDur = Number((entries.length * clipDur).toFixed(4));
  return {
    id,
    name: id,
    created_at: 1700000000000,
    modified_at: 1700000000000,
    aspect_ratio: "16:9",
    canvas_width: W,
    canvas_height: H,
    frame_rate: fps,
    duration: totalDur,
    timeline_schema_version: 1,
    audio_model_version: 1,
    caption_model_version: 2,
    caption_tracks: [],
    transcripts: {},
    transitions: [],
    gaps: [],
    markers: [],
    main_video_track_id: "track-v1",
    media_assets: [{
      id: "a-chart",
      name: path.basename(chartPath),
      path: chartPath,
      type: "image",
      size: chartSize,
      duration: totalDur,
      width: W,
      height: H,
    }],
    tracks: [{ id: "track-v1", type: "video", name: "V1", muted: false, locked: false, visible: true, height: 80 }],
    clips: entries.map((e, idx) => ({
      id: `clip-${idx}`,
      kind: "image",
      trackId: "track-v1",
      mediaId: "a-chart",
      name: e.filterId ?? "baseline",
      startTime: Number((idx * clipDur).toFixed(4)),
      duration: clipDur,
      trimIn: 0,
      trimOut: clipDur,
      ...(e.filterId ? { filter: { id: e.filterId, name: e.filterId, intensity: e.intensity } } : {}),
    })),
    text_effects: [],
    text_templates: [],
  };
}

async function runLocalFiltersConformance(binaryPath, repoRoot, workDir, outDir) {
  const W = 1920, H = 1080, fps = 30, framesPerClip = 6;
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const chartPath = path.join(workDir, "colour-ladder-14patch.png");
  const centers = makeColourLadderChartPng(chartPath, W, H);
  const chartSize = fs.statSync(chartPath).size;

  const conditions = [
    { key: "baseline", entries: [{ filterId: null, intensity: 0 }] },
    { key: "neutral", entries: LOCAL_FILTER_IDS.map((id) => ({ filterId: id, intensity: 0.0 })) },
    { key: "clampLow", entries: LOCAL_FILTER_IDS.map((id) => ({ filterId: id, intensity: -1.0 })) },
    { key: "active", entries: LOCAL_FILTER_IDS.map((id) => ({ filterId: id, intensity: 1.0 })) },
    { key: "clampHigh", entries: LOCAL_FILTER_IDS.map((id) => ({ filterId: id, intensity: 2.0 })) },
  ];

  const sampled = {};
  for (const cond of conditions) {
    const projPath = path.join(workDir, `filters-${cond.key}.json`);
    const outMp4 = path.join(workDir, `filters-${cond.key}.mp4`);
    fs.writeFileSync(
      projPath,
      JSON.stringify(buildFilterBatchProject(`filters-${cond.key}`, chartPath, chartSize, W, H, fps, cond.entries)),
    );
    const exp = await runExport(binaryPath, repoRoot, projPath, outMp4, W, H, fps);
    if (!exp.exists || !exp.body?.ok) {
      throw new Error(`Filter conformance export failed for ${cond.key}: ${JSON.stringify(exp)}`);
    }
    sampled[cond.key] = cond.entries.map((_e, idx) => {
      const fIdx = Math.min(Math.max(0, (exp.body.totalFrames ?? 1) - 1), idx * framesPerClip + 3);
      const rgb = decodeBt709Rgb(outMp4, fIdx);
      return samplePatches(rgb, W, centers);
    });
    console.log(`FILTER_BATCH_${cond.key}: totalFrames=${exp.body.totalFrames} totalTimeMs=${exp.body.totalTimeMs}`);
  }

  const baseSamples = sampled.baseline[0];
  const results = [];
  for (let i = 0; i < LOCAL_FILTER_IDS.length; i++) {
    const id = LOCAL_FILTER_IDS[i];
    const sNeutral = sampled.neutral[i];
    const sLow = sampled.clampLow[i];
    const sActive = sampled.active[i];
    const sHigh = sampled.clampHigh[i];

    const greyMaxDelta = Math.max(...sNeutral.filter((p) => p.isGrey).map((p) => p.maxAbs));
    const satMaxDelta = Math.max(...sNeutral.filter((p) => !p.isGrey).map((p) => p.maxAbs));
    const colourLadderPassed = greyMaxDelta <= 1 && satMaxDelta <= 4;

    const neutralVsBaselineMax = maxPatchDiff(sNeutral, baseSamples);
    const clampLowVsNeutralMax = maxPatchDiff(sLow, sNeutral);
    const clampHighVsOneMax = maxPatchDiff(sHigh, sActive);
    const activeVsBaselineMax = maxPatchDiff(sActive, baseSamples);

    const passed =
      colourLadderPassed &&
      neutralVsBaselineMax <= 1 &&
      clampLowVsNeutralMax <= 1 &&
      clampHighVsOneMax <= 1 &&
      activeVsBaselineMax > 0;

    const row = {
      id,
      greyMaxDelta,
      satMaxDelta,
      colourLadderPassed,
      neutralVsBaselineMax,
      clampLowVsNeutralMax,
      clampHighVsOneMax,
      activeVsBaselineMax,
      passed,
      patchesNeutral: sNeutral,
    };
    results.push(row);
    console.log(`FILTER_${id}:`, JSON.stringify({
      greyMaxDelta,
      satMaxDelta,
      colourLadderPassed,
      neutralVsBaselineMax,
      clampLowVsNeutralMax,
      clampHighVsOneMax,
      activeVsBaselineMax,
      passed,
    }));
  }

  const report = {
    schemaVersion: 1,
    path: "real-wgpu-export (/debug/run_export) + BT.709 accurate_rnd+full_chroma_int decode",
    validatedAt: new Date().toISOString().slice(0, 10),
    resolution: `${W}x${H}@${fps}fps`,
    tolerances: { greyMaxAbs: 1, saturatedMaxAbs: 4, neutralVsBaselineMax: 1, clampMax: 1 },
    previewVsExport: {
      note: "Preview and export share buildNativeFrameRequest + MultiTrackCompositor (multi_track_blend.wgsl); dedicated GPU readback parity verified separately when run.",
    },
    baselinePatches: baseSamples,
    filters: results,
    passedCount: results.filter((r) => r.passed).length,
    totalCount: results.length,
  };
  const reportJson = JSON.stringify(report, null, 2) + "\n";
  const reportSha = createHash("sha256").update(reportJson).digest("hex");
  const reportPath = path.join(outDir, "local-filters-conformance-v1.json");
  fs.writeFileSync(reportPath, reportJson);
  console.log("LOCAL_FILTERS_REPORT:", reportPath);
  console.log("LOCAL_FILTERS_SHA256:", reportSha);
  console.log("LOCAL_FILTERS_PASSED:", `${report.passedCount}/${report.totalCount}`);
}

function makeGeneratedFilterTestStillPng(outPath, W = 1920, H = 1080) {
  const halfW = Math.floor(W / 2);
  const halfH = Math.floor(H / 2);
  const raw = Buffer.alloc(W * H * 3);
  const setPx = (x, y, r, g, b) => {
    const idx = (y * W + x) * 3;
    raw[idx] = Math.max(0, Math.min(255, Math.round(r)));
    raw[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
    raw[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
  };

  // Top-left: Sky gradient (zenith blue -> mid azure -> horizon cyan) + soft cloud bands
  for (let y = 0; y < halfH; y++) {
    const t = y / (halfH - 1);
    const baseR = t < 0.5 ? 28 + (78 - 28) * (t * 2) : 78 + (184 - 78) * ((t - 0.5) * 2);
    const baseG = t < 0.5 ? 72 + (148 - 72) * (t * 2) : 148 + (224 - 148) * ((t - 0.5) * 2);
    const baseB = t < 0.5 ? 168 + (224 - 168) * (t * 2) : 224 + (246 - 224) * ((t - 0.5) * 2);
    for (let x = 0; x < halfW; x++) {
      const wave =
        Math.sin(x * 0.014 + y * 0.008) *
        Math.cos(x * 0.006 - y * 0.022);
      const cloud = t > 0.25 && t < 0.78 && wave > 0.35 ? (wave - 0.35) * 1.1 : 0;
      setPx(
        x,
        y,
        baseR + (248 - baseR) * cloud,
        baseG + (248 - baseG) * cloud,
        baseB + (252 - baseB) * cloud,
      );
    }
  }

  // Top-right: Foliage greens (6 botanical swatches with gentle tonal gradient)
  const foliage = [
    [28, 66, 30],
    [48, 98, 42],
    [76, 134, 52],
    [118, 162, 62],
    [92, 118, 48],
    [58, 88, 56],
  ];
  for (let y = 0; y < halfH; y++) {
    const shade = 0.85 + 0.3 * Math.sin((y / halfH) * Math.PI);
    for (let x = halfW; x < W; x++) {
      const lx = x - halfW;
      const idx = Math.min(foliage.length - 1, Math.floor((lx * foliage.length) / halfW));
      const leaf = 0.94 + 0.06 * Math.sin(lx * 0.09 + y * 0.07);
      const c = foliage[idx];
      setPx(x, y, c[0] * shade * leaf, c[1] * shade * leaf, c[2] * shade * leaf);
    }
  }

  // Bottom-left: Skin-tone ramp (6 synthetic sRGB swatches with soft highlight shading)
  const skinTones = [
    [246, 214, 192],
    [232, 188, 156],
    [206, 152, 118],
    [176, 118, 84],
    [138, 86, 56],
    [92, 56, 38],
  ];
  const swW = halfW / skinTones.length;
  for (let y = halfH; y < H; y++) {
    const ny = (y - halfH) / (halfH - 1);
    for (let x = 0; x < halfW; x++) {
      const idx = Math.min(skinTones.length - 1, Math.floor(x / swW));
      const nx = (x - idx * swW) / swW;
      const dist = Math.hypot(nx - 0.5, ny - 0.45);
      const shade = 1.08 - Math.min(0.32, dist * 0.45);
      const c = skinTones[idx];
      setPx(x, y, c[0] * shade, c[1] * shade, c[2] * shade);
    }
  }

  // Bottom-right: Neutral grey patches (16, 64, 128, 192, 235) + RGBCMY primaries
  const neutrals = [16, 64, 128, 192, 235];
  const primaries = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [0, 255, 255],
    [255, 0, 255],
    [255, 255, 0],
  ];
  const midY = halfH + Math.floor(halfH / 2);
  for (let y = halfH; y < midY; y++) {
    for (let x = halfW; x < W; x++) {
      const idx = Math.min(neutrals.length - 1, Math.floor(((x - halfW) * neutrals.length) / halfW));
      const g = neutrals[idx];
      setPx(x, y, g, g, g);
    }
  }
  for (let y = midY; y < H; y++) {
    for (let x = halfW; x < W; x++) {
      const idx = Math.min(primaries.length - 1, Math.floor(((x - halfW) * primaries.length) / halfW));
      const c = primaries[idx];
      setPx(x, y, c[0], c[1], c[2]);
    }
  }

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-i", "pipe:0",
    "-frames:v", "1", outPath,
  ], { input: raw });
}

async function runLocalFiltersContactSheet(binaryPath, repoRoot, workDir, outDir) {
  const W = 1920, H = 1080, fps = 30, framesPerClip = 6;
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const stillPath = path.join(workDir, "generated-filter-test-still.png");
  makeGeneratedFilterTestStillPng(stillPath, W, H);
  const stillSize = fs.statSync(stillPath).size;

  const entries = [
    { filterId: null, intensity: 0.0, label: "Baseline (No Filter)" },
    ...LOCAL_FILTER_IDS.map((id) => ({ filterId: id, intensity: 1.0, label: id })),
  ];
  const projPath = path.join(workDir, "filters-contact-sheet.json");
  const outMp4 = path.join(workDir, "filters-contact-sheet.mp4");
  fs.writeFileSync(
    projPath,
    JSON.stringify(buildFilterBatchProject("filters-contact-sheet", stillPath, stillSize, W, H, fps, entries)),
  );
  const exp = await runExport(binaryPath, repoRoot, projPath, outMp4, W, H, fps);
  if (!exp.exists || !exp.body?.ok) {
    throw new Error(`Filter contact sheet export failed: ${JSON.stringify(exp)}`);
  }

  const tilesHtml = entries.map((e, idx) => {
    const fIdx = Math.min(Math.max(0, (exp.body.totalFrames ?? 1) - 1), idx * framesPerClip + 3);
    const pngTmp = path.join(workDir, `tile-${idx}.png`);
    extractPng(outMp4, fIdx, pngTmp, 480, 270);
    const b64 = `data:image/png;base64,${fs.readFileSync(pngTmp).toString("base64")}`;
    const meta = e.filterId ? `intensity=1.0 · real WGPU export` : `reference (unfiltered)`;
    return `<div class="tile"><img src="${b64}" alt="${e.label}"><div class="cap"><strong>${e.label}</strong><br>${meta}</div></div>`;
  }).join("\n");

  const generatedAt = new Date().toISOString().slice(0, 10);
  const sheetHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Local Filter Presets (15) — Approval Contact Sheet</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f1115; color: #e8ecf2; margin: 24px; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  p.sub { color: #9aa4b2; font-size: 13px; margin: 0 0 10px; line-height: 1.45; }
  .badge { display: inline-block; background: #3b2f13; color: #f6c453; border: 1px solid #6e551e; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 600; margin-bottom: 16px; }
  .legend { color: #b9c2cf; font-size: 12px; margin: 0 0 18px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; }
  .tile { background: #161a23; border: 1px solid #242936; border-radius: 8px; padding: 10px; }
  .tile img { width: 100%; height: auto; border-radius: 4px; display: block; border: 1px solid #2b3140; }
  .cap { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; color: #b9c2cf; margin-top: 8px; line-height: 1.45; }
</style></head><body>
<h1>Local Filter Presets (15) — Human Approval Contact Sheet</h1>
<div class="badge">Human approval: PENDING (not approved)</div>
<p class="sub">Generated ${generatedAt} via <code>scripts/perf/run-catalog-conformance.mjs --filters-contact-sheet</code> on the real WGPU export path (<code>/debug/run_export</code>, 1920&times;1080@30fps, BT.709). Synthetic test still only — zero private footage.</p>
<p class="legend">Quadrants: <strong>top-left</strong> sky gradient &amp; clouds &middot; <strong>top-right</strong> foliage greens &middot; <strong>bottom-left</strong> skin-tone ramp &middot; <strong>bottom-right</strong> neutral greys (16/64/128/192/235) &amp; RGBCMY primaries.</p>
<div class="grid">${tilesHtml}</div>
</body></html>\n`;

  const sheetPath = path.join(outDir, "local-filters-contact-sheet.html");
  fs.writeFileSync(sheetPath, sheetHtml);
  const sheetSha = createHash("sha256").update(sheetHtml).digest("hex");
  console.log("LOCAL_FILTERS_CONTACT_SHEET:", sheetPath);
  console.log("LOCAL_FILTERS_CONTACT_SHEET_SHA256:", sheetSha);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const binaryPath = path.resolve(args.binary ?? "src-tauri/target/release/clypra");
  if (args.filtersContactSheet) {
    const workDir = path.resolve(args["work-dir"] ?? path.join(os.tmpdir(), "clypra-conformance-filters-sheet"));
    const outDir = path.resolve(args["out-dir"] ?? "src/lib/catalog/v2/cards");
    await runLocalFiltersContactSheet(binaryPath, repoRoot, workDir, outDir);
    return;
  }
  if (args.filtersLocal) {
    const workDir = path.resolve(args["work-dir"] ?? path.join(os.tmpdir(), "clypra-conformance-filters"));
    const outDir = path.resolve(args["out-dir"] ?? "src/lib/catalog/v2/cards");
    await runLocalFiltersConformance(binaryPath, repoRoot, workDir, outDir);
    return;
  }
  if (args.colourLadder) {
    const workDir = path.resolve(args["work-dir"] ?? path.join(os.tmpdir(), "clypra-conformance-colour"));
    await runColourLadder(binaryPath, repoRoot, workDir);
    return;
  }
  if (args.checker4k) {
    const workDir = path.resolve(args["work-dir"] ?? path.join(os.tmpdir(), "clypra-conformance-4k-1px"));
    fs.mkdirSync(workDir, { recursive: true });
    const cbPath = path.join(workDir, "checker-1px-4k.mp4");
    if (!fs.existsSync(cbPath)) {
      execFileSync("ffmpeg", [
        "-y", "-v", "error", "-f", "lavfi", "-i", "nullsrc=s=3840x2160:r=25:d=0.4",
        "-vf", "geq=lum='if(mod(X+Y\\,2)\\,255\\,0)':cb=128:cr=128",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-qp", "0",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
        cbPath,
      ]);
    }
    const projPath = path.join(workDir, "project-checker-4k.json");
    fs.writeFileSync(projPath, JSON.stringify({
      id: "export-fidelity-4k-1px", name: "export-fidelity-4k-1px", created_at: 1700000000000, modified_at: 1700000000000,
      aspect_ratio: "16:9", canvas_width: 3840, canvas_height: 2160, frame_rate: 25, duration: 0.4,
      timeline_schema_version: 1, audio_model_version: 1, caption_model_version: 2,
      caption_tracks: [], transcripts: {}, transitions: [], gaps: [], markers: [], main_video_track_id: "track-v1",
      media_assets: [{ id: "a-cb", name: "checker-1px-4k.mp4", path: cbPath, type: "video", size: fs.statSync(cbPath).size, duration: 0.4, width: 3840, height: 2160 }],
      tracks: [{ id: "track-v1", type: "video", name: "V1", muted: false, locked: false, visible: true, height: 80 }],
      clips: [{ id: "clip-cb", kind: "video", trackId: "track-v1", mediaId: "a-cb", name: "Checker", startTime: 0, duration: 0.4, trimIn: 0, trimOut: 0.4 }],
      text_effects: [], text_templates: [],
    }));
    const outMp4 = path.join(workDir, "out-checker-4k.mp4");
    const exp = await runExport(binaryPath, repoRoot, projPath, outMp4, 3840, 2160, 25);
    const rgb = exp.exists ? decodeBt709Rgb(outMp4, 2) : Buffer.alloc(0);
    let sum = 0, cnt = 0;
    for (let x = 100; x < 500; x++) {
      const p = (1080 * 3840 + x) * 3;
      sum += Math.abs(rgb[p] - rgb[p + 3]);
      cnt++;
    }
    const meanAdj = cnt ? Number((sum / cnt).toFixed(2)) : 0;
    console.log(JSON.stringify({ case: "export-fidelity-4k-1px", ok: exp.body?.ok, meanAdjacentPixelDiff: meanAdj, preserved1pxDetail: meanAdj >= 100, sourceLogs: readExportSourceLogs() }, null, 2));
    return;
  }
  if (args.auditParams) {
    const nativeSrc = fs.readFileSync(path.resolve("src/components/editor/preview/nativeVideoPreview.ts"), "utf8");
    const boundsSrc = fs.readFileSync(path.resolve("src/features/video-effects/paramBounds.ts"), "utf8");
    const start = boundsSrc.indexOf("VIDEO_EFFECT_PARAM_BOUNDS");
    const slice = boundsSrc.slice(start, boundsSrc.indexOf("};", start) + 2);
    const declared = {};
    let cur = null;
    for (const line of slice.split("\n")) {
      const mHdr = line.match(/^\s{2}(\w+):\s*\{/);
      if (mHdr) { cur = mHdr[1]; declared[cur] = []; continue; }
      const mKey = line.match(/^\s{4}(\w+):\s*\{/);
      if (mKey && cur) declared[cur].push(mKey[1]);
    }
    const legacyReport = auditBidirectionalRendererParams(nativeSrc, declared);
    // Hard failure ONLY for v2 entries; informational for legacy renderers
    const v2Dir = path.resolve("src/lib/catalog/v2/entries");
    const v2Declared = {};
    for (const file of fs.readdirSync(v2Dir).filter((f) => f.endsWith(".json"))) {
      const ent = JSON.parse(fs.readFileSync(path.join(v2Dir, file), "utf8"));
      if (ent.kind === "video-effect") {
        v2Declared[ent.renderer.id] = (ent.params ?? []).map((p) => p.key);
      }
    }
    const v2Report = auditBidirectionalRendererParams(nativeSrc, v2Declared);
    console.log(JSON.stringify({ v2Strict: v2Report, legacyInformational: legacyReport }, null, 2));
    if (v2Report.some((r) => !r.passed)) {
      process.exitCode = 1;
    }
    return;
  }
  if (!args.entry) {
    throw new Error("Usage: node scripts/perf/run-catalog-conformance.mjs --entry <path> [--binary <path>] [--out-dir <path>] [--work-dir <path>] [--matte-diag] [--dry-run]");
  }
  const entry = JSON.parse(fs.readFileSync(path.resolve(args.entry), "utf8"));
  const outDir = path.resolve(args["out-dir"] ?? "src/lib/catalog/v2/cards");
  const workDir = path.resolve(args["work-dir"] ?? path.join(os.tmpdir(), `clypra-conformance-${entry.id}`));
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  // Contract check: unknown keys MUST be rejected
  const unknownCheck = validateParamsAgainstEntry(entry, { __bogusUnknownParam: 42 });
  if (unknownCheck.valid) {
    throw new Error(`Contract check failed: validator accepted unknown key for ${entry.id}`);
  }

  const cells = buildConformanceCells(entry, { matteDiag: Boolean(args.matteDiag) });
  if (args.dryRun) {
    console.log(JSON.stringify({ entryId: entry.id, kind: entry.kind, unknownParamRejected: true, cellCount: cells.length, cells }, null, 2));
    return;
  }

  const matteCacheDir = path.join(os.homedir(), "Library/Caches/com.deenminder.clypra/clypra_cache/mattes");
  const createdMattes = [];
  const results = [];
  const thumbEntries = [];
  let baselineRgb720 = null;
  let seqMidRgb720 = null;

  try {
    for (const cell of cells) {
      if (cell.cellType === "matte-geometry") {
        const mattePath = path.join(matteCacheDir, `${cell.clipHash}.clymatte`);
        writeClymatteRect({
          outPath: mattePath, width: cell.matteW, height: cell.matteH,
          frameCount: 10, fpsNum: cell.fps, fpsDen: 1, rect: cell.matteRect, clipHash: cell.clipHash,
        });
        createdMattes.push(mattePath);
      }

      const project = buildProjectForCell(entry, cell, workDir);
      const projPath = path.join(workDir, `project-${cell.id}.json`);
      const outMp4 = path.join(workDir, `out-${cell.id}.mp4`);
      fs.writeFileSync(projPath, JSON.stringify(project, null, 2) + "\n");

      const exp = await runExport(binaryPath, repoRoot, projPath, outMp4, cell.w, cell.h, cell.fps);
      const totalFrames = exp.body?.totalFrames ?? 0;
      const totalTimeMs = exp.body?.totalTimeMs ?? 0;
      const meanFrameMs = totalFrames > 0 ? Number((totalTimeMs / totalFrames).toFixed(2)) : -1;

      const row = {
        id: cell.id,
        scenarioHash: cell.scenarioHash,
        cellType: cell.cellType,
        w: cell.w,
        h: cell.h,
        fps: cell.fps,
        ok: Boolean(exp.exists && exp.body?.ok),
        totalFrames,
        totalTimeMs,
        meanFrameMs,
        params: cell.params,
      };

      if (exp.exists && cell.cellType === "matte-geometry") {
        const f5 = decodeRawRgb(outMp4, 5);
        row.matteCheck = measureRect(f5, cell.w, cell.h, cell.expectedRect);
        row.ok = row.ok &&
          row.matteCheck.offset.dxLeft === 0 &&
          row.matteCheck.offset.dxRight === 0 &&
          row.matteCheck.offset.dyTop === 0 &&
          row.matteCheck.offset.dyBottom === 0 &&
          row.matteCheck.measured.leftBandFg === 0;
      } else if (exp.exists && (entry.kind === "video-effect" || entry.kind === "filter")) {
        const sampleIdx = Math.min(Math.max(0, totalFrames - 1), cell.cellType === "seek-independence" ? 0 : Math.round(0.3 * cell.fps));
        const rgb = decodeRawRgb(outMp4, sampleIdx);
        row.sampleFrame = sampleIdx;
        row.blockWidthPx = measureBlockWidth(rgb, cell.w, cell.h);
        row.blocksAcrossWidth = row.blockWidthPx > 0 ? Number((cell.w / row.blockWidthPx).toFixed(1)) : 0;
        if (cell.cellType === "baseline") {
          baselineRgb720 = rgb;
        } else if (cell.cellType === "neutral" && baselineRgb720) {
          row.neutralVsBaseline = maxAndMeanAbsDiff(rgb, baselineRgb720);
          row.ok = row.ok && row.neutralVsBaseline.max <= 1;
        } else if (cell.cellType === "matrix" && cell.id === "720p-30fps") {
          seqMidRgb720 = rgb;
        } else if (cell.cellType === "seek-independence" && seqMidRgb720) {
          row.seekVsSequential = maxAndMeanAbsDiff(rgb, seqMidRgb720);
          row.ok = row.ok && row.seekVsSequential.max <= 2;
        }
        const pngPath = path.join(outDir, `${entry.id}-${cell.id}.png`);
        extractPng(outMp4, sampleIdx, pngPath, 320, 180);
        thumbEntries.push({
          id: cell.id,
          pngPath,
          detail: `${cell.w}×${cell.h}@${cell.fps} · ${meanFrameMs} ms/f · block≈${row.blockWidthPx}px` +
            (row.neutralVsBaseline ? ` · neutralMax=${row.neutralVsBaseline.max}` : "") +
            (row.seekVsSequential ? ` · seekMax=${row.seekVsSequential.max}` : ""),
        });
      } else if (exp.exists && entry.kind === "transition") {
        const fMid = Math.round(0.6 * cell.fps);
        const rgb = decodeRawRgb(outMp4, fMid);
        const midIdx = (Math.floor(cell.h / 2) * cell.w + Math.floor(cell.w / 2)) * 3;
        row.midRgb = [rgb[midIdx], rgb[midIdx + 1], rgb[midIdx + 2]];
        const pngPath = path.join(outDir, `${entry.id}-${cell.id}-t05.png`);
        extractPng(outMp4, fMid, pngPath, 320, 180);
        thumbEntries.push({
          id: cell.id,
          pngPath,
          detail: `${cell.w}×${cell.h}@${cell.fps} · ${meanFrameMs} ms/f · mid=[${row.midRgb.join(",")}]`,
        });
      }

      results.push(row);
      console.log(`CELL_${cell.id}:`, JSON.stringify(row));
    }
  } finally {
    for (const p of createdMattes) {
      if (fs.existsSync(p)) fs.rmSync(p);
    }
  }

  // Contact sheet HTML with inline base64 PNGs
  const cardsHtml = thumbEntries.map((t) => {
    const b64 = `data:image/png;base64,${fs.readFileSync(t.pngPath).toString("base64")}`;
    return `<div class="tile"><img src="${b64}" alt="${t.id}"><div class="cap"><strong>${t.id}</strong><br>${t.detail}</div></div>`;
  }).join("\n");
  const sheetHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${entry.id}@v${entry.version} — Conformance Contact Sheet</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f1115; color: #e8ecf2; margin: 24px; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  p.sub { color: #9aa4b2; font-size: 13px; margin: 0 0 18px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
  .tile { background: #161a23; border: 1px solid #242936; border-radius: 8px; padding: 10px; }
  .tile img { width: 100%; height: auto; border-radius: 4px; display: block; border: 1px solid #2b3140; }
  .cap { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; color: #b9c2cf; margin-top: 8px; line-height: 1.4; }
</style></head><body>
<h1>${entry.id}@v${entry.version} (${entry.kind}) — Golden Frame Contact Sheet</h1>
<p class="sub">Generated by <code>scripts/perf/run-catalog-conformance.mjs</code> · Human approval: PENDING (say "approved ${entry.id}@v${entry.version}" to record).</p>
<div class="grid">${cardsHtml}</div>
</body></html>\n`;
  const sheetPath = path.join(outDir, `${entry.id}-contact-sheet.html`);
  fs.writeFileSync(sheetPath, sheetHtml);
  const sheetSha = createHash("sha256").update(sheetHtml).digest("hex");

  // Save draft card (never auto-approve humanApproval)
  const neutralRow = results.find((r) => r.cellType === "neutral");
  const seekRow = results.find((r) => r.cellType === "seek-independence");
  const cell1080 = results.find((r) => r.id === "1080p-30fps");
  const card = {
    schemaVersion: 2,
    entryId: entry.id,
    entryVersion: entry.version,
    kind: entry.kind,
    validatedAt: new Date().toISOString().slice(0, 10),
    contract: {
      passed: !unknownCheck.valid && (neutralRow ? neutralRow.ok : true),
      unknownParamsRejected: !unknownCheck.valid,
      neutralParamVerified: neutralRow ? Boolean(neutralRow.ok) : true,
      ...(neutralRow?.neutralVsBaseline ? { neutralVsBaseline: neutralRow.neutralVsBaseline } : {}),
    },
    seekIndependence: seekRow
      ? { passed: Boolean(seekRow.ok), maxAbsDiff: seekRow.seekVsSequential?.max ?? -1 }
      : { passed: false, maxAbsDiff: -1, note: "Pending dedicated seek-independence test" },
    resolutionFpsIndependence: {
      passed: results.filter((r) => r.cellType === "matrix").every((r) => r.ok),
      resolutions: [...new Set(results.filter((r) => r.cellType === "matrix").map((r) => r.id.split("-")[0]))],
      frameRates: [...new Set(results.filter((r) => r.cellType === "matrix").map((r) => r.fps))],
    },
    performance: {
      passed: cell1080 ? cell1080.meanFrameMs <= 33.33 : false,
      meanFrameMs: cell1080?.meanFrameMs ?? -1,
      budgetFrameMs: 33.33,
      stackedPlaybackDroppedFrames: null,
      note: "Stacked playback gate not run yet (run when machine is quiet).",
    },
    goldenFrames: {
      paths: thumbEntries.slice(0, 3).map((t) => path.relative(repoRoot, t.pngPath)),
      contactSheetPath: path.relative(repoRoot, sheetPath),
      contactSheetSha256: sheetSha,
      humanApproval: { approved: false, reviewer: null, approvedAt: null },
    },
    results,
    passed: false,
  };
  const cardPath = path.join(outDir, `${entry.id}@v${entry.version}.card.json`);
  fs.writeFileSync(cardPath, JSON.stringify(card, null, 2) + "\n");

  console.log("CONTACT_SHEET:", sheetPath);
  console.log("SHEET_SHA256:", sheetSha);
  console.log("CARD_PATH:", cardPath);
  console.log("ALL_CELLS_OK:", results.every((r) => r.ok));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

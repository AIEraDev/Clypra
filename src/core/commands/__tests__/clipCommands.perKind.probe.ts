/**
 * PART B — per-clip-kind context menu probe.
 *
 * Runtime probe that feeds a minimal clip mock of every clip kind through the
 * REAL `clipCommands` registry (the same registry `ClipContextMenu` renders via
 * `useClipCommands`) and records, per command: label, isVisible(ctx) result and
 * isEnabled(ctx) result.
 *
 * Running this probe writes `docs/audits/context-menu/per-kind-matrix.md` when
 * `CLYPRA_PROBE_WRITE_MATRIX=1` is set, and always logs the per-kind results
 * for "Bake Subject Mask" and "Relink Media" — the two rows the audit needed to
 * resolve with real output. The trailing assertions double as the regression
 * guard for per-kind visibility gating (audio commands, detachAudio, relink).
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clipCommands } from "../clipCommands";
import type { ClipCommandContext } from "../types";
import {
  AUDIO_CAPABLE_KINDS,
  RELINKABLE_KINDS,
} from "@/core/media/mediaAudioDetection";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";
import type { Clip, ClipKind, Track } from "@/types";

vi.mock("@/lib/toast", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));
vi.mock("@/hooks/usePlaybackClock", () => ({
  getPlaybackClock: () => ({ time: 5 }),
}));

const track: Track = {
  id: "track-v1",
  type: "video",
  name: "Video 1",
  muted: false,
  locked: false,
  visible: true,
  height: 68,
};

/** Kinds whose mediaId points at a relinkable filesystem-backed asset.
 * Imported from mediaAudioDetection.ts (single source of truth). */
const FILEBACKED_KINDS = RELINKABLE_KINDS;

function clipOfKind(kind: ClipKind): Clip {
  const base: Record<string, unknown> = {
    id: `clip-${kind}`,
    trackId: "track-v1",
    startTime: 2,
    duration: 10, // 2s..12s, playhead at 5s is inside the clip
    trimIn: 0,
    trimOut: 10,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    opacity: 1,
    rotation: 0,
    volume: 1,
    kind,
  };
  // mediaId: present for file-backed kinds AND for preset-backed effect kinds
  // (mirrors production clips, where video-effect/body-effect/animated-overlay
  // carry a preset id in mediaId — audit finding F5).
  const mediaId = FILEBACKED_KINDS.has(kind)
    ? `asset-${kind}`
    : ["video-effect", "body-effect", "animated-overlay"].includes(kind)
      ? `preset-${kind}`
      : undefined;
  if (mediaId) base.mediaId = mediaId;
  if (kind === "text" || kind === "text-template") base.text = "Hello";
  if (kind === "filter" || kind === "video-effect" || kind === "body-effect") {
    base.name = `${kind}-preset`;
    base.intensity = 0.5;
  }
  if (kind === "video-effect" || kind === "body-effect") {
    base.renderer = `${kind}-renderer`;
    base.params = {};
  }
  if (kind === "animated-overlay") {
    base.name = "overlay-preset";
    base.sourceUrl = "/tmp/overlay.webm";
    base.blendMode = "normal";
    base.loop = true;
  }
  if (kind === "smart-overlay") {
    base.overlayType = "lower-third";
    base.content = {};
    base.style = {};
  }
  return base as unknown as Clip;
}

const PROBE_KINDS: ClipKind[] = [
  "video",
  "audio",
  "image",
  "text",
  "text-template",
  "sticker",
  "filter",
  "video-effect",
  "body-effect",
  "animated-overlay",
  "smart-overlay",
  "compound",
];

const probeClips = PROBE_KINDS.map(clipOfKind);

interface ProbeRow {
  kind: ClipKind;
  id: string;
  label: string;
  visible: boolean;
  enabled: boolean;
}

function ctxFor(kind: ClipKind): ClipCommandContext {
  return {
    selectedClipIds: [`clip-${kind}`],
    clickedClipId: `clip-${kind}`,
    clickedTrackId: "track-v1",
    playheadTime: 5,
    clips: probeClips,
    tracks: [track],
  };
}

function runProbe(): ProbeRow[] {
  const rows: ProbeRow[] = [];
  for (const kind of PROBE_KINDS) {
    const ctx = ctxFor(kind);
    for (const command of clipCommands) {
      const visible = command.isVisible(ctx);
      rows.push({
        kind,
        id: command.id,
        label: command.label,
        visible,
        // enabled records the raw isEnabled result only when the command is visible;
        // invisible commands are skipped so the column isn't misleadingly false.
        enabled: visible ? command.isEnabled(ctx) : false,
      });
    }
  }
  return rows;
}

function renderMatrix(rows: ProbeRow[]): string {
  const lines: string[] = [
    "# Per-Clip-Kind Context Menu Matrix",
    "",
    "**Source of truth:** `src/core/commands/clipCommands.ts` evaluated at runtime by",
    "`src/core/commands/__tests__/clipCommands.perKind.probe.ts` (real registry, real store mocks,",
    "playhead at 5s inside a 2s–12s clip on an unlocked video track).",
    "",
    "Every row below is the literal `isVisible(ctx)` / `isEnabled(ctx)` result recorded by the probe",
    "run — no values were hand-written. Verification column is therefore `verified by run` for all rows.",
    "",
    "**Note on the `isEnabled` column:** it records `isEnabled(ctx)` only when `isVisible(ctx)` is true",
    "(invisible commands are not evaluated for enabled state, printed as `—`).",
    "",
    "| Clip kind | Commands visible | Commands enabled |",
    "|---|---|---|",
  ];
  for (const kind of PROBE_KINDS) {
    const kindRows = rows.filter((r) => r.kind === kind);
    lines.push(
      `| \`${kind}\` | ${kindRows.filter((r) => r.visible).length} | ${kindRows.filter((r) => r.enabled).length} |`,
    );
  }
  lines.push("");
  for (const kind of PROBE_KINDS) {
    const kindRows = rows.filter((r) => r.kind === kind);
    lines.push(`## Clip kind: \`${kind}\``, "");
    lines.push(
      "| Command ID | Label | isVisible (run) | isEnabled when visible (run) | Verification |",
    );
    lines.push("|---|---|---|---|---|");
    for (const row of kindRows) {
      const enabledCell = row.visible ? String(row.enabled) : "—";
      lines.push(
        `| \`${row.id}\` | ${row.label} | ${row.visible} | ${enabledCell} | verified by run |`,
      );
    }
    lines.push("");
  }
  lines.push("## Focus rows resolved by run output", "");
  lines.push(
    "| Clip kind | `clip.bakeSubjectMask` isVisible | `clip.relinkMedia` isVisible | Verification |",
  );
  lines.push("|---|---|---|---|");
  for (const kind of PROBE_KINDS) {
    const bake = rows.find(
      (r) => r.kind === kind && r.id === "clip.bakeSubjectMask",
    )!;
    const relink = rows.find(
      (r) => r.kind === kind && r.id === "clip.relinkMedia",
    )!;
    lines.push(
      `| \`${kind}\` | ${bake.visible} | ${relink.visible} | verified by run |`,
    );
  }
  lines.push("");
  lines.push(
    "Notes:",
    "- `clip.relinkMedia` is positively gated to the file-backed kinds `video`, `audio`, `image`, `sticker`.",
    "- `clip.detachAudio` is positively gated to `video`.",
    "- `clip.toggleMute` / `clip.resetAudioGain` are gated to `video` / `audio` (image clips carry no audio stream).",
    "",
  );
  return lines.join("\n");
}

async function writeMatrix(rows: ProbeRow[]): Promise<void> {
  if (process.env.CLYPRA_PROBE_WRITE_MATRIX !== "1") return;
  const target = path.resolve(
    process.cwd(),
    "docs/audits/context-menu/per-kind-matrix.md",
  );
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, renderMatrix(rows), "utf8");
}

describe("clipCommands per-kind probe (runtime matrix)", () => {
  beforeEach(() => {
    useTimelineStore.setState({
      tracks: [track],
      clips: probeClips,
      gaps: [],
      transitions: [],
      mainVideoTrackId: "track-v1",
      epoch: 0,
      zoomLevel: 1,
      scrollLeft: 0,
      viewportWidth: 1200,
      pixelsPerSecond: 100,
      rippleEditEnabled: false,
      snapEnabled: true,
      snapGuides: [],
    } as never);
    useUIStore.setState({
      selectedClipIds: ["clip-video"],
      selectedGapId: null,
      selectedTrackId: null,
    } as never);
    useProjectStore.setState({
      mediaAssets: [
        {
          id: "asset-video",
          name: "video.mp4",
          path: "/tmp/video.mp4",
          type: "video",
          duration: 10,
          width: 1920,
          height: 1080,
          size: 1,
          streams: [
            { index: 0, type: "video", codec: "h264" },
            { index: 1, type: "audio", codec: "aac" },
          ],
        },
        {
          id: "asset-audio",
          name: "tone.wav",
          path: "/tmp/tone.wav",
          type: "audio",
          duration: 10,
          width: 0,
          height: 0,
          size: 1,
        },
        {
          id: "asset-image",
          name: "still.png",
          path: "/tmp/still.png",
          type: "image",
          duration: 10,
          width: 1920,
          height: 1080,
          size: 1,
        },
        {
          id: "asset-sticker",
          name: "sticker.webp",
          path: "/tmp/sticker.webp",
          type: "image",
          duration: 10,
          width: 512,
          height: 512,
          size: 1,
        },
      ] as never,
    });
  });

  it("records isVisible/isEnabled for every command across every clip kind", async () => {
    const rows = runProbe();
    expect(rows.length).toBe(PROBE_KINDS.length * clipCommands.length);
    // Focus rows: log the resolved contradiction with real output.
    const focus = rows.filter(
      (r) => r.id === "clip.bakeSubjectMask" || r.id === "clip.relinkMedia",
    );
    // eslint-disable-next-line no-console
    console.table(
      focus.map((r) => ({
        kind: r.kind,
        id: r.id,
        visible: r.visible,
        enabled: r.enabled,
      })),
    );
    await writeMatrix(rows);
  });

  it("gates audio, detach and relink commands to their per-kind targets", () => {
    const rows = runProbe();
    for (const kind of PROBE_KINDS) {
      const relink = rows.find(
        (r) => r.kind === kind && r.id === "clip.relinkMedia",
      )!;
      expect(relink.visible, `relink visible for ${kind}`).toBe(
        RELINKABLE_KINDS.has(kind),
      );
      const detach = rows.find(
        (r) => r.kind === kind && r.id === "clip.detachAudio",
      )!;
      expect(detach.visible, `detach visible for ${kind}`).toBe(
        kind === "video",
      );
      for (const id of ["clip.toggleMute", "clip.resetAudioGain"]) {
        const audio = rows.find((r) => r.kind === kind && r.id === id)!;
        expect(audio.visible, `${id} visible for ${kind}`).toBe(
          AUDIO_CAPABLE_KINDS.has(kind),
        );
      }
    }
  });
});

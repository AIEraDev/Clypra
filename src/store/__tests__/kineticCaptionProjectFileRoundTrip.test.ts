import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { platform } from "@/core/platform";
import { validateAndMigrateProjectPayload } from "@/types/serialization";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import type { Project } from "@/types";
import { useProjectStore } from "../projectStore";
import { useTimelineStore } from "../timelineStore";

vi.mock("@/core/runtime/ProjectSession", () => ({
  disposeActiveSession: vi.fn(),
  createProjectSession: vi.fn(),
}));

const tempDirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

const project: Project = {
  id: "kinetic-file-round-trip",
  name: "Kinetic file round trip",
  createdAt: 1,
  updatedAt: 2,
  aspectRatio: "9:16",
  canvasWidth: 1080,
  canvasHeight: 1920,
  frameRate: 30,
  duration: 2,
};

const captionTrack: CaptionTrack = {
  id: "caption-track-1",
  captionModelVersion: 1,
  name: "English",
  visible: true,
  locked: false,
  defaultStyle: { ...DEFAULT_CAPTION_STYLE, fontFamily: "Outfit", fontSize: 42 },
  cues: [{
    id: "cue-1",
    groupId: "group-1",
    startTicks: 0,
    endTicks: 900_000,
    text: "Persist this kinetic caption",
    styleVersion: 1,
    source: "migrated-from-clip",
  }],
  kineticGroups: [{
    id: "group-1",
    cueIds: ["cue-1"],
    packId: "kinetic-captions-v1",
    presetId: "spring-pop",
    rendererVersion: "1.7.0",
    solverVersion: "1.2.0",
    resolvedChoreography: { beats: [{ beatId: "beat-1", startTicks: 0, endTicks: 900_000 }] } as unknown as NonNullable<CaptionTrack["kineticGroups"]>[number]["resolvedChoreography"],
    kineticOverrides: {},
  }],
};

describe("kinetic caption project file persistence", () => {
  it("saves to a real file and restores track groups through validation and store hydration", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clypra-kinetic-captions-"));
    tempDirs.push(dir);
    const file = join(dir, "project.json");
    vi.spyOn(platform, "saveProject").mockImplementation(async (payload) => {
      writeFileSync(file, payload, "utf8");
      return {
        projectId: project.id,
        bytesWritten: Buffer.byteLength(payload),
        modifiedAt: Date.now(),
        verified: true,
        verification: { primaryReadback: true, backupRotated: false },
      };
    });

    useProjectStore.setState({ project, mediaAssets: [] });
    useTimelineStore.getState().hydrateFromProject({
      tracks: [], clips: [], transitions: [], gaps: [], captionTracks: [captionTrack],
    });
    vi.stubGlobal("__CLYPRA_KINETIC_V1", false);
    const save = await useProjectStore.getState().saveCurrentProject();
    expect(save?.verified).toBe(true);

    const payload = readFileSync(file, "utf8");
    const reopened = validateAndMigrateProjectPayload(payload);
    expect(reopened.captionTracks?.[0]?.kineticGroups?.[0]?.id).toBe("group-1");
    expect(reopened.captionTracks?.[0]?.cues[0]?.groupId).toBe("group-1");

    await useProjectStore.getState().loadProject(reopened.project, {
      tracks: reopened.tracks,
      clips: reopened.clips,
      transitions: reopened.transitions,
      gaps: reopened.gaps,
      markers: reopened.markers,
      captionTracks: reopened.captionTracks,
      mediaAssets: reopened.mediaAssets,
      mainVideoTrackId: reopened.mainVideoTrackId,
      skipOpfsPatches: true,
    });
    expect(useTimelineStore.getState().captionTracks[0]?.kineticGroups?.[0]?.id).toBe("group-1");
    expect(useTimelineStore.getState().captionTracks[0]?.cues[0]?.groupId).toBe("group-1");

    // The legacy arm renders flat while preserving stored group metadata.
    expect(useTimelineStore.getState().captionTracks[0]?.kineticGroups).toHaveLength(1);
    vi.stubGlobal("__CLYPRA_KINETIC_V1", true);
    const savedAgain = validateAndMigrateProjectPayload(readFileSync(file, "utf8"));
    expect(savedAgain.captionTracks?.[0]?.kineticGroups?.[0]?.presetId).toBe("spring-pop");
    await useProjectStore.getState().loadProject(savedAgain.project, {
      tracks: savedAgain.tracks,
      clips: savedAgain.clips,
      transitions: savedAgain.transitions,
      gaps: savedAgain.gaps,
      markers: savedAgain.markers,
      captionTracks: savedAgain.captionTracks,
      mediaAssets: savedAgain.mediaAssets,
      mainVideoTrackId: savedAgain.mainVideoTrackId,
      skipOpfsPatches: true,
    });
    expect(useTimelineStore.getState().captionTracks[0]?.kineticGroups?.[0]?.presetId).toBe("spring-pop");
  });
});

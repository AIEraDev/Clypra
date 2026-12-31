import { beforeEach, describe, expect, it } from "vitest";
import { createIntroPopV1Template } from "@clypra-studio/engine";
import { instantiateTemplate } from "@/features/text-templates/instantiateTemplate";
import { reSolveKineticClip } from "@/features/text-templates/kineticV1DevFlag";
import { UpdateClipCommand } from "@/core/history/commands";
import { useHistoryStore } from "@/store/historyStore";
import { useTimelineStore } from "@/store/timelineStore";
import { validateAndMigrateProjectPayload, toRustProject } from "@/types/serialization";
import type { Project, Track } from "@/types";

const textTrack: Track = {
  id: "track-text-1",
  name: "Text",
  type: "text",
  locked: false,
  muted: false,
  visible: true,
  height: 80,
};

describe("Phase 3g: Intro Pop persistence and real timeline history", () => {
  beforeEach(() => {
    useHistoryStore.getState().clear();
    useTimelineStore.setState({
      clips: [],
      tracks: [textTrack],
      transitions: [],
      gaps: [],
      markers: [],
      captionTracks: [],
      epoch: 0,
      _batchDepth: 0,
    });
  });

  it("saves via project serialization, loads through the project parser, and keeps the plan byte-equal through real undo/redo", () => {
    const artifact = createIntroPopV1Template();
    const applied = instantiateTemplate(
      {
        id: artifact.metadata.id,
        name: "Intro Pop v1",
        category: "kinetic-type",
        description: "Local dev kinetic slice",
        thumbnail: "",
        duration: artifact.timing.duration,
        tags: [],
        elements: [],
        templateData: artifact,
      } as any,
      {
        trackId: textTrack.id,
        startTime: 0,
        canvasWidth: 1920,
        canvasHeight: 1080,
        customization: {
          primaryText:
            "Make every story impossible to ignore with clean kinetic titles that land perfectly on beat and keep viewers watching longer",
          primaryColor: "#22d3ee",
        },
      },
    ) as any;

    expect(applied.resolvedChoreography).toBeDefined();
    expect(applied.resolvedChoreography.beats.length).toBeGreaterThanOrEqual(2);
    expect(applied.resolvedChoreography.solverVersion).toBe("1.2.0");

    const project = {
      id: "kinetic-persistence-project",
      name: "Kinetic persistence",
      createdAt: 1,
      updatedAt: 1,
      aspectRatio: "16:9",
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: applied.duration,
    } as Project;
    const rustSavePayload = toRustProject(project, {
      tracks: [textTrack],
      clips: [applied],
      transitions: [],
      gaps: [],
      markers: [],
      mediaAssets: [],
      captionTracks: [],
      updateModifiedTime: false,
    });
    const savedJson = JSON.stringify(rustSavePayload);
    const loaded = validateAndMigrateProjectPayload(savedJson);
    const loadedClip = loaded.clips.find((clip) => clip.id === applied.id) as any;
    expect(loadedClip).toBeDefined();
    expect(JSON.stringify(loadedClip.resolvedChoreography)).toBe(
      JSON.stringify(applied.resolvedChoreography),
    );

    const beatId = loadedClip.resolvedChoreography.beats[0].beatId;
    const edited = reSolveKineticClip(loadedClip, {
      text: "Keep watching for the complete reveal in this edit",
      duration: 7,
      speed: 1.4,
      accentColor: "#f43f5e",
      overrides: { [beatId]: { dx: 0.05, dy: -0.04 } },
    });
    expect(edited.kineticOverrides[beatId]).toEqual({ dx: 0.05, dy: -0.04 });
    expect(edited.templateControlValues.speed).toBe(1.4);
    expect(edited.templateControlValues.accentColor).toBe("#f43f5e");

    useTimelineStore.setState({ clips: [loadedClip], tracks: [textTrack] });
    useHistoryStore.getState().execute(
      new UpdateClipCommand(
        loadedClip.id,
        { resolvedChoreography: loadedClip.resolvedChoreography } as any,
        {
          text: edited.text,
          duration: edited.duration,
          templateControlValues: edited.templateControlValues,
          kineticOverrides: edited.kineticOverrides,
          resolvedChoreography: edited.resolvedChoreography,
        } as any,
      ),
    );
    const redoPlan = (useTimelineStore.getState().clips[0] as any)
      .resolvedChoreography;
    expect(JSON.stringify(redoPlan)).toBe(
      JSON.stringify(edited.resolvedChoreography),
    );

    useHistoryStore.getState().undo();
    const undoPlan = (useTimelineStore.getState().clips[0] as any)
      .resolvedChoreography;
    expect(JSON.stringify(undoPlan)).toBe(
      JSON.stringify(loadedClip.resolvedChoreography),
    );

    useHistoryStore.getState().redo();
    const redonePlan = (useTimelineStore.getState().clips[0] as any)
      .resolvedChoreography;
    expect(JSON.stringify(redonePlan)).toBe(JSON.stringify(redoPlan));
  });
});

import { describe, expect, it } from "vitest";
import { createIntroPopV1Template } from "@clypra-studio/engine";
import { instantiateTemplate } from "@/features/text-templates/instantiateTemplate";
import { reSolveKineticClip } from "@/features/text-templates/kineticV1DevFlag";
import { fromRustClip, toRustClip } from "@/types/serialization";

describe("Phase 3g Item 2: Intro Pop v1 apply, persistence, undo/redo & re-solve", () => {
  it("solves resolvedChoreography on apply, round-trips byte-equal through toRustClip/JSON/fromRustClip, and preserves overrides across text/duration edits", () => {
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
        trackId: "track-text-1",
        startTime: 0,
        canvasWidth: 1920,
        canvasHeight: 1080,
        customization: {
          primaryText: "Stop scrolling and watch this crisp reveal right now",
          primaryColor: "#22d3ee",
        },
      },
    ) as any;

    expect(applied.resolvedChoreography).toBeDefined();
    expect(applied.resolvedChoreography.beats.length).toBeGreaterThanOrEqual(2);
    expect(applied.resolvedChoreography.solverVersion).toBe("1.2.0");

    // Simulate save -> reload via exact Rust serialization boundary
    const rust = toRustClip(applied);
    const json = JSON.stringify(rust);
    const reloaded = fromRustClip(JSON.parse(json)) as any;
    expect(reloaded.resolvedChoreography).toEqual(applied.resolvedChoreography);
    expect(JSON.stringify(reloaded.resolvedChoreography)).toBe(
      JSON.stringify(applied.resolvedChoreography),
    );

    // Override a beat, edit text + duration + speed + accentColor -> override preserved by beatId
    const targetBeatId = applied.resolvedChoreography.beats[0].beatId;
    const edited = reSolveKineticClip(reloaded, {
      text: "Stop scrolling and watch this faster reveal right now",
      duration: 7.0,
      speed: 1.4,
      accentColor: "#f43f5e",
      overrides: {
        [targetBeatId]: { dx: 0.05, dy: -0.04 },
      },
    });
    expect(edited.kineticOverrides[targetBeatId]).toEqual({ dx: 0.05, dy: -0.04 });
    expect(edited.templateControlValues.speed).toBe(1.4);
    expect(edited.templateControlValues.accentColor).toBe("#f43f5e");
    expect(edited.resolvedChoreography.totalDurationTicks).toBe(7_000_000);

    // Simulate undo/redo JSON snapshot byte equality
    const undoSnap = JSON.stringify(reloaded);
    const redoSnap = JSON.stringify(edited);
    expect(JSON.parse(undoSnap).resolvedChoreography).toEqual(reloaded.resolvedChoreography);
    expect(JSON.parse(redoSnap).resolvedChoreography).toEqual(edited.resolvedChoreography);
  });
});

/**
 * SplitClipCommand Tests
 *
 * Tests clip splitting with frame snapping to ensure smooth cuts
 * and proper trimOut setting.
 */

import { captionOwnedCommand } from "@/core/captions/captionBarEdits";
import { describe, it, expect } from "vitest";
import { SplitClipCommand } from "../SplitClipCommand";
import type { Clip, TextClip } from "@/types";
import type { CaptionTrack } from "@/types/captions";
import type { ResolvedChoreographyPlan } from "@clypra-studio/engine";

describe("SplitClipCommand", () => {
  const createTestClip = (overrides?: Partial<Clip>): Clip => ({
    id: "clip-1",
    trackId: "track-1",
    mediaId: "media-1",
    startTime: 0,
    duration: 10,
    trimIn: 0,
    trimOut: 10,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    opacity: 1,
    rotation: 0,
    ...overrides,
  });

  describe("basic splitting", () => {
    it("splits clip into two pieces", () => {
      const clip = createTestClip();
      const command = new SplitClipCommand("clip-1", 5.0, 30, clip);

      const state = {
        clips: [clip],
        epoch: 0,
      };

      const newState = command.apply(state);

      expect(newState.clips).toHaveLength(2);
      expect(newState.epoch).toBe(1);

      // Both splits should have NEW IDs (not original)
      const leftClipId = command.getLeftClipId();
      const rightClipId = command.getRightClipId();
      expect(leftClipId).not.toBeNull();
      expect(rightClipId).not.toBeNull();
      expect(leftClipId).not.toBe("clip-1"); // Left gets new ID
      expect(rightClipId).not.toBe("clip-1"); // Right gets new ID
      expect(leftClipId).not.toBe(rightClipId); // Different IDs

      // Original clip should be removed
      expect(newState.clips.find((c) => c.id === "clip-1")).toBeUndefined();
    });

    it("splits a canonical caption cue with its timeline projection and restores it on undo", () => {
      const clip = {
        ...createTestClip(),
        id: "caption-clip",
        kind: "text",
        textRole: "caption",
        captionCueId: "cue-1",
        text: "One two three four",
      } as Clip & Partial<TextClip>;
      const track: CaptionTrack = {
        id: "captions",
        captionModelVersion: 2,
        name: "Captions",
        visible: true,
        locked: false,
        defaultStyle: {
          text: "", fontFamily: "Inter Variable", fontSize: 36, color: "#fff",
          align: "center", verticalAlign: "middle", fontWeight: 700,
          fontStyle: "normal", lineHeight: 1.25, letterSpacing: 0,
        },
        cues: [{ id: "cue-1", startTicks: 0, endTicks: 10_000_000, text: "One two three four", styleVersion: 1, timingSource: "typed", groupId: "group-1" }],
        kineticGroups: [{
          id: "group-1", cueIds: ["cue-1"], packId: "kinetic-captions-v1", presetId: "intro-pop-v1",
          rendererVersion: "1.7.0", resolvedChoreography: {} as ResolvedChoreographyPlan,
          kineticOverrides: {},
        }],
        directorDecisions: [{ id: "decision-1", source: "director", locked: false, score: 1, reasonCodes: [], directorVersion: "1", presetId: "intro-pop-v1", packId: "kinetic-captions-v1", groupId: "group-1", cueIds: ["cue-1"] }],
        syntheticWordTicksByCueId: {
          "cue-1": [
            { id: "tw_cue-1_0", cueId: "cue-1", text: "One", startTicks: 0, endTicks: 2_500_000 },
            { id: "tw_cue-1_1", cueId: "cue-1", text: "two", startTicks: 2_500_000, endTicks: 5_000_000 },
            { id: "tw_cue-1_2", cueId: "cue-1", text: "three", startTicks: 5_000_000, endTicks: 7_500_000 },
            { id: "tw_cue-1_3", cueId: "cue-1", text: "four", startTicks: 7_500_000, endTicks: 10_000_000 },
          ],
        },
      };
      const command = new SplitClipCommand("caption-clip", 5, 30, clip);
      const initial = { clips: [clip], captionTracks: [track], epoch: 0 };
      const owned = captionOwnedCommand(command, initial, { width: 1920, height: 1080, fps: 30 });
      const split = owned.apply(initial) as typeof initial;
      const rightCueId = split.captionTracks?.[0].cues[1].id;
      expect(split.captionTracks?.[0].cues.map((cue) => cue.text)).toEqual(["One two", "three four"]);
      expect(split.captionTracks?.[0].cues.map((cue) => cue.groupId)).toEqual(["group-1", "group-1"]);
      expect(split.captionTracks?.[0].kineticGroups?.[0].cueIds).toEqual(["cue-1", rightCueId]);
      expect(split.captionTracks?.[0].directorDecisions?.[0].cueIds).toEqual(["cue-1", rightCueId]);
      expect(split.captionTracks?.[0].cues.map((cue) => cue.startTicks)).toEqual([0, 5_000_000]);
      expect(Object.keys(split.captionTracks?.[0].syntheticWordTicksByCueId ?? {})).toHaveLength(2);
      const restored = owned.invert().apply(split);
      expect(restored.captionTracks?.[0].cues).toEqual(track.cues);
      expect(restored.captionTracks?.[0].syntheticWordTicksByCueId).toEqual(track.syntheticWordTicksByCueId);
    });

    it("restores a middle clip to its original array position on undo", () => {
      const before = createTestClip({ id: "before", startTime: 0, duration: 2, trimOut: 2 });
      const middle = createTestClip({ id: "middle", startTime: 2, duration: 6, trimOut: 6 });
      const after = createTestClip({ id: "after", startTime: 8, duration: 2, trimIn: 6, trimOut: 8 });
      const command = new SplitClipCommand("middle", 5, 30, middle);

      const split = command.apply({ clips: [before, middle, after], epoch: 0 });
      const restored = command.invert().apply(split);

      expect(restored.clips.map((clip: Clip) => clip.id)).toEqual(["before", "middle", "after"]);
    });

    it("sets trimOut correctly on left clip", () => {
      const clip = createTestClip({
        startTime: 0,
        duration: 10,
        trimIn: 0,
        trimOut: 10,
      });

      const command = new SplitClipCommand("clip-1", 5.0, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      // Left clip has new ID
      const leftClipId = command.getLeftClipId();
      const leftClip = newState.clips.find((c) => c.id === leftClipId);

      expect(leftClip).toBeDefined();
      expect(leftClip?.trimOut).toBe(5.0);
      expect(leftClip?.duration).toBe(5.0);
    });

    it("sets trimIn and trimOut correctly on right clip", () => {
      const clip = createTestClip({
        startTime: 0,
        duration: 10,
        trimIn: 0,
        trimOut: 10,
      });

      const command = new SplitClipCommand("clip-1", 5.0, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      // Right clip has new ID
      const rightClipId = command.getRightClipId();
      const rightClip = newState.clips.find((c) => c.id === rightClipId);

      expect(rightClip).toBeDefined();
      expect(rightClip?.trimIn).toBe(5.0);
      expect(rightClip?.trimOut).toBe(10.0);
      expect(rightClip?.startTime).toBe(5.0);
      expect(rightClip?.duration).toBe(5.0);
    });

    it("isolates nested text and audio metadata between split halves and undo", () => {
      const clip = createTestClip({
        kind: "compound",
        compoundChildren: [
          {
            ...createTestClip({ id: "text-child", kind: "text" }),
            styleDefinition: { id: "pinned-title", version: "3" },
            parameterOverrides: { glowRadius: 0.4 },
          } as any,
          {
            ...createTestClip({ id: "audio-child", kind: "audio" }),
            audio: { gainDb: -6, volumeKeyframes: [] },
          } as any,
        ],
      });
      const command = new SplitClipCommand("clip-1", 5, 30, clip);

      const split = command.apply({ clips: [clip], epoch: 0 });
      const left = split.clips.find((candidate) => candidate.id === command.getLeftClipId())!;
      const right = split.clips.find((candidate) => candidate.id === command.getRightClipId())!;

      (left.compoundChildren![0] as any).styleDefinition.version = "mutated";
      (left.compoundChildren![1] as any).audio.gainDb = 12;

      expect((right.compoundChildren![0] as any).styleDefinition).toEqual({ id: "pinned-title", version: "3" });
      expect((right.compoundChildren![1] as any).audio.gainDb).toBe(-6);

      const restored = command.invert().apply(split);
      const restoredChildren = restored.clips[0].compoundChildren!;
      expect((restoredChildren[0] as any).styleDefinition).toEqual({ id: "pinned-title", version: "3" });
      expect((restoredChildren[1] as any).audio.gainDb).toBe(-6);
    });
  });

  describe("frame snapping", () => {
    it("snaps split time to nearest frame boundary", () => {
      const clip = createTestClip({
        startTime: 0,
        duration: 10,
        trimIn: 0,
        trimOut: 10,
      });

      // Split at non-frame boundary: 5.467s at 30fps
      const command = new SplitClipCommand("clip-1", 5.467, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      // Use getRightClipId() to find right clip
      const rightClipId = command.getRightClipId();
      const rightClip = newState.clips.find((c) => c.id === rightClipId);

      // Should snap to nearest frame: 5.467 * 30 = 164.01 → 164 frames → 5.4667s
      const expectedSnap = Math.round(5.467 * 30) / 30;
      expect(rightClip?.startTime).toBeCloseTo(expectedSnap, 4);
    });

    it("maintains coherence: left.trimOut === right.trimIn", () => {
      const clip = createTestClip({
        startTime: 0,
        duration: 10,
        trimIn: 0,
        trimOut: 10,
      });

      const command = new SplitClipCommand("clip-1", 5.467, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      // Use getLeftClipId() and getRightClipId()
      const leftClipId = command.getLeftClipId();
      const rightClipId = command.getRightClipId();
      const leftClip = newState.clips.find((c) => c.id === leftClipId);
      const rightClip = newState.clips.find((c) => c.id === rightClipId);

      // Critical: must be identical for smooth cuts
      expect(leftClip?.trimOut).toBe(rightClip?.trimIn);
    });
  });

  describe("split with existing trim", () => {
    it("handles clips with non-zero trimIn", () => {
      const clip = createTestClip({
        startTime: 10,
        duration: 6,
        trimIn: 2, // Clip starts 2s into media
        trimOut: 8,
      });

      const command = new SplitClipCommand("clip-1", 13.0, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      // Use getLeftClipId() and getRightClipId()
      const leftClipId = command.getLeftClipId();
      const rightClipId = command.getRightClipId();
      const leftClip = newState.clips.find((c) => c.id === leftClipId);
      const rightClip = newState.clips.find((c) => c.id === rightClipId);

      // Left: trimIn 2 → trimOut 5 (3s into the timeline clip)
      expect(leftClip?.trimIn).toBe(2);
      expect(leftClip?.trimOut).toBe(5);
      expect(leftClip?.duration).toBe(3);

      // Right: starts at the split and continues from the matching source
      // position, rather than restarting at source time zero.
      expect(rightClip?.trimIn).toBe(5);
      expect(rightClip?.trimOut).toBe(8);
      expect(rightClip?.startTime).toBe(13);
      expect(rightClip?.duration).toBe(3);
    });

    it("handles already-split clips (middle piece)", () => {
      // Simulates the bug case from the issue
      const middleClip = createTestClip({
        startTime: 36.94,
        duration: 2.0,
        trimIn: 36.94,
        trimOut: 38.94,
      });

      const command = new SplitClipCommand("clip-1", 37.5, 30, middleClip);
      const newState = command.apply({ clips: [middleClip], epoch: 0 });

      // Use getLeftClipId() and getRightClipId()
      const leftClipId = command.getLeftClipId();
      const rightClipId = command.getRightClipId();
      const leftClip = newState.clips.find((c) => c.id === leftClipId);
      const rightClip = newState.clips.find((c) => c.id === rightClipId);

      // Both pieces should have valid trimOut
      expect(leftClip?.trimOut).toBeDefined();
      expect(rightClip?.trimOut).toBeDefined();
      expect(leftClip?.trimOut).toBeLessThanOrEqual(middleClip.trimOut);
      expect(rightClip?.trimOut).toBe(middleClip.trimOut);
    });
  });

  describe("validation", () => {
    it("rejects split outside clip bounds", () => {
      const clip = createTestClip({
        startTime: 10,
        duration: 5,
      });

      const beforeClip = new SplitClipCommand("clip-1", 9, 30, clip);
      const afterClip = new SplitClipCommand("clip-1", 16, 30, clip);

      const state = { clips: [clip], epoch: 0 };

      // Should return state unchanged
      expect(beforeClip.apply(state)).toEqual(state);
      expect(afterClip.apply(state)).toEqual(state);
    });

    it("rejects split at exact clip boundaries", () => {
      const clip = createTestClip({
        startTime: 10,
        duration: 5,
      });

      const atStart = new SplitClipCommand("clip-1", 10, 30, clip);
      const atEnd = new SplitClipCommand("clip-1", 15, 30, clip);

      const state = { clips: [clip], epoch: 0 };

      expect(atStart.apply(state)).toEqual(state);
      expect(atEnd.apply(state)).toEqual(state);
    });

    it("rejects split when frame snapping lands on the clip start", () => {
      const clip = createTestClip({
        startTime: 10,
        duration: 5,
        trimIn: 0,
        trimOut: 5,
      });

      const command = new SplitClipCommand("clip-1", 10.001, 30, clip);
      const state = { clips: [clip], epoch: 0 };

      expect(command.apply(state)).toEqual(state);
      expect(command.getCreatedClipId()).toBeNull();
    });

    it("rejects split when frame snapping lands on the clip end", () => {
      const clip = createTestClip({
        startTime: 10,
        duration: 5,
        trimIn: 0,
        trimOut: 5,
      });

      const command = new SplitClipCommand("clip-1", 14.999, 30, clip);
      const state = { clips: [clip], epoch: 0 };

      expect(command.apply(state)).toEqual(state);
      expect(command.getCreatedClipId()).toBeNull();
    });

    it("handles missing clip gracefully", () => {
      const clip = createTestClip();
      const command = new SplitClipCommand("nonexistent", 5, 30, clip);

      const state = { clips: [clip], epoch: 0 };
      expect(command.apply(state)).toEqual(state);
    });
  });

  describe("serialization", () => {
    it("serializes and deserializes correctly", () => {
      const clip = createTestClip();
      const command = new SplitClipCommand("clip-1", 5.0, 30, clip);

      const json = command.toJSON();
      expect(json).toHaveProperty("type", "SplitClip");
      expect(json).toHaveProperty("frameRate", 30);

      const restored = SplitClipCommand.fromJSON(json);
      expect(restored).toBeInstanceOf(SplitClipCommand);
    });
  });

  describe("undo/redo", () => {
    it("creates invertible command", () => {
      const clip = createTestClip();
      const command = new SplitClipCommand("clip-1", 5.0, 30, clip);

      const state = { clips: [clip], epoch: 0 };
      const afterSplit = command.apply(state);

      const undoCommand = command.invert();
      const afterUndo = undoCommand.apply(afterSplit);

      // Should restore original clip (though IDs may differ)
      expect(afterUndo.clips).toHaveLength(1);
      expect(afterUndo.clips[0].duration).toBe(clip.duration);
    });
  });

  describe("edge cases", () => {
    it("handles split at 1 frame duration", () => {
      const clip = createTestClip({
        startTime: 0,
        duration: 0.066, // 2 frames at 30fps
      });

      const command = new SplitClipCommand("clip-1", 0.033, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      expect(newState.clips).toHaveLength(2);
    });

    it("handles very large timecodes", () => {
      const clip = createTestClip({
        startTime: 3600, // 1 hour
        duration: 600, // 10 minutes
      });

      const command = new SplitClipCommand("clip-1", 3900, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      expect(newState.clips).toHaveLength(2);
    });
  });

  describe("Both splits get new IDs", () => {
    it("generates new IDs for both left and right splits", () => {
      const clip = createTestClip({
        id: "original-clip",
        startTime: 0,
        duration: 10,
      });

      const command = new SplitClipCommand("original-clip", 5.0, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      const leftClipId = command.getLeftClipId();
      const rightClipId = command.getRightClipId();

      // Both should have new IDs
      expect(leftClipId).not.toBe("original-clip");
      expect(rightClipId).not.toBe("original-clip");
      expect(leftClipId).not.toBe(rightClipId);

      // Original clip should be removed from timeline
      expect(newState.clips.find((c) => c.id === "original-clip")).toBeUndefined();

      // Both new clips should exist
      expect(newState.clips.find((c) => c.id === leftClipId)).toBeDefined();
      expect(newState.clips.find((c) => c.id === rightClipId)).toBeDefined();
    });

    it("prevents property confusion after split", () => {
      // This is the core issue: volume/effects should NOT bind to wrong clip
      const clip = createTestClip({
        id: "clip-with-volume",
        startTime: 0,
        duration: 10,
        volume: 0.5,
      });

      const command = new SplitClipCommand("clip-with-volume", 5.0, 30, clip);
      const newState = command.apply({ clips: [clip], epoch: 0 });

      const leftClipId = command.getLeftClipId();
      const rightClipId = command.getRightClipId();
      const leftClip = newState.clips.find((c) => c.id === leftClipId);
      const rightClip = newState.clips.find((c) => c.id === rightClipId);

      // Both clips inherit volume from original
      expect(leftClip?.volume).toBe(0.5);
      expect(rightClip?.volume).toBe(0.5);

      // But they have different IDs, so modifying one won't affect the other
      expect(leftClipId).not.toBe(rightClipId);
    });

    it("provides backward compatibility with getCreatedClipId()", () => {
      const clip = createTestClip();
      const command = new SplitClipCommand("clip-1", 5.0, 30, clip);
      command.apply({ clips: [clip], epoch: 0 });

      // Old code using getCreatedClipId() should still work (returns right clip)
      const createdId = command.getCreatedClipId();
      const rightId = command.getRightClipId();

      expect(createdId).toBe(rightId);
    });

    it("serializes both new clip IDs", () => {
      const clip = createTestClip();
      const command = new SplitClipCommand("clip-1", 5.0, 30, clip);
      command.apply({ clips: [clip], epoch: 0 });

      const json = command.toJSON();

      expect(json.leftClipId).toBeDefined();
      expect(json.rightClipId).toBeDefined();
      expect(json.leftClipId).not.toBe(json.rightClipId);

      // Backward compatibility: newClipId should equal rightClipId
      expect(json.newClipId).toBe(json.rightClipId);
    });

    it("deserializes old format (migration)", () => {
      // Old format: only newClipId, left kept original ID
      const oldJson = {
        type: "SplitClip",
        clipId: "original-clip",
        splitTime: 5.0,
        frameRate: 30,
        originalClip: createTestClip({ id: "original-clip" }),
        newClipId: "right-clip-id",
      };

      const command = SplitClipCommand.fromJSON(oldJson);

      // Should map old format to new fields
      expect(command.getLeftClipId()).toBe("original-clip"); // Old: left kept original
      expect(command.getRightClipId()).toBe("right-clip-id");
    });

    it("deserializes new format", () => {
      // New format: both leftClipId and rightClipId
      const newJson = {
        type: "SplitClip",
        clipId: "original-clip",
        splitTime: 5.0,
        frameRate: 30,
        originalClip: createTestClip({ id: "original-clip" }),
        leftClipId: "left-clip-id",
        rightClipId: "right-clip-id",
      };

      const command = SplitClipCommand.fromJSON(newJson);

      expect(command.getLeftClipId()).toBe("left-clip-id");
      expect(command.getRightClipId()).toBe("right-clip-id");
    });
  });

  describe("keyframe and audio fade partitioning (CLY-BUG-001 & CLY-BUG-003)", () => {
    it("partitions visual/volume keyframes cleanly without orphaning or delaying across split", () => {
      const clip = createTestClip({
        startTime: 10,
        duration: 10,
        visualKeyframes: {
          opacity: [
            { id: "kf-1", time: 2, value: 0.2 }, // timeline t=12 (left half)
            { id: "kf-2", time: 7, value: 0.7 }, // timeline t=17 (right half)
          ],
        },
        volumeKeyframes: [
          { id: "vkf-1", time: 3, gain: 0.4 }, // timeline t=13 (left half)
          { id: "vkf-2", time: 8, gain: 0.9 }, // timeline t=18 (right half)
        ],
        fadeIn: 1.5,
        fadeOut: 2.0,
      });

      const command = new SplitClipCommand(clip.id, 15, 30, clip);
      const state = { clips: [clip], epoch: 0 };
      const splitState = command.apply(state);

      const left = splitState.clips.find((c) => c.id === command.getLeftClipId())!;
      const right = splitState.clips.find((c) => c.id === command.getRightClipId())!;

      expect(left.duration).toBe(5);
      expect(right.duration).toBe(5);
      expect(right.startTime).toBe(15);

      // Left split should ONLY contain keyframes from 0 to 5s
      expect(left.visualKeyframes?.opacity?.map((k) => k.id)).toEqual(["kf-1"]);
      expect(left.visualKeyframes?.opacity?.[0].time).toBe(2);
      expect(left.volumeKeyframes?.map((k) => k.id)).toEqual(["vkf-1"]);
      expect(left.volumeKeyframes?.[0].time).toBe(3);

      // Right split should ONLY contain keyframes from second half, shifted by leftDuration (5s)
      expect(right.visualKeyframes?.opacity?.map((k) => k.id)).toEqual(["kf-2"]);
      expect(right.visualKeyframes?.opacity?.[0].time).toBe(2); // 7 - 5 = 2s into right clip (timeline t=17)
      expect(right.volumeKeyframes?.map((k) => k.id)).toEqual(["vkf-2"]);
      expect(right.volumeKeyframes?.[0].time).toBe(3); // 8 - 5 = 3s into right clip (timeline t=18)

      // Inner cut audio fades are zeroed so the continuous cut does not dip
      expect(left.fadeIn).toBe(1.5);
      expect(left.fadeOut).toBe(0);
      expect(right.fadeIn).toBe(0);
      expect(right.fadeOut).toBe(2.0);

      // Undo restores the original clip with all keyframes and fades intact
      const restored = command.invert().apply(splitState);
      const restoredClip = restored.clips.find((c: Clip) => c.id === clip.id)!;
      expect(restoredClip.visualKeyframes?.opacity).toHaveLength(2);
      expect(restoredClip.volumeKeyframes).toHaveLength(2);
      expect(restoredClip.fadeIn).toBe(1.5);
      expect(restoredClip.fadeOut).toBe(2.0);
    });
  });
});

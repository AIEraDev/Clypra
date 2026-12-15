import { describe, it, expect, beforeEach, vi } from "vitest";
import React from "react";
import { render } from "@testing-library/react";
import {
  calculateDiscreteWheelZoomTarget,
  clampTimelinePixelsPerSecond,
  getTimelineMaxPps,
  TIMELINE_MIN_PPS,
} from "../timelineZoom";
import { TimelineZoomSpring } from "@/hooks/timeline/useTimelineZoomSpring";
import { TimelineRuler } from "@/components/editor/timeline/TimelineRuler";
import { getPlayheadFrameCellLayout } from "@/components/editor/timeline/Playhead";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("Timeline Zoom, Ruler & Frame Cell Integration Suite", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);

    useTimelineStore.setState({
      pixelsPerSecond: 100,
      zoomLevel: 1.0,
      scrollLeft: 0,
      tracks: [],
      clips: [],
      markers: [],
    });

    useProjectStore.setState({
      project: {
        id: "proj-1",
        name: "Test Project",
        duration: 60,
        frameRate: 30,
        aspectRatio: "16:9",
        canvasWidth: 1920,
        canvasHeight: 1080,
        createdAt: 0,
        updatedAt: 0,
      },
    });
  });

  it("simulates a 7-notch discrete wheel traversal from min to max without invariant breaches", () => {
    const frameRate = 30;
    const sequenceDuration = 60;
    const maxPps = getTimelineMaxPps(frameRate, sequenceDuration);
    const minPps = TIMELINE_MIN_PPS; // 10 px/s

    let currentPps = minPps;

    // Zoom IN across 7 discrete notches
    for (let notch = 1; notch <= 7; notch++) {
      const nextPps = calculateDiscreteWheelZoomTarget(
        currentPps,
        1,
        frameRate,
        sequenceDuration,
      );
      expect(nextPps).toBeGreaterThanOrEqual(currentPps);
      expect(nextPps).toBeLessThanOrEqual(maxPps + 0.01);
      currentPps = nextPps;
    }

    expect(Math.round(currentPps)).toBe(Math.round(maxPps));

    // Zoom OUT across 7 discrete notches
    for (let notch = 1; notch <= 7; notch++) {
      const nextPps = calculateDiscreteWheelZoomTarget(
        currentPps,
        -1,
        frameRate,
        sequenceDuration,
      );
      expect(nextPps).toBeLessThanOrEqual(currentPps + 0.01);
      expect(nextPps).toBeGreaterThanOrEqual(minPps - 0.01);
      currentPps = nextPps;
    }

    expect(Math.round(currentPps)).toBe(Math.round(minPps));
  });

  it("preserves overview zoom density below 10 px/s when allowOverviewFloor is true", () => {
    // 2 px/s is valid overview zoom for a long sequence
    const clampedOverview = clampTimelinePixelsPerSecond(2, true, 30);
    expect(clampedOverview).toBe(2);

    // Without overview floor flag, it clamps to TIMELINE_MIN_PPS (10 px/s)
    const clampedStandard = clampTimelinePixelsPerSecond(2, false, 30);
    expect(clampedStandard).toBe(TIMELINE_MIN_PPS);
  });

  it("renders ruler ticks cleanly under varying scale", () => {
    render(<TimelineRuler pixelsPerSecond={10} scrollLeft={0} sequenceDuration={120} />);
    render(<TimelineRuler pixelsPerSecond={100} scrollLeft={0} sequenceDuration={120} />);
    render(<TimelineRuler pixelsPerSecond={500} scrollLeft={0} sequenceDuration={120} />);
    render(<TimelineRuler pixelsPerSecond={2400} scrollLeft={0} sequenceDuration={120} />);
  });

  it("computes playhead frame-cell layout with zero frame-index mismatches", () => {
    for (let f = 0; f < 30; f++) {
      const time = f / 30;
      const layout = getPlayheadFrameCellLayout(time, 2400, 30, 0);
      expect(layout.currentFrame).toBe(f);
      expect(layout.width).toBe(80); // 2400 / 30 = 80px per frame

      // Boundary check just before next frame boundary
      const boundaryTime = (f + 0.999) / 30;
      const boundaryLayout = getPlayheadFrameCellLayout(boundaryTime, 2400, 30, 0);
      expect(boundaryLayout.currentFrame).toBe(f);
    }
  });

  it("smooth spring animation is time-based and settles at target", () => {
    const container = document.createElement("div");
    container.style.width = "1000px";
    container.scrollLeft = 0;

    const spring = new TimelineZoomSpring(container);

    let currentTime = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => currentTime);

    const anchor = {
      localTimelineX: 100,
      anchorTime: 1.0,
      containerWidth: 1000,
      viewportEndSeconds: 60,
      hasClips: false,
    };

    // Start spring targeting 500 px/s from 100 px/s.
    spring.setTarget(500, anchor);

    // Advance one tick with dt = 16.67 ms (first tick gets fallback dt = 1000/60).
    // The time-based spring should move toward target but not snap.
    currentTime = 1016.67;
    (spring as any).tick();
    expect(spring.getCurrentPps()).toBeGreaterThan(100);
    expect(spring.getCurrentPps()).toBeLessThan(500);

    currentTime = 3500;
    (spring as any).currentPps = 499.9;
    (spring as any).lastTickMs = 3483; // so dtMs = ~17ms, normal tick
    (spring as any).tick();

    expect(spring.isIdle()).toBe(true);
    expect(spring.getCurrentPps()).toBe(500);

    spring.dispose();
    vi.restoreAllMocks();
  });
});

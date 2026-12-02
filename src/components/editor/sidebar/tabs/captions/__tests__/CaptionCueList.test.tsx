import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { CaptionCueList } from "../CaptionCueList";
import type { CaptionCue } from "@/types/captions";
import { perfLogService } from "@/services/perfLogService";

vi.mock("@/services/perfLogService", () => ({
  perfLogService: {
    getSessionId: vi.fn(() => "test-session"),
    enqueue: vi.fn(),
  },
}));

vi.mock("../CaptionCueCard", () => ({
  CaptionCueCard: ({ cue, index }: { cue: CaptionCue; index: number }) => (
    <div data-testid="caption-cue-card" data-index={index}>
      {cue.text}
    </div>
  ),
}));

function makeCues(count: number): CaptionCue[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `cue-${i}`,
    startTime: i * 2,
    endTime: i * 2 + 1.8,
    startTicks: i * 2 * 1000,
    endTicks: (i * 2 + 1.8) * 1000,
    styleVersion: 1,
    text: `Caption line ${i}`,
  }));
}

describe("CaptionCueList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders empty state when cues array is empty", () => {
    render(
      <CaptionCueList
        cues={[]}
        canvasWidth={1920}
        canvasHeight={1080}
        onCueTextChange={vi.fn()}
        onCueDelete={vi.fn()}
        onSeek={vi.fn()}
      />,
    );

    expect(screen.getByText("No captions on timeline")).toBeTruthy();
    expect(perfLogService.enqueue).not.toHaveBeenCalled();
  });

  it("virtualizes large cue lists and logs performance telemetry", () => {
    const cues = makeCues(500);

    render(
      <CaptionCueList
        cues={cues}
        canvasWidth={1920}
        canvasHeight={1080}
        onCueTextChange={vi.fn()}
        onCueDelete={vi.fn()}
        onSeek={vi.fn()}
      />,
    );

    expect(screen.getByText("500 cues")).toBeTruthy();
    // In JSDOM with 0 clientHeight, @tanstack/react-virtual mounts 0 or a small overscan window,
    // never all 500 cues.
    const mounted = screen.queryAllByTestId("caption-cue-card");
    expect(mounted.length).toBeLessThan(50);

    expect(perfLogService.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "frontend-rollup",
        sessionId: "test-session",
        payload: expect.objectContaining({
          event: "caption_cue_list_render",
          totalCues: 500,
          mountedCues: mounted.length,
        }),
      }),
    );
  });
});

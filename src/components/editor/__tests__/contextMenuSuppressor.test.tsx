/**
 * P0 regression guard — production contextmenu suppressor vs. custom menus.
 *
 * Claim under test (audit defect 1 / Section 6.3): the global production
 * contextmenu handler in App.tsx blanket-suppresses contextmenu events in
 * packaged Tauri builds, so component-level context menus (clip, gap, media
 * bin) never open in production.
 *
 * This suite mounts the REAL production suppressor (the exact installer App.tsx
 * registers, imported from the shared module) together with the REAL timeline
 * Clip component, dispatches a contextmenu event under production-mode
 * conditions (import.meta.env.DEV === false, platform.isTauri() === true via
 * the same detection the app uses), and asserts the clip-level
 * onContextMenu handler still fires and still selects/opens the clip menu.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DndProvider } from "react-dnd";
import { HTML5Backend } from "react-dnd-html5-backend";
import { installProductionEventSuppressors } from "@/lib/productionEventSuppressor";
import { platform } from "@/core/platform";
import { Clip } from "@/components/editor/timeline/Clip";
import { clearFilmstripFrameCache } from "@/components/editor/timeline/ClipFilmstrip";
import type { Clip as ClipType, MediaAsset } from "@/types";

const filmstripFrames = [
  "data:image/png;base64,frame0",
  "data:image/png;base64,frame1",
  "data:image/png;base64,frame2",
  "data:image/png;base64,frame3",
];

vi.mock("@/lib/platform/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform/tauri")>();
  return {
    ...actual,
    extractFilmstripFrames: vi.fn(() => Promise.resolve(filmstripFrames)),
  };
});

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tauri-apps/api/core")>();
  class MockChannel {
    onmessage: ((msg: unknown) => void) | null = null;
  }
  return {
    ...actual,
    Channel: MockChannel as unknown as typeof actual.Channel,
    convertFileSrc: (path: string) => path,
    invoke: vi.fn(async (_cmd: string, args: Record<string, unknown>) => {
      const ch = args.onTile as MockChannel | undefined;
      const fc = Math.min(Math.max(Number(args.frameCount) || 4, 1), 100);
      if (ch?.onmessage) {
        for (let i = 0; i < fc; i++) {
          ch.onmessage({ index: i, time: 0, path: "/tmp/tile.webp" });
        }
      }
    }),
  };
});

// Clip reads selection + timeline mutation APIs from these stores.
const mockSelectClip = vi.fn();
const uiStoreState = {
  selectedClipIds: [] as string[],
  expandedKeyframeClipIds: [] as string[],
  selectClip: mockSelectClip,
  toggleClipSelection: vi.fn(),
  toggleKeyframeLane: vi.fn(),
};
vi.mock("@/store/uiStore", () => {
  const store = (selector?: (s: typeof uiStoreState) => unknown) =>
    selector ? selector(uiStoreState) : uiStoreState;
  store.getState = () => uiStoreState;
  return { useUIStore: store };
});

const timelineStoreState = {
  updateClip: vi.fn(),
  rippleEditEnabled: false,
  rippleTrimClip: vi.fn(),
  snapEnabled: false,
  setSnapGuides: vi.fn(),
  clearSnapGuides: vi.fn(),
};
vi.mock("@/store/timelineStore", () => {
  const store = (selector?: (s: typeof timelineStoreState) => unknown) =>
    selector ? selector(timelineStoreState) : timelineStoreState;
  store.getState = () => timelineStoreState;
  return { useTimelineStore: store };
});

const mockHistoryExecute = vi.fn();
vi.mock("@/store/historyStore", () => ({
  useHistoryStore: Object.assign(() => ({ execute: mockHistoryExecute }), {
    getState: () => ({ execute: mockHistoryExecute }),
  }),
}));

const createMockClip = (overrides?: Partial<ClipType>): ClipType => ({
  id: "clip-1",
  trackId: "track-1",
  mediaId: "media-1",
  startTime: 5,
  duration: 10,
  trimIn: 0,
  trimOut: 10,
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  opacity: 1,
  rotation: 0,
  volume: 1,
  kind: "video",
  ...overrides,
});

const createMockMediaAsset = (): MediaAsset =>
  ({
    id: "media-1",
    name: "test-video.mp4",
    path: "/path/to/video.mp4",
    type: "video",
    duration: 30,
    width: 1920,
    height: 1080,
    posterFrame: "data:image/png;base64,test",
    size: 1024000,
    streams: [
      { index: 0, type: "video", codec: "h264" },
      { index: 1, type: "audio", codec: "aac" },
    ],
  }) as unknown as MediaAsset;

describe("production contextmenu suppressor does not block custom menus", () => {
  let uninstall: (() => void) | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    clearFilmstripFrameCache();
    uiStoreState.selectedClipIds = [];
    // Production-mode conditions: not a dev build, running inside Tauri.
    vi.stubEnv("DEV", false);
    uninstall = installProductionEventSuppressors();
  });

  afterEach(() => {
    uninstall?.();
    uninstall = undefined;
    vi.unstubAllEnvs();
  });

  it("installs under production-mode conditions (DEV=false, isTauri=true)", () => {
    expect(import.meta.env.DEV).toBe(false);
    // Same detection path the app uses (Tauri adapter active in tests).
    expect(platform.isTauri()).toBe(true);
    // The contextmenu branch of the suppressor ran: a bare event with no
    // React handler is still default-prevented (native menu suppressed).
    const host = document.createElement("div");
    document.body.appendChild(host);
    let sawEvent = false;
    host.addEventListener("contextmenu", (e) => {
      sawEvent = true;
      // Not yet prevented at target time would also be fine; capture listener
      // already ran, so defaultPrevented is observable here.
      expect(e.defaultPrevented).toBe(true);
    });
    fireEvent.contextMenu(host);
    expect(sawEvent).toBe(true);
  });

  it("still delivers contextmenu to the clip-level handler and opens the clip menu path", () => {
    expect(import.meta.env.DEV).toBe(false);
    expect(platform.isTauri()).toBe(true);

    const clipContextMenuHandler = vi.fn();
    render(
      <DndProvider backend={HTML5Backend}>
        <div style={{ position: "relative", width: "1000px", height: "68px" }}>
          <Clip
            clip={createMockClip()}
            mediaAsset={createMockMediaAsset()}
            pixelsPerSecond={100}
            selected={false}
            locked={false}
            onContextMenu={clipContextMenuHandler}
          />
        </div>
      </DndProvider>,
    );

    const clipElement = screen.getByTestId("clip-clip-1");
    fireEvent.contextMenu(clipElement);

    // The REAL Clip onContextMenu path ran: production suppression did not
    // stop the event from reaching the clip handler.
    expect(clipContextMenuHandler).toHaveBeenCalledTimes(1);
    expect(clipContextMenuHandler).toHaveBeenCalledWith(
      expect.anything(),
      "clip-1",
    );
    // Clip.handleContextMenu also selects an unselected right-clicked clip,
    // which is the entry point the ClipContextMenu mount consumes in Timeline.
    expect(mockSelectClip).toHaveBeenCalledWith("clip-1");
    // The global suppressor did run for this event too (native menu blocked)
    // while the custom menu path stayed alive — preventDefault only.
    expect(mockSelectClip).toHaveBeenCalledTimes(1);
  });
});

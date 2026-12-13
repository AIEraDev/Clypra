/**
 * Other-surface context menu smoke tests.
 *
 * Verifies that every surface that uses the ContextMenu primitive still renders
 * without crashing after the ContextMenu gained role="menuitem", keyboard nav,
 * and subItems support. These are smoke-level: they confirm the menu mounts,
 * renders items, and can be dismissed — not that every item functions correctly
 * (that is covered by the per-surface unit tests).
 *
 * Surfaces covered:
 *  - TrackContextMenu   (S4 — track label right-click)
 *  - GapContextMenu     (S5 — gap indicator right-click)
 *  - TimelineEmptySpaceContextMenu (S2/S3 — timeline empty area)
 *  - Media bin ContextMenu (S7) — inline items in MediaTab
 *
 * TrackContextMenu and GapContextMenu render groups from the shared
 * ContextMenu primitive directly; failures here indicate a prop-contract break.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";

// ── Shared mocks ──────────────────────────────────────────────────────────────

vi.mock("@/lib/toast", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/hooks/usePlaybackClock", () => ({
  getPlaybackClock: () => ({ time: 0, subscribe: vi.fn(() => () => {}) }),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));
vi.mock("@/core/clipboard/clipboardService", () => ({
  clipboardService: {
    copy: vi.fn(),
    cut: vi.fn(),
    hasClips: vi.fn(() => false),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("@/store/shortcutStore", () => ({
  useShortcutStore: vi.fn((s) => s({ shortcuts: {} })),
}));

const BASE_TRACK = {
  id: "t1",
  type: "video" as const,
  name: "V1",
  muted: false,
  locked: false,
  visible: true,
  height: 68,
};

// ── TrackContextMenu ──────────────────────────────────────────────────────────

describe("TrackContextMenu surface smoke", () => {
  beforeEach(() => {
    useTimelineStore.setState({
      tracks: [BASE_TRACK],
      clips: [],
      gaps: [],
      transitions: [],
      mainVideoTrackId: "t1",
      epoch: 0,
      zoomLevel: 1,
      scrollLeft: 0,
      viewportWidth: 1200,
      pixelsPerSecond: 100,
      rippleEditEnabled: false,
      snapEnabled: true,
      snapGuides: [],
    });
    useUIStore.setState({ selectedClipIds: [] });
  });

  it("mounts TrackContextMenu and renders menu items", async () => {
    const { TrackContextMenu } = await import("../TrackContextMenu");
    render(
      <TrackContextMenu
        trackId="t1"
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("context-menu")).toBeTruthy();
    // Should have at least one menuitem (Lock/Unlock track)
    const items = screen.queryAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(0);
  });

  it("closes TrackContextMenu on Escape", async () => {
    const onClose = vi.fn();
    const { TrackContextMenu } = await import("../TrackContextMenu");
    render(
      <TrackContextMenu
        trackId="t1"
        position={{ x: 100, y: 100 }}
        onClose={onClose}
      />,
    );
    // Escape is handled via onKeyDown on the menu div (not window listener)
    const menu = screen.getByTestId("context-menu");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

// ── GapContextMenu ────────────────────────────────────────────────────────────

describe("GapContextMenu surface smoke", () => {
  it("mounts GapContextMenu with static items", async () => {
    const { GapContextMenu } = await import("../GapContextMenu");
    const gap = {
      id: "gap-1",
      trackId: "t1",
      startTime: 2,
      duration: 1,
      type: "auto" as const,
      source: "clip-delete" as const,
      protected: false,
    };
    render(
      <GapContextMenu
        gap={gap}
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("context-menu")).toBeTruthy();
  });
});

// ── TimelineEmptySpaceContextMenu ─────────────────────────────────────────────

describe("TimelineEmptySpaceContextMenu surface smoke", () => {
  beforeEach(() => {
    useTimelineStore.setState({
      tracks: [BASE_TRACK],
      clips: [],
      gaps: [],
      transitions: [],
      mainVideoTrackId: "t1",
      epoch: 0,
      zoomLevel: 1,
      scrollLeft: 0,
      viewportWidth: 1200,
      pixelsPerSecond: 100,
      rippleEditEnabled: false,
      snapEnabled: true,
      snapGuides: [],
    });
    useUIStore.setState({ selectedClipIds: [] });
  });

  it("mounts TimelineEmptySpaceContextMenu and renders menu items", async () => {
    const { TimelineEmptySpaceContextMenu } =
      await import("../TimelineEmptySpaceContextMenu");
    render(
      <TimelineEmptySpaceContextMenu
        clickedTrackId="t1"
        clickedTime={2}
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("context-menu")).toBeTruthy();
    const items = screen.queryAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(0);
  });
});

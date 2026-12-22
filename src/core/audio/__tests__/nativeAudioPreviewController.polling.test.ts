import { afterEach, describe, expect, it, vi } from "vitest";
import { PlaybackClock } from "@/core/playback/PlaybackClock";
import {
  NativeAudioPreviewController,
  type NativeAudioPreviewSource,
} from "../nativeAudioPreviewController";
import {
  getNativeAudioStatus,
  nativePlayFromAudio,
  nativeSeekFromAudio,
  nativeTickFromAudio,
  seekNativeAudio,
} from "@/lib/platform/tauri";
import type { NativePlaybackState } from "@/lib/platform/nativeCore";
import {
  buildNativeAudioTimeline,
  syncNativeAudioTimeline,
} from "../nativeAudioTimeline";

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
  configureNativePlayback: vi.fn().mockResolvedValue(undefined),
  getNativeAudioStatus: vi.fn().mockResolvedValue({ audioPositionTicks: 0 }),
  getNativeAudioDiagnostics: vi.fn().mockResolvedValue({
    status: { callbackCount: 0, nonSilentFrames: 0 },
    installedClips: [],
  }),
  nativePauseFromAudio: vi.fn().mockResolvedValue({ audioPositionTicks: 0 }),
  nativePlayFromAudio: vi.fn().mockResolvedValue({ audioPositionTicks: 0 }),
  nativeSeekFromAudio: vi.fn().mockResolvedValue({ audioPositionTicks: 0 }),
  nativeTickFromAudio: vi.fn(),
  pauseNativeAudio: vi.fn().mockResolvedValue(undefined),
  seekNativeAudio: vi.fn().mockResolvedValue(undefined),
  setNativeAudioOutput: vi.fn().mockResolvedValue(undefined),
  setNativeAudioSpeed: vi.fn().mockResolvedValue(undefined),
  stopNativeAudio: vi.fn().mockResolvedValue(undefined),
  updateNativeAudioClipParameters: vi.fn().mockResolvedValue(undefined),
  updateNativeAudioClipParametersBatch: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../nativeAudioTimeline", () => ({
  buildNativeAudioTimeline: vi.fn().mockReturnValue({ clips: [] }),
  syncNativeAudioTimeline: vi.fn().mockResolvedValue({
    snapshot: { clips: [] },
    installedCount: 0,
  }),
}));

const source: NativeAudioPreviewSource = {
  projectRevision: "polling-regression",
  frameRate: 30,
  duration: 30,
  audioTrackCount: 1,
  clips: [],
  tracks: [],
  assets: [],
};

function nativeState(audioPositionTicks: number): NativePlaybackState {
  return {
    contractVersion: 1,
    projectRevision: source.projectRevision,
    audioPositionTicks,
    presentedFrame: null,
    droppedFrames: 0,
    buffering: false,
    clockStatus: "audio",
  };
}

/** Test-only view of the polling boundary; production ownership remains private. */
interface PollingControllerHarness {
  active: boolean;
  lastState: ReturnType<PlaybackClock["getState"]> | null;
  transportQueue: Promise<void>;
  sourceSyncQueue: Promise<void>;
  _rendererState: string;
  handleClockState(state: ReturnType<PlaybackClock["getState"]>): void;
  pollNativeClock(): Promise<void>;
  invalidateNativeClockPolls(): void;
}

function pollingHarness(
  controller: NativeAudioPreviewController,
): PollingControllerHarness {
  return controller as unknown as PollingControllerHarness;
}

describe("NativeAudioPreviewController native clock polling", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("REGRESSION: does not overlap native clock polls while a delayed poll is unresolved", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.play();

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;

    let resolveFirstPoll!: (value: NativePlaybackState) => void;
    vi.mocked(nativeTickFromAudio).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstPoll = resolve;
        }) as ReturnType<typeof nativeTickFromAudio>,
    );

    const firstPoll = polling.pollNativeClock();
    const overlappingPoll = polling.pollNativeClock();

    expect(nativeTickFromAudio).toHaveBeenCalledTimes(1);

    resolveFirstPoll(nativeState(1_000_000));
    await Promise.all([firstPoll, overlappingPoll]);

    await polling.pollNativeClock();
    expect(nativeTickFromAudio).toHaveBeenCalledTimes(2);

    await controller.dispose();
    clock.dispose();
  });

  it("drops a delayed poll once a same-run seek invalidates its observation", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.play();

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    const adoptPosition = vi.spyOn(clock, "setNativeClockPosition");
    let resolvePoll!: (value: NativePlaybackState) => void;
    vi.mocked(nativeTickFromAudio).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve;
        }) as ReturnType<typeof nativeTickFromAudio>,
    );

    const delayedPoll = polling.pollNativeClock();
    polling.invalidateNativeClockPolls();
    resolvePoll(nativeState(8_000_000));
    await delayedPoll;

    expect(adoptPosition).not.toHaveBeenCalled();

    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: immediate Play rejects a pre-play native position instead of rewinding the playhead", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.seek(5);

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    polling.lastState = clock.getState();
    const unsubscribe = clock.subscribe((state) => polling.handleClockState(state));
    vi.mocked(nativePlayFromAudio).mockResolvedValueOnce(nativeState(0));

    clock.play();
    await polling.transportQueue;
    vi.mocked(nativeTickFromAudio).mockResolvedValue(nativeState(0));
    await polling.pollNativeClock();

    expect(nativePlayFromAudio).toHaveBeenCalledTimes(1);
    expect(clock.time).toBeGreaterThanOrEqual(4.9);

    unsubscribe();
    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: paused seek rejects spurious 0-tick native status during background audio sync", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    // User seeks forward to 10 seconds while paused
    clock.seek(10);

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    polling.lastState = clock.getState();

    const adoptPosition = vi.spyOn(clock, "setNativeClockPosition");
    // Simulate background native audio status returning 0 (uninitialized stream)
    vi.mocked(getNativeAudioStatus).mockResolvedValueOnce({ audioPositionTicks: 0 } as any);

    await polling.pollNativeClock();

    // Must NOT adopt 0 or wipe the user's seek!
    expect(adoptPosition).not.toHaveBeenCalledWith(0, expect.anything(), expect.anything(), expect.anything());
    expect(clock.time).toBe(10);

    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: updateSource re-seeks paused native audio to current clock position", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.seek(7.5);

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    polling.lastState = clock.getState();

    vi.mocked(seekNativeAudio).mockClear();
    vi.mocked(buildNativeAudioTimeline).mockReturnValueOnce({
      clips: [{ clipId: "c1" } as any],
    } as any);
    vi.mocked(syncNativeAudioTimeline).mockResolvedValueOnce({
      snapshot: { clips: [{ clipId: "c1" } as any] },
      installedCount: 1,
    } as any);

    // Trigger updateSource with a new source snapshot while paused
    const nextSource = { ...source, projectRevision: "revision-2" };
    controller.updateSource(nextSource);
    await polling.sourceSyncQueue;
    await polling.transportQueue;

    // Must have enqueued a seek to 7.5s (7_500_000 ticks) in CPAL
    expect(seekNativeAudio).toHaveBeenCalledWith(7_500_000, expect.anything());

    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: updateSource resumes playback when clock is playing even if rendererState was ready", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.seek(3.0);
    clock.play();

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    polling._rendererState = "ready"; // Not "resolving"
    polling.lastState = clock.getState();

    vi.mocked(nativePlayFromAudio).mockClear();
    vi.mocked(nativePlayFromAudio).mockResolvedValueOnce(nativeState(3_000_000));
    vi.mocked(buildNativeAudioTimeline).mockReturnValueOnce({
      clips: [{ clipId: "c1" } as any],
    } as any);
    vi.mocked(syncNativeAudioTimeline).mockResolvedValueOnce({
      snapshot: { clips: [{ clipId: "c1" } as any] },
      installedCount: 1,
    } as any);

    const nextSource = { ...source, projectRevision: "revision-3" };
    controller.updateSource(nextSource);
    await polling.sourceSyncQueue;
    await polling.transportQueue;

    expect(nativePlayFromAudio).toHaveBeenCalled();

    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: seek during playback completes seek before adopting native position", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.play();

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    polling.lastState = clock.getState();

    // Seek forward to 7.5s while playing; nativeSeekFromAudio returns frame-floored 7.466s
    vi.mocked(seekNativeAudio).mockClear();
    vi.mocked(nativeSeekFromAudio).mockResolvedValueOnce(nativeState(7_466_666));

    clock.seek(7.5);
    (controller as any).handleClockState(clock.getState());
    await polling.transportQueue;

    expect(seekNativeAudio).toHaveBeenCalledWith(7_500_000, expect.any(Object));
    expect(clock.isSeeking).toBe(false);
    expect(Math.abs(clock.time - 7.5)).toBeLessThan(0.05);

    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: paused seek -> immediate play supersedes stale paused seek before adoptNativePosition", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.seek(5.0);

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    polling.lastState = clock.getState();

    let resolveFirstSeek!: () => void;
    vi.mocked(seekNativeAudio).mockClear();
    vi.mocked(nativeSeekFromAudio).mockClear();
    vi.mocked(nativePlayFromAudio).mockClear();
    vi.mocked(seekNativeAudio).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirstSeek = resolve;
        }),
    );
    vi.mocked(nativePlayFromAudio).mockResolvedValueOnce(nativeState(3_020_000));

    // User seeks backward to 3.0s while paused, then immediately presses Play
    clock.seek(3.0);
    (controller as any).handleClockState(clock.getState());
    await Promise.resolve();
    clock.play();
    (controller as any).handleClockState(clock.getState());

    resolveFirstSeek();
    await polling.transportQueue;

    // The paused seek must have been superseded once clock transitioned to playing,
    // so nativeSeekFromAudio must NOT run and adopt a pre-play paused sample.
    expect(nativeSeekFromAudio).not.toHaveBeenCalled();
    expect(nativePlayFromAudio).toHaveBeenCalledTimes(1);

    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: updateSource while paused reads live clock.time inside transportQueue after concurrent seek", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.seek(5.0);

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    polling.lastState = clock.getState();

    // Hold transportQueue busy while updateSource completes
    let releaseTransport!: () => void;
    const blocker = new Promise<void>((resolve) => {
      releaseTransport = resolve;
    });
    polling.transportQueue = blocker;

    vi.mocked(seekNativeAudio).mockClear();
    vi.mocked(buildNativeAudioTimeline).mockReturnValueOnce({
      clips: [{ clipId: "c1-left" } as any, { clipId: "c1-right" } as any],
    } as any);
    vi.mocked(syncNativeAudioTimeline).mockResolvedValueOnce({
      snapshot: {
        clips: [{ clipId: "c1-left" } as any, { clipId: "c1-right" } as any],
      },
      installedCount: 2,
    } as any);

    controller.updateSource({ ...source, projectRevision: "split-rev" });
    await polling.sourceSyncQueue;

    // Before the queued seek-paused runs, user seeks backward to 2.5s
    clock.seek(2.5);
    releaseTransport();
    await polling.transportQueue;

    // Must seek to live 2.5s (2_500_000 ticks), NOT stale 5.0s (5_000_000 ticks)
    expect(seekNativeAudio).toHaveBeenCalledWith(2_500_000, expect.anything());
    expect(seekNativeAudio).not.toHaveBeenCalledWith(5_000_000, expect.anything());

    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: split (updateSource in-flight) -> seek -> immediate play reads live clock.time and sets startup handoff", async () => {
    const clock = new PlaybackClock();
    clock.setDuration(source.duration);
    clock.setNativeClockAuthority(true);
    clock.seek(5.0);

    const controller = new NativeAudioPreviewController({ clock, source });
    const polling = pollingHarness(controller);
    polling.active = true;
    polling.lastState = clock.getState();

    let resolveSync!: (value: any) => void;
    vi.mocked(buildNativeAudioTimeline).mockReturnValueOnce({
      clips: [{ clipId: "c1-left" } as any, { clipId: "c1-right" } as any],
    } as any);
    vi.mocked(syncNativeAudioTimeline).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSync = resolve;
        }),
    );

    // 1. Split triggers updateSource (syncNativeAudioTimeline in-flight)
    controller.updateSource({ ...source, projectRevision: "split-rev-play" });

    // 2. User seeks backward to 2.0s and immediately presses Play
    clock.seek(2.0);
    (controller as any).handleClockState(clock.getState());
    clock.play();
    (controller as any).handleClockState(clock.getState());
    await polling.transportQueue;

    // Hold transportQueue briefly when sync resolves to simulate queue delay
    let releaseTransport!: () => void;
    polling.transportQueue = new Promise<void>((resolve) => {
      releaseTransport = resolve;
    });

    vi.mocked(seekNativeAudio).mockClear();
    vi.mocked(nativePlayFromAudio).mockClear();
    vi.mocked(nativePlayFromAudio).mockResolvedValueOnce(nativeState(2_500_000));

    // 3. syncNativeAudioTimeline finishes while clock is playing
    vi.mocked(seekNativeAudio).mockClear();
    vi.mocked(nativePlayFromAudio).mockClear();
    vi.mocked(nativePlayFromAudio).mockResolvedValueOnce(nativeState(2_500_000));
    resolveSync({
      snapshot: {
        clips: [{ clipId: "c1-left" } as any, { clipId: "c1-right" } as any],
      },
      installedCount: 2,
    });
    await polling.sourceSyncQueue;

    // Advance clock before transportQueue executes
    clock.resyncNativeClockPosition(2.5, 1.0);
    releaseTransport();
    await polling.transportQueue;

    // Must seek to live ~2.5s (2_500_000 ticks), NOT stale 2.0s (2_000_000 ticks)
    const seekCalls = vi.mocked(seekNativeAudio).mock.calls;
    expect(seekCalls.length).toBeGreaterThan(0);
    const lastSeekTicks = seekCalls[seekCalls.length - 1][0];
    expect(lastSeekTicks).toBeGreaterThanOrEqual(2_450_000);

    await controller.dispose();
    clock.dispose();
  });

  it("schedules Stage 2 full-timeline audio sync when fast-start window is empty due to muted track", async () => {
    const clock = new PlaybackClock();
    clock.setNativeClockAuthority(true);

    const tracks = [
      { id: "t-muted", type: "video" as const, name: "V1", muted: true, locked: false, visible: true, height: 68 },
      { id: "t-audible", type: "video" as const, name: "V2", muted: false, locked: false, visible: true, height: 68 },
    ];
    const clips = [
      { id: "c-muted", trackId: "t-muted", mediaId: "m1", kind: "video" as const, startTime: 0, duration: 10, trimIn: 0, trimOut: 10, x: 0, y: 0, width: 1920, height: 1080, opacity: 1, rotation: 0 },
      { id: "c-audible", trackId: "t-audible", mediaId: "m2", kind: "video" as const, startTime: 20, duration: 100, trimIn: 0, trimOut: 100, x: 0, y: 0, width: 1920, height: 1080, opacity: 1, rotation: 0 },
    ];
    const assets = [
      { id: "m1", name: "a.mp4", type: "video" as const, path: "/tmp/a.mp4", size: 1, duration: 10, hasAudio: true },
      { id: "m2", name: "b.mp4", type: "video" as const, path: "/tmp/b.mp4", size: 1, duration: 100, hasAudio: true },
    ];

    // Mock buildNativeAudioTimeline so Stage 1 [0, 12s] returns 0 clips (t-muted is muted),
    // while full-timeline [0, 120s] returns c-audible.
    const fullClip = {
      clipId: "c-audible",
      path: "/tmp/b.mp4",
      timelineStartTicks: 20_000_000,
      sourceStartTicks: 0,
      durationTicks: 100_000_000,
      clipSpeed: 1,
      gain: 1,
      pan: 0,
      fadeInTicks: 0,
      fadeOutTicks: 0,
      fadeInCurve: "linear",
      fadeOutCurve: "linear",
      volumeKeyframes: [],
      preservePitch: true,
    } as any;
    const timelineModule = await import("../nativeAudioTimeline");
    const buildSpy = vi.spyOn(timelineModule, "buildNativeAudioTimeline").mockImplementation(
      (_clips, _tracks, _assets, _start, _end, options) => {
        if (options?.windowStart !== undefined && options?.windowEnd !== undefined && options.windowEnd < 20) {
          return { clips: [] } as any;
        }
        return { clips: [fullClip] } as any;
      },
    );

    vi.mocked(syncNativeAudioTimeline).mockClear();
    vi.mocked(syncNativeAudioTimeline)
      .mockResolvedValueOnce({ snapshot: { clips: [] } } as any)
      .mockResolvedValueOnce({ snapshot: { clips: [fullClip] } } as any);

    const controller = new NativeAudioPreviewController({
      clock,
      source: {
        projectRevision: "reopen-muted-rev",
        frameRate: 30,
        duration: 120,
        audioTrackCount: 0,
        clips: clips as any,
        tracks,
        assets: assets as any,
      },
    });

    await controller.initialize();
    // Allow Stage 2 background expansion promise to settle
    await new Promise((r) => setTimeout(r, 10));

    expect(vi.mocked(syncNativeAudioTimeline)).toHaveBeenCalledTimes(2);
    expect(controller.audioSourceState).toBe("resolved");
    expect(controller.audioRendererState).toBe("ready");
    expect(clock.nativeAudioWasUnavailable).toBe(false);

    buildSpy.mockRestore();
    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: updateSource does not re-slice long timelines into fast-start window after graph is installed", async () => {
    const clock = new PlaybackClock();
    clock.setNativeClockAuthority(true);

    const tracks = [
      { id: "t1", type: "video" as const, name: "V1", muted: false, locked: false, visible: true, height: 68 },
    ];
    const clips = [
      { id: "c1", trackId: "t1", mediaId: "m1", kind: "video" as const, startTime: 0, duration: 30, trimIn: 0, trimOut: 30, x: 0, y: 0, width: 1920, height: 1080, opacity: 1, rotation: 0 },
      { id: "c2", trackId: "t1", mediaId: "m2", kind: "video" as const, startTime: 35, duration: 60, trimIn: 0, trimOut: 60, x: 0, y: 0, width: 1920, height: 1080, opacity: 1, rotation: 0 },
    ];
    const assets = [
      { id: "m1", name: "a.mp4", type: "video" as const, path: "/tmp/a.mp4", size: 1, duration: 30, hasAudio: true },
      { id: "m2", name: "b.mp4", type: "video" as const, path: "/tmp/b.mp4", size: 1, duration: 60, hasAudio: true },
    ];

    const timelineModule = await import("../nativeAudioTimeline");
    const c1Snap = {
      clipId: "c1",
      path: "/tmp/a.mp4",
      timelineStartTicks: 0,
      sourceStartTicks: 0,
      durationTicks: 30_000_000,
      clipSpeed: 1,
      gain: 1,
      pan: 0,
      fadeInTicks: 0,
      fadeOutTicks: 0,
      fadeInCurve: "linear",
      fadeOutCurve: "linear",
      volumeKeyframes: [],
      preservePitch: true,
    } as any;
    const c2Snap = { ...c1Snap, clipId: "c2", path: "/tmp/b.mp4", timelineStartTicks: 35_000_000, durationTicks: 60_000_000 };

    const buildSpy = vi.spyOn(timelineModule, "buildNativeAudioTimeline").mockReturnValue({
      clips: [c1Snap],
    } as any);

    vi.mocked(syncNativeAudioTimeline).mockClear();
    vi.mocked(syncNativeAudioTimeline).mockResolvedValue({
      snapshot: { clips: [c1Snap] },
    } as any);

    const controller = new NativeAudioPreviewController({
      clock,
      source: {
        projectRevision: "init-rev",
        frameRate: 30,
        duration: 95,
        audioTrackCount: 1,
        clips: [clips[0]] as any,
        tracks,
        assets: assets as any,
      },
    });
    await controller.initialize();

    // Seek to 40s (past c1) and trigger a timeline edit via updateSource
    clock.seek(40);
    buildSpy.mockReturnValue({ clips: [c1Snap, c2Snap] } as any);
    vi.mocked(syncNativeAudioTimeline).mockClear();
    vi.mocked(syncNativeAudioTimeline).mockResolvedValueOnce({
      snapshot: { clips: [c1Snap, c2Snap] },
    } as any);

    controller.updateSource({
      projectRevision: "edit-at-40s",
      frameRate: 30,
      duration: 95,
      audioTrackCount: 1,
      clips: clips as any,
      tracks,
      assets: assets as any,
    });
    await pollingHarness(controller).sourceSyncQueue;

    expect(vi.mocked(syncNativeAudioTimeline)).toHaveBeenCalledTimes(1);
    const syncOptions = vi.mocked(syncNativeAudioTimeline).mock.calls[0]?.[5];
    expect(syncOptions?.windowStart).toBeUndefined();
    expect(syncOptions?.windowEnd).toBeUndefined();

    buildSpy.mockRestore();
    await controller.dispose();
    clock.dispose();
  });

  it("REGRESSION: schedules Stage 2 full-timeline audio sync for a single >15s clip sliced by fast-start window", async () => {
    const clock = new PlaybackClock();
    clock.setNativeClockAuthority(true);

    const tracks = [
      { id: "t1", type: "video" as const, name: "V1", muted: false, locked: false, visible: true, height: 68 },
    ];
    const clips = [
      { id: "c-long", trackId: "t1", mediaId: "m1", kind: "video" as const, startTime: 0, duration: 29.333, trimIn: 0, trimOut: 29.333, x: 0, y: 0, width: 720, height: 1280, opacity: 1, rotation: 0 },
    ];
    const assets = [
      { id: "m1", name: "punkcliff.mp4", type: "video" as const, path: "/tmp/punkcliff.mp4", size: 1, duration: 29.333, hasAudio: true },
    ];

    const stage1Clip = {
      clipId: "c-long",
      path: "/tmp/punkcliff.mp4",
      timelineStartTicks: 0,
      sourceStartTicks: 0,
      durationTicks: 12_000_000,
      clipSpeed: 1,
      gain: 1,
      pan: 0,
      fadeInTicks: 0,
      fadeOutTicks: 0,
      fadeInCurve: "linear",
      fadeOutCurve: "linear",
      volumeKeyframes: [],
      preservePitch: true,
    } as any;
    const fullClip = {
      ...stage1Clip,
      durationTicks: 29_333_000,
    } as any;

    const timelineModule = await import("../nativeAudioTimeline");
    const buildSpy = vi.spyOn(timelineModule, "buildNativeAudioTimeline").mockImplementation(
      (_clips, _tracks, _assets, _start, _end, options) => {
        if (options?.windowStart !== undefined && options?.windowEnd !== undefined) {
          return { clips: [stage1Clip] } as any;
        }
        return { clips: [fullClip] } as any;
      },
    );

    vi.mocked(syncNativeAudioTimeline).mockClear();
    vi.mocked(syncNativeAudioTimeline)
      .mockResolvedValueOnce({ snapshot: { clips: [stage1Clip] } } as any)
      .mockResolvedValueOnce({ snapshot: { clips: [fullClip] } } as any);

    const controller = new NativeAudioPreviewController({
      clock,
      source: {
        projectRevision: "single-29s-clip",
        frameRate: 30,
        duration: 29.333,
        audioTrackCount: 1,
        clips: clips as any,
        tracks,
        assets: assets as any,
      },
    });

    await controller.initialize();
    await new Promise((r) => setTimeout(r, 10));

    expect(vi.mocked(syncNativeAudioTimeline)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(syncNativeAudioTimeline).mock.calls[1]?.[5]?.windowEnd).toBeUndefined();
    expect((controller as any).installedSnapshot?.clips?.[0]?.durationTicks).toBe(29_333_000);

    buildSpy.mockRestore();
    await controller.dispose();
    clock.dispose();
  });
});

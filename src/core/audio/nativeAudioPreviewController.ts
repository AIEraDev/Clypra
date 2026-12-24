import type { Clip, MediaAsset, Track } from "@/types";
import {
  PlaybackClock,
  type PlaybackClockState,
} from "@/core/playback/PlaybackClock";
import {
  configureNativePlayback,
  getNativeAudioStatus,
  getNativeAudioDiagnostics,
  nativePauseFromAudio,
  nativePlayFromAudio,
  nativeSeekFromAudio,
  nativeTickFromAudio,
  pauseNativeAudio,
  seekNativeAudio as invokeSeekNativeAudio,
  type NativeAudioSeekTelemetry,
  setNativeAudioOutput,
  setNativeAudioSpeed,
  stopNativeAudio,
  updateNativeAudioClipParameters,
  updateNativeAudioClipParametersBatch,
} from "@/lib/platform/tauri";
import { isTauriRuntime } from "@/lib/platform/tauri";
import { NATIVE_CORE_CONTRACT_VERSION } from "@/lib/platform/nativeCore";
import {
  buildNativeAudioTimeline,
  syncNativeAudioTimeline,
  type NativeAudioTimelineSnapshot,
} from "./nativeAudioTimeline";

const FAST_START_AUDIO_WINDOW_SECONDS = 12;
import { getActiveAudioClips } from "@/core/timeline/audioClips";

async function seekNativeAudio(
  positionTicks: number,
  correlation?: { generation?: number; telemetry?: NativeAudioSeekTelemetry },
): Promise<void> {
  const currentIntent = getActiveSessionOrNull()
    ?.transportAuthority?.getSeekController()
    ?.getCurrent();
  const existing = correlation?.telemetry;
  return invokeSeekNativeAudio(positionTicks, {
    generation: correlation?.generation,
    telemetry: {
      caller: existing?.caller ?? "NativeAudioPreviewController",
      source: existing?.source ?? currentIntent?.source ?? "audio-controller",
      intentId: existing?.intentId ?? currentIntent?.intentId ?? null,
      reason: existing?.reason ?? "native-audio-controller-seek",
      ...existing,
    },
  });
}
type TelemetryInteractionName = string;
type TelemetryInteractionOutcome = "completed" | "superseded" | "failed";
interface TelemetryInteraction {
  id: string;
  name: TelemetryInteractionName;
  outcome: TelemetryInteractionOutcome;
  queueWaitUs?: number;
  audioSeekUs?: number;
  audioTransportUs?: number;
  inputToAudioUs?: number;
}
import { getActiveSessionOrNull } from "@/core/runtime/ProjectSession";
import { appLifecycleCoordinator } from "@/core/runtime/AppLifecycleCoordinator";
import type { TransportAuthority } from "@/core/playback/TransportAuthority";
import { dlog, dspan } from "@/lib/devLog";
import { toast } from "@/lib/toast";
import type { NativeAudioStatus } from "@/lib/platform/nativeCore";

const NATIVE_PREVIEW_AUDIO_OPTIONS = { preserveTransportPitch: true } as const;

/**
 * Explicit lifecycle state for the audio renderer.
 *
 * Distinct from PlaybackSessionState — the audio renderer may be in any of
 * these states while the PlaybackTimeline is "playing". The renderer is an
 * independent consumer of the timeline; it must never gate video playback.
 *
 *   detached   → not yet asked to participate (controller not initialized)
 *   resolving  → waiting for asset paths to hydrate (paths are still "")
 *   loading    → paths resolved, CPAL graph being built / clips installing
 *   ready      → buffered and ready to output; CPAL stream open
 *   playing    → outputting audio and sending clock positions to PlaybackClock
 *   error      → failed; video continues unaffected
 */
export type AudioRendererState =
  | "detached"
  | "resolving"
  | "loading"
  | "ready"
  | "playing"
  | "error";

/**
 * Explicit state for audio asset source resolution.
 *
 * Distinct from AudioRendererState — source resolution is about whether we
 * know WHERE the audio data is. Renderer state is about whether we are
 * PLAYING it.
 *
 *   unknown    → no audio tracks on timeline (project may be truly silent)
 *   resolving  → audio clips exist but asset.path is "" (asset not yet probed)
 *   resolved   → all audible clips have a non-empty path
 *   invalid    → path resolved but file is missing/unreadable
 */
export type AudioSourceState = "unknown" | "resolving" | "resolved" | "invalid";

interface TimedInteraction {
  startedAt: number;
  telemetry: TelemetryInteraction;
}

type NativeAudioStatusLike = Pick<
  NativeAudioStatus,
  | "underrunCount"
  | "streamErrorCount"
  | "sampleRate"
  | "channels"
  | "sampleFormat"
  | "playing"
>;

/**
 * A native clock position is only authoritative after the seek → play
 * handoff for the current transport run has completed. Until then the
 * PlaybackClock keeps projecting the user-visible time from its wall-clock
 * anchor, so a pre-play CPAL sample cannot rewind a just-started program.
 */
interface NativeClockStartupHandoff {
  transportEpoch: number;
  minimumAcceptedTime: number;
}

export interface NativeAudioPreviewSource {
  projectRevision: string;
  frameRate: number;
  duration: number;
  audioTrackCount: number;
  clips: Clip[];
  tracks: Track[];
  assets: MediaAsset[];
}

export interface NativeAudioPreviewControllerOptions {
  clock: PlaybackClock;
  source: NativeAudioPreviewSource;
  /** Session-owned epoch source. Native completions from an old epoch are ignored. */
  transportAuthority?: TransportAuthority;
  onError?: (error: Error) => void;
}

/**
 * Bridges the native audio clock to the existing PlaybackClock contract.
 * In Tauri this controller is the sole program-preview audio/time authority.
 */
export class NativeAudioPreviewController {
  private readonly clock: PlaybackClock;
  private source: NativeAudioPreviewSource;
  private readonly onError?: (error: Error) => void;
  private readonly transportAuthority?: TransportAuthority;
  private unsubscribe: (() => void) | null = null;
  private unlistenLifecycle: (() => void) | null = null;
  private unlistenClipFailure: (() => void) | null = null;
  private notifiedFailureClipIds = new Set<string>();
  private pollHandle: ReturnType<typeof setInterval> | null = null;
  /**
   * Native audio clock polls are observations, not transport commands. Keep at
   * most one IPC request in flight so a delayed older observation can never
   * arrive after a newer one and rewind the sole PlaybackClock authority.
   */
  private nativeClockPollInFlight = false;
  private lastAudioReliabilityLogAt = 0;
  private lastLoggedUnderrunCount = 0;
  private lastLoggedStreamErrorCount = 0;
  private lastObservedAudioPositionTicks: number | null = null;
  /** Invalidates an in-flight observation when transport intent changes. */
  private nativeClockPollGeneration = 0;
  /**
   * Transport has a dedicated short-command lane. Play/pause/seek must never
   * wait behind a media decode or atomic graph replacement initiated by a
   * timeline edit.
   */
  private transportQueue: Promise<void> = Promise.resolve();
  /** Latest-value lane for expensive timeline/clip graph synchronization. */
  private sourceSyncQueue: Promise<void> = Promise.resolve();
  private lastState: PlaybackClockState | null = null;
  private lastClockNotificationTime = performance.now();
  private active = false;
  private disposed = false;
  private commandRevision = 0;
  /** Latest paused seek intent. Rapid scrubs collapse to the newest target. */
  private seekIntentRevision = 0;
  /** Last explicit PlaybackClock seek already sent to the native audio graph. */
  private lastHandledClockSeekRevision = 0;
  /** Timeline edits collapse to the newest candidate instead of queuing rebuilds. */
  private pendingSource: NativeAudioPreviewSource | null = null;
  private sourceUpdateScheduled = false;
  private installedSnapshot: NativeAudioTimelineSnapshot | null = null;
  private loadedAudioWindow: { start: number; end: number } | null = null;
  /** Full-timeline snapshot currently being expanded in Stage 2 background sync. */
  private fullExpectedSnapshot: NativeAudioTimelineSnapshot | null = null;
  /** Monotonic generation invalidating superseded Stage 2 background expansions. */
  private fullExpansionGeneration = 0;
  /** Epoch of a play/restart transport transition currently in flight. */
  private pendingPlayEpoch: number | null = null;
  /** Rejects pre-play native samples until audio confirms the current handoff. */
  private nativeClockStartupHandoff: NativeClockStartupHandoff | null = null;
  private outputVolume = 1;
  private outputMuted = false;
  private initializationUs = 0;
  /** A single bounded probe for the first audible callback after Play. */
  private startupProbe: {
    intentId: string;
    startedAt: number;
    callbackCount: number;
    nonSilentFrames: number;
    installedClipCount: number;
    playCommandUs?: number;
    firstSampleSpan: ReturnType<typeof dspan>;
    firstCallbackSpan: ReturnType<typeof dspan>;
  } | null = null;
  /**
   * Guards against an infinite restart loop after a silent-timeout.
   * On Windows Intel iGPU drivers the CPAL stream sometimes initialises before
   * the D3D12 audio device is fully enumerated, producing only silent callbacks.
   * We attempt one automatic restart (500 ms delay) before surfacing the error.
   */
  private silentTimeoutRetried = false;
  /**
   * Explicit audio renderer lifecycle state. Transitions independently of the
   * PlaybackTimeline — the renderer is a consumer, not an authority.
   * Read via audioRendererState getter for telemetry / UI indicators.
   */
  private _rendererState: AudioRendererState = "detached";
  /**
   * Audio asset source resolution state. Distinguishes "we don't know where
   * the audio is yet" (resolving) from "there is genuinely no audio" (unknown).
   * This is the key distinction that eliminates false audio-unavailable signals.
   */
  private _sourceState: AudioSourceState = "unknown";

  constructor(options: NativeAudioPreviewControllerOptions) {
    this.clock = options.clock;
    this.source = options.source;
    this.onError = options.onError;
    this.transportAuthority = options.transportAuthority;
    // Do not replay a seek that happened before this controller became the
    // native transport owner; initialisation performs its own exact seek.
    this.lastHandledClockSeekRevision = this.clock.seekRevision;
  }

  get isActive(): boolean {
    return this.active;
  }

  /**
   * Current audio renderer lifecycle state.
   * Transitions independently of the PlaybackTimeline. Use for telemetry
   * and UI indicators (e.g. "Audio: Loading..." while video plays).
   */
  get audioRendererState(): AudioRendererState {
    return this._rendererState;
  }

  /**
   * Current audio asset source resolution state.
   * "resolving" means paths haven't hydrated yet — NOT the same as "no audio".
   */
  get audioSourceState(): AudioSourceState {
    return this._sourceState;
  }

  setOutput(volume: number, muted: boolean): void {
    this.outputVolume = Math.max(0, Math.min(1, volume / 100));
    this.outputMuted = muted;
    if (!this.active || this.disposed) return;
    this.enqueueTransport(
      () => setNativeAudioOutput(this.outputVolume, this.outputMuted),
      "set-output",
    );
  }

  /**
   * AU-2 fix: Update the timeline audio graph dynamically without tearing down
   * the active CPAL playback stream or clock authority.
   */
  private async syncSourceWithOptionalFastStart(
    source: NativeAudioPreviewSource,
    centerTime: number,
    useFastStartWindow: boolean = true,
  ): Promise<NativeAudioTimelineSnapshot> {
    const initialTime = Math.max(0, centerTime || 0);
    const shouldChunkFastStart =
      useFastStartWindow &&
      source.duration > FAST_START_AUDIO_WINDOW_SECONDS + 3 &&
      source.clips.some(
        (c) => (c.duration ?? 0) > FAST_START_AUDIO_WINDOW_SECONDS + 3,
      );

    const winStart = Math.max(0, initialTime - 1);
    const winEnd = Math.min(
      source.duration,
      winStart + FAST_START_AUDIO_WINDOW_SECONDS,
    );

    const timeline = await syncNativeAudioTimeline(
      source.clips,
      source.tracks,
      source.assets,
      0,
      source.duration,
      shouldChunkFastStart
        ? { ...NATIVE_PREVIEW_AUDIO_OPTIONS, windowStart: winStart, windowEnd: winEnd }
        : NATIVE_PREVIEW_AUDIO_OPTIONS,
    );

    const initialSnapshot = timeline.snapshot;
    this.installedSnapshot = initialSnapshot;
    const fullTargetSnapshot = shouldChunkFastStart
      ? buildNativeAudioTimeline(
          source.clips,
          source.tracks,
          source.assets,
          0,
          source.duration,
          NATIVE_PREVIEW_AUDIO_OPTIONS,
        )
      : null;
    const isFastStartWindowed =
      shouldChunkFastStart &&
      fullTargetSnapshot !== null &&
      fullTargetSnapshot.clips.length > 0 &&
      !hasSameClipLayout(initialSnapshot, fullTargetSnapshot);
    this.loadedAudioWindow = isFastStartWindowed
      ? { start: winStart, end: winEnd }
      : null;

    if (isFastStartWindowed && fullTargetSnapshot) {
      // Stage 2: expand full-timeline audio in background so playback never hits EOF,
      // and so unmuted clips outside the fast-start window are still installed even when
      // tracks covering [winStart, winEnd] are muted.
      this.fullExpectedSnapshot = fullTargetSnapshot;
      const expansionGen = ++this.fullExpansionGeneration;
      void syncNativeAudioTimeline(
        source.clips,
        source.tracks,
        source.assets,
        0,
        source.duration,
        NATIVE_PREVIEW_AUDIO_OPTIONS,
      )
        .then((fullResult) => {
          if (
            !this.disposed &&
            this.fullExpansionGeneration === expansionGen
          ) {
            const wasEmpty = (this.installedSnapshot?.clips.length ?? 0) === 0;
            this.installedSnapshot = fullResult.snapshot;
            this.loadedAudioWindow = null;
            this.fullExpectedSnapshot = null;
            if (wasEmpty && fullResult.snapshot.clips.length > 0) {
              this._sourceState = "resolved";
              this._rendererState = "ready";
              this.clock.clearNativeAudioUnavailable();
              if (this.active) {
                if (this.clock.state === "playing" && this.clock.speed > 0) {
                  const transportEpoch = this.currentTransportEpoch();
                  this.enqueueTransport(async () => {
                    if (
                      !this.active ||
                      this.disposed ||
                      this.clock.state !== "playing" ||
                      !this.isCurrentTransportEpoch(transportEpoch)
                    ) {
                      return;
                    }
                    const liveTime = this.clock.time;
                    await seekNativeAudio(secondsToTicks(liveTime));
                    if (
                      !this.active ||
                      this.disposed ||
                      this.clock.state !== "playing" ||
                      !this.isCurrentTransportEpoch(transportEpoch)
                    ) {
                      return;
                    }
                    this.beginNativeClockStartupHandoff(transportEpoch, liveTime);
                    const nativeState = await nativePlayFromAudio();
                    this.adoptNativePosition(nativeState.audioPositionTicks);
                    this._rendererState = "playing";
                  }, "seek-then-play");
                } else {
                  this.enqueueTransport(async () => {
                    if (
                      !this.active ||
                      this.disposed ||
                      this.clock.getState().state === "playing"
                    ) {
                      return;
                    }
                    await seekNativeAudio(secondsToTicks(this.clock.time));
                  }, "seek");
                }
              }
            }
          }
        })
        .catch(() => {
          if (this.fullExpansionGeneration === expansionGen) {
            this.fullExpectedSnapshot = null;
          }
        });
    } else {
      this.fullExpansionGeneration += 1;
      this.fullExpectedSnapshot = null;
    }

    return initialSnapshot;
  }

  updateSource(source: NativeAudioPreviewSource): void {
    this.source = source;
    this.pendingSource = source;
    if (!this.active || this.disposed) return;
    if (this.sourceUpdateScheduled) return;
    this.sourceUpdateScheduled = true;
    this.enqueueSourceSync(async () => {
      try {
        while (this.pendingSource && !this.disposed) {
          const nextSource = this.pendingSource;
          this.pendingSource = null;
          const nextSnapshot = buildNativeAudioTimeline(
            nextSource.clips,
            nextSource.tracks,
            nextSource.assets,
            0,
            nextSource.duration,
            NATIVE_PREVIEW_AUDIO_OPTIONS,
          );

          const alreadyExpandingSameLayout =
            this.loadedAudioWindow !== null &&
            this.fullExpectedSnapshot !== null &&
            hasSameClipLayout(this.fullExpectedSnapshot, nextSnapshot);

          if (
            !alreadyExpandingSameLayout &&
            (!this.installedSnapshot ||
              this.loadedAudioWindow !== null ||
              !hasSameClipLayout(this.installedSnapshot, nextSnapshot))
          ) {
            // Determine source state before installing — distinguish "no paths yet"
            // from "genuinely no audio clips". This is the architectural fix for
            // false audio-unavailable signals: resolving ≠ unavailable.
            const allClipsHavePaths = nextSource.clips
              .filter((c) => {
                const clipMediaId = c.mediaId || (c as any).assetId;
                const asset = nextSource.assets.find(
                  (a) => a.id === clipMediaId,
                );
                return asset !== undefined;
              })
              .every((c) => {
                const clipMediaId = c.mediaId || (c as any).assetId;
                const asset = nextSource.assets.find(
                  (a) => a.id === clipMediaId,
                );
                return Boolean(asset?.path);
              });

            const wasResolving = this._rendererState === "resolving";
            this._rendererState = "loading";
            const syncSpan = dspan("audio", "audio.syncNativeAudioTimeline", {
              clipCount: nextSource.clips.length,
            });
            const useFastStartWindow =
              this.installedSnapshot === null ||
              this.installedSnapshot.clips.length === 0;
            const installedSnapshot =
              await this.syncSourceWithOptionalFastStart(
                nextSource,
                this.clock.time,
                useFastStartWindow,
              );
            syncSpan.end({ installedCount: installedSnapshot.clips.length });

            if (installedSnapshot.clips.length === 0) {
              if (
                this.fullExpectedSnapshot !== null &&
                this.fullExpectedSnapshot.clips.length > 0
              ) {
                // Stage 2 background expansion is actively loading audible clips outside
                // the fast-start window; keep resolving state until Stage 2 finishes.
                this._sourceState = "resolving";
                this._rendererState = "resolving";
              } else if (!allClipsHavePaths && nextSource.clips.length > 0) {
                // Paths haven't resolved yet — not the same as "no audio".
                // Video keeps playing via wall-clock; audio will join when
                // updateSource() fires again with resolved paths.
                this._sourceState = "resolving";
                this._rendererState = "resolving";
                // No longer call markNativeAudioUnavailable — PlaybackClock.time
                // now advances via wall-clock independently of audio state.
              } else {
                // Genuinely no audio clips (silent project or all removed).
                // Mark unavailable so nativeAudioClockReady becomes true and
                // video playback is not blocked waiting for a clock signal that
                // will never arrive from CPAL.
                this.clock.markNativeAudioUnavailable();
                this._sourceState = "unknown";
                this._rendererState = "detached";
              }
            } else {
              this._sourceState = "resolved";
              this._rendererState = "ready";
              this.clock.clearNativeAudioUnavailable(); // keep compat for Bug 8/9 tests

              // If the clock is playing while audio layout changed, join the timeline
              // at the current position immediately so there is no seek-back to the beginning.
              if (
                this.clock.state === "playing" &&
                this.active &&
                !this.disposed
              ) {
                const transportEpoch = this.currentTransportEpoch();
                this.enqueueTransport(async () => {
                  if (
                    !this.active ||
                    this.disposed ||
                    this.clock.state !== "playing" ||
                    !this.isCurrentTransportEpoch(transportEpoch)
                  )
                    return;
                  const liveTime = this.clock.time;
                  dlog.info("audio", "audio.updateSource.postSyncPlay", {
                    liveTime,
                    transportEpoch,
                  });
                  await seekNativeAudio(secondsToTicks(liveTime));
                  if (
                    !this.active ||
                    this.disposed ||
                    this.clock.state !== "playing" ||
                    !this.isCurrentTransportEpoch(transportEpoch)
                  )
                    return;
                  this.beginNativeClockStartupHandoff(transportEpoch, liveTime);
                  const nativeState = await nativePlayFromAudio();
                  this.adoptNativePosition(nativeState.audioPositionTicks);
                  this._rendererState = "playing";
                }, "seek-then-play");
              } else if (this.active && !this.disposed) {
                // If paused, ensure CPAL's atomic position matches the user's
                // current clock position instead of defaulting to 0.
                this.enqueueTransport(async () => {
                  if (
                    !this.active ||
                    this.disposed ||
                    this.clock.getState().state === "playing"
                  )
                    return;
                  const liveTime = this.clock.time;
                  dlog.info("audio", "audio.updateSource.postSyncPausedSeek", {
                    liveTime,
                  });
                  await seekNativeAudio(secondsToTicks(liveTime));
                  if (
                    !this.active ||
                    this.disposed ||
                    this.clock.getState().state === "playing"
                  )
                    return;
                  await pauseNativeAudio();
                }, "seek-paused");
              }
            }
          } else if (
            !alreadyExpandingSameLayout &&
            this.installedSnapshot !== null &&
            !hasSameClipParameters(this.installedSnapshot, nextSnapshot)
          ) {
            // Single batched IPC invocation — one Tauri call + one mixer lock
            // for all clips, instead of N parallel calls (CLY-BUG-023).
            await updateNativeAudioClipParametersBatch(
              nextSnapshot.clips.map((clip) => ({
                clipId: clip.clipId,
                gain: clip.gain,
                pan: clip.pan,
                fadeInTicks: clip.fadeInTicks,
                fadeOutTicks: clip.fadeOutTicks,
                fadeInCurve: clip.fadeInCurve,
                fadeOutCurve: clip.fadeOutCurve,
                volumeKeyframes: clip.volumeKeyframes,
              })),
            );
            this.installedSnapshot = nextSnapshot;
          }

          await configureNativePlayback({
            contractVersion: NATIVE_CORE_CONTRACT_VERSION,
            projectRevision: nextSource.projectRevision,
            frameRate: Math.max(1, Math.round(nextSource.frameRate)),
            durationFrames: Math.max(
              1,
              Math.ceil(nextSource.duration * nextSource.frameRate),
            ),
            audioTrackCount: Math.max(
              0,
              Math.round(nextSource.audioTrackCount),
            ),
          });
        }
      } finally {
        this.sourceUpdateScheduled = false;
      }
    });
  }

  async initialize(): Promise<boolean> {
    if (this.disposed || !isTauriRuntime()) return false;
    // Claim the clock before the first awaited native load so an early Play
    // action cannot create a temporary Web Audio clock during initialization.
    this.clock.setNativeClockAuthority(true);
    const initializationStartedAt = performance.now();

    // Register failure event listener BEFORE syncing timeline to avoid missing early failures
    if (isTauriRuntime() && !this.unlistenClipFailure) {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        this.unlistenClipFailure = await listen<{
          clipId: string;
          path: string;
          error: string;
          isCapExceeded: boolean;
        }>("clypra://native-audio-clip-failed", (event) => {
          if (this.disposed) return;
          const clipId = event.payload.clipId;
          if (clipId && this.notifiedFailureClipIds.has(clipId)) {
            return; // Deduplicate to avoid toast spam on repeated timeline syncs
          }
          if (clipId) {
            this.notifiedFailureClipIds.add(clipId);
          }
          if (event.payload.isCapExceeded) {
            toast.warning("audio.clip_exceeds_memory_limit");
          } else {
            toast.error("audio.clip_decode_failed", {
              interpolation: { error: event.payload.error },
            });
          }
        });
      } catch {
        // ignore in headless test environment
      }
    }

    try {
      const prewarmSpan = dspan("audio", "audio.prewarm_pcm_decode", {
        transportEpoch: this.currentTransportEpoch(),
        targetTimeTicks: Math.max(0, Math.round(this.clock.time * 1_000_000)),
      });
      let initialSnapshot: NativeAudioTimelineSnapshot;
      try {
        initialSnapshot = await this.syncSourceWithOptionalFastStart(
          this.source,
          this.clock.time,
        );
        prewarmSpan.end({ ok: true });
      } catch (error) {
        prewarmSpan.end({ ok: false });
        throw error;
      }
      // If no audio clips exist on this project, CPAL will run silently and
      // never supply a native clock position. Signal this to the clock so
      // nativeAudioClockReady (which gates the video playback demand path)
      // becomes true immediately rather than waiting for an event that will
      // never arrive. The video path will use the JS wall-clock frame time
      // carried in each NativePlaybackDemand, which is correct for silent
      // projects. Clear the flag when clips are present so normal AV-sync
      // gating applies.
      const effectiveInstalledCount =
        this.installedSnapshot?.clips.length ?? initialSnapshot.clips.length;
      if (effectiveInstalledCount === 0) {
        if (
          this.fullExpectedSnapshot !== null &&
          this.fullExpectedSnapshot.clips.length > 0
        ) {
          this._sourceState = "resolving";
          this._rendererState = "resolving";
        } else {
          this.clock.markNativeAudioUnavailable();
          this._sourceState =
            this.source.clips.length > 0 ? "resolving" : "unknown";
          this._rendererState =
            this.source.clips.length > 0 ? "resolving" : "detached";
        }
      } else {
        this.clock.clearNativeAudioUnavailable();
        this._sourceState = "resolved";
        this._rendererState = "ready";
      }
      if (this.disposed) return false;

      await configureNativePlayback({
        contractVersion: NATIVE_CORE_CONTRACT_VERSION,
        projectRevision: this.source.projectRevision,
        frameRate: Math.max(1, Math.round(this.source.frameRate)),
        durationFrames: Math.max(
          1,
          Math.ceil(this.source.duration * this.source.frameRate),
        ),
        audioTrackCount: Math.max(0, Math.round(this.source.audioTrackCount)),
      });
      if (this.disposed) return false;

      this.initializationUs = elapsedUs(initializationStartedAt);

      this.active = true;
      this.lastState = this.clock.getState();
      this.unsubscribe = this.clock.subscribe((state) =>
        this.handleClockState(state),
      );
      this.unlistenLifecycle = appLifecycleCoordinator.onForegroundWakeup(
        () => {
          if (!this.active || this.disposed) return;
          if (this.clock.state === "playing") {
            void this.resyncFromHardwareAudio();
            this.restartPolling(true);
          }
        },
      );
      this.restartPolling(this.clock.state === "playing");

      await Promise.all([
        setNativeAudioSpeed(Math.max(0.1, this.clock.speed)),
        // Output may have been selected before asynchronous graph installation
        // completed; applying the retained value prevents first-play from
        // momentarily using stale mute/volume state.
        setNativeAudioOutput(this.outputVolume, this.outputMuted),
      ]);
      if (this.disposed) return false;
      if (this.clock.state === "playing" && this.clock.speed > 0) {
        await this.beginStartupProbe();
        // Bug 12 fix: Read the LIVE clock position (includes wall-clock extrapolation
        // since play() was called) immediately before starting CPAL. The old code read
        // this.clock.time once at the start of initialize() when the clock was paused,
        // then seeked to that stale value after ~555ms of async initialization. By that
        // time, the video had advanced 16-18 frames, creating permanent A/V drift.
        const livePosition = this.clock.time;
        await seekNativeAudio(secondsToTicks(livePosition));
        const playStartedAt = performance.now();
        this.beginNativeClockStartupHandoff(
          this.currentTransportEpoch(),
          livePosition,
        );
        const streamStartSpan = dspan("audio", "audio.stream_start", {
          transportEpoch: this.currentTransportEpoch(),
          targetTimeTicks: secondsToTicks(livePosition),
        });
        const nativeState = await nativePlayFromAudio();
        streamStartSpan.end({ ok: true });
        if (this.startupProbe)
          this.startupProbe.playCommandUs = elapsedUs(playStartedAt);
        this.adoptNativePosition(nativeState.audioPositionTicks);
      } else {
        // Paused path: use the static paused position
        await seekNativeAudio(secondsToTicks(this.clock.time));
        if (this.clock.time > 0) {
          try {
            await nativeSeekFromAudio(
              Math.max(0, Math.floor(this.clock.time * this.clock.frameRate)),
            );
          } catch (_) {}
        }
        await pauseNativeAudio();
      }
      this.lastHandledClockSeekRevision = this.clock.seekRevision;
      await this.pollNativeClock();

      // Drain any source update that arrived while initialize() was in flight:
      if (this.pendingSource) {
        const pending = this.pendingSource;
        this.updateSource(pending);
      } else if (this.source) {
        const expectedFull = buildNativeAudioTimeline(
          this.source.clips,
          this.source.tracks,
          this.source.assets,
          0,
          this.source.duration,
          NATIVE_PREVIEW_AUDIO_OPTIONS,
        );
        const expandingFull =
          this.loadedAudioWindow !== null &&
          this.fullExpectedSnapshot !== null &&
          hasSameClipLayout(this.fullExpectedSnapshot, expectedFull);
        if (
          !expandingFull &&
          (!this.installedSnapshot ||
            !hasSameClipLayout(this.installedSnapshot, expectedFull))
        ) {
          this.updateSource(this.source);
        }
      }

      return true;
    } catch (error) {
      // CLY-PERF-001: Signal that native audio is unavailable so video playback
      // demand does not freeze waiting indefinitely for hardware audio samples.
      this.clock.markNativeAudioUnavailable();
      this.reportError(error);
      await this.dispose();
      return false;
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;
    this.invalidateNativeClockPolls();
    this.nativeClockStartupHandoff = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unlistenLifecycle?.();
    this.unlistenLifecycle = null;
    this.unlistenClipFailure?.();
    this.unlistenClipFailure = null;
    this.notifiedFailureClipIds.clear();
    if (this.pollHandle) clearInterval(this.pollHandle);
    this.pollHandle = null;
    this.clock.clearNativeClockPosition();
    this.clock.setNativeClockAuthority(false);
    this.pendingPlayEpoch = null;
    const pendingTransport = this.transportQueue;
    const pendingSourceSync = this.sourceSyncQueue;
    this.transportQueue = Promise.resolve();
    this.sourceSyncQueue = Promise.resolve();
    await Promise.all([pendingTransport, pendingSourceSync]);
    if (isTauriRuntime()) {
      try {
        await stopNativeAudio();
      } catch (error) {
        this.reportError(error);
      }
    }
  }

  /**
   * AU-6 fix: Adaptive polling — 33ms (~30fps) during playback for responsive playhead updates;
   * 250ms (4Hz) while paused to reduce idle Tauri IPC overhead by ~87%.
   */
  private restartPolling(isPlaying: boolean): void {
    if (this.pollHandle) {
      clearInterval(this.pollHandle);
      this.pollHandle = null;
    }
    // A new playback run must not consume a status request issued for the
    // preceding run, even if both happen to share the same transport epoch.
    this.invalidateNativeClockPolls();
    this.nativeClockStartupHandoff = null;
    if (this.disposed || !this.active || !isPlaying) return;
    const intervalMs = isPlaying ? 33 : 250;
    this.pollHandle = setInterval(() => {
      void this.pollNativeClock();
    }, intervalMs);
  }

  private handleClockState(state: PlaybackClockState): void {
    if (!this.active || this.disposed) return;
    const previous = this.lastState;
    this.lastState = state;

    if (state.speed !== previous?.speed && state.speed > 0) {
      this.enqueueTransport(
        () => setNativeAudioSpeed(state.speed),
        "set-speed",
      );
    }
    const transportEpoch = this.currentTransportEpoch();

    // Reverse shuttle (speed < 0): CPAL is forward-only, so pause native audio
    // instead of playing forward audio samples or overwriting the reverse clock.
    if (
      state.state === "playing" &&
      state.speed < 0 &&
      (previous?.speed === undefined || previous.speed >= 0 || previous?.state !== "playing")
    ) {
      this.enqueueTransport(async () => {
        await nativePauseFromAudio().catch(() => undefined);
        await pauseNativeAudio().catch(() => undefined);
      }, "pause-for-reverse-shuttle");
      return;
    }

    const startedPlayingForward =
      state.state === "playing" &&
      state.speed > 0 &&
      (previous?.state !== "playing" || (previous?.speed ?? 1) < 0);

    if (startedPlayingForward) {
      this.pendingPlayEpoch = transportEpoch;
      this.restartPolling(true);
      const interaction = this.beginInteraction("play");
      dlog.info("audio", "audio.intent.play", {
        intentId: interaction.telemetry.id,
        caller: "PlaybackClock",
        reason: "forward-transport-start",
        transportEpoch,
      });
      this.enqueueTransport(async () => {
        const commandStartedAt = performance.now();
        if (
          !this.isCurrentTransportEpoch(transportEpoch) ||
          this.clock.state !== "playing"
        ) {
          if (this.pendingPlayEpoch === transportEpoch) {
            this.pendingPlayEpoch = null;
          }
          this.finishInteraction(interaction, commandStartedAt, "superseded");
          return;
        }
        try {
          await this.beginStartupProbe(interaction.telemetry.id);
          const seekStartedAt = performance.now();
          // Bug 12 note: Reading clock.time INSIDE the async callback is correct —
          // the transport queue may have delay, so we want the live extrapolated
          // position at execution time, not at enqueue time.
          const handoffTime = this.clock.time;
          dlog.info("audio", "replay.audio-handoff", {
            intentId: interaction.telemetry.id,
            transportEpoch,
            handoffTime,
            clockState: this.clock.state,
          });
          dlog.info("audio", "audio.action.seek.start", {
            intentId: interaction.telemetry.id,
            caller: "NativeAudioPreviewController.play",
            reason: "play-handoff",
            targetTime: handoffTime,
            transportEpoch,
          });
          await seekNativeAudio(secondsToTicks(handoffTime));
          interaction.telemetry.audioSeekUs = elapsedUs(seekStartedAt);
          if (
            !this.isCurrentTransportEpoch(transportEpoch) ||
            this.clock.state !== "playing"
          ) {
            this.finishInteraction(interaction, commandStartedAt, "superseded");
            void this.resyncFromHardwareAudio();
            return;
          }
          const transportStartedAt = performance.now();
          this.beginNativeClockStartupHandoff(transportEpoch, handoffTime);
          const streamStartSpan = dspan("audio", "audio.stream_start", {
            transportEpoch,
            targetTimeTicks: secondsToTicks(handoffTime),
          });
          const nativeState = await nativePlayFromAudio();
          streamStartSpan.end({ ok: true });
          interaction.telemetry.audioTransportUs =
            elapsedUs(transportStartedAt);
          if (this.startupProbe) {
            this.startupProbe.playCommandUs =
              interaction.telemetry.audioTransportUs;
          }
          this.adoptNativePosition(nativeState.audioPositionTicks);
          dlog.info("audio", "audio.seekThenPlay", {
            intentId: interaction.telemetry.id,
            caller: "NativeAudioPreviewController.play",
            reason: "play-handoff-complete",
            handoffTime,
            audioPositionTicks: nativeState.audioPositionTicks,
            transportEpoch,
          });
          this.finishInteraction(interaction, commandStartedAt, "completed");
        } catch (error) {
          this.clearNativeClockStartupHandoff(transportEpoch);
          this.finishInteraction(interaction, commandStartedAt, "failed");
          throw error;
        } finally {
          if (this.pendingPlayEpoch === transportEpoch) {
            this.pendingPlayEpoch = null;
          }
        }
      }, "seek-then-play");
    } else if (state.state !== "playing" && previous?.state === "playing") {
      this.restartPolling(false);
      const interaction = this.beginInteraction("pause");
      this.enqueueTransport(async () => {
        const commandStartedAt = performance.now();
        if (
          !this.isCurrentTransportEpoch(transportEpoch) ||
          this.clock.state === "playing"
        ) {
          this.finishInteraction(interaction, commandStartedAt, "superseded");
          return;
        }
        try {
          const targetTime = this.clock.time;
          const targetTicks = secondsToTicks(targetTime);
          const transportStartedAt = performance.now();
          await nativePauseFromAudio().catch(() => undefined);
          await pauseNativeAudio();
          interaction.telemetry.audioTransportUs =
            elapsedUs(transportStartedAt);
          // Space may have restarted playback while the native pause was in
          // flight. Never let this old end-of-timeline command seek the new
          // playback run back to its former terminal position.
          if (!this.isCurrentPauseIntent(transportEpoch)) {
            this.finishInteraction(interaction, commandStartedAt, "superseded");
            return;
          }
          const seekStartedAt = performance.now();
          await seekNativeAudio(targetTicks);
          await nativeSeekFromAudio(
            Math.max(0, Math.floor(targetTime * this.clock.frameRate)),
          );
          interaction.telemetry.audioSeekUs = elapsedUs(seekStartedAt);
          if (!this.isCurrentPauseIntent(transportEpoch)) {
            this.finishInteraction(interaction, commandStartedAt, "superseded");
            void this.resyncFromHardwareAudio();
            return;
          }
          this.adoptNativePosition(targetTicks);
          this.finishInteraction(interaction, commandStartedAt, "completed");
        } catch (error) {
          this.finishInteraction(interaction, commandStartedAt, "failed");
          throw error;
        }
      }, "pause");
    }

    const now = performance.now();
    const elapsedWallSec = Math.max(
      0,
      (now - this.lastClockNotificationTime) / 1000,
    );
    this.lastClockNotificationTime = now;

    const frameDuration = 1 / Math.max(1, state.frameRate);
    const expectedAdvance = elapsedWallSec * (state.speed ?? 1);
    const advanceDelta = Math.abs(
      state.time - (previous?.time ?? state.time) - expectedAdvance,
    );
    const hasNewClockSeek =
      this.clock.seekRevision !== this.lastHandledClockSeekRevision;
    const isPlayingJump =
      state.state === "playing" &&
      previous?.state === "playing" &&
      previous &&
      (this.clock.isSeeking || hasNewClockSeek || advanceDelta > 0.4);

    const isPausedSeek =
      state.state !== "playing" &&
      previous?.state !== "playing" &&
      previous &&
      Math.abs(state.time - previous.time) > frameDuration * 0.5;

    if (isPausedSeek || isPlayingJump) {
      // A poll started before this seek can resolve after native audio accepts
      // the new target. The transport epoch only distinguishes runs; this
      // local generation also distinguishes seeks within the same run.
      this.invalidateNativeClockPolls();
      this.nativeClockStartupHandoff = null;
      // `isSeeking` is level-triggered until a visual frame settles. Native
      // audio transport is edge-triggered: it must receive exactly one seek
      // per explicit clock revision, otherwise every RAF notification seeks
      // CPAL back to the same position and freezes the program playhead.
      if (isPlayingJump && !hasNewClockSeek && !(advanceDelta > 0.4)) {
        return;
      }
      this.lastHandledClockSeekRevision = this.clock.seekRevision;
      this.seekIntentRevision += 1;
      const seekIntentRevision = this.seekIntentRevision;
      const currentSeek = getActiveSessionOrNull()
        ?.transportAuthority?.getSeekController()
        ?.getCurrent();
      const interactionName: TelemetryInteractionName =
        currentSeek?.source === "timeline-click-seek"
          ? "timeline-click-seek"
          : currentSeek?.source === "keyboard-seek"
            ? "keyboard-seek"
            : "seek";
      const interaction = this.beginInteraction(interactionName);
      dlog.info("audio", "audio.intent.seek", {
        intentId: interaction.telemetry.id,
        caller: currentSeek?.source ?? "PlaybackClock",
        reason: interactionName,
        targetTime: state.time,
        isPlayingJump,
        seekIntentRevision,
      });
      this.enqueueTransport(async () => {
        const commandStartedAt = performance.now();
        if (
          this.seekIntentRevision !== seekIntentRevision ||
          (!isPlayingJump && this.clock.state === "playing")
        ) {
          dlog.debug("audio", "audio.seek.superseded", {
            intentId: interaction.telemetry.id,
            caller: "NativeAudioPreviewController.seek",
            reason: "newer-seek-intent",
            seekIntentRevision,
            currentSeekIntentRevision: this.seekIntentRevision,
            clockState: this.clock.state,
            isPlayingJump,
          });
          if (interaction) {
            this.finishInteraction(interaction, commandStartedAt, "superseded");
          }
          return;
        }
        try {
          // Collapse rapid scrub updates and use the latest playhead.
          const targetTime = this.clock.time;
          const seekStartedAt = performance.now();
          const audioClockBeforeTicks = this.lastObservedAudioPositionTicks;
          const videoClockBeforeMs = targetTime * 1000;
          dlog.info("audio", "audio.action.seek.start", {
            intentId: interaction.telemetry.id,
            caller: "NativeAudioPreviewController.seek",
            reason: interactionName,
            targetTime,
            isPlayingJump,
            seekIntentRevision,
          });
          await seekNativeAudio(secondsToTicks(targetTime), {
            generation: currentSeek?.generation,
            telemetry: {
              intentId: currentSeek?.intentId ?? null,
              source: currentSeek?.source,
              reason: currentSeek?.isSettling ? "settle" : "clock-seek",
              audioClockBeforeTicks,
              videoClockBeforeMs,
              after: () => ({
                audioClockAfterTicks: this.lastObservedAudioPositionTicks,
                videoClockAfterMs: this.clock.time * 1000,
              }),
            },
          });
          const audioSeekUs = elapsedUs(seekStartedAt);
          if (
            this.seekIntentRevision !== seekIntentRevision ||
            (!isPlayingJump && this.clock.state === "playing")
          ) {
            if (interaction) {
              interaction.telemetry.audioSeekUs = audioSeekUs;
              this.finishInteraction(
                interaction,
                commandStartedAt,
                "superseded",
              );
            }
            return;
          }
          const nativeState = await nativeSeekFromAudio(
            Math.max(0, Math.floor(targetTime * this.clock.frameRate)),
          );
          // Complete seek before adopting native position so PlaybackClock's
          // seek filter does not drop the post-seek anchor sample.
          this.clock.completeSeek();
          if (isPlayingJump) {
            this.clock.resyncNativeClockPosition(targetTime, this.clock.speed);
          } else {
            this.adoptNativePosition(nativeState.audioPositionTicks);
          }
          if (interaction) {
            interaction.telemetry.audioSeekUs = audioSeekUs;
            interaction.telemetry.inputToAudioUs = Math.max(
              0,
              Math.round((seekStartedAt - interaction.startedAt) * 1_000),
            );
            this.finishInteraction(interaction, commandStartedAt, "completed");
          }
          dlog.info("audio", "audio.action.seek.complete", {
            intentId: interaction.telemetry.id,
            caller: "NativeAudioPreviewController.seek",
            reason: interactionName,
            targetTime,
            isPlayingJump,
            audioSeekUs,
          });
        } catch (error) {
          dlog.error("audio", "audio.action.seek.failed", {
            intentId: interaction.telemetry.id,
            caller: "NativeAudioPreviewController.seek",
            reason: interactionName,
            error,
          });
          if (interaction) {
            this.finishInteraction(interaction, commandStartedAt, "failed");
          }
          throw error;
        }
      }, "seek");
    }
  }

  private adoptNativePosition(positionTicks: number): void {
    if (!Number.isFinite(positionTicks)) return;
    this.lastObservedAudioPositionTicks = positionTicks;
    const durationTicks = secondsToTicks(this.source.duration);
    if (
      this.clock.time < 0.5 &&
      this.source.duration > 1.0 &&
      durationTicks > 0 &&
      positionTicks >= durationTicks - 100_000
    ) {
      return;
    }
    const position = positionTicks / 1_000_000;
    if (!this.acceptsNativeClockPosition(position)) return;
    this.clock.setNativeClockPosition(position, this.clock.speed);
  }

  private beginNativeClockStartupHandoff(
    transportEpoch: number,
    soughtTime: number,
  ): void {
    const frameTolerance = 2 / Math.max(1, this.clock.frameRate);
    this.nativeClockStartupHandoff = {
      transportEpoch,
      minimumAcceptedTime: Math.max(0, soughtTime - frameTolerance),
    };
  }

  private acceptsNativeClockPosition(position: number): boolean {
    // If the user has an active or unacknowledged forward seek while paused,
    // reject spurious zero-position samples from uninitialized or resetting native streams.
    if (
      this.clock.state !== "playing" &&
      position <= 0.01 &&
      this.clock.time > 0.05 &&
      (this.clock.isSeeking ||
        this.clock.seekRevision > this.lastHandledClockSeekRevision)
    ) {
      return false;
    }

    const handoff = this.nativeClockStartupHandoff;
    if (!handoff) return true;
    if (
      !this.isCurrentTransportEpoch(handoff.transportEpoch) ||
      this.clock.state !== "playing"
    ) {
      this.nativeClockStartupHandoff = null;
      return false;
    }
    if (position < handoff.minimumAcceptedTime) {
      return false;
    }
    this.nativeClockStartupHandoff = null;
    return true;
  }

  private clearNativeClockStartupHandoff(transportEpoch: number): void {
    if (this.nativeClockStartupHandoff?.transportEpoch === transportEpoch) {
      this.nativeClockStartupHandoff = null;
    }
  }

  /**
   * Urgent out-of-band hardware audio clock query and hard-resync.
   * Invoked upon foreground wakeup or window re-focus to eliminate any
   * time extrapolation drift accumulated while the webview was backgrounded.
   */
  async resyncFromHardwareAudio(): Promise<void> {
    if (!this.active || this.disposed) return;
    // Only re-anchor an actively playing clock. When paused/stopped (especially
    // at EOF), a stale CPAL position sample (e.g. 16.900s vs 16.933s) must not
    // pull the playhead backward and trap replay.
    if (this.clock.state !== "playing") return;
    const intentId = this.createIntentId("resync");
    dlog.info("audio", "audio.intent.resync", {
      intentId,
      caller: "NativeAudioPreviewController.resyncFromHardwareAudio",
      reason: "hardware-clock-reanchor",
      clockTime: this.clock.time,
      speed: this.clock.speed,
    });
    try {
      const nativeState = await nativeTickFromAudio();
      const positionTicks =
        "audioPositionTicks" in nativeState
          ? nativeState.audioPositionTicks
          : 0;
      if (isNativeAudioStatusLike(nativeState)) {
        this.emitAudioReliabilitySample(nativeState);
      } else if (performance.now() - this.lastAudioReliabilityLogAt >= 1_000) {
        try {
          const audioStatus = await getNativeAudioStatus();
          if (this.active && !this.disposed) {
            this.emitAudioReliabilitySample(audioStatus);
          }
        } catch {
          // Reliability diagnostics must never affect the transport poll.
        }
      }
      const durationTicks = secondsToTicks(this.source.duration);
      const isStaleTerminalSample =
        this.clock.time < 0.5 &&
        this.source.duration > 1.0 &&
        durationTicks > 0 &&
        positionTicks >= durationTicks - 100_000;
      const isSpuriousZeroReset =
        positionTicks <= 10_000 &&
        this.clock.time > 0.05 &&
        (this.clock.isSeeking ||
          this.clock.seekRevision > this.lastHandledClockSeekRevision);

      if (this.clock.speed < 0) {
        dlog.debug("audio", "audio.decision.resync", {
          intentId,
          caller: "NativeAudioPreviewController.resyncFromHardwareAudio",
          reason: "reverse-shuttle",
          decision: "skip",
          speed: this.clock.speed,
        });
        return;
      }
      const position = positionTicks / 1_000_000;
      const acceptsPosition = this.acceptsNativeClockPosition(position);
      dlog.debug("audio", "audio.decision.resync", {
        intentId,
        caller: "NativeAudioPreviewController.resyncFromHardwareAudio",
        reason: "hardware-clock-sample",
        decision:
          !isStaleTerminalSample && !isSpuriousZeroReset && acceptsPosition
            ? "resync"
            : "skip",
        positionTicks,
        position,
        staleTerminalSample: isStaleTerminalSample,
        spuriousZeroReset: isSpuriousZeroReset,
        acceptsPosition,
        zeroResetThresholdTicks: 10_000,
        terminalSampleToleranceTicks: 100_000,
      });
      if (!isStaleTerminalSample && !isSpuriousZeroReset && acceptsPosition) {
        this.clock.resyncNativeClockPosition(position, this.clock.speed);
      }
    } catch (error) {
      dlog.error("audio", "audio.action.resync.failed", {
        intentId,
        caller: "NativeAudioPreviewController.resyncFromHardwareAudio",
        reason: "hardware-clock-query-failed",
        error,
      });
      console.warn(
        "[NativeAudioController] resyncFromHardwareAudio failed:",
        error,
      );
    }
  }

  /** Dynamic check used after awaits; TypeScript narrowing cannot model an
   * external keyboard event changing the transport while native IPC is pending. */
  private isCurrentPauseIntent(epoch: number): boolean {
    return (
      this.isCurrentTransportEpoch(epoch) && this.clock.state !== "playing"
    );
  }

  private currentTransportEpoch(): number {
    return this.transportAuthority?.getTransportEpoch() ?? 0;
  }

  private isCurrentTransportEpoch(epoch: number): boolean {
    return this.transportAuthority?.isCurrentTransportEpoch(epoch) ?? true;
  }

  private beginInteraction(name: TelemetryInteractionName): TimedInteraction {
    return {
      startedAt: performance.now(),
      telemetry: {
        id: `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        outcome: "completed",
      },
    };
  }

  private finishInteraction(
    interaction: TimedInteraction,
    commandStartedAt: number,
    outcome: TelemetryInteractionOutcome,
  ): void {
    interaction.telemetry.queueWaitUs = Math.max(
      0,
      Math.round((commandStartedAt - interaction.startedAt) * 1_000),
    );
    interaction.telemetry.outcome = outcome;
  }

  private async pollNativeClock(): Promise<void> {
    if (!this.active || this.disposed) return;
    // setInterval must not build an unbounded queue of native_tick_from_audio
    // IPC calls when the native side is busy during scrubbing or decode.
    if (this.nativeClockPollInFlight) return;
    // A status request can resolve after the user starts a new transport run.
    // Its position belongs to the previous run (often exactly `duration`) and
    // must not stop or overwrite the restart.
    const transportEpoch = this.currentTransportEpoch();
    const expectedState = this.clock.state;
    // If a play/restart transport run is still in-flight on the native side,
    // do not poll or adopt stale positions from the previous run (which may
    // still be at durationTicks) to prevent immediate spurious completion.
    if (this.pendingPlayEpoch !== null) {
      return;
    }
    const pollGeneration = this.nativeClockPollGeneration;
    this.nativeClockPollInFlight = true;
    try {
      const nativeState =
        expectedState === "playing"
          ? await nativeTickFromAudio()
          : await getNativeAudioStatus();
      if (
        !this.active ||
        this.disposed ||
        pollGeneration !== this.nativeClockPollGeneration ||
        !this.isCurrentTransportEpoch(transportEpoch) ||
        this.clock.state !== expectedState ||
        this.pendingPlayEpoch !== null
      ) {
        return;
      }
      const positionTicks =
        "audioPositionTicks" in nativeState
          ? nativeState.audioPositionTicks
          : 0;
      const durationTicks = secondsToTicks(this.source.duration);
      const isStaleTerminalSample =
        this.clock.time < 0.5 &&
        this.source.duration > 1.0 &&
        durationTicks > 0 &&
        positionTicks >= durationTicks - 100_000;
      const isSpuriousZeroReset =
        positionTicks <= 10_000 &&
        this.clock.time > 0.05 &&
        (this.clock.isSeeking ||
          this.clock.seekRevision > this.lastHandledClockSeekRevision);

      if (this.clock.speed < 0) return;
      const position = positionTicks / 1_000_000;
      if (
        !isStaleTerminalSample &&
        !isSpuriousZeroReset &&
        this.acceptsNativeClockPosition(position)
      ) {
        const pollRttMs =
          "pollRttMs" in nativeState
            ? (nativeState as any).pollRttMs
            : undefined;
        const sampledAtNs =
          "sampledAtNs" in nativeState
            ? (nativeState as any).sampledAtNs
            : undefined;
        this.clock.setNativeClockPosition(
          position,
          this.clock.speed,
          pollRttMs,
          sampledAtNs,
        );
      }
      await this.resolveStartupProbe();

      // A native graph can report position 0 while it is warming up. Never
      // treat a missing/stale zero duration as an end signal; the timeline
      // duration is the only valid terminal boundary.
      if (
        !isStaleTerminalSample &&
        this.clock.state === "playing" &&
        durationTicks > 0 &&
        positionTicks >= durationTicks
      ) {
        this.clock.complete();
      }
    } catch (error) {
      this.reportError(error);
    } finally {
      this.nativeClockPollInFlight = false;
    }
  }

  private invalidateNativeClockPolls(): void {
    this.nativeClockPollGeneration += 1;
  }

  private emitAudioReliabilitySample(
    nativeState: NativeAudioStatusLike,
  ): void {
    const now = performance.now();
    if (now - this.lastAudioReliabilityLogAt < 1_000) return;
    this.lastAudioReliabilityLogAt = now;

    const underrunTotal = nativeState.underrunCount;
    const streamErrorTotal = nativeState.streamErrorCount;
    dlog.info("audio", "audio.cpal_underrun", {
      transportEpoch: this.currentTransportEpoch(),
      underrunDelta: Math.max(0, underrunTotal - this.lastLoggedUnderrunCount),
      underrunTotal,
      streamErrorDelta: Math.max(
        0,
        streamErrorTotal - this.lastLoggedStreamErrorCount,
      ),
      streamErrorTotal,
      sampleRate: nativeState.sampleRate,
      channels: nativeState.channels,
      sampleFormat: nativeState.sampleFormat,
      playing: nativeState.playing,
    });
    this.lastLoggedUnderrunCount = underrunTotal;
    this.lastLoggedStreamErrorCount = streamErrorTotal;
  }

  private async beginStartupProbe(intentId = this.createIntentId("play")): Promise<void> {
    // A second Play before the first resolves replaces the old probe: only
    // the current transport intent should be judged for first-use reliability.
    if (this.startupProbe) this.finishStartupProbe("superseded");
    this.silentTimeoutRetried = false;
    try {
      const diagnostics = await getNativeAudioDiagnostics();
      this.startupProbe = {
        intentId,
        startedAt: performance.now(),
        callbackCount: diagnostics.status.callbackCount,
        nonSilentFrames: diagnostics.status.nonSilentFrames,
        installedClipCount: diagnostics.installedClips.length,
        firstSampleSpan: dspan("audio", "audio.play_to_first_sample", {
          transportEpoch: this.currentTransportEpoch(),
          targetTimeTicks: Math.max(0, Math.round(this.clock.time * 1_000_000)),
          sampleRate: diagnostics.status.sampleRate,
          channels: diagnostics.status.channels,
        }),
        firstCallbackSpan: dspan("audio", "audio.first_callback_real_pcm", {
          transportEpoch: this.currentTransportEpoch(),
          targetTimeTicks: Math.max(0, Math.round(this.clock.time * 1_000_000)),
        }),
      };
      // Silence is expected when a project has no installed audio.
      const hasAudibleClips =
        getActiveAudioClips(
          this.source.clips,
          this.source.tracks,
          this.source.assets,
          0,
          this.source.duration,
        ).length > 0;
      if (diagnostics.installedClips.length === 0) {
        if (hasAudibleClips) {
          this.finishStartupProbe(
            "failed",
            diagnostics,
            0,
            0,
            "no-native-audio-clips-installed",
          );
        } else {
          this.finishStartupProbe(
            "no-audible-source",
            diagnostics,
            0,
            0,
            "no-audible-source",
          );
          dlog.debug("audio", "audio.decision.silent_start", {
            intentId,
            caller: "NativeAudioPreviewController.beginStartupProbe",
            reason: "no-audible-clips",
            decision: "skip",
            installedClipCount: diagnostics.installedClips.length,
            hasAudibleClips,
          });
          this.startupProbe = null;
        }
      }
    } catch {
      // Diagnostics must never prevent transport from starting on an older
      // native build; normal status polling still detects runtime failures.
    }
  }

  private async resolveStartupProbe(): Promise<void> {
    const probe = this.startupProbe;
    if (!probe) return;
    const hasAudibleClips =
      getActiveAudioClips(
        this.source.clips,
        this.source.tracks,
        this.source.assets,
        0,
        this.source.duration,
      ).length > 0;
    if (!hasAudibleClips || probe.installedClipCount === 0) {
      this.finishStartupProbe(
        "no-audible-source",
        undefined,
        0,
        0,
        "no-audible-source",
      );
      return;
    }
    try {
      const diagnostics = await getNativeAudioDiagnostics();
      const callbackCountDelta = Math.max(
        0,
        diagnostics.status.callbackCount - probe.callbackCount,
      );
      const nonSilentFramesDelta = Math.max(
        0,
        diagnostics.status.nonSilentFrames - probe.nonSilentFrames,
      );

      // Check whether the timeline range currently active under the playhead has audible clips.
      // If the playhead is over an empty gap or silence, 0 nonSilentFrames is expected and healthy.
      const currentTime = this.clock.time;
      const clipsInProbeWindow = getActiveAudioClips(
        this.source.clips,
        this.source.tracks,
        this.source.assets,
        Math.max(0, currentTime - 0.2),
        currentTime + 1.5,
      );
      if (clipsInProbeWindow.length === 0) {
        if (callbackCountDelta > 0) {
          // Stream is healthy and actively delivering expected silence.
          this.finishStartupProbe(
            "audible",
            diagnostics,
            callbackCountDelta,
            nonSilentFramesDelta,
          );
        } else if (elapsedUs(probe.startedAt) >= 1_500_000) {
          dlog.debug("audio", "audio.decision.silent_start", {
            intentId: probe.intentId,
            caller: "NativeAudioPreviewController.resolveStartupProbe",
            reason: "probe-window-silent",
            decision: "skip",
            callbackCountDelta,
            nonSilentFramesDelta,
            elapsedUs: elapsedUs(probe.startedAt),
            timeoutUs: 1_500_000,
          });
          // No clips in window and probe period elapsed; close probe quietly.
          this.finishStartupProbe(
            "no-audible-source",
            diagnostics,
            callbackCountDelta,
            nonSilentFramesDelta,
            "no-audible-source",
          );
        }
        return;
      }

      if (nonSilentFramesDelta > 0) {
        // The first non-silent callback—not the play IPC completion—is the
        // trustworthy start of a CPAL transport. Reset any UI extrapolation
        // from the prior stream to this hardware-clock sample.
        this.clock.resyncNativeClockPosition(
          diagnostics.status.audioPositionTicks / 1_000_000,
          this.clock.speed,
        );
        this.finishStartupProbe(
          "audible",
          diagnostics,
          callbackCountDelta,
          nonSilentFramesDelta,
        );
      } else if (elapsedUs(probe.startedAt) >= 1_500_000) {
        // On Windows Intel iGPU (D3D12) the CPAL stream can initialise before
        // the audio device finishes D3D12 enumeration, resulting in 155+
        // silent callbacks with no output. A single automatic restart of the
        // native audio stream recovers from this.
        // We only attempt this once to prevent an infinite silent loop.
        const canRetry =
          !diagnostics.status.lastError &&
          !this.silentTimeoutRetried &&
          this.active &&
          !this.disposed &&
          this.clock.state === "playing";
        dlog.warn("audio", "audio.decision.silent_start", {
          intentId: probe.intentId,
          caller: "NativeAudioPreviewController.resolveStartupProbe",
          reason: "silent-start-timeout",
          decision: canRetry ? "retry" : "fail",
          callbackCountDelta,
          nonSilentFramesDelta,
          elapsedUs: elapsedUs(probe.startedAt),
          timeoutUs: 1_500_000,
          hasLastError: Boolean(diagnostics.status.lastError),
          silentTimeoutRetried: this.silentTimeoutRetried,
          active: this.active,
          disposed: this.disposed,
          clockState: this.clock.state,
        });
        if (canRetry) {
          this.silentTimeoutRetried = true;
          try {
            dlog.info("audio", "audio.action.silent_start_restart", {
              intentId: probe.intentId,
              caller: "NativeAudioPreviewController.resolveStartupProbe",
              reason: "silent-start-timeout",
              targetTime: this.clock.time,
              callbackCountDelta,
              nonSilentFramesDelta,
            });
            await stopNativeAudio();
            if (!this.active || this.disposed || this.clock.state !== "playing")
              return;
            // Re-apply output settings and restart from current clock position without blocking UI
            await setNativeAudioOutput(this.outputVolume, this.outputMuted);
            await seekNativeAudio(secondsToTicks(this.clock.time));
            if (!this.active || this.disposed || this.clock.state !== "playing")
              return;
            const nativeState = await nativePlayFromAudio();
            // Reset the probe window so the restarted stream gets a full 1.5 s.
            probe.startedAt = performance.now();
            probe.callbackCount = 0;
            probe.nonSilentFrames = 0;
            if (this.startupProbe) this.startupProbe.playCommandUs = undefined;
            this.adoptNativePosition(nativeState.audioPositionTicks);
          } catch (restartError) {
            console.warn(
              "[NativeAudioController] CPAL restart failed:",
              restartError,
            );
            this.finishStartupProbe(
              "failed",
              diagnostics,
              callbackCountDelta,
              nonSilentFramesDelta,
              `silent-timeout-restart-failed: ${String(restartError)}`,
            );
          }
          return;
        }
        this.finishStartupProbe(
          diagnostics.status.lastError ? "failed" : "silent-timeout",
          diagnostics,
          callbackCountDelta,
          nonSilentFramesDelta,
          diagnostics.status.lastError ??
            "no-non-silent-native-callback-within-1500ms",
        );
      }
    } catch (error) {
      this.finishStartupProbe("failed", undefined, 0, 0, String(error));
    }
  }

  private finishStartupProbe(
    outcome:
      | "audible"
      | "silent-timeout"
      | "failed"
      | "superseded"
      | "no-audible-source",
    _diagnostics?: Awaited<ReturnType<typeof getNativeAudioDiagnostics>>,
    _callbackCountDelta = 0,
    _nonSilentFramesDelta = 0,
    failureReason?: string,
  ): void {
    const probe = this.startupProbe;
    if (!probe) return;
    this.startupProbe = null;
    probe.firstSampleSpan.end({
      outcome,
      ok: outcome === "audible",
      callbackCount: _callbackCountDelta,
      nonSilentFrames: _nonSilentFramesDelta,
      reason: failureReason ?? null,
      audioPositionTicks: _diagnostics?.status.audioPositionTicks ?? null,
    });
    probe.firstCallbackSpan.end({
      outcome,
      ok: outcome === "audible",
      callbackCount: _callbackCountDelta,
      nonSilentFrames: _nonSilentFramesDelta,
      reason: failureReason ?? null,
      audioPositionTicks: _diagnostics?.status.audioPositionTicks ?? null,
    });
    dlog.info("audio", "audio.action.silent_start.complete", {
      intentId: probe.intentId,
      caller: "NativeAudioPreviewController.finishStartupProbe",
      reason: failureReason ?? "probe-complete",
      outcome,
      callbackCountDelta: _callbackCountDelta,
      nonSilentFramesDelta: _nonSilentFramesDelta,
      hasLastError: Boolean(_diagnostics?.status.lastError),
    });
    if (outcome === "failed" || outcome === "silent-timeout") {
      if (!this.clock.hasNativeClockPosition) {
        this.clock.markNativeAudioUnavailable();
      }
    }
  }

  private enqueueTransport(
    operation: () => Promise<void>,
    label = "unknown",
  ): void {
    const commandRevision = ++this.commandRevision;
    this.transportQueue = this.transportQueue
      .then(async () => {
        if (this.disposed || !this.active) return;
        await operation();
      })
      .catch((error) => {
        this.reportError(error);
      });
  }

  private createIntentId(kind: string): string {
    return `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private enqueueSourceSync(operation: () => Promise<void>): void {
    this.sourceSyncQueue = this.sourceSyncQueue
      .then(async () => {
        if (this.disposed || !this.active) return;
        await operation();
      })
      .catch((error) => {
        this.reportError(error);
      });
  }

  private reportError(error: unknown): void {
    this.onError?.(error instanceof Error ? error : new Error(String(error)));
  }
}

function secondsToTicks(seconds: number): number {
  return Math.max(0, Math.round(seconds * 1_000_000));
}

function isNativeAudioStatusLike(value: unknown): value is NativeAudioStatusLike {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.underrunCount === "number" &&
    typeof record.streamErrorCount === "number" &&
    (typeof record.sampleRate === "number" || record.sampleRate === null) &&
    (typeof record.channels === "number" || record.channels === null) &&
    (typeof record.sampleFormat === "string" || record.sampleFormat === null) &&
    typeof record.playing === "boolean"
  );
}

function elapsedUs(startedAt: number): number {
  return Math.max(0, Math.round((performance.now() - startedAt) * 1_000));
}

function hasSameClipLayout(
  previous: NativeAudioTimelineSnapshot,
  next: NativeAudioTimelineSnapshot,
): boolean {
  if (previous.clips.length !== next.clips.length) return false;
  return previous.clips.every((clip, index) => {
    const candidate = next.clips[index];
    return (
      clip.clipId === candidate.clipId &&
      clip.path === candidate.path &&
      clip.timelineStartTicks === candidate.timelineStartTicks &&
      clip.sourceStartTicks === candidate.sourceStartTicks &&
      clip.durationTicks === candidate.durationTicks &&
      clip.clipSpeed === candidate.clipSpeed &&
      clip.channelMode === candidate.channelMode &&
      clip.downmix === candidate.downmix &&
      JSON.stringify(clip.channelMap ?? null) ===
        JSON.stringify(candidate.channelMap ?? null) &&
      clip.preservePitch === candidate.preservePitch
    );
  });
}

function hasSameClipParameters(
  previous: NativeAudioTimelineSnapshot,
  next: NativeAudioTimelineSnapshot,
): boolean {
  return previous.clips.every((clip, index) => {
    const candidate = next.clips[index];
    return (
      clip.gain === candidate.gain &&
      clip.pan === candidate.pan &&
      clip.fadeInTicks === candidate.fadeInTicks &&
      clip.fadeOutTicks === candidate.fadeOutTicks &&
      clip.fadeInCurve === candidate.fadeInCurve &&
      clip.fadeOutCurve === candidate.fadeOutCurve &&
      JSON.stringify(clip.volumeKeyframes) ===
        JSON.stringify(candidate.volumeKeyframes)
    );
  });
}

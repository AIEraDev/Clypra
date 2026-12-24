import { recordAudioPoll, resetPlayheadPaintTracking } from "@/lib/playback/syncMetrics";
import { dlog } from "@/lib/devLog";
import {
  getActivePlaybackIntent,
  logPlaybackIntent,
  makeDirectPlaybackIntent,
} from "./intentDiagnostics";

/**
 * Playback Clock - Continuous Time Signal
 *
 * This is NOT React state. This is an imperative playback engine.
 *
 * Key principles:
 * - Time is a continuous signal, not discrete state
 * - Consumers subscribe and read imperatively
 * - React components wrap this with useSyncExternalStore
 * - No setInterval/setTimeout loops; runs on requestAnimationFrame
 */

export type PlaybackState = "playing" | "paused" | "stopped";

export interface PlaybackClockState {
  /** Current time in seconds */
  time: number;
  /** Playback state */
  state: PlaybackState;
  /** Playback speed (1.0 = normal) */
  speed: number;
  /** Total duration in seconds */
  duration: number;
  /** Frame rate */
  frameRate: number;
}

/**
 * True when a playhead sits at or within one frame-snap / audio-sample rounding
 * step of the timeline end so pressing Play restarts instead of immediately
 * triggering `complete()`.
 */
export function isAtTerminalPlaybackPosition(
  time: number,
  duration: number,
  frameRate: number = 30,
): boolean {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0 || time <= 0) {
    return false;
  }
  const safeFps = Number.isFinite(frameRate) && frameRate > 0 ? frameRate : 30;
  const eofEpsilon = Math.min(0.05, Math.max(0.01, 1.5 / safeFps));
  return time >= duration - eofEpsilon;
}

export type PlaybackClockListener = (state: PlaybackClockState) => void;

/**
 * Playback Clock - Imperative time signal.
 *
 * This is the SINGLE SOURCE OF TRUTH for playback time.
 * It is NOT React state. It is a continuous signal.
 */
export class PlaybackClock {
  private _time: number = 0;
  private _state: PlaybackState = "stopped";
  private _speed: number = 1.0;
  private _duration: number = 0;
  private _frameRate: number = 30;
  private _isSeeking: boolean = false;
  private _activeSeekIntent: ReturnType<typeof getActivePlaybackIntent> = null;
  /** Wall-clock ms when the most recent seek() call started (for timeout safety valve). */
  private _seekStartedAtMs: number = 0;
  /** BUG-5 fix: Maximum time allowed in seeking state before auto-resolving.
   * Prevents permanent freeze when completeSeek() is never called (e.g. dropped IPC). */
  private static readonly SEEK_TIMEOUT_MS = 500;

  // RAF loop
  private _rafId: number | null = null;
  private _audioContext: AudioContext | null = null;
  private _ownsAudioContext = false;
  /** True while native CPAL is the sole program-preview clock authority. */
  private _nativeClockAuthority = false;
  private _playStartAudioTime: number = 0;
  private _playStartClockTime: number = 0;
  /**
   * Wall-clock timestamp (performance.now()) captured when play() is called on
   * the native-authority path. Used to extrapolate time forward before the first
   * CPAL position sample arrives — preventing the "frozen at 0" effect when audio
   * clips haven't installed yet. Once CPAL delivers a real sample, that sample
   * takes precedence (highest accuracy). This implements the architectural
   * invariant: the PlaybackTimeline advances independently of audio readiness.
   */
  private _playStartMs: number = 0;

  private _nativeClockPosition: {
    time: number;
    receivedAtMs: number;
    speed: number;
  } | null = null;
  /** True only after a real hardware audio sample has been reported by CPAL. */
  private _hasRealNativeClockSample = false;
  /**
   * Set to true when the native audio authority confirms no audio clips exist
   * on the timeline. CPAL runs silently and never calls setNativeClockPosition,
   * so hasNativeClockPosition would stay false indefinitely — permanently
   * blocking nativeAudioClockReady and freezing video playback.
   * Marking unavailable allows the video path to use the JS wall-clock frame
   * time carried in each NativePlaybackDemand instead.
   */
  private _nativeAudioUnavailable = false;

  // Generation counter to prevent stale RAF ticks
  private _generation: number = 0;
  private _seekRevision: number = 0;

  /**
   * CLY-PERF-001: Consecutive backward native audio poll count.
   * Tracks persistent backward clock divergence to escape desync deadlocks caused
   * by superseded seeks or uncoordinated native transport transitions.
   */
  private _consecutiveBackwardPollCount: number = 0;
  private static readonly MAX_BACKWARD_POLL_TOLERANCE = 3;
  private static readonly MAX_BACKWARD_DRIFT_THRESHOLD_SEC = 0.2;

  // Stall compensation — tracks AudioContext time at the start of a synchronous
  // blocking operation (e.g. GPU shader compilation) so we can offset
  // _playStartAudioTime on resume and prevent a spurious clock jump.
  private _stallStartAudioTime: number | null = null;

  // Listeners (for UI snapshots only, not every frame)
  private _listeners = new Set<PlaybackClockListener>();
  private _lastNotifyTime: number = 0;
  private _notifyThrottleMs: number = 100; // Notify UI max 10fps

  /** @private Per-clip freeze overrides: clipId → source-media time (seconds) to hold. */
  private _clipFreezeMap: Map<string, number> = new Map();

  constructor() {
    // Constructor initialization
  }

  // ─── Clip-level freeze API ─────────────────────────────────────────────────
  //
  // This is DISTINCT from the global timeline pause.
  //
  //   Global pause (this.pause()):
  //     The entire timeline stops. PlaybackClock._state = "paused".
  //     Every clip freezes at the global time position.
  //
  //   Per-clip freeze (freezeClipAt / unfreezeClip):
  //     Only one clip's source-media progression stops at a chosen frame.
  //     The global clock continues ticking; other clips keep playing.
  //     Internally this sets playbackMapping: { kind: "freeze", atSourceTime }
  //     on the clip data, but PlaybackClock also tracks it here so the preview
  //     engine can read it without going through the store.
  //
  // Typical call-sites:
  //   - Timeline store: when user applies a "Freeze Frame" action
  //   - Evaluator: reads via getClipFreezeTime to short-circuit source resolution

  /**
   * Record a per-clip freeze at the given source-media time.
   * The global clock is NOT paused.
   *
   * @param clipId       - The clip to freeze
   * @param sourceTime   - Source-media time (seconds) to hold indefinitely
   */
  freezeClipAt(clipId: string, sourceTime: number): void {
    if (!Number.isFinite(sourceTime) || sourceTime < 0) return;
    this._clipFreezeMap.set(clipId, sourceTime);
  }

  /**
   * Remove a per-clip freeze, returning the clip to normal PlaybackMapping.
   */
  unfreezeClip(clipId: string): void {
    this._clipFreezeMap.delete(clipId);
  }

  /**
   * Returns the frozen source-media time for a clip, or `undefined` if the clip
   * is not frozen at the clock level.
   *
   * NOTE: The authoritative freeze source is the clip's `playbackMapping` field.
   * This map is a runtime shadow that lets the preview engine skip a store lookup.
   */
  getClipFreezeTime(clipId: string): number | undefined {
    return this._clipFreezeMap.get(clipId);
  }

  /** True if any per-clip freezes are currently active. */
  get hasClipFreezes(): boolean {
    return this._clipFreezeMap.size > 0;
  }

  /** Clear all per-clip freezes (called on stop() or project close). */
  clearAllClipFreezes(): void {
    this._clipFreezeMap.clear();
  }

  /** Attach the shared audio clock used by the program audio engine. */
  attachAudioContext(audioContext: AudioContext): void {
    // A browser engine may be retained from an earlier session, but it must
    // never retake clock ownership while native playback is authoritative.
    if (this._nativeClockAuthority) return;
    if (this._audioContext === audioContext) return;

    const wasPlaying = this._state === "playing";
    if (wasPlaying) this.pause();

    if (this._ownsAudioContext && this._audioContext) {
      void this._audioContext.close();
    }

    this._audioContext = audioContext;
    this._ownsAudioContext = false;

    if (wasPlaying) this.play();
  }

  // ─── Getters (Imperative reads) ────────────────────────────────────────────

  /**
   * Check if seeking is in progress.
   */
  get isSeeking(): boolean {
    return this._isSeeking;
  }

  /**
   * Monotonic identity of the latest explicit transport seek.
   *
   * Consumers must use this to deduplicate side effects (native audio seeks,
   * decoder seeks, telemetry) rather than treating `isSeeking` as an event.
   * `isSeeking` deliberately remains true until presentation settles and can
   * therefore span many clock notifications.
   */
  get seekRevision(): number {
    return this._seekRevision;
  }

  /**
   * Get current time (imperative read).
   * This is how consumers should read time - NOT via React state.
   */
  get time(): number {
    if (this._isSeeking) {
      return this._time;
    }
    // Reverse shuttle (speed < 0) always extrapolates backward from wall-clock
    // rather than forward-only CPAL hardware audio samples.
    if (
      this._state === "playing" &&
      this._speed < 0
    ) {
      const elapsed = Math.max(0, performance.now() - this._playStartMs) / 1000;
      return Math.max(
        0,
        Math.min(this._playStartClockTime + elapsed * this._speed, this._duration),
      );
    }

    // CPAL position available — extrapolate from the latest hardware sample
    // (highest accuracy, preferred path during live CPAL playback).
    if (
      this._state === "playing" &&
      this._nativeClockPosition &&
      this._hasRealNativeClockSample
    ) {
      const elapsed =
        Math.max(
          0,
          performance.now() - this._nativeClockPosition.receivedAtMs,
        ) / 1000;
      const computedTime =
        this._nativeClockPosition.time +
        elapsed * this._nativeClockPosition.speed;
      return Math.max(0, Math.min(computedTime, this._duration));
    }

    // Native clock authority is set but CPAL has not yet delivered its first
    // position sample (audio clips still resolving / installing). Extrapolate
    // forward from the wall-clock captured at play() rather than returning the
    // frozen seek position. This is the key fix for the "video freezes until
    // audio is ready" architectural flaw: the PlaybackTimeline must always
    // advance independently of audio readiness.
    //
    // Once CPAL sends its first real sample, the branch above takes over and
    // provides higher-accuracy hardware-clock extrapolation automatically.
    //
    // Staleness guard: if CPAL initialization takes longer than 2 seconds (far
    // beyond the measured 555ms baseline), it has likely failed silently. Fall
    // back to the frozen time rather than extrapolating indefinitely from
    // a stale anchor, which would accumulate unbounded drift.
    if (
      this._state === "playing" &&
      this._nativeClockAuthority &&
      this._playStartMs > 0
    ) {
      const elapsed = Math.max(0, performance.now() - this._playStartMs) / 1000;
      const CPAL_INIT_TIMEOUT_SEC = 2.0;
      if (
        elapsed > CPAL_INIT_TIMEOUT_SEC &&
        !this._hasRealNativeClockSample &&
        !this._nativeAudioUnavailable
      ) {
        console.warn(
          `[PlaybackClock] CPAL initialization exceeded ${CPAL_INIT_TIMEOUT_SEC}s without delivering a position sample. ` +
            `Falling back to frozen time to prevent unbounded drift. Consider restarting playback.`,
        );
        return this._time;
      }
      return Math.max(
        0,
        Math.min(
          this._playStartClockTime + elapsed * this._speed,
          this._duration,
        ),
      );
    }

    // Web Audio path (non-Tauri / browser preview).
    if (
      this._state === "playing" &&
      this._audioContext &&
      this._audioContext.state === "running"
    ) {
      const elapsed =
        (this._audioContext.currentTime - this._playStartAudioTime) *
        this._speed;
      const computedTime = this._playStartClockTime + elapsed;

      // Clamp to [0, duration]
      if (computedTime <= 0) {
        return 0;
      }
      if (computedTime >= this._duration) {
        return this._duration;
      }
      return computedTime;
    }
    return this._time;
  }

  /**
   * Alias for time - returns imperative continuous hardware clock time.
   */
  get currentTime(): number {
    return this.time;
  }

  /**
   * Get playback state.
   */
  get state(): PlaybackState {
    return this._state;
  }

  /**
   * Get playback speed.
   */
  get speed(): number {
    return this._speed;
  }

  /**
   * Get duration.
   */
  get duration(): number {
    return this._duration;
  }

  /**
   * Get frame rate.
   */
  get frameRate(): number {
    return this._frameRate;
  }

  /**
   * True when the native audio authority has supplied a usable position sample,
   * OR when it has confirmed that no audio clips are installed (silent project).
   * Both conditions mean the video playback path can proceed: in the first case
   * Rust uses the hardware audio clock; in the second it uses the JS frame time
   * from the demand (which is correct because there is nothing to sync with).
   */
  get hasNativeClockPosition(): boolean {
    return (
      (this._nativeClockPosition !== null && this._hasRealNativeClockSample) ||
      this._nativeAudioUnavailable
    );
  }

  /** Whether native CPAL owns program-preview playback time. */
  get isNativeClockAuthority(): boolean {
    return this._nativeClockAuthority;
  }

  /**
   * Signal that the native audio engine started but found no clips to install.
   * CPAL will run silently and never call setNativeClockPosition(), so the
   * video path must not wait for an audio position that will never arrive.
   * This is cleared automatically when the clock authority is released
   * (i.e. when the controller is disposed or audio clips are added).
   */
  markNativeAudioUnavailable(): void {
    this._nativeAudioUnavailable = true;
  }

  /** True while the audio-unavailable flag is set. Read before clearing. */
  get nativeAudioWasUnavailable(): boolean {
    return this._nativeAudioUnavailable;
  }

  /** Reset the audio-unavailable flag — called when clips are installed later. */
  clearNativeAudioUnavailable(): void {
    this._nativeAudioUnavailable = false;
  }

  /**
   * Select the native clock as the sole program-preview time authority.
   * This does not start audio; it only prevents Web Audio clock takeover.
   */
  setNativeClockAuthority(enabled: boolean): void {
    this._nativeClockAuthority = enabled;
    if (enabled) {
      this._stallStartAudioTime = null;
    } else {
      // Reset audio-unavailable on release so the next session starts clean.
      this._nativeAudioUnavailable = false;
    }
  }

  /**
   * Feed the latest position from a native hardware audio clock. The value is
   * intentionally sampled rather than queried synchronously on every render.
   */
  setNativeClockPosition(
    time: number,
    speed: number = this._speed,
    pollRttMs?: number,
    sampledAtNs?: number,
  ): void {
    if (!Number.isFinite(time)) return;
    const validSpeed = Number.isFinite(speed)
      ? Math.max(0.1, Math.min(4, speed))
      : this._speed;
    const clampedTime = Math.max(0, Math.min(time, this._duration));
    const backwardTolerance = Math.max(0.05, 1 / this._frameRate);
    // Observation-only telemetry contract: `pollRttMs` never alters `currentTime`,
    // but widens the backward-resync tolerance by half-RTT (bounded to 250ms) so
    // transient Windows WebView2 IPC poll delays do not trigger false resyncs.
    const rttToleranceSec =
      this._state === "playing" &&
      typeof pollRttMs === "number" &&
      Number.isFinite(pollRttMs) &&
      pollRttMs > 0
        ? (Math.min(pollRttMs, 500) / 2000) * validSpeed
        : 0;

    // CLY-PERF-001: While an explicit seek is in flight, the hardware audio engine
    // has not yet settled at the seek target. Any incoming poll whose position is
    // far from this._time is a stale pre-seek sample and must be rejected so it does
    // not clobber the user-commanded seek target.
    if (this._isSeeking) {
      const seekElapsedMs =
        this._seekStartedAtMs > 0
          ? performance.now() - this._seekStartedAtMs
          : 0;
      if (
        this._seekStartedAtMs > 0 &&
        seekElapsedMs > PlaybackClock.SEEK_TIMEOUT_MS
      ) {
        dlog.info("audio", "audio.playback_clock_seek_timeout", {
          elapsedMs: seekElapsedMs,
          pendingTargetMs: this._time * 1000,
          sampledAudioPositionMs: clampedTime * 1000,
          timeoutMs: PlaybackClock.SEEK_TIMEOUT_MS,
          seekRevision: this._seekRevision,
          state: this._state,
        });
        this.completeSeek();
      } else if (Math.abs(clampedTime - this._time) > backwardTolerance) {
        return;
      }
    }

    // Capture the UI-side extrapolation before replacing it with the newest
    // authoritative native sample. This measures clock/poll divergence only;
    // backend video-vs-audio drift is recorded in the native presentation path.
    const currentExtrapolated = this.time;
    if (!this._isSeeking) {
      recordAudioPoll(
        clampedTime * 1000,
        currentExtrapolated * 1000,
        pollRttMs,
        sampledAtNs,
      );
    }

    const backwardDivergence = this._time - clampedTime;
    if (
      this._state === "playing" &&
      !this._isSeeking &&
      backwardDivergence > backwardTolerance + rttToleranceSec
    ) {
      this._consecutiveBackwardPollCount += 1;
      // CLY-PERF-001: If the hardware audio engine persistently reports a backward
      // position (e.g. from an uncoordinated seek, superseded transport intent,
      // or CPAL clock jump), break out of the rejection filter and unconditionally
      // resynchronize to the authoritative hardware clock.
      if (
        this._consecutiveBackwardPollCount >=
          PlaybackClock.MAX_BACKWARD_POLL_TOLERANCE ||
        (this._consecutiveBackwardPollCount >= 2 &&
          backwardDivergence >=
            PlaybackClock.MAX_BACKWARD_DRIFT_THRESHOLD_SEC)
      ) {
        this._consecutiveBackwardPollCount = 0;
        this.resyncNativeClockPosition(clampedTime, validSpeed);
        return;
      }

      // Transient backward sample: ignore to protect against out-of-order poll arrival.
      return;
    }

    this._consecutiveBackwardPollCount = 0;

    let effectiveTime = clampedTime;
    if (
      this._state === "playing" &&
      !this._isSeeking &&
      this._hasRealNativeClockSample
    ) {
      // During active forward playback, hold current extrapolated time for small
      // jitter (<16ms) to maintain forward monotonicity, but strictly clamp to the
      // 16ms SLA budget limit so delayed IPC polls cannot compound into unbounded drift.
      const MAX_FORWARD_DRIFT_SEC = 0.016;
      if (clampedTime < currentExtrapolated) {
        effectiveTime = Math.min(
          currentExtrapolated,
          clampedTime + MAX_FORWARD_DRIFT_SEC,
        );
      }
    }

    this._hasRealNativeClockSample = true;

    this._nativeClockPosition = {
      time: effectiveTime,
      receivedAtMs: performance.now(),
      speed: validSpeed,
    };
    this._time = effectiveTime;
  }

  /**
   * Unconditionally resync the clock to the authoritative hardware audio time,
   * bypassing the forward monotonic clamp (used on foreground wakeup, un-occlusion,
   * and post-stall drift recovery).
   */
  resyncNativeClockPosition(time: number, speed: number = this._speed): void {
    if (!Number.isFinite(time) || this._speed < 0) return;
    const previousTime = this._time;
    const divergenceMs = (previousTime - time) * 1000;
    dlog.info("audio", "audio.playback_clock_resync", {
      requestedTimeMs: time * 1000,
      previousTimeMs: previousTime * 1000,
      divergenceMs,
      speed,
      state: this._state,
      isSeeking: this._isSeeking,
      backwardPollCount: this._consecutiveBackwardPollCount,
      backwardToleranceMs: Math.max(50, 1000 / this._frameRate),
      maxBackwardPollTolerance: PlaybackClock.MAX_BACKWARD_POLL_TOLERANCE,
      maxBackwardDriftThresholdMs:
        PlaybackClock.MAX_BACKWARD_DRIFT_THRESHOLD_SEC * 1000,
      reason: "explicit-resync",
    });
    this._consecutiveBackwardPollCount = 0;
    const validSpeed = Number.isFinite(speed)
      ? Math.max(0.1, Math.min(4, speed))
      : this._speed;
    const clampedTime = Math.max(0, Math.min(time, this._duration));

    this._hasRealNativeClockSample = true;
    this._nativeClockPosition = {
      time: clampedTime,
      receivedAtMs: performance.now(),
      speed: validSpeed,
    };
    this._time = clampedTime;
    this._generation++;
    const currentGeneration = this._generation;
    this._notifyListeners();

    if (this._state === "playing") {
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
      }
      this._rafId = requestAnimationFrame(() =>
        this._tickWithGeneration(currentGeneration),
      );
    }
  }

  /** Stop consuming native samples and return to the local audio clock. */
  clearNativeClockPosition(): void {
    this._nativeClockPosition = null;
    this._hasRealNativeClockSample = false;
  }

  /**
   * Get full state snapshot (for UI).
   */
  getState(): PlaybackClockState {
    return {
      time: this.time,
      state: this._state,
      speed: this._speed,
      duration: this._duration,
      frameRate: this._frameRate,
    };
  }

  // ─── Setters (Imperative control) ──────────────────────────────────────────

  /**
   * Set duration.
   */
  setDuration(duration: number): void {
    const validDuration =
      typeof duration === "number" && !isNaN(duration) && isFinite(duration)
        ? duration
        : 0;
    this._duration = Math.max(0, validDuration);
    this._notifyListeners();
  }

  /**
   * Set frame rate.
   * CLY-BUG-011 fix: Reject non-finite fps values to prevent _frameRate = NaN
   * which permanently breaks timecode display for the session.
   */
  setFrameRate(fps: number): void {
    this._frameRate = Number.isFinite(fps) && fps > 0 ? fps : 30;
    this._notifyListeners();
  }

  /**
   * Set playback speed.
   * CLY-BUG-007 fix: Re-anchors the clock inline instead of calling pause()/play(),
   * which fired spurious "paused"→"playing" events causing unnecessary native IPC
   * transport reloads. Also validates speed is a finite positive number.
   */
  setSpeed(speed: number): void {
    if (!Number.isFinite(speed)) {
      return;
    }

    const wasPlaying = this._state === "playing";

    // Clamp magnitude to [0.1, 4], preserving sign for reverse shuttle
    const sign = speed < 0 ? -1 : 1;
    const clampedMag = Math.max(0.1, Math.min(4, Math.abs(speed)));
    this._speed = sign * clampedMag;

    if (wasPlaying) {
      // Re-anchor the clock at the current position WITHOUT emitting pause/play.
      // This keeps the state machine in "playing" and avoids a full native IPC reload.
      const now = this.time;

      this._playStartMs = performance.now();
      this._playStartClockTime = now;
      if (this._nativeClockAuthority) {
        // Update the native clock anchor so extrapolation uses the new speed from now.
        if (this._nativeClockPosition) {
          this._nativeClockPosition = {
            time: now,
            receivedAtMs: performance.now(),
            speed: this._speed,
          };
        }
      } else if (this._audioContext) {
        // Re-anchor AudioContext start references for the browser clock path.
        this._playStartAudioTime = this._audioContext.currentTime;
      }

      this._time = now;
    }

    this._notifyListeners();
  }

  // ─── Playback Control ──────────────────────────────────────────────────────

  /**
   * Start playback.
   */
  play(): void {
    if (this._state === "playing") {
      return;
    }

    // Treat Play at (or within one frame-snap/audio-sample rounding step of)
    // the terminal playhead position as a restart. Without this epsilon, a
    // paused EOF playhead pulled back 1 frame (e.g. 16.900s vs 16.933s) skips
    // the restart and immediately hits complete() on the next RAF tick.
    if (
      this._speed >= 0 &&
      isAtTerminalPlaybackPosition(this._time, this._duration, this._frameRate)
    ) {
      dlog.info("preview", "replay.start", {
        reason: "wrap-at-eof",
        previousTime: this._time,
        duration: this._duration,
        frameRate: this._frameRate,
      });
      this._time = 0;
    }

    // Starting playback clears seeking state so that playhead extrapolation
    // and the RAF tick loop advance immediately without a 500ms seek-timeout freeze.
    this._isSeeking = false;
    this._consecutiveBackwardPollCount = 0;
    resetPlayheadPaintTracking();

    if (this._nativeClockAuthority) {
      // Capture wall-clock and timeline start position so the time getter can
      // extrapolate forward before CPAL delivers its first hardware sample.
      // This is what allows video to play immediately even when audio clips
      // haven't installed yet — the timeline is no longer gated on audio.
      this._hasRealNativeClockSample = false;
      this._playStartMs = performance.now();
      this._playStartClockTime = this._time;
      this._nativeClockPosition = {
        time: this._time,
        receivedAtMs: performance.now(),
        speed: this._speed,
      };
    } else {
      this._playStartMs = performance.now();
      this._playStartClockTime = this._time;
      // Initialize AudioContext for high-precision browser timing.
      if (!this._audioContext) {
        this._audioContext = new AudioContext();
        this._ownsAudioContext = true;
      }

      if (this._audioContext.state === "suspended") {
        void this._audioContext.resume();
      }

      // Record start times for the browser clock.
      this._playStartAudioTime = this._audioContext.currentTime;
      this._playStartClockTime = this._time;
    }

    this._state = "playing";
    this._notifyListeners();

    // Increment generation to invalidate stale RAF ticks
    this._generation++;
    const currentGeneration = this._generation;

    // Start RAF loop with generation check
    this._rafId = requestAnimationFrame(() =>
      this._tickWithGeneration(currentGeneration),
    );
  }

  /**
   * Pause playback.
   */
  pause(skipTimeSync: boolean = false): void {
    if (this._state !== "playing") {
      this._isSeeking = false;
      return;
    }

    // Sync precise live time from the authoritative clock before pausing.
    // `this.time` uses the sampled native audio position when native playback
    // is active and falls back to AudioContext otherwise.
    if (!skipTimeSync) {
      this._time = Math.max(0, Math.min(this.time, this._duration));
    }

    // Snap playhead to nearest frame boundary of the project's frame rate
    const frameRate = this._frameRate;
    this._time = Math.round(this._time * frameRate) / frameRate;

    this._state = "paused";
    this._isSeeking = false;
    this._consecutiveBackwardPollCount = 0;
    resetPlayheadPaintTracking();
    this._nativeClockPosition = null; // Clear native clock sample so no stale pre-pause timestamps survive
    this._hasRealNativeClockSample = false;
    this._playStartMs = 0; // Clear wall-clock anchor — new play() will set a fresh one
    this._notifyListeners();

    // Stop RAF loop
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  /**
   * Finish the current program at its terminal boundary.
   *
   * This is intentionally separate from pause(): consumers can distinguish a
   * user pause from natural media completion by observing the terminal time
   * transition. Native and browser clock paths must use this shared method so
   * both clear late samples and cancel their RAF consistently.
   */
  complete(): void {
    if (this._duration <= 0) {
      this.pause();
      return;
    }

    this._generation++;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._isSeeking = false;
    this._consecutiveBackwardPollCount = 0;
    resetPlayheadPaintTracking();
    this._time = this._duration;
    this._state = "paused";
    this._nativeClockPosition = null;
    this._hasRealNativeClockSample = false;
    this._notifyListeners();
  }

  /**
   * Stop playback (pause + reset to 0).
   * PB-BUG-002 fix: Batches all state changes into a single notification
   * instead of firing 3 separate notifications (pause, seek, stopped).
   */
  stop(): void {
    // Stop RAF loop directly (don't call pause() which would notify)
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    // Batch all state changes atomically
    this._state = "stopped";
    this._time = 0;
    this._isSeeking = false;
    this._consecutiveBackwardPollCount = 0;
    resetPlayheadPaintTracking();
    this._nativeClockPosition = null;
    this._hasRealNativeClockSample = false;
    // Per-clip freezes are session-scoped — clear them when the project stops.
    this._clipFreezeMap.clear();

    // Single notification for all changes
    this._notifyListeners();
  }

  /**
   * Seek to specific time.
   * If playback was active (or keepPlaying is true), continues playing seamlessly
   * from the new timestamp without forcing a pause.
   */
  seek(time: number, options?: { keepPlaying?: boolean } | boolean): void {
    const intent = getActivePlaybackIntent() ?? makeDirectPlaybackIntent(time);
    this._activeSeekIntent = intent;
    logPlaybackIntent("PlaybackClock.seek", {
      ...intent,
      target: time,
    });
    const seekRevision = ++this._seekRevision;
    this._consecutiveBackwardPollCount = 0;
    resetPlayheadPaintTracking();
    const wasPlaying = this._state === "playing";
    const shouldKeepPlaying =
      typeof options === "boolean"
        ? options
        : (options?.keepPlaying ?? wasPlaying);

    if (!shouldKeepPlaying && wasPlaying) {
      this.pause(true);
    }

    const validTime =
      typeof time === "number" && !isNaN(time) && isFinite(time) ? time : 0;
    const rawTime = Math.max(0, Math.min(validTime, this._duration));

    // Snap seek time to nearest frame boundary of the project's frame rate
    const frameRate = this._frameRate;
    this._time = Math.round(rawTime * frameRate) / frameRate;

    if (!shouldKeepPlaying) {
      this._isSeeking = true;
      this._seekStartedAtMs = performance.now();
      this._nativeClockPosition = null;
      this._hasRealNativeClockSample = false;
      this._notifyListeners();
      return;
    }

    // Seamless seek-while-playing: Keep playing forward from target time
    this._isSeeking = true;
    this._seekStartedAtMs = performance.now();
    this._hasRealNativeClockSample = false;
    if (this._nativeClockAuthority || this._nativeClockPosition) {
      this._nativeClockPosition = {
        time: this._time,
        receivedAtMs: performance.now(),
        speed: this._speed,
      };
    } else if (this._audioContext && this._audioContext.state === "running") {
      this._playStartAudioTime = this._audioContext.currentTime;
      this._playStartClockTime = this._time;
    }

    this._generation++;
    const currentGeneration = this._generation;
    this._notifyListeners();

    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = requestAnimationFrame(() =>
      this._tickWithGeneration(currentGeneration),
    );
  }

  /**
   * Complete the seeking state and align playback start times.
   */
  completeSeek(): number | null {
    if (!this._isSeeking) return null;

    const elapsedMs = Math.max(0, performance.now() - this._seekStartedAtMs);
    const seekIntent = this._activeSeekIntent;

    this._isSeeking = false;
    if (this._nativeClockAuthority || this._nativeClockPosition) {
      this._nativeClockPosition = {
        time: this._time,
        receivedAtMs: performance.now(),
        speed: this._speed,
      };
    } else if (
      this._state === "playing" &&
      this._audioContext &&
      !this._nativeClockAuthority
    ) {
      this._playStartAudioTime = this._audioContext.currentTime;
      this._playStartClockTime = this._time;
    }
    dlog.info("preview", "preview.timeline_settled", {
      intentId: seekIntent?.intentId ?? null,
      targetTime: this._time,
      settleMs: elapsedMs,
      clockGeneration: this._generation,
      reason: "presented-frame",
    });
    this._activeSeekIntent = null;
    this._notifyListeners();
    return elapsedMs;
  }

  // ─── RAF Loop (Private) ────────────────────────────────────────────────────

  /**
   * RAF tick wrapper with generation check.
   * Prevents stale RAF ticks from executing after seek/pause/play cycle.
   */
  private _tickWithGeneration(generation: number): void {
    // Ignore this tick if generation doesn't match
    // This happens when seek() does pause→play cycle and old RAF tick executes
    if (generation !== this._generation) {
      return; // Stale tick, ignore
    }

    this._tick(generation);
  }

  /**
   * RAF tick - updates time continuously.
   * This is NOT a React render. This is a continuous signal.
   */
  private _tick(generation: number): void {
    // Safety check: if RAF was cancelled, don't continue
    if (this._rafId === null) return;

    if (this._state !== "playing") return;

    if (this._isSeeking) {
      // BUG-5 fix: Safety valve — if seeking state outlasts SEEK_TIMEOUT_MS, auto-resolve.
      // Prevents permanent freeze when completeSeek() is never called (e.g. dropped IPC
      // response during rapid split+seek, or an abandoned native frame request).
      const nowMs = performance.now();
      if (nowMs - this._seekStartedAtMs > PlaybackClock.SEEK_TIMEOUT_MS) {
        console.warn(
          `[PlaybackClock] Seek timeout after ${PlaybackClock.SEEK_TIMEOUT_MS}ms — auto-resolving _isSeeking to prevent freeze.`,
        );
        this.completeSeek();
        // Fall through to the normal tick path below.
      } else {
        // Still within timeout window — keep RAF alive without advancing time.
        const wallNow = Date.now();
        if (wallNow - this._lastNotifyTime > this._notifyThrottleMs) {
          this._notifyListeners();
          this._lastNotifyTime = wallNow;
        }
        this._rafId = requestAnimationFrame(() =>
          this._tickWithGeneration(generation),
        );
        return;
      }
    }

    // Native samples drive the clock during Tauri program playback. Browser
    // preview uses AudioContext as its local high-precision time source.
    let newTime: number;
    if (
      this._nativeClockAuthority ||
      this._nativeClockPosition ||
      this._speed < 0
    ) {
      newTime = this.time;
    } else if (this._audioContext) {
      const elapsed =
        (this._audioContext.currentTime - this._playStartAudioTime) *
        this._speed;
      newTime = this._playStartClockTime + elapsed;
    } else {
      // Keep the handoff safe before native delivers its first sample.
      newTime = this._time;
    }

    // Update time
    if (this._speed < 0 && newTime <= 0) {
      this._time = 0;
      this.pause();
      return;
    }
    if (newTime >= this._duration) {
      this.complete();
      return;
    }

    this._time = newTime;

    // Throttled UI notification (max 10fps, not 60fps)
    const now = Date.now();
    if (now - this._lastNotifyTime > this._notifyThrottleMs) {
      this._notifyListeners();
      this._lastNotifyTime = now;
    }

    // Continue loop with generation check
    this._rafId = requestAnimationFrame(() =>
      this._tickWithGeneration(generation),
    );
  }

  // ─── Stall Compensation ────────────────────────────────────────────────────

  /**
   * Record the AudioContext time just before a synchronous blocking operation
   * (e.g. GPU shader compilation via mountTransition).
   *
   * Must be paired with compensateStall() after the operation completes.
   * Safe to call when not playing — becomes a no-op.
   */
  recordStallStart(): void {
    if (this._state !== "playing" || !this._audioContext) return;
    this._stallStartAudioTime = this._audioContext.currentTime;
  }

  /**
   * Compensate for the wall-clock time consumed by a synchronous blocking
   * operation started with recordStallStart().
   *
   * Adjusts _playStartAudioTime forward by the duration of the stall so the
   * clock does not jump ahead, preventing the post-stall drift-recovery seek.
   *
   * Safe to call even if recordStallStart() was never called — becomes a no-op.
   */
  compensateStall(): void {
    if (this._stallStartAudioTime === null || !this._audioContext) {
      this._stallStartAudioTime = null;
      return;
    }
    const stallDuration =
      this._audioContext.currentTime - this._stallStartAudioTime;
    if (stallDuration > 0 && this._state === "playing") {
      this._playStartAudioTime += stallDuration;
    }
    this._stallStartAudioTime = null;
  }

  // ─── Subscription (For UI snapshots only) ──────────────────────────────────

  /**
   * Subscribe to state changes.
   * NOTE: This is for UI updates only (throttled to 10fps).
   * Render loops should read `clock.time` imperatively, not via subscription.
   */
  subscribe(listener: PlaybackClockListener): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  /**
   * Notify listeners (throttled).
   */
  private _notifyListeners(): void {
    const state = this.getState();
    this._listeners.forEach((listener) => listener(state));
  }

  // ─── Cleanup ───────────────────────────────────────────────────────────────

  /**
   * Dispose clock (cleanup).
   * CRITICAL: Always cancel RAF, regardless of state.
   */
  dispose(): void {
    // ✅ ALWAYS cancel RAF, regardless of state
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    this._state = "stopped";
    this._time = 0;
    this._listeners.clear();
    this._nativeClockPosition = null;
    this._hasRealNativeClockSample = false;
    this._nativeClockAuthority = false;
    this._nativeAudioUnavailable = false;

    if (this._audioContext && this._ownsAudioContext) {
      this._audioContext.close();
    }
    this._audioContext = null;
    this._ownsAudioContext = false;
  }

  /**
   * Reset project-scoped transport state without replacing this object.
   *
   * React transport controls subscribe to the clock instance. Replacing the
   * global singleton during a project switch leaves those controls subscribed
   * to an orphaned clock while imperative consumers resolve the new one.
   */
  resetForProject(): void {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._generation++;
    this._state = "stopped";
    this._time = 0;
    this._duration = 0;
    this._speed = 1;
    this._isSeeking = false;
    this._seekStartedAtMs = 0;
    this._nativeClockPosition = null;
    this._hasRealNativeClockSample = false;
    this._nativeClockAuthority = false;
    this._nativeAudioUnavailable = false;
    this._consecutiveBackwardPollCount = 0;
    this._clipFreezeMap.clear();
    this._stallStartAudioTime = null;
    if (this._audioContext && this._ownsAudioContext) {
      // Tests and browser polyfills may expose only the timing subset of
      // AudioContext. Production contexts always implement close().
      if (typeof this._audioContext.close === "function") {
        void this._audioContext.close();
      }
    }
    this._audioContext = null;
    this._ownsAudioContext = false;
    this._notifyListeners();
  }
}

/**
 * Global playback clock instance.
 */
let globalClock: PlaybackClock | null = null;

/**
 * Get or create global playback clock.
 */
export function getPlaybackClock(audioContext?: AudioContext): PlaybackClock {
  if (!globalClock) {
    globalClock = new PlaybackClock();
  }
  if (audioContext) {
    globalClock.attachAudioContext(audioContext);
  }
  return globalClock;
}

/**
 * Reset project-scoped clock state while preserving the singleton identity.
 * Mounted UI subscribers must remain attached across project transitions.
 */
export function resetPlaybackClock(): void {
  globalClock?.resetForProject();
}

import type { PlaybackContext, PlaybackContextStateSnapshot, PlaybackContextListener } from "./PlaybackContext";
import type { PlaybackClock, PlaybackState } from "./PlaybackClock";
import type { PlaybackClockListener } from "./PlaybackClock";
import { dlog } from "@/lib/devLog";

/**
 * Program Playback Context - Wraps PlaybackClock for timeline (program) playback.
 *
 * Delegates all transport commands to the global PlaybackClock singleton.
 * This is the "program monitor" context in NLE terminology.
 */
export class ProgramPlaybackContext implements PlaybackContext {
  readonly type = "program" as const;
  private clock: PlaybackClock;
  private inPoint: number | null = null;
  private outPoint: number | null = null;
  private loopEnabled = false;
  private loopRafId: number | null = null;

  constructor(clock: PlaybackClock) {
    this.clock = clock;
  }

  play(): void {
    if (this.loopEnabled && this.isValidLoopRegion() && this.getTime() >= this.outPoint!) {
      dlog.info("preview", "replay.start", {
        reason: "wrap-on-play",
        inPoint: this.inPoint,
        outPoint: this.outPoint,
        actualTime: this.getTime(),
        playbackState: this.getState(),
      });
      this.clock.seek(this.inPoint!, { keepPlaying: true });
    }
    this.clock.play();
    this.startLoopGuard();
  }

  pause(): void {
    this.stopLoopGuard();
    this.clock.pause();
  }

  stop(): void {
    this.stopLoopGuard();
    this.clock.stop();
  }

  seek(time: number): void {
    this.clock.seek(time);
  }

  setSpeed(speed: number): void {
    this.clock.setSpeed(speed);
  }

  getTime(): number {
    return this.clock.time;
  }

  getDuration(): number {
    return this.clock.duration;
  }

  getState(): PlaybackState {
    return this.clock.state;
  }

  getSpeed(): number {
    return this.clock.speed;
  }

  getSnapshot(): PlaybackContextStateSnapshot {
    return this.clock.getState();
  }

  // ─── Program loop playback ───────────────────────────────────────────────

  setInPoint(time: number | null): void {
    this.inPoint = this.normalizeMark(time);
  }

  setOutPoint(time: number | null): void {
    this.outPoint = this.normalizeMark(time);
  }

  getInPoint(): number | null {
    return this.inPoint;
  }

  getOutPoint(): number | null {
    return this.outPoint;
  }

  clearMarks(): void {
    this.inPoint = null;
    this.outPoint = null;
    this.stopLoopGuard();
  }

  setLoopPlayback(enabled: boolean): void {
    this.loopEnabled = enabled;
    if (enabled) {
      this.startLoopGuard();
    } else {
      this.stopLoopGuard();
    }
  }

  isLoopPlaybackEnabled(): boolean {
    return this.loopEnabled;
  }

  playMarkedRegion(): void {
    if (!this.isValidLoopRegion()) return;
    this.loopEnabled = true;
    dlog.info("preview", "replay.start", {
      reason: "play-marked-region",
      inPoint: this.inPoint,
      outPoint: this.outPoint,
      actualTime: this.getTime(),
      playbackState: this.getState(),
    });
    this.clock.seek(this.inPoint!, { keepPlaying: true });
    this.clock.play();
    this.startLoopGuard();
  }

  subscribe(listener: PlaybackContextListener): () => void {
    const wrapped: PlaybackClockListener = (state) => {
      listener({
        time: state.time,
        state: state.state,
        duration: state.duration,
        speed: state.speed,
      });
    };
    return this.clock.subscribe(wrapped);
  }

  dispose(): void {
    this.stopLoopGuard();
    // Clock is a global singleton managed by ProjectSession - don't dispose here
  }

  private normalizeMark(time: number | null): number | null {
    if (time === null) return null;
    if (!Number.isFinite(time)) return null;
    return Math.max(0, Math.min(time, this.getDuration()));
  }

  private isValidLoopRegion(): boolean {
    return (
      this.inPoint !== null &&
      this.outPoint !== null &&
      this.outPoint > this.inPoint
    );
  }

  private startLoopGuard(): void {
    if (!this.loopEnabled || !this.isValidLoopRegion() || this.loopRafId !== null) {
      return;
    }

    const checkLoop = () => {
      this.loopRafId = null;
      if (!this.loopEnabled || !this.isValidLoopRegion()) return;
      if (this.getState() !== "playing") return;

      if (this.getTime() >= this.outPoint!) {
        // Keep the clock playing while seeking so the native/video pipeline can
        // prepare the loop start without introducing a second time source.
        dlog.info("preview", "replay.boundary", {
          inPoint: this.inPoint,
          outPoint: this.outPoint,
          actualTime: this.getTime(),
          playbackState: this.getState(),
        });
        this.clock.seek(this.inPoint!, { keepPlaying: true });
      }

      this.loopRafId = requestAnimationFrame(checkLoop);
    };

    this.loopRafId = requestAnimationFrame(checkLoop);
  }

  private stopLoopGuard(): void {
    if (this.loopRafId !== null) {
      cancelAnimationFrame(this.loopRafId);
      this.loopRafId = null;
    }
  }
}

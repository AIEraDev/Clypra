import { dlog } from "@/lib/devLog";

export type PreviewPresenterState =
  | "canvas-interactive"
  | "handing-off-to-native"
  | "native-playback"
  | "handing-off-to-canvas";

export interface PreviewPresenterSnapshot {
  state: PreviewPresenterState;
  epoch: number;
  nativeSurfaceShown: boolean;
  canvasHandoverPending: boolean;
  lastReason: string;
}

export interface PreviewPresenterAuthorityOptions {
  /** Called to schedule a safety timeout (defaults to `window.setTimeout`). */
  setTimeoutFn?: (fn: () => void, ms: number) => number;
  /** Called to cancel a safety timeout (defaults to `window.clearTimeout`). */
  clearTimeoutFn?: (id: number) => void;
  /** Emits structured logs (defaults to `dlog.info`). */
  logInfo?: (category: "preview", message: string, fields: Record<string, unknown>) => void;
}

/**
 * Single authoritative finite-state machine governing which presenter owns
 * the Program Preview viewport on screen:
 *
 * - `canvas-interactive`: WebView `<canvas>` owns presentation (paused, seek,
 *   scrub, transform drag, modal). Native child window must remain hidden.
 * - `handing-off-to-native`: Playback started; waiting for the first native
 *   GPU frame before declaring native surface visible.
 * - `native-playback`: Retained native GPU child window owns presentation.
 * - `handing-off-to-canvas`: Playback paused; native surface stays visible
 *   briefly until the first paused canvas readback paints (or safety timeout).
 */
export class PreviewPresenterAuthority {
  private _state: PreviewPresenterState = "canvas-interactive";
  private _epoch = 0;
  private _lastReason = "initial";
  private _handoverSafetyTimer: number | null = null;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => number;
  private readonly clearTimeoutFn: (id: number) => void;
  private readonly logInfo: (
    category: "preview",
    message: string,
    fields: Record<string, unknown>,
  ) => void;

  constructor(options: PreviewPresenterAuthorityOptions = {}) {
    this.setTimeoutFn =
      options.setTimeoutFn ?? ((fn, ms) => window.setTimeout(fn, ms));
    this.clearTimeoutFn =
      options.clearTimeoutFn ?? ((id) => window.clearTimeout(id));
    this.logInfo =
      options.logInfo ?? ((_cat, msg, fields) => dlog.info("preview", msg, fields));
  }

  get state(): PreviewPresenterState {
    return this._state;
  }

  get epoch(): number {
    return this._epoch;
  }

  /** True whenever the OS native child window is currently considered visible. */
  get isNativeSurfaceShown(): boolean {
    return (
      this._state === "native-playback" ||
      this._state === "handing-off-to-canvas"
    );
  }

  /** True while waiting for the first paused canvas readback before hiding native surface. */
  get isCanvasHandoverPending(): boolean {
    return this._state === "handing-off-to-canvas";
  }

  snapshot(): PreviewPresenterSnapshot {
    return {
      state: this._state,
      epoch: this._epoch,
      nativeSurfaceShown: this.isNativeSurfaceShown,
      canvasHandoverPending: this.isCanvasHandoverPending,
      lastReason: this._lastReason,
    };
  }

  /**
   * Transitions to `native-playback` when the native surface presents a frame.
   * Rejects late native notifications while paused on platforms that use the
   * WebView canvas for paused editing (`!allowPausedNativeSurface && !isPlaying`).
   */
  commitNativeSurfaceVisible(
    reason: string,
    options: {
      isPlaying: boolean;
      allowPausedNativeSurface: boolean;
      fields?: Record<string, unknown>;
    },
  ): boolean {
    if (!options.allowPausedNativeSurface && !options.isPlaying) {
      return false;
    }
    this.clearHandoverTimer();
    const wasShown = this.isNativeSurfaceShown;
    if (this._state === "native-playback") {
      return false;
    }
    const prevState = this._state;
    this._state = "native-playback";
    this._epoch += 1;
    this._lastReason = reason;
    this.emitTransition(prevState, "native-playback", reason, options.fields);
    if (!wasShown) {
      this.logInfo("preview", "preview.presenter_handoff", {
        from: "webview-canvas",
        to: "native-surface",
        reason,
        authorityEpoch: this._epoch,
        ...(options.fields ?? {}),
      });
    }
    return true;
  }

  /**
   * Begins a seamless Native → Canvas pause handover. Retains the native
   * surface until `commitCanvasInteractive()` is called or `timeoutMs` fires.
   */
  beginCanvasHandover(
    reason: string,
    timeoutMs: number,
    onSafetyTimeout: () => void,
    fields: Record<string, unknown> = {},
  ): boolean {
    if (this._state !== "native-playback") {
      return false;
    }
    this.clearHandoverTimer();
    const prevState = this._state;
    this._state = "handing-off-to-canvas";
    this._epoch += 1;
    this._lastReason = reason;
    const handoverEpoch = this._epoch;
    this.emitTransition(prevState, "handing-off-to-canvas", reason, fields);
    this._handoverSafetyTimer = this.setTimeoutFn(() => {
      this._handoverSafetyTimer = null;
      if (this._state !== "handing-off-to-canvas" || this._epoch !== handoverEpoch) {
        return;
      }
      onSafetyTimeout();
    }, timeoutMs);
    return true;
  }

  /**
   * Cancels an in-progress Native → Canvas handover (e.g. user pressed Play
   * again before the paused canvas readback finished) and stays on native.
   */
  cancelCanvasHandover(
    reason: string,
    fields: Record<string, unknown> = {},
  ): boolean {
    if (this._state !== "handing-off-to-canvas") {
      return false;
    }
    this.clearHandoverTimer();
    const prevState = this._state;
    this._state = "native-playback";
    this._epoch += 1;
    this._lastReason = reason;
    this.emitTransition(prevState, "native-playback", reason, fields);
    return true;
  }

  /**
   * Commits screen ownership back to the WebView `<canvas>` presenter and
   * cancels any pending handover safety timer.
   */
  commitCanvasInteractive(
    reason: string,
    fields: Record<string, unknown> = {},
  ): boolean {
    this.clearHandoverTimer();
    const wasShown = this.isNativeSurfaceShown;
    if (this._state === "canvas-interactive") {
      return false;
    }
    const prevState = this._state;
    this._state = "canvas-interactive";
    this._epoch += 1;
    this._lastReason = reason;
    this.emitTransition(prevState, "canvas-interactive", reason, fields);
    if (wasShown) {
      this.logInfo("preview", "preview.presenter_handoff", {
        from: "native-surface",
        to: "webview-canvas",
        reason,
        authorityEpoch: this._epoch,
        ...fields,
      });
    }
    return true;
  }

  /** Clears any pending timers and returns to `canvas-interactive`. */
  dispose(reason = "preview-disposed", fields: Record<string, unknown> = {}): void {
    this.commitCanvasInteractive(reason, fields);
  }

  private clearHandoverTimer(): void {
    if (this._handoverSafetyTimer !== null) {
      this.clearTimeoutFn(this._handoverSafetyTimer);
      this._handoverSafetyTimer = null;
    }
  }

  private emitTransition(
    from: PreviewPresenterState,
    to: PreviewPresenterState,
    reason: string,
    fields: Record<string, unknown> = {},
  ): void {
    this.logInfo("preview", "preview.presenter.transition", {
      from,
      to,
      reason,
      epoch: this._epoch,
      ...fields,
    });
  }
}

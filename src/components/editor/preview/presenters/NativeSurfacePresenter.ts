import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import {
  configureNativePlaybackRender,
  emitNativeDiagnostic,
  updateNativePlaybackRender,
} from "@/lib/platform/tauri";
import { buildNativePlaybackRenderGraphKey } from "@/core/playback/nativePlaybackSnapshot";

export interface NativeSurfacePresenterOptions {
  buildGraphKeyFn?: (request: NativeFrameRequest) => string;
  configureRenderFn?: (request: NativeFrameRequest) => Promise<void>;
  updateRenderFn?: (request: NativeFrameRequest) => Promise<void>;
  emitDiagnosticFn?: (payload: Record<string, unknown>) => Promise<void> | void;
  nowFn?: () => number;
}

export interface EnsureRenderGraphHooks {
  isActive: () => boolean;
  onSettled: () => void;
}

export interface DirectNativeSurfacePresentationInput {
  nativeSurfaceUsable: boolean;
  qualificationForcesWebView: boolean;
  renderGraphConfiguring: boolean;
}

/**
 * Identifies one native presentation attempt without conflating a newer
 * cancellation generation with the same visual frame. Native frame request
 * keys intentionally omit generation for cache reuse, but stale presentation
 * suppression must include it so a later seek can retry the same frame.
 */
export function getNativePresentationRequestToken(
  requestKey: string,
  generation: number,
): string {
  return `${generation}:${requestKey}`;
}

export function shouldSkipStaleNativePresentationRequest(
  requestKey: string,
  generation: number,
  staleRequestToken: string,
): boolean {
  return (
    staleRequestToken !== "" &&
    staleRequestToken === getNativePresentationRequestToken(requestKey, generation)
  );
}

/**
 * Direct surface presentation is the fallback for a settled native graph. A
 * request must not enter it while the persistent graph is warming: the two
 * paths share decoder/compositor resources and can otherwise race for visible
 * ownership. The retained frame remains visible until the graph settles.
 */
export function canSubmitDirectNativeSurfacePresentation(
  input: DirectNativeSurfacePresentationInput,
): boolean {
  return (
    input.nativeSurfaceUsable &&
    !input.qualificationForcesWebView &&
    !input.renderGraphConfiguring
  );
}

/**
 * Imperative presenter owning the persistent native GPU playback render graph
 * (`configure_native_playback_render` / `update_native_playback_render`),
 * latest-only configuration coalescing, and failure retry backoff.
 *
 * Works alongside `PreviewPresenterAuthority` (which governs OS child window
 * visibility) and `CanvasPresenter` (which owns paused/seek/scrub blits).
 */
export class NativeSurfacePresenter {
  private _snapshotKey = "";
  private _inFlight: Promise<void> | null = null;
  private _inFlightKey = "";
  private _pending: { key: string; request: NativeFrameRequest } | null = null;
  private _failed = false;
  private _retryAt = 0;

  private readonly buildGraphKeyFn: (request: NativeFrameRequest) => string;
  private readonly configureRenderFn: (request: NativeFrameRequest) => Promise<void>;
  private readonly updateRenderFn: (request: NativeFrameRequest) => Promise<void>;
  private readonly emitDiagnosticFn: (
    payload: Record<string, unknown>,
  ) => Promise<void> | void;
  private readonly nowFn: () => number;

  constructor(options: NativeSurfacePresenterOptions = {}) {
    this.buildGraphKeyFn =
      options.buildGraphKeyFn ?? buildNativePlaybackRenderGraphKey;
    this.configureRenderFn =
      options.configureRenderFn ?? configureNativePlaybackRender;
    this.updateRenderFn = options.updateRenderFn ?? updateNativePlaybackRender;
    this.emitDiagnosticFn = options.emitDiagnosticFn ?? emitNativeDiagnostic;
    this.nowFn = options.nowFn ?? (() => performance.now());
  }

  get snapshotKey(): string {
    return this._snapshotKey;
  }

  get isConfigured(): boolean {
    return this._snapshotKey !== "";
  }

  get isConfiguring(): boolean {
    return this._inFlight !== null;
  }

  get hasFailed(): boolean {
    return this._failed;
  }

  get retryAt(): number {
    return this._retryAt;
  }

  /** True when the persistent graph matches `key` with no configure in flight. */
  isReadyForKey(key: string): boolean {
    return !this._failed && this._snapshotKey === key && this._inFlight === null;
  }

  /** True when playback can drive the persistent session for `key`. */
  isReadyForPlayback(key: string, isPlaying: boolean): boolean {
    return (
      (this._snapshotKey === key && this._inFlight === null) ||
      (this._snapshotKey !== "" && isPlaying)
    );
  }

  /** True when compact compositor transform-drag demands can be dispatched. */
  canAcceptDragDemand(): boolean {
    return this._snapshotKey !== "" && this._inFlight === null && !this._failed;
  }

  /** Clears failure state if the retry cooldown has elapsed. */
  clearFailureIfCooldownElapsed(): boolean {
    if (this._failed && this.nowFn() >= this._retryAt) {
      this._failed = false;
      return true;
    }
    return false;
  }

  clearFailure(): void {
    this._failed = false;
  }

  markFailed(cooldownMs: number, clearSnapshotKey = false): void {
    this._failed = true;
    this._retryAt = this.nowFn() + cooldownMs;
    if (clearSnapshotKey) {
      this._snapshotKey = "";
    }
  }

  /**
   * Ensures the persistent Rust playback render graph matches `request`.
   * Coalesces overlapping updates to the latest snapshot and falls back from
   * dynamic `update` to full `configure` on structural mismatch.
   */
  ensureRenderGraph(
    request: NativeFrameRequest,
    hooks: EnsureRenderGraphHooks,
  ): void {
    const key = this.buildGraphKeyFn(request);
    if (this._snapshotKey === key || this._inFlightKey === key) {
      return;
    }
    if (this._inFlight !== null) {
      this._pending = { key, request };
      return;
    }
    this._inFlightKey = key;
    this._failed = false;

    const isLiveUpdate = this._snapshotKey !== "";
    const updatePromise = isLiveUpdate
      ? this.updateRenderFn(request)
      : this.configureRenderFn(request);

    this._inFlight = updatePromise
      .then(() => {
        this._snapshotKey = key;
        this._failed = false;
        void this.emitDiagnosticFn({
          marker: "persistent-render-session-succeeded",
          key,
        });
      })
      .catch((error) => {
        if (isLiveUpdate) {
          return this.configureRenderFn(request).then(() => {
            this._snapshotKey = key;
            this._failed = false;
            void this.emitDiagnosticFn({
              marker: "persistent-render-session-succeeded-fallback",
              key,
            });
          });
        }
        this._failed = true;
        void this.emitDiagnosticFn({
          marker: "persistent-render-session-failed",
          key,
          error: error instanceof Error ? error.message : String(error),
        });
        console.warn("[native-preview] persistent-render-session-failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        this._inFlight = null;
        this._inFlightKey = "";
        const pending = this._pending;
        this._pending = null;
        if (pending && hooks.isActive()) {
          this.ensureRenderGraph(pending.request, hooks);
        }
        hooks.onSettled();
      });
  }

  reset(): void {
    this._snapshotKey = "";
    this._inFlight = null;
    this._inFlightKey = "";
    this._pending = null;
    this._failed = false;
    this._retryAt = 0;
  }
}

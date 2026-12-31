import { useState, useEffect, useCallback, useRef } from "react";
import { LaunchScreen } from "@/components/screens/LaunchScreen";
import { EditorScreen } from "@/components/screens/EditorScreen";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { useProjectStore } from "@/store/projectStore";
import { useUIStore } from "@/store/uiStore";
import { CommandPaletteModal } from "@/components/ui/modals/CommandPaletteModal";
import type { IncomingTransferConsentRequest } from "@/components/ui/TransferPanel";
import type { Project, AspectRatio } from "@/types";
import type { FrameRate } from "@/store/settingsTypes";
import { validateAndMigrateProjectPayload } from "@/types/serialization";
import type { RecentProjectEntry } from "@/core/platform/platform";
import { generateId } from "@/lib/utils/id";
import { useHistoryStore } from "@/store/historyStore";
import { AddClipCommand } from "@/core/history/commands";
import { platform } from "@/core/platform";
import { installProductionEventSuppressors } from "@/lib/productionEventSuppressor";
import { SettingsModal } from "./components/ui/SettingsModal";
import { AccountModal } from "./components/ui/modals/AccountModal";
import { useAccountStore } from "./store/accountStore";
import { usePrivateLibraryStore } from "./store/privateLibraryStore";
import { ClosingProjectModal } from "./components/ui/ClosingProjectModal";
import { CrashRecoveryDialog } from "./components/ui/CrashRecoveryDialog";
import {
  UnsavedChangesDialog,
  KeyboardShortcutsModal,
} from "@/components/ui/modals";
import { ErrorBoundary } from "@/components/ErrorBoundary"; // Add root error boundary
import {
  hasSnapshot,
  getSnapshot,
  clearSnapshot,
  type RecoverySnapshot,
} from "@/core/runtime/CrashRecoveryService";
import { resolvePrimaryVideoTrackId } from "@/lib/timeline/trackTypeConfig";
import { lifecycleMonitor } from "@/core/monitoring/LifecycleMonitor";
import { useRecordingStore } from "@/store/recordingStore";
import { FloatingWidget } from "@/components/ui/FloatingWidget";
import { ScreenRecordingPreviewModal } from "@/components/ui/ScreenRecordingPreviewModal";
import { useAutoUpdater } from "@/hooks/useAutoUpdater";
import { Toaster } from "sonner";
import { dlog } from "@/lib/devLog";
import { isKineticV1DevEnabled } from "@/features/text-templates/kineticV1DevFlag";
import { ProjectLoadingModal } from "./components/ui/modals/ProjectLoadingModal";
import { TransferPanel } from "./components/ui/TransferPanel";
import { useSettingsStore } from "@/store/settingsStore";
import { importMediaPaths, getMediaType } from "@/hooks/useMediaImport";
import { installNativeDiagnostics } from "@/core/runtime/nativeDiagnostics";
import { getPreviewInteractionCoordinator } from "@/core/interactions";
import { warmBackgroundWorkersAndCachesAtIdle } from "@/services/idleWarmup";
import {
  getColdStartReport,
  recordFrontendLaunchMilestones,
  recordColdStartSpan,
  getBenchRunConfig,
  writeBenchReport,
  markInteractive,
  markProjectOpenRequested,
  prepareNativeShutdown,
  type BenchRunConfig,
} from "@/lib/platform/tauri";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "@/i18n";

declare const __CLYPRA_BUILD_GIT_SHA__: string;
declare const __CLYPRA_BUILD_DIRTY__: boolean;

// const isExternalOrDataUrl = (value: string) => value.startsWith("data:") || value.startsWith("http") || value.startsWith("asset://");

const App = () => {
  useEffect(() => {
    if (typeof __DEVLOG__ === "undefined" || !__DEVLOG__) return;
    dlog.info("general", "build.identity", {
      gitSha: __CLYPRA_BUILD_GIT_SHA__,
      dirty: __CLYPRA_BUILD_DIRTY__,
      kineticFlag: isKineticV1DevEnabled(),
      frontendOrigin: window.location.origin,
    });
  }, []);

  const { project, createProject, loadProject, setRecentProjects } =
    useProjectStore();
  const [isLoading, setIsLoading] = useState(true);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [pendingTransferConsent, setPendingTransferConsent] =
    useState<IncomingTransferConsentRequest | null>(null);
  const {
    showSettingsModal,
    toggleSettingsModal,
    showTransferModal,
    setTransferModal,
    showAccountModal,
    toggleAccountModal,
    showShortcutsModal,
    toggleShortcutsModal,
    setShortcutsModal,
    openSettingsModal,
  } = useUIStore();
  const uiTheme = useSettingsStore((state) => state.uiTheme);
  const settingsWasOpenRef = useRef(showSettingsModal);
  const [pendingRecovery, setPendingRecovery] =
    useState<RecoverySnapshot | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isClosingProject, setIsClosingProject] = useState(false);
  const [pendingBenchConfig, setPendingBenchConfig] =
    useState<BenchRunConfig | null>(null);
  const runAutomatedBenchRef = useRef<
    ((config: BenchRunConfig) => Promise<void>) | null
  >(null);
  // Always listen for incoming LocalSend v2 mobile transfers so Desktop pops
  // the Accept/Decline sheet even when TransferPanel is currently closed.
  useEffect(() => {
    if (!platform.isTauri()) return;
    let active = true;
    let unlistenFn: (() => void) | null = null;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<IncomingTransferConsentRequest>(
          "clypra://transfer-incoming",
          (e) => {
            if (!active || !e.payload?.sessionId) return;
            setPendingTransferConsent({
              sessionId: e.payload.sessionId,
              senderAlias: e.payload.senderAlias,
              files: e.payload.files || [],
            });
            setTransferModal(true);
          },
        ),
      )
      .then((unsub) => {
        if (!active) unsub();
        else unlistenFn = unsub;
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlistenFn?.();
    };
  }, [setTransferModal]);

  const hasRunAutomatedBenchRef = useRef(false);

  useEffect(() => {
    const handleGlobalShortcutsOverlay = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isTyping) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        toggleShortcutsModal();
      } else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleShortcutsModal();
      }
    };
    window.addEventListener("keydown", handleGlobalShortcutsOverlay);
    return () =>
      window.removeEventListener("keydown", handleGlobalShortcutsOverlay);
  }, [toggleShortcutsModal]);

  useEffect(() => {
    if (!platform.isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void installNativeDiagnostics()
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch(() => {
        // Diagnostics must never affect application startup.
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  const [projectNameBeforeClose, setProjectNameBeforeClose] =
    useState<string>("");
  const [showUnsavedDialog, setShowUnsavedDialog] = useState(false);
  const [isSavingBeforeClose, setIsSavingBeforeClose] = useState(false);
  const closingWindowRef = useRef(false);
  const closingProjectRef = useRef(false);

  const { t } = useI18n();

  const { isRecording, previewRecording, setPreviewRecording } =
    useRecordingStore();
  useAutoUpdater();

  useEffect(() => {
    const handleGlobalShortcutsOverlay = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isTyping) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        toggleShortcutsModal();
      } else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleShortcutsModal();
      }
    };
    window.addEventListener("keydown", handleGlobalShortcutsOverlay);
    return () =>
      window.removeEventListener("keydown", handleGlobalShortcutsOverlay);
  }, [toggleShortcutsModal]);

  useEffect(() => {
    const opened = showSettingsModal && !settingsWasOpenRef.current;
    settingsWasOpenRef.current = showSettingsModal;

    // Settings is also available from the launch screen. Only an editor
    // session owns playback, so opening Settings there must be a no-op.
    if (opened && project) {
      getPreviewInteractionCoordinator().requestPause();
    }
  }, [project, showSettingsModal]);

  // Flush offline-queued private library creations whenever the app comes online while signed in
  useEffect(() => {
    const handleGlobalShortcutsOverlay = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isTyping) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        toggleShortcutsModal();
      } else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleShortcutsModal();
      }
    };
    window.addEventListener("keydown", handleGlobalShortcutsOverlay);
    return () =>
      window.removeEventListener("keydown", handleGlobalShortcutsOverlay);
  }, [toggleShortcutsModal]);

  useEffect(() => {
    const triggerSync = () => {
      if (useAccountStore.getState().token) {
        void usePrivateLibraryStore.getState().syncNow();
      }
    };
    triggerSync();
    window.addEventListener("online", triggerSync);
    return () => window.removeEventListener("online", triggerSync);
  }, []);

  useEffect(() => {
    const handleGlobalShortcutsOverlay = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isTyping) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        toggleShortcutsModal();
      } else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleShortcutsModal();
      }
    };
    window.addEventListener("keydown", handleGlobalShortcutsOverlay);
    return () =>
      window.removeEventListener("keydown", handleGlobalShortcutsOverlay);
  }, [toggleShortcutsModal]);

  useEffect(() => {
    const initializeApp = async () => {
      try {
        const projects = await platform.getRecentProjects().catch((err) => {
          console.warn("[App] Failed to get recent projects:", err);
          return [];
        });
        setRecentProjects(projects);

        // ── Crash recovery check ─────────────────────────────────────────
        // If the previous session was not closed cleanly (crash / browser refresh),
        // an IndexedDB snapshot will exist. Prompt the user to restore it.
        const recovered = await hasSnapshot().catch(() => false);
        if (recovered) {
          const snapshot = await getSnapshot().catch(() => null);
          if (snapshot) {
            lifecycleMonitor.record("CRASH_RECOVERY_FOUND", {
              projectId: snapshot.project.id,
              detail: { savedAt: snapshot.savedAt },
            });
            setPendingRecovery(snapshot);
          }
        }

        // Measure and record frontend launch milestones (shell painted via double rAF)
        const navEntry = performance.getEntriesByType("navigation")[0] as
          | PerformanceNavigationTiming
          | undefined;
        const domContentLoadedMs = navEntry
          ? Math.round(
              performance.timeOrigin + navEntry.domContentLoadedEventEnd,
            )
          : undefined;
        const appMountedMs = Math.round(
          performance.timeOrigin + performance.now(),
        );
        const navigationStartMs = Math.round(performance.timeOrigin);

        // Robust shell-painted milestone with fallback for background/headless invocations
        const scheduleShellPainted = (cb: () => void) => {
          let executed = false;
          const finish = () => {
            if (!executed) {
              executed = true;
              cb();
            }
          };
          const fallbackTimer = setTimeout(finish, 150);
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              clearTimeout(fallbackTimer);
              finish();
            });
          });
        };

        scheduleShellPainted(() => {
          const shellPaintedMs = Math.round(
            performance.timeOrigin + performance.now(),
          );

          // Disentangle interactive from shellPainted via real main-thread event-loop pings:
          // Require 3 consecutive low-latency MessageChannel round-trips (< 5ms dispatch latency)
          const measureResponsiveness = (
            onResponsive: (
              interactiveMs: number,
              responsivenessWaitMs: number,
            ) => void,
          ) => {
            const start = performance.now();
            const maxWaitMs = 1500;
            const targetConsecutive = 3;
            const maxPingLatencyMs = 5;
            let consecutive = 0;

            const channel = new MessageChannel();
            let timer: ReturnType<typeof setTimeout> | null = null;

            const cleanup = () => {
              if (timer) clearTimeout(timer);
              try {
                channel.port1.close();
                channel.port2.close();
              } catch {}
            };

            timer = setTimeout(() => {
              cleanup();
              const now = performance.now();
              onResponsive(
                Math.round(performance.timeOrigin + now),
                Math.round(now - start),
              );
            }, maxWaitMs);

            channel.port1.onmessage = (event: MessageEvent<number>) => {
              const pingStart = event.data;
              const latency = performance.now() - pingStart;
              const now = performance.now();

              if (latency < maxPingLatencyMs) {
                consecutive++;
                if (consecutive >= targetConsecutive) {
                  cleanup();
                  onResponsive(
                    Math.round(performance.timeOrigin + now),
                    Math.round(now - start),
                  );
                  return;
                }
              } else {
                consecutive = 0;
              }

              channel.port2.postMessage(performance.now());
            };

            channel.port2.postMessage(performance.now());
          };

          measureResponsiveness(async (interactiveMs, quiescenceWaitMs) => {
            void markInteractive();
            try {
              window.focus();
            } catch {}

            const documentVisibilityState = document.visibilityState;
            const documentHasFocus = document.hasFocus();

            // Real interactive milestone measured via MessageChannel responsiveness
            const interactiveUs = interactiveMs;

            // Schedule idle warming of lazy workers and filter cache after reaching interactive
            warmBackgroundWorkersAndCachesAtIdle();

            void recordFrontendLaunchMilestones({
              navigationStartMs,
              domContentLoadedMs,
              appMountedMs,
              shellPaintedMs,
              interactiveUs,
              quiescenceWaitMs,
              documentVisibilityState,
              documentHasFocus,
              appNapDisabled: true,
            })
              .then(() => getColdStartReport())
              .then((report) => {
                const totalSpans = report.spans.length;
                const waitedMs = report.spans.reduce(
                  (sum, s) => sum + s.waitedByInteractiveUs / 1000,
                  0,
                );
                console.info(
                  `[ColdStart] ${totalSpans} spans, ${waitedMs.toFixed(1)} ms interactive wait total`,
                  report,
                );
              })
              .catch((err) => {
                console.warn(
                  "[ColdStart] Failed to record milestones / retrieve report:",
                  err,
                );
              });

            // Check if benchmark mode was requested
            try {
              const benchConfig = await getBenchRunConfig();
              if (benchConfig.enabled) {
                if (runAutomatedBenchRef.current) {
                  void runAutomatedBenchRef.current(benchConfig);
                } else {
                  setPendingBenchConfig(benchConfig);
                }
              }
            } catch (benchErr) {
              console.warn(
                "[BenchRunner] Error reading benchmark config:",
                benchErr,
              );
            }
          });
        });
      } catch (error) {
        console.error("Failed to initialize app:", error);
      } finally {
        setIsLoading(false);
      }
    };

    initializeApp();

    // Cleanup on unmount
    return () => {};
  }, [setRecentProjects]);

  // ─── DEV MODE: Automated Resource Leak Detection ───────────────────────────
  useEffect(() => {
    const handleGlobalShortcutsOverlay = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isTyping) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        toggleShortcutsModal();
      } else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleShortcutsModal();
      }
    };
    window.addEventListener("keydown", handleGlobalShortcutsOverlay);
    return () =>
      window.removeEventListener("keydown", handleGlobalShortcutsOverlay);
  }, [toggleShortcutsModal]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;

    // Periodic leak check every 30 seconds in dev mode
    const leakCheckInterval = setInterval(() => {
      // Dynamically import to avoid bundling in production
      import("@/core/monitoring/ResourceTracker")
        .then(({ resourceTracker }) => {
          const report = resourceTracker.findLeaks();

          if (report.totalLeaked > 0) {
            console.warn(
              `⚠️ [DEV] RESOURCE LEAKS DETECTED: ${report.totalLeaked} resource(s) from old project still alive`,
              {
                activeProject: report.activeProjectId,
                leaks: report.leaks.map((r) => ({
                  id: r.id,
                  kind: r.kind,
                  projectId: r.projectId,
                  aliveForMs: Date.now() - r.createdAt,
                })),
              },
            );

            // Also log individual leaks for easier debugging
            report.leaks.forEach((leak) => {
              console.warn(
                `  🔴 Leaked ${leak.kind}: ${leak.id} (project: ${leak.projectId}, alive: ${Math.round((Date.now() - leak.createdAt) / 1000)}s)`,
                leak.stack ? `\n${leak.stack}` : "",
              );
            });
          }
        })
        .catch((err) => {
          console.error("[DEV] Leak detection error:", err);
        });
    }, 30000); // Check every 30 seconds

    return () => clearInterval(leakCheckInterval);
  }, []);
  // ───────────────────────────────────────────────────────────────────────────

  useEffect(() => installProductionEventSuppressors(), []);

  const handleCreateProject = (
    name: string,
    aspectRatio: AspectRatio,
    frameRate: FrameRate,
    initialClipPaths?: string[],
    recordingMetadata?: { cameraOffsetSeconds?: number },
  ) => {
    // Reset UI state from any previous session
    useUIStore.getState().exitSourceMode();
    createProject(name, aspectRatio, frameRate);

    if (initialClipPaths && initialClipPaths.length > 0) {
      setTimeout(async () => {
        try {
          const { generateId } = await import("@/lib/utils/id");
          const { useTimelineStore } = await import("@/store/timelineStore");

          const loadedAssets: any[] = [];

          for (const path of initialClipPaths) {
            try {
              const filename = path.split(/[/\\]/).pop() || "recording.webm";
              const mediaType = getMediaType(filename);

              // Convert native FS path to a webview-renderable asset:// URL so the
              // video element can actually load the file in the Tauri WKWebView sandbox.
              let displayPath = path;
              try {
                displayPath = platform.convertFileSrc(path);
              } catch {
                // Not running inside Tauri — keep the raw path (dev/web fallback)
              }

              const metadata = await platform.getMediaMetadata(path);
              let validDuration = metadata?.duration;
              let posterFrame: string | undefined;

              if (mediaType === "image") {
                validDuration = 5.0;
                try {
                  posterFrame = platform.convertFileSrc(path);
                } catch {
                  posterFrame = undefined;
                }
              } else if (mediaType === "audio") {
                validDuration =
                  Number.isFinite(validDuration) && (validDuration ?? 0) > 0
                    ? validDuration
                    : 5.0;
              } else {
                // Video duration probe
                if (
                  !Number.isFinite(validDuration) ||
                  (validDuration ?? 0) <= 0
                ) {
                  try {
                    validDuration = await new Promise<number>((resolve) => {
                      const vid = document.createElement("video");
                      vid.preload = "metadata";
                      let resolved = false;
                      const finish = (d: number) => {
                        if (!resolved) {
                          resolved = true;
                          vid.removeAttribute("src");
                          vid.load();
                          resolve(Number.isFinite(d) && d > 0 ? d : 5.0);
                        }
                      };
                      const timeout = setTimeout(() => finish(5.0), 1000);
                      vid.onloadedmetadata = () => {
                        if (
                          vid.duration &&
                          vid.duration !== Infinity &&
                          !isNaN(vid.duration) &&
                          vid.duration > 0
                        ) {
                          clearTimeout(timeout);
                          finish(vid.duration);
                        } else {
                          vid.currentTime = 1e101;
                          vid.ontimeupdate = () => {
                            clearTimeout(timeout);
                            finish(vid.duration);
                          };
                        }
                      };
                      vid.onerror = () => {
                        clearTimeout(timeout);
                        finish(5.0);
                      };
                      vid.src = displayPath;
                    });
                  } catch {
                    validDuration = 5.0;
                  }
                }
                const safeDur = Math.max(0.5, validDuration || 5.0);
                posterFrame = await platform
                  .extractPosterFrame(
                    path,
                    safeDur,
                    window.devicePixelRatio || 1.0,
                  )
                  .catch(() => undefined);
              }

              const safeDuration = Math.max(0.5, validDuration || 5.0);

              const asset = {
                id: generateId("asset"),
                name: filename,
                path: path,
                type: mediaType,
                duration: safeDuration,
                width: mediaType === "audio" ? 0 : metadata?.width || 1920,
                height: mediaType === "audio" ? 0 : metadata?.height || 1080,
                posterFrame,
                size: 0,
              };

              useProjectStore.getState().addMediaAsset(asset);
              loadedAssets.push(asset);
            } catch (innerErr) {
              console.error("[App] Failed to import path:", path, innerErr);
            }
          }

          // Auto-insert recordings onto timeline tracks with Picture-in-Picture placement
          if (loadedAssets.length > 0) {
            const currentProject = useProjectStore.getState().project;
            const canvasW = currentProject?.canvasWidth || 1920;
            const canvasH = currentProject?.canvasHeight || 1080;

            const screenAsset =
              loadedAssets.find((a) =>
                a.name.toLowerCase().includes("screen"),
              ) || loadedAssets[0];
            const cameraAsset = loadedAssets.find(
              (a) =>
                a.name.toLowerCase().includes("camera") &&
                a.id !== screenAsset.id,
            );

            const timelineStore = useTimelineStore.getState();

            timelineStore.withBatch(() => {
              // Ensure main video track exists
              let tracks = useTimelineStore.getState().tracks;
              const mainVideoTrackId =
                useTimelineStore.getState().mainVideoTrackId;
              let mainVideoTrack = tracks.find(
                (t) =>
                  t.id === resolvePrimaryVideoTrackId(tracks, mainVideoTrackId),
              );

              if (!mainVideoTrack) {
                useTimelineStore.getState().addTrack("video");
                tracks = useTimelineStore.getState().tracks;
                const nextMainId = useTimelineStore.getState().mainVideoTrackId;
                mainVideoTrack = tracks.find(
                  (t) =>
                    t.id === resolvePrimaryVideoTrackId(tracks, nextMainId),
                );
              }

              const mainTrackId = mainVideoTrack!.id;

              // 1. Add Main Screen Clip on Track 1 (Bottom/Main Track)
              const screenClip = {
                id: generateId("clip"),
                name: screenAsset.name,
                trackId: mainTrackId,
                mediaId: screenAsset.id,
                startTime: 0,
                duration: screenAsset.duration,
                trimIn: 0,
                trimOut: screenAsset.duration,
                x: 0,
                y: 0,
                width: canvasW,
                height: canvasH,
                opacity: 1,
                rotation: 0,
                fitMode: "contain" as const,
                aspectRatioLocked: true,
                kind: "video" as const,
              };
              useHistoryStore
                .getState()
                .execute(new AddClipCommand(screenClip));

              // 2. Add Camera Overlay Clip on Top Track (Track 0 / PiP Placement) if dual recording
              if (cameraAsset) {
                // Insert top track above main track so camera renders on top (lower trackIndex = top z-index)
                const overlayTrackId = useTimelineStore
                  .getState()
                  .insertTrackAt("video", 0);

                const pipW = Math.round(canvasW * 0.28);
                const pipH = Math.round(canvasH * 0.28);
                const margin = 40;
                const pipX = canvasW - pipW - margin;
                const pipY = canvasH - pipH - margin;

                const cameraStartTime =
                  recordingMetadata?.cameraOffsetSeconds || 0;

                const cameraClip = {
                  id: generateId("clip"),
                  name: cameraAsset.name,
                  trackId: overlayTrackId,
                  mediaId: cameraAsset.id,
                  startTime: cameraStartTime,
                  duration: cameraAsset.duration,
                  trimIn: 0,
                  trimOut: cameraAsset.duration,
                  x: pipX,
                  y: pipY,
                  width: pipW,
                  height: pipH,
                  opacity: 1,
                  rotation: 0,
                  fitMode: "cover" as const,
                  aspectRatioLocked: true,
                  kind: "video" as const,
                };
                useHistoryStore
                  .getState()
                  .execute(new AddClipCommand(cameraClip));
              }
            });
          }
        } catch (err) {
          console.error("[App] Failed to auto-import initial recordings:", err);
        }
      }, 500);
    }
  };

  const handleOpenProject = async (entry: RecentProjectEntry) => {
    try {
      const openRequestedWallMs = Math.round(
        performance.timeOrigin + performance.now(),
      );
      (window as any).__clypraProjectOpenRequestedWallMs = openRequestedWallMs;
      (window as any).__clypraFirstFramePainted = false;
      void markProjectOpenRequested();
      void recordFrontendLaunchMilestones({
        projectOpenRequestedWallMs: openRequestedWallMs,
      });
      performance.mark("clypra:open_requested");
      void recordColdStartSpan(
        "s2_open_requested",
        Math.round(performance.now() * 1000),
        0,
        0,
        false,
        true,
        "open",
      );

      useUIStore.getState().exitSourceMode();

      const t0File = performance.now();
      const projectJson = await platform.loadProject(
        entry.kind === "unreadable" ? entry.backupPath : entry.path,
      );
      const t1File = performance.now();
      void recordColdStartSpan(
        "s2_project_file_read",
        Math.round(t0File * 1000),
        Math.round((t1File - t0File) * 1000),
        Math.round((t1File - t0File) * 1000),
        false,
        true,
        "open",
      );

      const t0Parse = performance.now();
      const normalized = validateAndMigrateProjectPayload(projectJson);
      const t1Parse = performance.now();
      void recordColdStartSpan(
        "s2_project_parse",
        Math.round(t0Parse * 1000),
        Math.round((t1Parse - t0Parse) * 1000),
        Math.round((t1Parse - t0Parse) * 1000),
        false,
        true,
        "open",
      );

      const isRecoveryCopy = entry.kind === "unreadable";
      const project = isRecoveryCopy
        ? {
            ...normalized.project,
            id: generateId("project"),
            name: `${entry.name || normalized.project.name} (Recovered)`,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }
        : normalized.project;

      const t0Media = performance.now();
      performance.mark("clypra:media_register");
      const t1Media = performance.now();
      void recordColdStartSpan(
        "s2_media_register",
        Math.round(t0Media * 1000),
        Math.round((t1Media - t0Media) * 1000),
        0,
        false,
        true,
        "media",
      );

      const t0Hydrate = performance.now();
      await loadProject(project, {
        mediaAssets: normalized.mediaAssets,
        tracks: normalized.tracks,
        clips: normalized.clips,
        transitions: normalized.transitions,
        gaps: normalized.gaps,
        markers: normalized.markers,
        mainVideoTrackId: normalized.mainVideoTrackId,
      });
      const t1Hydrate = performance.now();
      void recordColdStartSpan(
        "s2_store_hydrate",
        Math.round(t0Hydrate * 1000),
        Math.round((t1Hydrate - t0Hydrate) * 1000),
        Math.round((t1Hydrate - t0Hydrate) * 1000),
        false,
        true,
        "open",
      );

      if (isRecoveryCopy) {
        const receipt = await useProjectStore.getState().saveCurrentProject();
        if (!receipt?.verified)
          throw new Error(
            "Recovered project could not be verified after saving",
          );
        useProjectStore
          .getState()
          .showToast("Recovered copy opened and saved safely", "success");
      } else if (normalized.migrated) {
        try {
          const receipt = await useProjectStore.getState().saveCurrentProject();
          if (!receipt?.verified)
            throw new Error("Migration save was not verified");
        } catch (migrationError) {
          useProjectStore
            .getState()
            .showToast(
              `Project opened, but migration could not be saved: ${migrationError instanceof Error ? migrationError.message : String(migrationError)}`,
              "warning",
              7000,
            );
        }
      }

      setTimeout(async () => {
        const { useTimelineStore } = await import("./store/timelineStore");
        const timelineState = useTimelineStore.getState();

        // swatch property has been removed from Clip type
        // Heal any legacy/bugged filter clips on the timeline that are missing their swatch
        /*
        const filterClips = timelineState.clips.filter((c) => c.kind === "filter");
        if (filterClips.length > 0) {
          try {
            const { filterCacheManager } = await import("./features/filters/cache/filterCache");
            await filterCacheManager.initialize();

            for (const clip of filterClips) {
              if (!clip.swatch) {
                const cached = filterCacheManager.getCached(clip.mediaId);
                if (cached?.filter?.swatch) {
                  console.log(`[App] Healing empty swatch for filter clip: ${clip.id}`);
                  timelineState.updateClip(clip.id, { swatch: cached.filter.swatch });
                } else {
                  // Fallback: try loading or downloading the filter from disk/API
                  const details = await filterCacheManager.loadCachedFilter(clip.mediaId);
                  if (details?.swatch) {
                    console.log(`[App] Healed swatch for filter clip from cache file: ${clip.id}`);
                    timelineState.updateClip(clip.id, { swatch: details.swatch });
                  }
                }
              }
            }
          } catch (err) {
            console.warn("[App] Failed to heal timeline filters on project load:", err);
          }
        }
        */
      }, 200);
    } catch (error) {
      console.error("[OpenProject] Failed to open project:", error);
      useProjectStore
        .getState()
        .showToast(
          error instanceof Error ? error.message : "Failed to open project",
          "error",
          7000,
        );
    }
  };

  const runAutomatedBench = async (benchConfig: BenchRunConfig) => {
    if (hasRunAutomatedBenchRef.current) {
      console.warn(
        "[BenchRunner] Benchmark already initiated or executed; skipping duplicate trigger",
      );
      return;
    }
    hasRunAutomatedBenchRef.current = true;
    console.info("[BenchRunner] Starting automated benchmark:", benchConfig);
    try {
      const targetPath = benchConfig.projectPath;
      if (targetPath) {
        // Fixed delay after interactive before opening: exactly 200 ms in every run
        await new Promise((r) => setTimeout(r, 200));
        console.info(`[BenchRunner] Auto-opening project: ${targetPath}`);
        await handleOpenProject({
          id: "bench-target",
          name: "Benchmark Project",
          path: targetPath,
          backupPath: targetPath,
          backupAvailable: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          fps: 30,
          width: 1920,
          height: 1080,
          canvasWidth: 1920,
          canvasHeight: 1080,
          aspectRatio: "16:9",
          frameRate: 30,
          duration: 0,
          timebase: "30fps",
          kind: "ready",
        } as unknown as RecentProjectEntry);

        // Wait for first frame to be painted (up to 15s)
        const startWait = performance.now();
        let framePainted = false;
        while (performance.now() - startWait < 15000) {
          if ((window as any).__clypraFirstFramePainted) {
            framePainted = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        if (!framePainted) {
          throw new Error(
            "Benchmark timeout: first frame was not painted within 15s",
          );
        }

        // Optional seek / play actions
        if (benchConfig.seekTargetSecs != null) {
          console.info(
            `[BenchRunner] Seeking to ${benchConfig.seekTargetSecs}s`,
          );
          const { getActiveSessionOrNull } =
            await import("@/core/runtime/ProjectSession");
          getActiveSessionOrNull()?.transportAuthority?.seek(
            benchConfig.seekTargetSecs,
          );
          await new Promise((r) => setTimeout(r, 500));
        }
        if (
          benchConfig.playDurationSecs != null &&
          benchConfig.playDurationSecs > 0
        ) {
          console.info(
            `[BenchRunner] Playing for ${benchConfig.playDurationSecs}s`,
          );
          const { getActiveSessionOrNull } =
            await import("@/core/runtime/ProjectSession");
          getActiveSessionOrNull()?.transportAuthority?.play();
          await new Promise((r) =>
            setTimeout(r, benchConfig.playDurationSecs! * 1000),
          );
          getActiveSessionOrNull()?.transportAuthority?.pause();
          await new Promise((r) => setTimeout(r, 300));
        }
      }

      // Collect complete report
      await new Promise((r) => setTimeout(r, 400));
      const coldReport = await getColdStartReport();
      const sessionReport = {
        coldStart: coldReport,
        completedAt: new Date().toISOString(),
      };

      if (benchConfig.reportOutputPath) {
        console.info(
          `[BenchRunner] Writing report to ${benchConfig.reportOutputPath}`,
        );
        await writeBenchReport(
          benchConfig.reportOutputPath,
          JSON.stringify(sessionReport, null, 2),
        );
      }

      if (benchConfig.autoExit) {
        console.info("[BenchRunner] Benchmark complete. Exiting application.");
        await new Promise((r) => setTimeout(r, 300));
        await invoke("exit_app", { code: 0 });
      }
    } catch (err) {
      console.error("[BenchRunner] Error executing benchmark:", err);
      if (benchConfig.autoExit) {
        await invoke("exit_app", { code: 1 });
      }
    }
  };
  runAutomatedBenchRef.current = runAutomatedBench;

  useEffect(() => {
    const handleGlobalShortcutsOverlay = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isTyping) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        toggleShortcutsModal();
      } else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleShortcutsModal();
      }
    };
    window.addEventListener("keydown", handleGlobalShortcutsOverlay);
    return () =>
      window.removeEventListener("keydown", handleGlobalShortcutsOverlay);
  }, [toggleShortcutsModal]);

  useEffect(() => {
    if (!pendingBenchConfig || isLoading) return;
    const config = pendingBenchConfig;
    setPendingBenchConfig(null);
    void runAutomatedBench(config);
  }, [pendingBenchConfig, isLoading]);

  /**
   * Restore the project state from a crash-recovery IndexedDB snapshot.
   * Hydrates projectStore and timelineStore directly from the saved data.
   */
  const handleRestoreSession = async () => {
    if (!pendingRecovery) return;
    setIsRestoring(true);
    try {
      // BUG-008 fix: useTimelineStore import removed — loadProject() handles hydration.
      const {
        tracks,
        clips,
        transitions,
        gaps,
        markers,
        mediaAssets,
        project,
        mainVideoTrackId,
      } = pendingRecovery;

      // Hydrate project store (sets active project)
      await loadProject(project, {
        tracks,
        clips,
        transitions,
        gaps: gaps ?? [],
        markers: markers ?? [],
        mediaAssets,
        mainVideoTrackId,
        // BUG-CRD-001 fix: The IndexedDB crash-recovery snapshot already
        // incorporates all OPFS delta patches that existed at snapshot time.
        // Replaying those patches again would duplicate every clip/track that
        // was added since the last full disk checkpoint.  Skip OPFS patch
        // replay exclusively for crash-recovery restores.
        skipOpfsPatches: true,
      });

      // BUG-008 fix: Removed redundant hydrateFromProject() call.
      // loadProject() already hydrates the timeline with proper normalization.

      lifecycleMonitor.record("CRASH_RECOVERY_RESTORED", {
        projectId: project.id,
        detail: { savedAt: pendingRecovery.savedAt },
      });

      // Clear the snapshot now that we've restored it
      await clearSnapshot();
      setPendingRecovery(null);
    } catch (error) {
      console.error("[CrashRecovery] Restore failed:", error);
      useProjectStore
        .getState()
        .showToast("Failed to restore session", "error");
    } finally {
      setIsRestoring(false);
    }
  };

  /**
   * Discard the crash-recovery snapshot and start fresh.
   */
  const handleDiscardRecovery = async () => {
    if (!pendingRecovery) return;
    lifecycleMonitor.record("CRASH_RECOVERY_DISCARDED", {
      projectId: pendingRecovery.project.id,
    });
    await clearSnapshot();
    setPendingRecovery(null);
  };

  /**
   * Handle closing the project with visual feedback modal.
   * Coordinates all cleanup steps and ensures everything is saved/stopped.
   */
  const handleCloseProject = useCallback(async () => {
    const currentProject = useProjectStore.getState().project;
    if (!currentProject || closingProjectRef.current) return;

    closingProjectRef.current = true;
    setProjectNameBeforeClose(currentProject.name);
    setIsClosingProject(true);

    try {
      // Wait for next tick to ensure modal is rendered and __updateClosingStep is registered
      await new Promise((resolve) => setTimeout(resolve, 50));

      const updateStep = (window as any).__updateClosingStep;
      if (!updateStep) {
        console.error("[App] Modal step updater not available");
        closingProjectRef.current = false;
        setIsClosingProject(false);
        return;
      }

      // Step 1: Save project and cleanup
      updateStep("save", "in-progress");
      updateStep("session", "in-progress");

      const { closeProject } = useProjectStore.getState();
      await closeProject(); // closeProject handles saving internally

      updateStep("save", "completed");
      updateStep("session", "completed");

      // Step 2: Cleanup and reset
      updateStep("cleanup", "in-progress");
      updateStep("cleanup", "completed");

      updateStep("reset", "in-progress");
      updateStep("reset", "completed");

      // Wait a moment for visual feedback, then close modal
      await new Promise((resolve) => setTimeout(resolve, 500));
      closingProjectRef.current = false;
      setIsClosingProject(false);
      setProjectNameBeforeClose("");
    } catch (error) {
      console.error("[App] Error closing project:", error);
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";

      const updateStep = (window as any).__updateClosingStep;
      updateStep?.("save", "error", errorMessage);

      // Allow force close on error (modal will show force close button)
    }
  }, []);

  const exitApp = async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("exit_app");
      return;
    } catch (invokeErr) {
      console.warn(
        "[App] Native exit_app invoke failed, falling back:",
        invokeErr,
      );
    }
    try {
      const { exit } = await import("@tauri-apps/plugin-process");
      await exit(0);
      return;
    } catch {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().destroy();
      } catch (err) {
        console.error("[App] Failed to destroy window on exit:", err);
      }
    }
  };

  const requestAppClose = useCallback(async (force = false) => {
    if (closingWindowRef.current) return;
    closingWindowRef.current = true;
    let unsavedDialogOpened = false;
    try {
      // Hide and stop native preview before the unsaved-changes dialog is
      // allowed to mount. The child surface must never remain above that modal.
      await prepareNativeShutdown();

      const currentProject = useProjectStore.getState().project;
      if (!currentProject) {
        await exitApp();
        return;
      }

      const isDirty = !force && useProjectStore.getState().hasUnsavedChanges();
      if (isDirty) {
        unsavedDialogOpened = true;
        setShowUnsavedDialog(true);
        return;
      }

      // Clean project or forced close: close smoothly and exit.
      const { disposeActiveSession } =
        await import("@/core/runtime/ProjectSession");
      await disposeActiveSession().catch(() => {});
      const { clearSnapshot } =
        await import("@/core/runtime/CrashRecoveryService");
      await clearSnapshot().catch(() => {});
      // Flush + close the perf-log file and upload as a single session payload.
      await exitApp();
    } catch (err) {
      console.error("[App] Failed to cleanly exit app:", err);
      await exitApp();
    } finally {
      // Keep the close lock while the unsaved-changes dialog is open. The
      // cancel handler releases it after restoring the native coordinator.
      if (!unsavedDialogOpened) closingWindowRef.current = false;
    }
  }, []);

  const handleSaveAndExit = async () => {
    setIsSavingBeforeClose(true);
    closingWindowRef.current = true;
    try {
      const { saveCurrentProject } = useProjectStore.getState();
      await saveCurrentProject();
      const { disposeActiveSession } =
        await import("@/core/runtime/ProjectSession");
      await disposeActiveSession().catch(() => {});
      const { clearSnapshot } =
        await import("@/core/runtime/CrashRecoveryService");
      await clearSnapshot().catch(() => {});
      await exitApp();
    } catch (err) {
      console.error("[App] Failed to save and exit:", err);
      useProjectStore
        .getState()
        .showToast("Failed to save project before closing", "error");
      closingWindowRef.current = false;
      setIsSavingBeforeClose(false);
      setShowUnsavedDialog(false);
    }
  };

  const handleDiscardAndExit = async () => {
    setShowUnsavedDialog(false);
    closingWindowRef.current = true;
    try {
      const { clearSnapshot } =
        await import("@/core/runtime/CrashRecoveryService");
      await clearSnapshot().catch(() => {});
      const { disposeActiveSession } =
        await import("@/core/runtime/ProjectSession");
      await disposeActiveSession().catch(() => {});
      await exitApp();
    } catch (err) {
      console.error("[App] Failed to discard and exit:", err);
      await exitApp();
    }
  };

  const handleCancelExit = () => {
    setShowUnsavedDialog(false);
    closingWindowRef.current = false;
    void import("@/core/runtime/nativeSurfaceLifecycle").then(
      ({ resetGlobalNativeSurfaceCoordinator }) => {
        resetGlobalNativeSurfaceCoordinator();
      },
    );
  };

  // Intercept window close requests across OS platforms.
  // If dirty, prompt the user with UnsavedChangesDialog before quitting.
  useEffect(() => {
    const handleGlobalShortcutsOverlay = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isTyping) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        toggleShortcutsModal();
      } else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleShortcutsModal();
      }
    };
    window.addEventListener("keydown", handleGlobalShortcutsOverlay);
    return () =>
      window.removeEventListener("keydown", handleGlobalShortcutsOverlay);
  }, [toggleShortcutsModal]);

  useEffect(() => {
    if (!platform.isTauri()) return;

    let unlistenCloseRequested: (() => void) | undefined;
    let unlistenCustomEvent: (() => void) | undefined;
    let disposed = false;

    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        if (disposed) return;
        const win = getCurrentWindow();

        unlistenCloseRequested = await win.onCloseRequested((event) => {
          event.preventDefault();
          void requestAppClose();
        });

        const { listen } = await import("@tauri-apps/api/event");
        if (disposed) return;
        unlistenCustomEvent = await listen<{ force?: boolean } | undefined>(
          "clypra://close-requested",
          (event) => {
            const force = event.payload?.force ?? true;
            void requestAppClose(force);
          },
        );
      } catch (error) {
        console.warn("[App] Failed to install native close handler:", error);
      }
    })();

    return () => {
      disposed = true;
      if (unlistenCloseRequested) unlistenCloseRequested();
      if (unlistenCustomEvent) unlistenCustomEvent();
    };
  }, [requestAppClose]);

  if (isLoading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-surface-app">
        <div className="flex flex-col items-center gap-4">
          <img
            src="/clypra.svg"
            alt="Clypra"
            className="w-10 h-10 opacity-70"
          />
          <div className="animate-spin rounded-full h-7 w-7 border-t-2 border-b-2 border-accent-primary" />
          <p className="text-xs text-text-muted">
            {t("common.status.loading")}
          </p>
        </div>
      </div>
    );
  }

  // Wrap entire app in root-level ErrorBoundary for crash recovery
  return (
    <ErrorBoundary
      fallback={
        <div className="w-full h-full flex items-center justify-center bg-surface-app">
          <div className="flex flex-col items-center gap-4 text-center max-w-sm px-6">
            <div className="text-4xl">⚠️</div>
            <h1 className="text-lg font-semibold text-text-primary">
              {t("app.error.title")}
            </h1>
            <p className="text-sm text-text-muted">
              {t("app.error.description")}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-5 py-2 bg-accent-primary text-white rounded-lg hover:bg-accent-primary/80 transition-colors text-sm font-medium"
            >
              {t("app.error.restart")}
            </button>
          </div>
        </div>
      }
    >
      {isRecording ? (
        <FloatingWidget onProjectCreate={handleCreateProject} />
      ) : (
        <TooltipProvider delayDuration={0}>
          {project ? (
            <EditorScreen onRequestClose={handleCloseProject} />
          ) : (
            <LaunchScreen
              onProjectCreate={handleCreateProject}
              onProjectOpen={handleOpenProject}
            />
          )}
        </TooltipProvider>
      )}
      <SettingsModal isOpen={showSettingsModal} onClose={toggleSettingsModal} />
      <KeyboardShortcutsModal
        isOpen={showShortcutsModal}
        onClose={() => setShortcutsModal(false)}
        onCustomize={() => {
          setShortcutsModal(false);
          openSettingsModal("shortcuts");
        }}
      />
      <CommandPaletteModal
        isOpen={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        onOpenProject={handleOpenProject}
      />
      <AccountModal isOpen={showAccountModal} onClose={toggleAccountModal} />
      <TransferPanel
        isOpen={showTransferModal}
        pendingConsentRequest={pendingTransferConsent}
        onPendingConsentConsumed={() => setPendingTransferConsent(null)}
        onClose={() => setTransferModal(false)}
        onImportFiles={async (paths) => {
          if (!useProjectStore.getState().project) {
            const { defaultFrameRate } = useSettingsStore.getState();
            await useProjectStore
              .getState()
              .createProject("Phone Transfer", "9:16", defaultFrameRate);
          }
          await importMediaPaths(paths);
          setTransferModal(false);
        }}
      />
      <ScreenRecordingPreviewModal
        isOpen={!!previewRecording}
        onClose={() => setPreviewRecording(null)}
        onProjectCreate={handleCreateProject}
      />

      <ProjectLoadingModal />

      {/* ── Closing Project Modal ────────────────────────────────────────── */}
      <ClosingProjectModal
        isOpen={isClosingProject}
        projectName={projectNameBeforeClose}
        onComplete={() => {
          closingProjectRef.current = false;
          setIsClosingProject(false);
          setProjectNameBeforeClose("");
        }}
      />

      {/* ── Crash Recovery Dialog ────────────────────────────────────────── */}
      <CrashRecoveryDialog
        isOpen={!!pendingRecovery && !project}
        snapshot={pendingRecovery}
        isRestoring={isRestoring}
        onRestore={handleRestoreSession}
        onDiscard={handleDiscardRecovery}
      />

      {/* ── Unsaved Changes Confirmation Dialog ─────────────────────────── */}
      <UnsavedChangesDialog
        isOpen={showUnsavedDialog}
        projectName={project?.name || ""}
        isSaving={isSavingBeforeClose}
        onSave={handleSaveAndExit}
        onDiscard={handleDiscardAndExit}
        onCancel={handleCancelExit}
      />

      {/* ── Auto-Update runs silently in background; install button lives in LaunchSidebar ── */}

      {/* ── Global Toast Notifications ─────────────────────────────────── */}
      <Toaster
        position="bottom-right"
        theme={uiTheme}
        richColors
        closeButton
        toastOptions={{
          className:
            "bg-surface-elevated/95 text-text-primary border border-border/60 backdrop-blur-md shadow-2xl font-sans rounded-xl text-xs",
          duration: 3000,
        }}
      />
    </ErrorBoundary>
  );
};

export default App;

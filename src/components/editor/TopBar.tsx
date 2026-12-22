import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  lazy,
  Suspense,
} from "react";
import { createPortal } from "react-dom";
import { Video as VideoIcon, User } from "lucide-react";
import {
  SettingsIcon,
  HomeIcon,
  PanelLeftIcon,
  PanelRightIcon,
  ChevronDownIcon,
  ShortcutsIcon,
  ExportIcon,
} from "@/components/ui/icons";
import { Button } from "../ui/Button";
import { useProjectStore } from "@/store/projectStore";
import { useUIStore } from "@/store/uiStore";
import { useSettingsStore } from "@/store/settingsStore";
import { platform } from "@/core/platform";
import { isMacOSPlatform } from "@/lib/platform/windowPlatform";
import { LayoutPresetMenu } from "./layout/LayoutPresetMenu";
import { ShuttleSpeedHud } from "./ShuttleSpeedHud";
import { hideNativeSurfaceWhenIdle } from "@/core/runtime/nativeSurfaceLifecycle";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";
import {
  forceRepaintNativeProgramPreview,
  wakeNativeProgramPreviewRenderLoop,
} from "@/core/preview/previewRepaintCoordinator";
import { useClickOutside, useTauriFullscreen } from "@/hooks";
import { useI18n } from "@/i18n";

// Lazy load ExportDialog
const ExportDialog = lazy(() =>
  import("../ui/ExportDialog").then((m) => ({ default: m.ExportDialog })),
);

interface TopBarProps {
  onRequestClose?: () => void;
}

const TopBarComponent: React.FC<TopBarProps> = ({ onRequestClose }) => {
  const { t } = useI18n();
  const projectName = useProjectStore((s) => s.project?.name);
  const closeProject = useProjectStore((s) => s.closeProject);
  const toggleSettingsModal = useUIStore((s) => s.toggleSettingsModal);
  const toggleTransferModal = useUIStore((s) => s.toggleTransferModal);
  const toggleAccountModal = useUIStore((s) => s.toggleAccountModal);
  const toggleShortcutsModal = useUIStore((s) => s.toggleShortcutsModal);
  const registerOverlay = useUIStore((s) => s.registerOverlay);
  const unregisterOverlay = useUIStore((s) => s.unregisterOverlay);
  const sidebarCollapsed = useSettingsStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useSettingsStore((s) => s.setSidebarCollapsed);
  const propertiesPanelCollapsed = useSettingsStore(
    (s) => s.propertiesPanelCollapsed,
  );
  const setPropertiesPanelCollapsed = useSettingsStore(
    (s) => s.setPropertiesPanelCollapsed,
  );
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [exportMenuPos, setExportMenuPos] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const showSettingsModal = useUIStore((s) => s.showSettingsModal);
  const showTransferModal = useUIStore((s) => s.showTransferModal);
  const showAccountModal = useUIStore((s) => s.showAccountModal);
  const exportButtonGroupRef = useRef<HTMLDivElement>(null);
  const exportMenuPanelRef = useRef<HTMLDivElement>(null);

  const openExportDialog = useCallback(() => {
    const clock = getPlaybackClock();
    if (clock.state === "playing") {
      clock.pause();
    }
    void hideNativeSurfaceWhenIdle().catch(() => undefined);
    setShowExportDialog(true);
  }, []);

  const openExportMenu = useCallback(() => {
    if (exportButtonGroupRef.current) {
      const rect = exportButtonGroupRef.current.getBoundingClientRect();
      setExportMenuPos({
        top: rect.bottom + 6,
        right: window.innerWidth - rect.right,
      });
    }
    setShowExportMenu(true);
  }, []);

  const closeExportMenu = useCallback(() => {
    setShowExportMenu(false);
    setExportMenuPos(null);
  }, []);

  useClickOutside([exportButtonGroupRef, exportMenuPanelRef], closeExportMenu, {
    enabled: showExportMenu,
  });

  const hasLocalTopBarOverlay = Boolean(showExportDialog || showExportMenu);

  const overlayDismissNonce = useUIStore((s) => s.overlayDismissNonce);
  useEffect(() => {
    if (overlayDismissNonce > 0) {
      setShowExportDialog(false);
      setShowExportMenu(false);
    }
  }, [overlayDismissNonce]);

  useEffect(() => {
    if (hasLocalTopBarOverlay) {
      registerOverlay("topbar-overlay");
    } else {
      unregisterOverlay("topbar-overlay");
    }
    return () => {
      unregisterOverlay("topbar-overlay");
    };
  }, [hasLocalTopBarOverlay, registerOverlay, unregisterOverlay]);

  const hasOpenTopBarOverlay = Boolean(
    hasLocalTopBarOverlay ||
    showSettingsModal ||
    showTransferModal ||
    showAccountModal,
  );

  useEffect(() => {
    if (hasOpenTopBarOverlay) {
      void hideNativeSurfaceWhenIdle().catch(() => undefined);
    } else {
      forceRepaintNativeProgramPreview();
      // Wake the RAF loop so the native surface re-engages after the overlay
      // closes. No-op when the loop is already running during active playback.
      wakeNativeProgramPreviewRenderLoop();
    }
  }, [hasOpenTopBarOverlay]);

  const handleClose = () => {
    if (onRequestClose) {
      onRequestClose();
    } else {
      closeProject();
    }
  };

  const isMacNativeWindow = platform.type === "tauri" && isMacOSPlatform();
  const { isFullscreen } = useTauriFullscreen();
  const reservesMacTitlebarSpace = isMacNativeWindow && !isFullscreen;

  return (
    <>
      {/* The native menu/title bar owns window controls. This is the editor's
          document-command row: identity stays left, commands stay right, and
          neither competes with native chrome for horizontal space.
          z-topbar elevates this bar's backdrop-blur stacking context above
          the editor body so dropdowns (layout presets, export menu) render
          on top of editor panels instead of behind them. */}
      <div
        data-testid="editor-topbar"
        className="h-9 shrink-0 flex items-center gap-2 border-b border-border-default/80 bg-surface-panel/95 backdrop-blur-md px-2 shadow-xs select-none z-topbar"
      >
        <div
          className={`flex min-w-0 items-center gap-2 shrink-0 ${reservesMacTitlebarSpace ? "pl-[76px]" : "pl-0"}`}
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={handleClose}
            title={t("project.backHome")}
            aria-label={t("project.backHome")}
            className="text-text-muted hover:text-text-primary hover:bg-surface-hover"
            style={
              {
                WebkitAppRegion: "no-drag",
                cursor: "pointer",
              } as React.CSSProperties
            }
          >
            <HomeIcon className="w-4 h-4" />
          </Button>
          <div className="h-4 w-px bg-border-default/70" aria-hidden="true" />
          <span
            className="max-w-[180px] truncate text-xs font-semibold text-text-primary sm:max-w-[320px]"
            title={projectName || t("common.labels.untitledProject")}
          >
            {projectName || t("common.labels.untitledProject")}
          </span>
        </div>

        <div
          className="min-w-0 flex-1 self-stretch"
          aria-hidden="true"
          data-tauri-drag-region
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        />

        {/* Fixed command cluster: its own row and shrink-0 keep action buttons
            aligned regardless of title length or native window state. */}
        <div
          className="flex items-center gap-1 shrink-0"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title={
              sidebarCollapsed
                ? t("topbar.expandMedia")
                : t("topbar.collapseMedia")
            }
            aria-label={
              sidebarCollapsed
                ? t("topbar.expandMedia")
                : t("topbar.collapseMedia")
            }
            className={`transition-colors ${!sidebarCollapsed ? "text-accent-primary bg-accent-primary/10" : "text-text-muted hover:text-text-primary hover:bg-surface-hover"}`}
            style={
              {
                WebkitAppRegion: "no-drag",
                cursor: "pointer",
              } as React.CSSProperties
            }
          >
            <PanelLeftIcon className="w-3.5 h-3.5" />
          </Button>

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() =>
              setPropertiesPanelCollapsed(!propertiesPanelCollapsed)
            }
            title={
              propertiesPanelCollapsed
                ? t("topbar.expandProperties")
                : t("topbar.collapseProperties")
            }
            aria-label={
              propertiesPanelCollapsed
                ? t("topbar.expandProperties")
                : t("topbar.collapseProperties")
            }
            className={`transition-colors ${!propertiesPanelCollapsed ? "text-accent-primary bg-accent-primary/10" : "text-text-muted hover:text-text-primary hover:bg-surface-hover"}`}
            style={
              {
                WebkitAppRegion: "no-drag",
                cursor: "pointer",
              } as React.CSSProperties
            }
          >
            <PanelRightIcon className="w-3.5 h-3.5" />
          </Button>

          <div className="w-px h-3.5 bg-border-default/60 mx-0.5" />

          <LayoutPresetMenu />

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleAccountModal}
            title={t("account.modal.title")}
            aria-label={t("account.modal.title")}
            className="text-text-muted hover:text-text-primary hover:bg-surface-hover"
            style={
              {
                WebkitAppRegion: "no-drag",
                cursor: "pointer",
              } as React.CSSProperties
            }
          >
            <User className="w-3.5 h-3.5" />
          </Button>

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleShortcutsModal}
            title={t("shortcutsModal.title")}
            aria-label={t("shortcutsModal.title")}
            className="text-text-muted hover:text-text-primary hover:bg-surface-hover"
            style={
              {
                WebkitAppRegion: "no-drag",
                cursor: "pointer",
              } as React.CSSProperties
            }
          >
            <ShortcutsIcon className="w-3.5 h-3.5" />
          </Button>

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleSettingsModal}
            title={t("settings.modal.title")}
            aria-label={t("settings.modal.title")}
            className="text-text-muted hover:text-text-primary hover:bg-surface-hover"
            style={
              {
                WebkitAppRegion: "no-drag",
                cursor: "pointer",
              } as React.CSSProperties
            }
          >
            <SettingsIcon className="w-3.5 h-3.5" />
          </Button>

          {/* Export & Thumbnail Dropdown */}
          <div className="inline-flex items-center" ref={exportButtonGroupRef}>
            <div className="flex items-center rounded-lg bg-accent-primary text-white shadow-xs overflow-hidden">
              <Button
                variant="default"
                size="sm"
                onClick={openExportDialog}
                className="text-xs h-6 px-2.5 rounded-none bg-accent-primary hover:bg-accent-primary/90 text-white font-medium"
                style={
                  {
                    WebkitAppRegion: "no-drag",
                    cursor: "pointer",
                  } as React.CSSProperties
                }
                title={t("export.video")}
                aria-label={t("export.video")}
              >
                <ExportIcon className="w-3.5 h-3.5 mr-1" />
                {t("common.actions.export")}
              </Button>
              <Button
                variant="default"
                size="icon-sm"
                onClick={() =>
                  showExportMenu ? closeExportMenu() : openExportMenu()
                }
                className="h-6 w-5 px-0 rounded-none bg-accent-primary hover:bg-accent-primary/90 text-white border-l border-white/20"
                style={
                  {
                    WebkitAppRegion: "no-drag",
                    cursor: "pointer",
                  } as React.CSSProperties
                }
                title={t("common.actions.moreOptions")}
                aria-label={t("common.actions.moreOptions")}
              >
                <ChevronDownIcon className="w-3 h-3" />
              </Button>
            </div>
          </div>

          {/* Export menu portal — renders above native GPU surface */}
          {showExportMenu &&
            exportMenuPos &&
            typeof document !== "undefined" &&
            createPortal(
              <>
                {/* Backdrop to catch outside clicks */}
                <div
                  className="fixed inset-0 z-dropdown-overlay"
                  onClick={closeExportMenu}
                  onPointerDown={closeExportMenu}
                  aria-hidden="true"
                />
                <div
                  ref={exportMenuPanelRef}
                  className="fixed z-dropdown-panel w-60 rounded-xl bg-surface-floating border border-border-default shadow-2xl p-1.5 backdrop-blur-md animate-in fade-in zoom-in-95 duration-150"
                  style={
                    {
                      top: exportMenuPos.top,
                      right: exportMenuPos.right,
                      WebkitAppRegion: "no-drag",
                    } as React.CSSProperties
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      closeExportMenu();
                      openExportDialog();
                    }}
                    className="w-full flex items-start gap-2.5 p-2 rounded-lg text-left text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                  >
                    <VideoIcon className="w-4 h-4 text-accent-primary mt-0.5 flex-shrink-0" />
                    <div className="flex flex-col">
                      <span className="text-xs font-medium text-text-primary">
                        {t("export.menu.videoTitle")}
                      </span>
                      <span className="text-[10px] text-text-muted leading-tight mt-0.5">
                        {t("export.menu.videoDesc")}
                      </span>
                    </div>
                  </button>

                  {/* <button
                    type="button"
                    disabled
                    title={t("common.comingSoon")}
                    aria-disabled="true"
                    className="w-full flex items-start gap-2.5 p-2 rounded-lg text-left text-text-muted opacity-55 cursor-not-allowed"
                  >
                    <ImageIcon className="w-4 h-4 text-text-muted mt-0.5 flex-shrink-0" />
                    <div className="flex flex-col flex-1 min-w-0">
                      <span className="text-xs font-medium text-text-secondary flex items-center gap-1.5">
                        {t("export.menu.thumbTitle")}
                        <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="text-[9px] px-1 py-0.2 rounded bg-surface-elevated text-text-muted font-medium">
                          {t("common.comingSoon")}
                        </span>
                      </span>
                      <span className="text-[10px] text-text-muted leading-tight mt-0.5">
                        {t("export.menu.thumbDesc")}
                      </span>
                    </div>
                  </button> */}
                </div>
              </>,
              document.body,
            )}
        </div>
      </div>

      <ShuttleSpeedHud />

      {/* Export Dialog */}
      {showExportDialog && (
        <Suspense fallback={null}>
          <ExportDialog
            isOpen={showExportDialog}
            onClose={() => setShowExportDialog(false)}
          />
        </Suspense>
      )}
    </>
  );
};

export const TopBar = React.memo(TopBarComponent);

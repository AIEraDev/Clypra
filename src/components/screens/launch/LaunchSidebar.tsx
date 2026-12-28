import React, { useState, useRef, useEffect } from "react";
import { UserCog, LogOut, ArrowUpCircle, Loader2, RotateCw } from "lucide-react";
import {
  LaunchPlusIcon,
  LaunchImportMediaIcon,
  LaunchOpenProjectIcon,
  LaunchTemplatesIcon,
  LaunchRecordScreenIcon,
  LaunchCameraBoothIcon,
  LaunchPhoneTransferIcon,
  LaunchChevronsUpDownIcon,
  AccountIcon,
} from "@/components/ui/icons";
import { useI18n } from "@/i18n/I18nProvider";
import { useAccountStore } from "@/store/accountStore";
import { useUIStore } from "@/store/uiStore";
import { useAutoUpdater } from "@/hooks/useAutoUpdater";

interface LaunchSidebarProps {
  isMacNativeWindow: boolean;
  isDesktop: boolean;
  onStartBlank: () => void;
  onImportMedia: () => void;
  onOpenProjectFile: () => void;
  onOpenTemplates: () => void;
  onOpenDualRecord: () => void;
  onOpenCameraBooth: () => void;
  onOpenPhoneTransfer: () => void;
}

export const LaunchSidebar: React.FC<LaunchSidebarProps> = ({
  isMacNativeWindow,
  isDesktop,
  onStartBlank,
  onImportMedia,
  onOpenProjectFile,
  onOpenTemplates,
  onOpenDualRecord,
  onOpenCameraBooth,
  onOpenPhoneTransfer,
}) => {
  const { t } = useI18n();
  const user = useAccountStore((s) => s.user);
  const signOut = useAccountStore((s) => s.signOut);
  const toggleAccountModal = useUIStore((s) => s.toggleAccountModal);
  const updater = useAutoUpdater();
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!accountOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        accountRef.current &&
        !accountRef.current.contains(e.target as Node)
      ) {
        setAccountOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [accountOpen]);

  const userInitials = user?.username
    ? user.username.slice(0, 2).toUpperCase()
    : null;

  return (
    <aside className="bg-surface-panel border-b lg:border-b-0 lg:border-r border-border-default py-1 px-1.5 flex flex-col justify-between gap-5 relative shrink-0 select-none">
      <div className="flex flex-col gap-2">
        {/* Top OS Drag Region + Brand Header */}
        <div
          className={`flex items-center gap-0.5 p-1 min-h-7 ${
            isMacNativeWindow ? "lg:pt-6" : ""
          }`}
          data-tauri-drag-region
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        >
          <div className="flex items-center justify-center shrink-0 overflow-hidden">
            <img
              src="/clypra.svg"
              alt="Clypra Logo"
              className="w-10 h-10 object-contain"
              draggable={false}
            />
          </div>
          <span className="text-3xl font-bold text-text-primary tracking-tight">
            Clypra
          </span>
        </div>

        {/* Primary Action */}
        <button
          type="button"
          onClick={onStartBlank}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-accent text-white hover:bg-accent/90 text-[13px] font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shadow-xs"
        >
          <LaunchPlusIcon className="w-4 h-4" aria-hidden="true" />
          <span>{t("project.newProject")}</span>
        </button>

        {/* Start Actions */}
        <nav aria-label={t("launch.nav.start")} className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-text-muted px-2 pb-1">
            {t("launch.nav.start")}
          </span>
          <button
            type="button"
            onClick={onImportMedia}
            className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-text-secondary hover:bg-surface-elevated hover:text-text-primary transition-colors text-left cursor-pointer"
          >
            <LaunchImportMediaIcon
              className="w-4 h-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
            <span className="truncate">{t("launch.importMedia")}</span>
          </button>
          <button
            type="button"
            onClick={onOpenProjectFile}
            className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-text-secondary hover:bg-surface-elevated hover:text-text-primary transition-colors text-left cursor-pointer"
          >
            <LaunchOpenProjectIcon
              className="w-4 h-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
            <span className="truncate">{t("launch.openProjectFile")}</span>
          </button>
          <button
            type="button"
            onClick={onOpenTemplates}
            className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-text-secondary hover:bg-surface-elevated hover:text-text-primary transition-colors text-left cursor-pointer"
          >
            <LaunchTemplatesIcon
              className="w-4 h-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
            <span className="truncate">{t("launch.templates")}</span>
          </button>
        </nav>

        {/* Capture Tools (Desktop only) */}
        {isDesktop && (
          <nav
            aria-label={t("launch.nav.capture")}
            className="flex flex-col gap-1"
          >
            <span className="text-[11px] font-medium text-text-muted px-2 pb-1">
              {t("launch.nav.capture")}
            </span>
            <button
              type="button"
              onClick={onOpenDualRecord}
              className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-text-secondary hover:bg-surface-elevated hover:text-text-primary transition-colors text-left cursor-pointer"
            >
              <LaunchRecordScreenIcon
                className="w-4 h-4 shrink-0 text-text-muted"
                aria-hidden="true"
              />
              <span className="truncate">{t("launch.recordScreenCamera")}</span>
            </button>
            <button
              type="button"
              onClick={onOpenCameraBooth}
              className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-text-secondary hover:bg-surface-elevated hover:text-text-primary transition-colors text-left cursor-pointer"
            >
              <LaunchCameraBoothIcon
                className="w-4 h-4 shrink-0 text-text-muted"
                aria-hidden="true"
              />
              <span className="truncate">{t("launch.cameraBooth")}</span>
            </button>
            <button
              type="button"
              onClick={onOpenPhoneTransfer}
              className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-text-secondary hover:bg-surface-elevated hover:text-text-primary transition-colors text-left cursor-pointer"
            >
              <LaunchPhoneTransferIcon
                className="w-4 h-4 shrink-0 text-text-muted"
                aria-hidden="true"
              />
              <span className="truncate">{t("launch.phoneTransfer")}</span>
            </button>
          </nav>
        )}
      </div>

      {/* Bottom Update Action (hidden when up to date) + User Account */}
      <div className="flex flex-col gap-2">
        {isDesktop &&
          updater.updateInfo &&
          (updater.status === "available" ||
            updater.status === "downloading" ||
            updater.status === "downloaded" ||
            updater.status === "applying" ||
            updater.status === "error") && (
            <button
              type="button"
              data-testid="launch-sidebar-update-btn"
              onClick={() => {
                if (updater.status === "downloaded") {
                  void updater.applyUpdate();
                } else if (updater.status === "error") {
                  void updater.downloadUpdate();
                }
              }}
              disabled={
                updater.status === "available" ||
                updater.status === "downloading" ||
                updater.status === "applying"
              }
              title={
                updater.status === "downloaded"
                  ? t("launch.updateInstallTooltip")
                  : updater.status === "error"
                    ? updater.error || t("launch.updateRetry")
                    : undefined
              }
              className={`relative overflow-hidden w-full flex items-center gap-2 px-2.5 py-2 rounded-md border text-xs font-semibold transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                updater.status === "downloaded"
                  ? "bg-accent/15 border-accent/40 text-accent hover:bg-accent/20 cursor-pointer"
                  : updater.status === "error"
                    ? "bg-danger/10 border-danger/30 text-danger hover:bg-danger/15 cursor-pointer"
                    : "bg-surface-elevated border-border-default text-text-secondary cursor-default"
              }`}
            >
              {(updater.status === "downloading" ||
                updater.status === "available") && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 h-[2px] bg-accent transition-all duration-300"
                  style={{ width: `${updater.downloadProgress}%` }}
                />
              )}
              {updater.status === "downloaded" ? (
                <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : updater.status === "error" ? (
                <RotateCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
              )}
              <span className="truncate flex-1 tabular-nums">
                {updater.status === "downloaded"
                  ? t("launch.updateInstall", {
                      version: updater.updateInfo.version,
                    })
                  : updater.status === "applying"
                    ? t("launch.updateInstalling")
                    : updater.status === "error"
                      ? t("launch.updateRetry")
                      : t("launch.updateDownloading", {
                          version: updater.updateInfo.version,
                          progress: updater.downloadProgress,
                        })}
              </span>
            </button>
          )}

        <div
          ref={accountRef}
          className="pt-3 border-t border-border-default relative"
        >
        {accountOpen && user && (
          <div
            role="dialog"
            aria-label={t("account.modal.title")}
            className="absolute bottom-full left-0 right-0 mb-2 rounded-md bg-surface-floating border border-border-default shadow-xl z-30 flex flex-col"
          >
            <div className="flex flex-col gap-0.5 p-1">
              <span className="text-[13px] font-semibold text-text-primary truncate">
                {user.username}
              </span>
              <span className="text-xs text-text-muted truncate">
                {user.email}
              </span>
            </div>
            <div className="flex flex-col gap-1 p-1 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  toggleAccountModal();
                }}
                className="flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-text-primary hover:bg-surface-elevated transition-colors text-left cursor-pointer"
              >
                <UserCog
                  className="w-3.5 h-3.5 text-text-muted"
                  aria-hidden="true"
                />
                <span>{t("launch.accountAndPlan")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  signOut();
                }}
                className="flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-danger hover:bg-surface-elevated transition-colors text-left cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t("launch.signOut")}</span>
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            if (user) {
              setAccountOpen((prev) => !prev);
            } else {
              toggleAccountModal();
            }
          }}
          aria-expanded={user ? accountOpen : undefined}
          aria-label={t("account.modal.title")}
          className="w-full flex items-center gap-2.5 p-1.5 rounded-md hover:bg-surface-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent text-left cursor-pointer"
        >
          <div className="w-8 h-8 rounded-full border border-border-default bg-surface-elevated flex items-center justify-center shrink-0 text-xs font-semibold text-accent">
            {userInitials ?? (
              <AccountIcon
                className="w-4 h-4 text-text-muted"
                aria-hidden="true"
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold text-text-primary truncate">
                {user ? user.username : t("account.modal.title")}
              </span>
            </div>
            <p className="text-[11px] text-text-muted truncate">
              {user ? user.email : t("launch.localWorkspace")}
            </p>
          </div>
          <LaunchChevronsUpDownIcon
            className="w-4 h-4 text-text-muted shrink-0"
            aria-hidden="true"
          />
        </button>
        </div>
      </div>
    </aside>
  );
};

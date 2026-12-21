import React, { useEffect, useMemo, useState } from "react";
import {
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  HardDrive,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import { CloseIcon } from "@/components/ui/icons";
import { normalizeTextTemplateArtifact } from "@clypra-studio/engine";
import { useI18n } from "@/i18n";
import { useAccountStore } from "@/store/accountStore";
import {
  usePrivateLibraryStore,
  type PrivateLibraryItem,
  type PrivateLibraryKind,
  type PrivateLibrarySyncMode,
} from "@/store/privateLibraryStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useHistoryStore } from "@/store/historyStore";
import { useUIStore } from "@/store/uiStore";
import { AddClipCommand } from "@/core/history/commands/DeleteClipCommand";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";
import { resolvePrimaryVideoTrackId } from "@/lib/timeline/trackTypeConfig";
import type { Clip, TextClip } from "@/types";

export interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: "account" | "library" | "privacy";
}

type AuthMode = "signin" | "signup" | "recover";

function slugifyId(input: string, fallbackPrefix: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || `${fallbackPrefix}-${Date.now().toString(36)}`;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  onClose,
  initialTab = "account",
}) => {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<"account" | "library" | "privacy">(
    initialTab,
  );
  const [authMode, setAuthMode] = useState<AuthMode>("signin");

  // Auth form fields
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryTokenInput, setRecoveryTokenInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<string | null>(null);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);

  // Private Library authoring fields
  const [creationKind, setCreationKind] =
    useState<PrivateLibraryKind>("text-effect");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [itemName, setItemName] = useState("");
  const [itemCategory, setItemCategory] = useState("neon");
  const [syncMode, setSyncMode] =
    useState<PrivateLibrarySyncMode>("device-only");
  const [fillColor, setFillColor] = useState("#ffffff");
  const [strokeColor, setStrokeColor] = useState("#00e5ff");
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [headlineText, setHeadlineText] = useState("Title Text");
  const [fontSize, setFontSize] = useState(64);
  const [templateDuration, setTemplateDuration] = useState(4);
  const [libraryFeedback, setLibraryFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const user = useAccountStore((s) => s.user);
  const token = useAccountStore((s) => s.token);
  const loading = useAccountStore((s) => s.loading);
  const authError = useAccountStore((s) => s.error);
  const clearAuthError = useAccountStore((s) => s.clearError);
  const signIn = useAccountStore((s) => s.signIn);
  const signUp = useAccountStore((s) => s.signUp);
  const signOut = useAccountStore((s) => s.signOut);
  const requestRecovery = useAccountStore((s) => s.requestRecovery);
  const confirmRecovery = useAccountStore((s) => s.confirmRecovery);
  const deleteAccount = useAccountStore((s) => s.deleteAccount);

  const items = usePrivateLibraryStore((s) => s.items);
  const syncing = usePrivateLibraryStore((s) => s.syncing);
  const syncError = usePrivateLibraryStore((s) => s.syncError);
  const saveItem = usePrivateLibraryStore((s) => s.saveItem);
  const updateItemSyncMode = usePrivateLibraryStore((s) => s.setSyncMode);
  const deleteItem = usePrivateLibraryStore((s) => s.deleteItem);
  const syncNow = usePrivateLibraryStore((s) => s.syncNow);
  const clearCloudBindings = usePrivateLibraryStore(
    (s) => s.clearCloudBindingsOnAccountDelete,
  );

  const visibleItems = useMemo(
    () => items.filter((i) => !i.deletedAt),
    [items],
  );

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    clearAuthError();
    setConfirmDeleteAccount(false);
    setLibraryFeedback(null);
  }, [clearAuthError, initialTab, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    if (authMode === "signin") {
      const ok = await signIn({ email, password });
      if (ok) {
        setPassword("");
        void syncNow();
      }
    } else if (authMode === "signup") {
      const ok = await signUp({ username, email, password });
      if (ok) {
        setPassword("");
        void syncNow();
      }
    }
  };

  const handleRequestRecovery = async () => {
    setRecoveryStatus(null);
    const res = await requestRecovery(email);
    setRecoveryStatus(
      res.recoveryToken
        ? `${res.message} (Token: ${res.recoveryToken})`
        : res.message,
    );
    if (res.recoveryToken) {
      setRecoveryTokenInput(res.recoveryToken);
    }
  };

  const handleConfirmRecovery = async () => {
    const res = await confirmRecovery(recoveryTokenInput, newPasswordInput);
    setRecoveryStatus(res.message);
    if (res.ok) {
      setAuthMode("signin");
      setNewPasswordInput("");
      setRecoveryTokenInput("");
    }
  };

  const handleDeleteAccount = async () => {
    const ok = await deleteAccount();
    if (ok) {
      clearCloudBindings();
      setConfirmDeleteAccount(false);
    }
  };

  const resetAuthorForm = () => {
    setEditingId(null);
    setItemName("");
    setLibraryFeedback(null);
  };

  const handleSaveCreation = (e: React.FormEvent) => {
    e.preventDefault();
    setLibraryFeedback(null);

    const id =
      editingId ||
      slugifyId(itemName, creationKind === "text-effect" ? "fx" : "tpl");
    const payload: Record<string, unknown> =
      creationKind === "text-effect"
        ? {
            id,
            name: itemName.trim() || "Custom Effect",
            category: itemCategory.trim() || "neon",
            description: "User-authored private text effect",
            tags: ["private"],
            schemaVersion: 1,
            font: {
              family: "Inter",
              weight: 700,
              style: "normal",
              letterSpacing: 0,
              lineHeight: 1.2,
            },
            fills: [{ type: "solid", color: fillColor }],
            strokes:
              strokeWidth > 0
                ? [
                    {
                      color: strokeColor,
                      width: strokeWidth,
                      position: "outside",
                    },
                  ]
                : [],
            shadows: [],
          }
        : (normalizeTextTemplateArtifact({
            id,
            label: itemName.trim() || "Custom Template",
            category: itemCategory.trim() || "callout",
            duration: Math.max(0.5, Number(templateDuration) || 4),
            nodes: [
              {
                id: "title-node",
                name: "Headline",
                type: "text",
                x: 360,
                y: 440,
                width: 1200,
                height: 200,
                text: headlineText || "Title Text",
                style: {
                  fontFamily: "Inter",
                  fontSize,
                  fontWeight: 700,
                  textColor: fillColor,
                  strokeColor,
                  strokeWidth,
                },
              },
            ],
            controls: [
              {
                id: "ctrl-title",
                label: "Title",
                type: "text",
                defaultValue: headlineText || "Title Text",
                target: { nodeId: "title-node", propertyPath: "text" },
              },
            ],
          }) as unknown as Record<string, unknown>);

    const result = saveItem({ kind: creationKind, payload, syncMode });
    if (!result.ok) {
      setLibraryFeedback({ type: "err", text: result.error });
      return;
    }

    setLibraryFeedback({
      type: "ok",
      text:
        syncMode === "cloud-sync"
          ? t("account.library.savedCloud")
          : t("account.library.savedDevice"),
    });
    resetAuthorForm();
  };

  const handleEditItem = (item: PrivateLibraryItem) => {
    setCreationKind(item.kind);
    setEditingId(item.id);
    setItemName(item.name);
    setItemCategory(item.category);
    setSyncMode(item.syncMode);
    const p = item.payload as Record<string, any>;
    if (item.kind === "text-effect") {
      setFillColor(p.fills?.[0]?.color || p.style?.color || "#ffffff");
      setStrokeColor(
        p.strokes?.[0]?.color || p.style?.strokeColor || "#00e5ff",
      );
      setStrokeWidth(
        Number(p.strokes?.[0]?.width ?? p.style?.strokeWidth ?? 2),
      );
    } else {
      const node = p.document?.nodes?.[0] ?? {};
      setHeadlineText(node.text || "Title Text");
      setFontSize(Number(node.style?.fontSize ?? 64));
      setFillColor(node.style?.textColor || "#ffffff");
      setStrokeColor(node.style?.strokeColor || "#00e5ff");
      setStrokeWidth(Number(node.style?.strokeWidth ?? 2));
      setTemplateDuration(Number(p.timing?.duration ?? 4));
    }
  };

  const handleApplyToTimeline = (item: PrivateLibraryItem) => {
    const timeline = useTimelineStore.getState();
    const time = Math.max(0, getPlaybackClock().time);
    const primaryVideoId = resolvePrimaryVideoTrackId(
      timeline.tracks,
      timeline.mainVideoTrackId,
    );
    const mainIdx = primaryVideoId
      ? timeline.tracks.findIndex((tr) => tr.id === primaryVideoId)
      : -1;
    const textTrack =
      timeline.tracks.find(
        (tr, idx) =>
          tr.type === "text" && !tr.locked && (mainIdx < 0 || idx < mainIdx),
      ) || null;
    const trackId = textTrack?.id ?? timeline.insertTrackAt("text", 0);
    const p = item.payload as Record<string, any>;

    const clipId = `text-private-${Date.now().toString(36)}`;
    const newClip: Omit<TextClip, "kind"> & { kind: "text" | "text-template" } =
      item.kind === "text-effect"
        ? {
            id: clipId,
            name: item.name,
            kind: "text",
            role: "text",
            trackId,
            mediaId: "",
            startTime: time,
            duration: 4,
            trimIn: 0,
            trimOut: 4,
            x: 360,
            y: 440,
            width: 1200,
            height: 200,
            opacity: 1,
            rotation: 0,
            text: item.name,
            fontFamily: "Inter",
            fontSize: 72,
            color: p.fills?.[0]?.color || p.style?.color || "#ffffff",
            align: "center",
            valign: "middle",
            lineHeight: 1.2,
            paddingX: 16,
            paddingY: 8,
            styleId: item.id,
            styleDefinition: p as any,
            stroke:
              (p.strokes?.[0]?.width ?? p.style?.strokeWidth ?? 0) > 0
                ? {
                    color:
                      p.strokes?.[0]?.color ||
                      p.style?.strokeColor ||
                      "#00e5ff",
                    width: Number(
                      p.strokes?.[0]?.width ?? p.style?.strokeWidth ?? 2,
                    ),
                  }
                : undefined,
          }
        : {
            id: clipId,
            name: item.name,
            kind: "text-template",
            role: "text",
            trackId,
            mediaId: "",
            startTime: time,
            duration: Number(p.timing?.duration ?? 4),
            trimIn: 0,
            trimOut: Number(p.timing?.duration ?? 4),
            x: 360,
            y: 440,
            width: 1200,
            height: 200,
            opacity: 1,
            rotation: 0,
            text: p.document?.nodes?.[0]?.text || item.name,
            fontFamily: "Inter",
            fontSize: Number(p.document?.nodes?.[0]?.style?.fontSize ?? 64),
            color: p.document?.nodes?.[0]?.style?.textColor || "#ffffff",
            align: "center",
            valign: "middle",
            lineHeight: 1.2,
            paddingX: 16,
            paddingY: 8,
            templateId: item.id,
            templateSnapshot: p as any,
          };

    useHistoryStore.getState().execute(new AddClipCommand(newClip as Clip));
    useUIStore.getState().selectClip(clipId);
    setLibraryFeedback({
      type: "ok",
      text: t("account.library.appliedToTimeline"),
    });
  };

  return (
    <div
      className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t("account.modal.title")}
    >
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-border-default bg-surface-panel shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border-default bg-surface-elevated/60">
          <div className="flex items-center gap-2.5">
            <User className="w-4 h-4 text-accent-primary" />
            <h2 className="text-sm font-semibold text-text-primary">
              {t("account.modal.title")}
            </h2>
            {user && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-accent-primary/15 text-accent-primary font-medium">
                {user.username}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.actions.close")}
            className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-hover cursor-pointer"
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-5 pt-2.5 border-b border-border-default bg-surface-panel">
          {(
            [
              ["account", t("account.tabs.account")],
              ["library", t("account.tabs.library")],
              ["privacy", t("account.tabs.privacy")],
            ] as const
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                activeTab === tabKey
                  ? "border-accent-primary text-text-primary"
                  : "border-transparent text-text-muted hover:text-text-primary"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === "account" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border-subtle bg-surface-elevated/50 px-3.5 py-2.5 text-xs text-text-secondary">
                {t("account.noAccountRequiredNote")}
              </div>

              {user && token ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-border-default bg-surface-elevated p-4 space-y-2">
                    <div className="text-xs text-text-muted">
                      {t("account.signedInAs")}
                    </div>
                    <div className="text-sm font-semibold text-text-primary">
                      {user.username}
                    </div>
                    <div className="text-xs text-text-secondary">
                      {user.email}
                    </div>
                    <div className="pt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => signOut()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-default bg-surface-panel text-xs font-medium text-text-primary hover:bg-surface-hover cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        {t("account.actions.signOut")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAccount((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-danger/40 text-xs font-medium text-danger hover:bg-danger/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {t("account.actions.deleteAccount")}
                      </button>
                    </div>
                  </div>

                  {confirmDeleteAccount && (
                    <div className="rounded-xl border border-danger/40 bg-danger/10 p-4 space-y-2.5">
                      <p className="text-xs text-text-primary">
                        {t("account.deleteConfirm")}
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => void handleDeleteAccount()}
                          className="px-3 py-1.5 rounded-lg bg-danger text-white text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
                        >
                          {t("account.actions.confirmDelete")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAccount(false)}
                          className="px-3 py-1.5 rounded-lg border border-border-default text-xs text-text-secondary hover:bg-surface-hover cursor-pointer"
                        >
                          {t("common.actions.cancel")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center gap-2">
                    {(["signin", "signup", "recover"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setAuthMode(m);
                          clearAuthError();
                          setRecoveryStatus(null);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          authMode === m
                            ? "bg-accent-primary text-white"
                            : "bg-surface-elevated text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        {m === "signin"
                          ? t("account.actions.signIn")
                          : m === "signup"
                            ? t("account.actions.signUp")
                            : t("account.actions.recover")}
                      </button>
                    ))}
                  </div>

                  {authError && (
                    <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                      {authError}
                    </div>
                  )}

                  {authMode !== "recover" ? (
                    <form onSubmit={handleAuthSubmit} className="space-y-3">
                      {authMode === "signup" && (
                        <label className="block space-y-1">
                          <span className="text-xs text-text-secondary">
                            {t("account.fields.username")}
                          </span>
                          <input
                            type="text"
                            required
                            minLength={3}
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            className="w-full rounded-lg border border-border-default bg-surface-elevated px-3 py-2 text-xs text-text-primary"
                          />
                        </label>
                      )}
                      <label className="block space-y-1">
                        <span className="text-xs text-text-secondary">
                          {t("account.fields.email")}
                        </span>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className="w-full rounded-lg border border-border-default bg-surface-elevated px-3 py-2 text-xs text-text-primary"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-text-secondary">
                          {t("account.fields.password")}
                        </span>
                        <div className="relative">
                          <input
                            type={showPassword ? "text" : "password"}
                            required
                            minLength={6}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="w-full rounded-lg border border-border-default bg-surface-elevated pl-3 pr-9 py-2 text-xs text-text-primary"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={
                              showPassword
                                ? t("account.actions.hidePassword")
                                : t("account.actions.showPassword")
                            }
                            title={
                              showPassword
                                ? t("account.actions.hidePassword")
                                : t("account.actions.showPassword")
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-text-muted hover:text-text-primary cursor-pointer"
                          >
                            {showPassword ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </label>
                      <button
                        type="submit"
                        disabled={loading}
                        className="px-4 py-2 rounded-lg bg-accent-primary text-white text-xs font-semibold hover:bg-accent-hover cursor-pointer disabled:opacity-50"
                      >
                        {authMode === "signin"
                          ? t("account.actions.signIn")
                          : t("account.actions.signUp")}
                      </button>
                    </form>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-end gap-2">
                        <label className="flex-1 space-y-1">
                          <span className="text-xs text-text-secondary">
                            {t("account.fields.email")}
                          </span>
                          <input
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="w-full rounded-lg border border-border-default bg-surface-elevated px-3 py-2 text-xs text-text-primary"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={loading || !email}
                          onClick={() => void handleRequestRecovery()}
                          className="px-3 py-2 rounded-lg bg-surface-elevated border border-border-default text-xs font-medium text-text-primary hover:bg-surface-hover cursor-pointer disabled:opacity-50"
                        >
                          {t("account.actions.sendRecovery")}
                        </button>
                      </div>
                      <label className="block space-y-1">
                        <span className="text-xs text-text-secondary">
                          {t("account.fields.recoveryToken")}
                        </span>
                        <input
                          type="text"
                          value={recoveryTokenInput}
                          onChange={(e) =>
                            setRecoveryTokenInput(e.target.value)
                          }
                          className="w-full rounded-lg border border-border-default bg-surface-elevated px-3 py-2 text-xs text-text-primary"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-text-secondary">
                          {t("account.fields.newPassword")}
                        </span>
                        <div className="relative">
                          <input
                            type={showNewPassword ? "text" : "password"}
                            minLength={6}
                            value={newPasswordInput}
                            onChange={(e) =>
                              setNewPasswordInput(e.target.value)
                            }
                            className="w-full rounded-lg border border-border-default bg-surface-elevated pl-3 pr-9 py-2 text-xs text-text-primary"
                          />
                          <button
                            type="button"
                            onClick={() => setShowNewPassword((v) => !v)}
                            aria-label={
                              showNewPassword
                                ? t("account.actions.hidePassword")
                                : t("account.actions.showPassword")
                            }
                            title={
                              showNewPassword
                                ? t("account.actions.hidePassword")
                                : t("account.actions.showPassword")
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-text-muted hover:text-text-primary cursor-pointer"
                          >
                            {showNewPassword ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </label>
                      <button
                        type="button"
                        disabled={
                          loading ||
                          !recoveryTokenInput ||
                          newPasswordInput.length < 6
                        }
                        onClick={() => void handleConfirmRecovery()}
                        className="px-4 py-2 rounded-lg bg-accent-primary text-white text-xs font-semibold hover:bg-accent-hover cursor-pointer disabled:opacity-50"
                      >
                        {t("account.actions.resetPassword")}
                      </button>
                      {recoveryStatus && (
                        <p className="text-xs text-text-secondary">
                          {recoveryStatus}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === "library" && (
            <div className="space-y-4">
              {/* Authoring form */}
              <form
                onSubmit={handleSaveCreation}
                className="rounded-xl border border-border-default bg-surface-elevated/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCreationKind("text-effect");
                        setItemCategory("neon");
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                        creationKind === "text-effect"
                          ? "bg-accent-primary text-white"
                          : "bg-surface-panel text-text-secondary"
                      }`}
                    >
                      {t("account.library.kindEffect")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreationKind("text-template");
                        setItemCategory("callout");
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                        creationKind === "text-template"
                          ? "bg-accent-primary text-white"
                          : "bg-surface-panel text-text-secondary"
                      }`}
                    >
                      {t("account.library.kindTemplate")}
                    </button>
                  </div>

                  {token && (
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => void syncNow()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border-default bg-surface-panel text-xs text-text-primary hover:bg-surface-hover cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`}
                      />
                      {t("account.library.syncNow")}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-text-secondary">
                      {t("account.library.nameLabel")}
                    </span>
                    <input
                      type="text"
                      required
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      placeholder={
                        creationKind === "text-effect"
                          ? "Neon Cyan Glow"
                          : "Clean Lower Third"
                      }
                      className="w-full rounded-lg border border-border-default bg-surface-panel px-2.5 py-1.5 text-xs text-text-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-text-secondary">
                      {t("account.library.categoryLabel")}
                    </span>
                    <input
                      type="text"
                      required
                      value={itemCategory}
                      onChange={(e) => setItemCategory(e.target.value)}
                      className="w-full rounded-lg border border-border-default bg-surface-panel px-2.5 py-1.5 text-xs text-text-primary"
                    />
                  </label>
                </div>

                {creationKind === "text-template" && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-[11px] text-text-secondary">
                        {t("account.library.headlineLabel")}
                      </span>
                      <input
                        type="text"
                        value={headlineText}
                        onChange={(e) => setHeadlineText(e.target.value)}
                        className="w-full rounded-lg border border-border-default bg-surface-panel px-2.5 py-1.5 text-xs text-text-primary"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-text-secondary">
                        {t("account.library.durationLabel")}
                      </span>
                      <input
                        type="number"
                        min={0.5}
                        max={60}
                        step={0.5}
                        value={templateDuration}
                        onChange={(e) =>
                          setTemplateDuration(Number(e.target.value))
                        }
                        className="w-full rounded-lg border border-border-default bg-surface-panel px-2.5 py-1.5 text-xs text-text-primary"
                      />
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-3 items-center">
                  <label className="flex items-center gap-2 text-xs text-text-secondary">
                    <span>{t("account.library.fillColor")}</span>
                    <input
                      type="color"
                      value={fillColor}
                      onChange={(e) => setFillColor(e.target.value)}
                      className="h-6 w-8 rounded cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-text-secondary">
                    <span>{t("account.library.strokeColor")}</span>
                    <input
                      type="color"
                      value={strokeColor}
                      onChange={(e) => setStrokeColor(e.target.value)}
                      className="h-6 w-8 rounded cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-text-secondary">
                    <span>{t("account.library.strokeWidth")}</span>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={strokeWidth}
                      onChange={(e) => setStrokeWidth(Number(e.target.value))}
                      className="w-14 rounded border border-border-default bg-surface-panel px-2 py-1 text-xs text-text-primary"
                    />
                  </label>
                </div>

                {/* Storage Choice: Device Only vs Sync to Private Library */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSyncMode("device-only")}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer ${
                        syncMode === "device-only"
                          ? "border-accent-primary bg-accent-primary/15 text-accent-primary font-medium"
                          : "border-border-default text-text-secondary"
                      }`}
                    >
                      <HardDrive className="w-3.5 h-3.5" />
                      {t("account.library.deviceOnly")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSyncMode("cloud-sync")}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer ${
                        syncMode === "cloud-sync"
                          ? "border-accent-primary bg-accent-primary/15 text-accent-primary font-medium"
                          : "border-border-default text-text-secondary"
                      }`}
                    >
                      <Cloud className="w-3.5 h-3.5" />
                      {t("account.library.syncPrivate")}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {editingId && (
                      <button
                        type="button"
                        onClick={resetAuthorForm}
                        className="px-3 py-1.5 rounded-lg border border-border-default text-xs text-text-secondary cursor-pointer"
                      >
                        {t("common.actions.cancel")}
                      </button>
                    )}
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent-primary text-white text-xs font-semibold hover:bg-accent-hover cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {editingId
                        ? t("common.actions.save")
                        : t("account.library.create")}
                    </button>
                  </div>
                </div>

                {libraryFeedback && (
                  <div
                    className={`text-xs rounded-lg px-3 py-1.5 ${
                      libraryFeedback.type === "err"
                        ? "bg-danger/10 text-danger border border-danger/30"
                        : "bg-status-success/10 text-status-success border border-status-success/30"
                    }`}
                  >
                    {libraryFeedback.text}
                  </div>
                )}
                {syncError && (
                  <div className="text-xs text-amber-400">{syncError}</div>
                )}
              </form>

              {/* Saved items list */}
              <div className="space-y-2">
                {visibleItems.length === 0 ? (
                  <div className="text-center py-6 text-xs text-text-muted">
                    {t("account.library.empty")}
                  </div>
                ) : (
                  visibleItems.map((item) => (
                    <div
                      key={`${item.kind}:${item.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-default bg-surface-elevated p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-text-primary truncate">
                            {item.name}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-panel text-text-muted">
                            {item.kind === "text-effect"
                              ? t("account.library.kindEffect")
                              : t("account.library.kindTemplate")}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-surface-panel text-text-secondary">
                            {item.syncMode === "device-only" ? (
                              <>
                                <CloudOff className="w-2.5 h-2.5" />
                                {t("account.library.deviceOnly")}
                              </>
                            ) : (
                              <>
                                <Cloud className="w-2.5 h-2.5 text-accent-primary" />
                                {item.pendingSync
                                  ? t("account.library.queuedOffline")
                                  : t("account.library.synced")}
                              </>
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleApplyToTimeline(item)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-accent-primary/15 text-accent-primary text-[11px] font-medium hover:bg-accent-primary/25 cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3" />
                          {t("account.library.apply")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void updateItemSyncMode(
                              item.kind,
                              item.id,
                              item.syncMode === "device-only"
                                ? "cloud-sync"
                                : "device-only",
                            )
                          }
                          className="px-2 py-1 rounded-md border border-border-default text-[11px] text-text-secondary hover:text-text-primary cursor-pointer"
                        >
                          {item.syncMode === "device-only"
                            ? t("account.library.enableSync")
                            : t("account.library.keepDeviceOnly")}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditItem(item)}
                          className="px-2 py-1 rounded-md border border-border-default text-[11px] text-text-secondary hover:text-text-primary cursor-pointer"
                        >
                          {t("account.library.edit")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteItem(item.kind, item.id)}
                          aria-label={t("common.actions.delete")}
                          className="p-1 rounded-md text-text-muted hover:text-danger cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === "privacy" && (
            <div className="space-y-3 text-xs text-text-secondary leading-relaxed">
              <div className="flex items-center gap-2 text-text-primary font-semibold text-sm">
                <ShieldCheck className="w-4 h-4 text-accent-primary" />
                <span>{t("privacy.notice.title")}</span>
              </div>
              <p>{t("privacy.notice.accountsIntro")}</p>
              <div className="rounded-xl border border-border-default bg-surface-elevated p-3.5 space-y-2">
                <div className="font-semibold text-text-primary flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-accent-primary" />
                  {t("privacy.notice.creationsTitle")}
                </div>
                <p>{t("privacy.notice.deviceOnlyDesc")}</p>
                <p>{t("privacy.notice.cloudSyncDesc")}</p>
              </div>
              <div className="rounded-xl border border-border-default bg-surface-elevated p-3.5 space-y-2">
                <div className="font-semibold text-text-primary">
                  {t("privacy.notice.deletionTitle")}
                </div>
                <p>{t("privacy.notice.deletionDesc")}</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";

export interface ContextMenuItem {
  id?: string;
  label: string;
  icon?: LucideIcon | React.ComponentType<{ className?: string }>;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  shortcut?: string;
  divider?: boolean;
  /** Nested items rendered in a submenu panel that appears on hover/ArrowRight. */
  subItems?: ContextMenuItem[];
  /** data-testid forwarded to the trigger button (for submenu triggers). */
  testId?: string;
}

export interface ContextMenuGroup {
  title?: string;
  items: ContextMenuItem[];
}

export interface ContextMenuProps {
  items?: ContextMenuItem[];
  groups?: ContextMenuGroup[];
  position: { x: number; y: number };
  onClose: () => void;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function clampPos(
  x: number,
  y: number,
  w: number,
  h: number,
  pad: number,
  vw: number,
  vh: number,
): { left: number; top: number } {
  let left = x + w + pad <= vw ? x : Math.max(pad, x - w);
  let top = y + h + pad <= vh ? y : Math.max(pad, vh - h - pad);
  left = Math.max(pad, Math.min(left, vw - w - pad));
  top = Math.max(pad, Math.min(top, vh - h - pad));
  return { left, top };
}

// ── SubMenu ───────────────────────────────────────────────────────────────────

interface SubMenuProps {
  items: ContextMenuItem[];
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onItemClick: () => void;
  /** Called when ArrowLeft is pressed inside the submenu — return focus to trigger. */
  onArrowLeft: () => void;
}

const SubMenu: React.FC<SubMenuProps> = ({
  items,
  anchorRef,
  onClose,
  onItemClick,
  onArrowLeft,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({
    visibility: "hidden",
  });
  const focusIndexRef = useRef(-1);

  useLayoutEffect(() => {
    if (!menuRef.current || !anchorRef.current) return;
    const anchor = anchorRef.current.getBoundingClientRect();
    const menu = menuRef.current;
    const menuW = Math.max(menu.offsetWidth, 200);
    const menuH = menu.offsetHeight;
    const { left, top } = clampPos(
      anchor.right + 2,
      anchor.top,
      menuW,
      menuH,
      8,
      window.innerWidth,
      window.innerHeight,
    );
    setStyle({ left, top, visibility: "visible" });
    // Auto-focus first enabled item
    const buttons = menu.querySelectorAll<HTMLButtonElement>(
      "button:not(:disabled)",
    );
    if (buttons.length > 0) {
      focusIndexRef.current = 0;
      buttons[0].focus();
    }
  }, [anchorRef]);

  const getFocusableButtons = useCallback(() => {
    if (!menuRef.current) return [];
    return Array.from(
      menuRef.current.querySelectorAll<HTMLButtonElement>(
        "button:not(:disabled)",
      ),
    );
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const buttons = getFocusableButtons();
      const idx = buttons.findIndex((b) => b === document.activeElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = (idx + 1) % buttons.length;
        buttons[next]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = (idx - 1 + buttons.length) % buttons.length;
        buttons[prev]?.focus();
      } else if (e.key === "ArrowLeft" || e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onArrowLeft();
      }
    },
    [getFocusableButtons, onArrowLeft],
  );

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Submenu"
      data-testid="context-submenu"
      className="fixed z-[1001] bg-surface-floating/95 backdrop-blur-md border border-border-default rounded-xl shadow-2xl min-w-48 max-w-64 py-1 px-1 text-xs animate-in fade-in zoom-in-95 duration-100 ring-1 ring-border-strong/15 overflow-y-auto overscroll-contain scrollbar-thin"
      style={style}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={handleKeyDown}
    >
      {items.map((item, idx) => {
        const Icon = item.icon;
        const isDisabled = item.disabled;
        return (
          <button
            key={item.id ?? idx}
            type="button"
            role="menuitem"
            disabled={isDisabled}
            title={
              item.disabledReason ?? (isDisabled ? "Unavailable" : undefined)
            }
            aria-disabled={isDisabled}
            onClick={(e) => {
              e.stopPropagation();
              if (isDisabled) return;
              item.onClick();
              onItemClick();
              onClose();
            }}
            className={`w-full px-3 py-1.5 text-left flex items-center justify-between text-xs rounded transition-colors cursor-pointer select-none focus:outline-none focus:bg-surface-hover ${
              isDisabled
                ? "opacity-40 cursor-not-allowed hover:bg-transparent text-text-muted"
                : item.danger
                  ? "text-rose-400 hover:bg-rose-500/15 hover:text-rose-300"
                  : "text-text-primary hover:bg-surface-hover hover:text-text-primary"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 pr-2">
              {Icon && (
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${isDisabled ? "text-text-muted" : "text-text-muted"}`}
                />
              )}
              <span className="truncate font-medium">{item.label}</span>
            </div>
            {item.shortcut && (
              <span
                className={`text-[10px] tracking-wider shrink-0 font-mono ml-auto pl-3 ${
                  isDisabled ? "text-text-muted/40" : "text-text-muted/75"
                }`}
              >
                {item.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>,
    document.body,
  );
};

// ── Main ContextMenu ──────────────────────────────────────────────────────────

export const ContextMenu: React.FC<ContextMenuProps> = ({
  items,
  groups,
  position,
  onClose,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [openSubMenuId, setOpenSubMenuId] = useState<string | null>(null);
  const openSubMenuIdRef = useRef<string | null>(null);
  // Keep ref in sync so the window keydown listener always reads the current value
  openSubMenuIdRef.current = openSubMenuId;
  const triggerRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  const [menuStyle, setMenuStyle] = useState<{
    left: number;
    top: number;
    maxHeight?: number;
    visibility: "hidden" | "visible";
  }>({ left: position.x, top: position.y, visibility: "hidden" });

  // ── Viewport collision / placement ─────────────────────────────────────────
  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const el = menuRef.current;
    const rect = el.getBoundingClientRect();
    const menuHeight = Math.max(rect.height, el.scrollHeight, el.offsetHeight);
    const menuWidth = Math.max(rect.width, el.offsetWidth);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 12;

    let left = position.x;
    let top = position.y;
    let maxHeight: number | undefined;

    const spaceBelow = vh - position.y - pad;
    const spaceAbove = position.y - pad;

    if (menuHeight <= spaceBelow) {
      top = position.y;
    } else if (menuHeight <= spaceAbove) {
      top = position.y - menuHeight;
    } else {
      if (spaceAbove >= spaceBelow) {
        maxHeight = Math.max(120, spaceAbove);
        top = Math.max(pad, position.y - maxHeight);
      } else {
        maxHeight = Math.max(120, spaceBelow);
        top = position.y;
      }
    }

    const spaceRight = vw - position.x - pad;
    const spaceLeft = position.x - pad;
    if (menuWidth <= spaceRight) {
      left = position.x;
    } else if (menuWidth <= spaceLeft) {
      left = position.x - menuWidth;
    } else {
      left = Math.max(pad, Math.min(position.x, vw - menuWidth - pad));
    }

    left = Math.max(pad, Math.min(left, Math.max(pad, vw - menuWidth - pad)));
    top = Math.max(
      pad,
      Math.min(top, Math.max(pad, vh - (maxHeight ?? menuHeight) - pad)),
    );

    const remaining = Math.max(120, vh - top - pad);
    const clampedMax =
      maxHeight !== undefined ? Math.min(maxHeight, remaining) : remaining;

    setMenuStyle({ left, top, maxHeight: clampedMax, visibility: "visible" });
  }, [position, items, groups]);

  // ── Auto-focus first item when menu opens ──────────────────────────────────
  useEffect(() => {
    if (menuStyle.visibility !== "visible") return;
    const timer = requestAnimationFrame(() => {
      const first = menuRef.current?.querySelector<HTMLButtonElement>(
        "button:not(:disabled)",
      );
      first?.focus();
    });
    return () => cancelAnimationFrame(timer);
  }, [menuStyle.visibility]);

  // ── Global close + Escape + ArrowLeft handlers (window-level for portal compat) ──
  useEffect(() => {
    const handleClick = () => onClose();
    window.addEventListener("click", handleClick);
    window.addEventListener("contextmenu", handleClick);
    return () => {
      window.removeEventListener("click", handleClick);
      window.removeEventListener("contextmenu", handleClick);
    };
  }, [onClose]);

  // Escape and ArrowLeft are on window so they work from both the main menu
  // and the portal submenu (createPortal renders outside the React root in jsdom,
  // so React synthetic onKeyDown handlers on portal divs are not reachable via
  // fireEvent in tests — window listeners work from both environments).
  // Uses a ref for openSubMenuId so the listener is never stale without needing
  // to re-register on every state change.
  useEffect(() => {
    const handleKeyGlobal = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        const current = openSubMenuIdRef.current;
        if (current) {
          setOpenSubMenuId(null);
          triggerRefs.current.get(current)?.focus();
        } else {
          onClose();
        }
      } else if (e.key === "ArrowLeft") {
        const current = openSubMenuIdRef.current;
        if (current) {
          e.preventDefault();
          setOpenSubMenuId(null);
          triggerRefs.current.get(current)?.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyGlobal);
    return () => window.removeEventListener("keydown", handleKeyGlobal);
  }, [onClose]); // onClose is stable; openSubMenuId read via ref

  // ── Keyboard navigation ────────────────────────────────────────────────────
  const getFocusableButtons = useCallback((): HTMLButtonElement[] => {
    if (!menuRef.current) return [];
    // Only direct children buttons — not buttons inside the portal submenu
    return Array.from(
      menuRef.current.querySelectorAll<HTMLButtonElement>(
        ":scope > div > button:not(:disabled)",
      ),
    );
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const buttons = getFocusableButtons();
      const idx = buttons.findIndex((b) => b === document.activeElement);

      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = (idx + 1) % buttons.length;
        buttons[next]?.focus();
        setOpenSubMenuId(null);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = (idx - 1 + buttons.length) % buttons.length;
        buttons[prev]?.focus();
        setOpenSubMenuId(null);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        // Open submenu for the focused trigger
        if (idx >= 0) {
          const btn = buttons[idx];
          const subId = btn.dataset.submenuId;
          if (subId) setOpenSubMenuId(subId);
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        // handled by window listener
      } else if (e.key === "Escape") {
        // handled by window listener
      } else if (e.key === "Tab") {
        // Tab closes the menu (focus leaves)
        onClose();
      }
    },
    [getFocusableButtons, onClose],
  );

  // ── Item renderer ──────────────────────────────────────────────────────────
  const renderItem = (item: ContextMenuItem, idx: number) => {
    const Icon = item.icon;
    const isDisabled = item.disabled;
    const hasSubMenu = !!(item.subItems && item.subItems.length > 0);
    const subId = item.id ?? `sub-${idx}`;
    const isSubOpen = openSubMenuId === subId;

    if (hasSubMenu) {
      const triggerRef: React.RefCallback<HTMLButtonElement> = (el) => {
        triggerRefs.current.set(subId, el);
      };
      const anchorRefObj: React.RefObject<HTMLButtonElement | null> = {
        get current() {
          return triggerRefs.current.get(subId) ?? null;
        },
      };

      return (
        <React.Fragment key={subId}>
          {item.divider && (
            <div className="my-1 border-t border-border-default" />
          )}
          <button
            ref={triggerRef}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={isSubOpen}
            data-testid={item.testId}
            data-submenu-id={subId}
            disabled={isDisabled}
            aria-disabled={isDisabled}
            onMouseEnter={() => setOpenSubMenuId(subId)}
            onClick={(e) => {
              e.stopPropagation();
              setOpenSubMenuId(isSubOpen ? null : subId);
            }}
            className={`w-full px-3 py-1.5 text-left flex items-center justify-between text-xs rounded transition-colors cursor-pointer select-none focus:outline-none focus:bg-surface-hover ${
              isDisabled
                ? "opacity-40 cursor-not-allowed hover:bg-transparent text-text-muted"
                : isSubOpen
                  ? "bg-surface-hover text-text-primary"
                  : "text-text-primary hover:bg-surface-hover hover:text-text-primary"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 pr-2">
              {Icon && (
                <Icon className="w-3.5 h-3.5 shrink-0 text-text-muted" />
              )}
              <span className="truncate font-medium">{item.label}</span>
            </div>
            <ChevronRight className="w-3 h-3 shrink-0 text-text-muted/60 ml-auto" />
          </button>
          {isSubOpen && (
            <SubMenu
              items={item.subItems!}
              anchorRef={anchorRefObj}
              onClose={onClose}
              onItemClick={() => setOpenSubMenuId(null)}
              onArrowLeft={() => {
                setOpenSubMenuId(null);
                triggerRefs.current.get(subId)?.focus();
              }}
            />
          )}
        </React.Fragment>
      );
    }

    return (
      <React.Fragment key={item.id ?? idx}>
        {item.divider && (
          <div className="my-1 border-t border-border-default" />
        )}
        <button
          type="button"
          role="menuitem"
          disabled={isDisabled}
          aria-disabled={isDisabled}
          title={
            item.disabledReason || (isDisabled ? "Unavailable" : undefined)
          }
          onMouseEnter={() => setOpenSubMenuId(null)}
          onClick={(e) => {
            e.stopPropagation();
            if (isDisabled) return;
            item.onClick();
            onClose();
          }}
          className={`w-full px-3 py-1.5 text-left flex items-center justify-between text-xs rounded transition-colors cursor-pointer select-none focus:outline-none focus:bg-surface-hover ${
            isDisabled
              ? "opacity-40 cursor-not-allowed hover:bg-transparent text-text-muted"
              : item.danger
                ? "text-rose-400 hover:bg-rose-500/15 hover:text-rose-300"
                : "text-text-primary hover:bg-surface-hover hover:text-text-primary"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 pr-2">
            {Icon && (
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${
                  isDisabled
                    ? "text-text-muted"
                    : item.danger
                      ? "text-rose-400"
                      : "text-text-muted group-hover:text-text-primary"
                }`}
              />
            )}
            <span className="truncate font-medium">{item.label}</span>
          </div>
          {item.shortcut && (
            <span
              className={`text-[10px] tracking-wider shrink-0 font-mono ml-auto pl-3 ${
                isDisabled ? "text-text-muted/40" : "text-text-muted/75"
              }`}
            >
              {item.shortcut}
            </span>
          )}
        </button>
      </React.Fragment>
    );
  };

  const renderedGroups: ContextMenuGroup[] = groups
    ? groups
    : items
      ? [{ items }]
      : [];

  const menuElement = (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Context menu"
      data-testid="context-menu"
      tabIndex={-1}
      className="fixed z-[1000] bg-surface-floating/95 backdrop-blur-md border border-border-default rounded-xl shadow-2xl min-w-52 max-w-72 py-1 px-1 text-xs animate-in fade-in zoom-in-95 duration-100 ring-1 ring-border-strong/15 overflow-y-auto overscroll-contain scrollbar-thin focus:outline-none"
      style={{
        left: `${menuStyle.left}px`,
        top: `${menuStyle.top}px`,
        maxHeight: menuStyle.maxHeight ? `${menuStyle.maxHeight}px` : undefined,
        visibility: menuStyle.visibility,
      }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={handleKeyDown}
    >
      {renderedGroups.map((grp, gIdx) => (
        <div
          key={gIdx}
          className={gIdx > 0 ? "pt-1 mt-1 border-t border-border-default" : ""}
        >
          {grp.title && (
            <div className="px-3 py-0.5 text-[10px] font-semibold text-text-muted/60 uppercase tracking-wider">
              {grp.title}
            </div>
          )}
          {grp.items.map((item, itemIdx) => renderItem(item, itemIdx))}
        </div>
      ))}
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(menuElement, document.body)
    : menuElement;
};

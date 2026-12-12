import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  /** Nested items rendered in a submenu panel that appears on hover. */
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

// ── Submenu ───────────────────────────────────────────────────────────────────

interface SubMenuProps {
  items: ContextMenuItem[];
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onItemClick: () => void;
}

const SubMenu: React.FC<SubMenuProps> = ({
  items,
  anchorRef,
  onClose,
  onItemClick,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({
    visibility: "hidden",
  });

  useLayoutEffect(() => {
    if (!menuRef.current || !anchorRef.current) return;
    const anchor = anchorRef.current.getBoundingClientRect();
    const menu = menuRef.current;
    const menuW = Math.max(menu.offsetWidth, 200);
    const menuH = menu.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 8;

    // Prefer opening to the right; flip left if not enough space
    let left = anchor.right + 2;
    if (left + menuW + pad > vw) left = anchor.left - menuW - 2;
    left = Math.max(pad, Math.min(left, vw - menuW - pad));

    let top = anchor.top;
    if (top + menuH + pad > vh) top = Math.max(pad, vh - menuH - pad);

    setStyle({ left, top, visibility: "visible" });
  }, [anchorRef]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      className="fixed z-[1001] bg-surface-floating/95 backdrop-blur-md border border-border-default rounded-xl shadow-2xl min-w-48 max-w-64 py-1 px-1 text-xs animate-in fade-in zoom-in-95 duration-100 ring-1 ring-border-strong/15 overflow-y-auto overscroll-contain scrollbar-thin"
      style={style}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, idx) => (
        <SubMenuItem
          key={item.id ?? idx}
          item={item}
          onClose={onClose}
          onItemClick={onItemClick}
        />
      ))}
    </div>,
    document.body,
  );
};

const SubMenuItem: React.FC<{
  item: ContextMenuItem;
  onClose: () => void;
  onItemClick: () => void;
}> = ({ item, onClose, onItemClick }) => {
  const Icon = item.icon;
  const isDisabled = item.disabled;
  return (
    <button
      type="button"
      disabled={isDisabled}
      title={item.disabledReason ?? (isDisabled ? "Unavailable" : undefined)}
      onClick={(e) => {
        e.stopPropagation();
        if (isDisabled) return;
        item.onClick();
        onItemClick();
        onClose();
      }}
      className={`w-full px-3 py-1.5 text-left flex items-center justify-between text-xs rounded transition-colors cursor-pointer select-none ${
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
          className={`text-[10px] tracking-wider shrink-0 font-mono ml-auto pl-3 ${isDisabled ? "text-text-muted/40" : "text-text-muted/75"}`}
        >
          {item.shortcut}
        </span>
      )}
    </button>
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
  const triggerRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  const [menuStyle, setMenuStyle] = useState<{
    left: number;
    top: number;
    maxHeight?: number;
    visibility: "hidden" | "visible";
  }>({
    left: position.x,
    top: position.y,
    visibility: "hidden",
  });

  // Dynamic viewport collision and flip placement
  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const el = menuRef.current;
    const rect = el.getBoundingClientRect();
    const menuHeight = Math.max(rect.height, el.scrollHeight, el.offsetHeight);
    const menuWidth = Math.max(rect.width, el.offsetWidth);
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const padding = 12;

    let left = position.x;
    let top = position.y;

    const spaceBelow = viewportHeight - position.y - padding;
    const spaceAbove = position.y - padding;

    let maxHeight: number | undefined = undefined;

    if (menuHeight <= spaceBelow) {
      top = position.y;
    } else if (menuHeight <= spaceAbove) {
      top = position.y - menuHeight;
    } else {
      if (spaceAbove >= spaceBelow) {
        maxHeight = Math.max(120, spaceAbove);
        top = Math.max(padding, position.y - maxHeight);
      } else {
        maxHeight = Math.max(120, spaceBelow);
        top = position.y;
      }
    }

    const spaceRight = viewportWidth - position.x - padding;
    const spaceLeft = position.x - padding;

    if (menuWidth <= spaceRight) {
      left = position.x;
    } else if (menuWidth <= spaceLeft) {
      left = position.x - menuWidth;
    } else {
      left = Math.max(
        padding,
        Math.min(position.x, viewportWidth - menuWidth - padding),
      );
    }

    const effectiveHeight = maxHeight ?? menuHeight;
    left = Math.max(
      padding,
      Math.min(left, Math.max(padding, viewportWidth - menuWidth - padding)),
    );
    top = Math.max(
      padding,
      Math.min(
        top,
        Math.max(padding, viewportHeight - effectiveHeight - padding),
      ),
    );

    const remainingViewportHeight = Math.max(
      120,
      viewportHeight - top - padding,
    );
    const clampedMaxHeight =
      maxHeight !== undefined
        ? Math.min(maxHeight, remainingViewportHeight)
        : remainingViewportHeight;

    setMenuStyle({
      left,
      top,
      maxHeight: clampedMaxHeight,
      visibility: "visible",
    });
  }, [position, items, groups]);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (openSubMenuId) {
          setOpenSubMenuId(null);
        } else {
          onClose();
        }
      }
    };
    const handleClick = () => onClose();

    window.addEventListener("keydown", handleEscape);
    window.addEventListener("click", handleClick);
    window.addEventListener("contextmenu", handleClick);

    return () => {
      window.removeEventListener("keydown", handleEscape);
      window.removeEventListener("click", handleClick);
      window.removeEventListener("contextmenu", handleClick);
    };
  }, [onClose, openSubMenuId]);

  const renderItem = (item: ContextMenuItem, idx: number) => {
    const Icon = item.icon;
    const isDisabled = item.disabled;
    const hasSubMenu = item.subItems && item.subItems.length > 0;
    const subId = item.id ?? `sub-${idx}`;
    const isSubOpen = openSubMenuId === subId;

    // Submenu trigger row
    if (hasSubMenu) {
      const triggerRef: React.RefCallback<HTMLButtonElement> = (el) => {
        triggerRefs.current.set(subId, el);
      };
      // Create a stable ref object to pass down
      const anchorRefObj = {
        get current() {
          return triggerRefs.current.get(subId) ?? null;
        },
      } as React.RefObject<HTMLButtonElement | null>;

      return (
        <React.Fragment key={subId}>
          {item.divider && (
            <div className="my-1 border-t border-border-default" />
          )}
          <button
            ref={triggerRef}
            type="button"
            data-testid={item.testId}
            disabled={isDisabled}
            onMouseEnter={() => setOpenSubMenuId(subId)}
            onFocus={() => setOpenSubMenuId(subId)}
            onClick={(e) => {
              e.stopPropagation();
              setOpenSubMenuId(isSubOpen ? null : subId);
            }}
            className={`w-full px-3 py-1.5 text-left flex items-center justify-between text-xs rounded transition-colors cursor-pointer select-none ${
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
            />
          )}
        </React.Fragment>
      );
    }

    // Regular item
    return (
      <React.Fragment key={item.id || idx}>
        {item.divider && (
          <div className="my-1 border-t border-border-default" />
        )}
        <button
          type="button"
          disabled={isDisabled}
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
          className={`w-full px-3 py-1.5 text-left flex items-center justify-between text-xs rounded transition-colors cursor-pointer select-none ${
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
      data-testid="context-menu"
      className="fixed z-[1000] bg-surface-floating/95 backdrop-blur-md border border-border-default rounded-xl shadow-2xl min-w-52 max-w-72 py-1 px-1 text-xs animate-in fade-in zoom-in-95 duration-100 ring-1 ring-border-strong/15 overflow-y-auto overscroll-contain scrollbar-thin"
      style={{
        left: `${menuStyle.left}px`,
        top: `${menuStyle.top}px`,
        maxHeight: menuStyle.maxHeight ? `${menuStyle.maxHeight}px` : undefined,
        visibility: menuStyle.visibility,
      }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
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

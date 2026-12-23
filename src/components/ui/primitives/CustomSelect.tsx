import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { ChevronDownIcon as ChevronDown } from "@/components/ui/icons";

export interface CustomSelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
  /** Optional style applied to the option label (e.g. fontFamily preview). */
  style?: React.CSSProperties;
}

export interface CustomSelectGroup<T extends string = string> {
  label: string;
  options: CustomSelectOption<T>[];
}

export interface CustomSelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options?: CustomSelectOption<T>[];
  groups?: CustomSelectGroup<T>[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  title?: string;
  size?: "xs" | "sm" | "md";
  className?: string;
  menuClassName?: string;
  /** Optional custom renderer for the trigger's selected label. */
  renderValue?: (option: CustomSelectOption<T> | undefined) => React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<CustomSelectProps["size"]>, string> = {
  xs: "px-2 py-1 text-[11px] min-h-[26px]",
  sm: "px-2.5 py-1.5 text-xs min-h-[30px]",
  md: "px-3 py-2 text-xs min-h-[34px]",
};

export function CustomSelect<T extends string = string>({
  value,
  onChange,
  options,
  groups,
  placeholder,
  disabled = false,
  id,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  title,
  size = "sm",
  className = "",
  menuClassName = "",
  renderValue,
}: CustomSelectProps<T>) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});

  const flatOptions = useMemo<CustomSelectOption<T>[]>(() => {
    if (groups && groups.length > 0) {
      return groups.flatMap((g) => g.options);
    }
    return options ?? [];
  }, [groups, options]);

  const selectedIndex = useMemo(
    () => flatOptions.findIndex((opt) => opt.value === value),
    [flatOptions, value],
  );
  const selectedOption =
    selectedIndex >= 0 ? flatOptions[selectedIndex] : undefined;

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const estimatedMenuH = Math.min(264, flatOptions.length * 32 + 12);
    const spaceBelow = viewportH - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUpward = spaceBelow < estimatedMenuH && spaceAbove > spaceBelow;
    const minWidth = Math.max(rect.width, 120);
    const left = Math.max(8, Math.min(rect.left, viewportW - minWidth - 8));

    setMenuStyle({
      position: "fixed",
      left,
      width: minWidth,
      zIndex: 100000,
      ...(openUpward
        ? { bottom: viewportH - rect.top + 4 }
        : { top: rect.bottom + 4 }),
    });
  }, [flatOptions.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const handleReposition = () => updateMenuPosition();
    window.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    const el = menuRef.current?.querySelector<HTMLElement>(
      `[data-option-index="${highlightedIndex}"]`,
    );
    if (typeof el?.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, highlightedIndex]);

  const moveHighlight = useCallback(
    (delta: number) => {
      if (flatOptions.length === 0) return;
      let next = highlightedIndex;
      for (let step = 0; step < flatOptions.length; step++) {
        next = (next + delta + flatOptions.length) % flatOptions.length;
        if (!flatOptions[next]?.disabled) {
          setHighlightedIndex(next);
          return;
        }
      }
    },
    [flatOptions, highlightedIndex],
  );

  const commitOption = useCallback(
    (opt: CustomSelectOption<T>) => {
      if (opt.disabled) return;
      onChange(opt.value);
      setOpen(false);
      triggerRef.current?.focus();
    },
    [onChange],
  );

  const openMenu = useCallback(() => {
    if (disabled) return;
    setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  }, [disabled, selectedIndex]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    switch (event.key) {
      case "Enter":
      case " ":
        event.preventDefault();
        if (!open) {
          openMenu();
        } else if (highlightedIndex >= 0 && flatOptions[highlightedIndex]) {
          commitOption(flatOptions[highlightedIndex]);
        }
        break;
      case "ArrowDown":
        event.preventDefault();
        if (!open) openMenu();
        else moveHighlight(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) openMenu();
        else moveHighlight(-1);
        break;
      case "Home":
        if (open) {
          event.preventDefault();
          const first = flatOptions.findIndex((o) => !o.disabled);
          if (first >= 0) setHighlightedIndex(first);
        }
        break;
      case "End":
        if (open) {
          event.preventDefault();
          for (let i = flatOptions.length - 1; i >= 0; i--) {
            if (!flatOptions[i].disabled) {
              setHighlightedIndex(i);
              break;
            }
          }
        }
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
        break;
      case "Tab":
        if (open) setOpen(false);
        break;
      default:
        if (
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          const needle = event.key.toLowerCase();
          const start = Math.max(0, highlightedIndex + 1);
          const ordered = [
            ...flatOptions.slice(start).map((o, i) => ({ o, idx: start + i })),
            ...flatOptions.slice(0, start).map((o, i) => ({ o, idx: i })),
          ];
          const match = ordered.find(
            ({ o }) => !o.disabled && o.label.toLowerCase().startsWith(needle),
          );
          if (match) {
            setHighlightedIndex(match.idx);
            if (!open) onChange(match.o.value);
          }
        }
        break;
    }
  };

  let runningIndex = 0;

  const renderOptionRow = (opt: CustomSelectOption<T>, idx: number) => {
    const isSelected = opt.value === value;
    const isHighlighted = idx === highlightedIndex;
    return (
      <button
        key={`${opt.value}-${idx}`}
        type="button"
        role="option"
        aria-selected={isSelected}
        disabled={opt.disabled}
        data-option-index={idx}
        onMouseEnter={() => !opt.disabled && setHighlightedIndex(idx)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => commitOption(opt)}
        style={opt.style}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
          opt.disabled
            ? "text-text-muted/40 cursor-not-allowed"
            : isSelected
              ? "bg-accent-primary/15 text-accent-primary font-medium cursor-pointer"
              : isHighlighted
                ? "bg-surface-hover text-text-primary cursor-pointer"
                : "text-text-secondary hover:bg-surface-hover hover:text-text-primary cursor-pointer"
        }`}
      >
        <span className="truncate">{opt.label}</span>
        {isSelected && (
          <Check className="w-3.5 h-3.5 shrink-0 text-accent-primary" />
        )}
      </button>
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        title={title}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className={`inline-flex items-center justify-between gap-2 w-full bg-surface-input border border-border-default hover:border-border-hover focus-visible:border-accent-primary focus-visible:ring-1 focus-visible:ring-accent-primary/40 rounded-md text-text-primary outline-none transition-colors shadow-2xs ${
          SIZE_CLASSES[size]
        } ${disabled ? "opacity-45 cursor-not-allowed" : "cursor-pointer"} ${className}`}
      >
        <span className="truncate text-left" style={selectedOption?.style}>
          {renderValue
            ? renderValue(selectedOption)
            : (selectedOption?.label ?? placeholder ?? String(value ?? ""))}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-text-muted transition-transform duration-150 ${
            open ? "rotate-180 text-accent-primary" : ""
          }`}
        />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            style={menuStyle}
            className={`bg-surface-floating border border-border-default rounded-lg shadow-2xl py-1 max-h-64 overflow-y-auto select-none ${menuClassName}`}
          >
            {groups && groups.length > 0
              ? groups.map((group) => (
                  <div key={group.label} role="group" aria-label={group.label}>
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted/80">
                      {group.label}
                    </div>
                    {group.options.map((opt) => {
                      const idx = runningIndex++;
                      return renderOptionRow(opt, idx);
                    })}
                  </div>
                ))
              : flatOptions.map((opt, idx) => renderOptionRow(opt, idx))}
          </div>,
          document.body,
        )}
    </>
  );
}

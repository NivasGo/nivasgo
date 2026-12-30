"use client";

import { t, type Locale } from "@nivasgo/i18n";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

/** Phones: pickers open as bottom sheets below this width (sm, 40rem). */
export const PHONE_QUERY = "(max-width: 39.99rem)";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", onChange);
      return () => m.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Classes for a picker trigger: inside a search-bar segment or field box, an ::after layer stretches the tap area over
 * the whole box (a tap anywhere there opens it; the layout audit counts the box, 44px+).
 */
export const STRETCH =
  "[:is(.field-seg,.field-box)_&]:after:absolute [:is(.field-seg,.field-box)_&]:after:inset-0 [:is(.field-seg,.field-box)_&]:after:content-['']";

/** The element a picker lines up under: its search-bar segment or field box when it sits in one, else the trigger. */
export function anchorOf(trigger: HTMLElement | null): HTMLElement | null {
  return (trigger?.closest(".field-seg, .field-box") as HTMLElement | null) ?? trigger;
}

/**
 * Where a picker's choices open (docs/design/README.md "Pickers"): under its field as a rounded popover with a soft
 * shadow on tablets and laptops, and as a bottom sheet with a title on phones. Rendered in a portal so a label or a
 * clipped card around the field can't swallow clicks or cut it off. Esc and a tap outside close it; `onClose(true)`
 * asks the owner to put focus back on its trigger. `trap` keeps Tab inside (calendar, budget); without it Tab
 * closes the popover and moves on from the trigger, like a native select.
 */
export function PickerPanel({
  open,
  onClose,
  trigger,
  label,
  locale,
  children,
  trap = false,
  role = "dialog",
  minWidth,
  className = "",
}: {
  open: boolean;
  onClose: (restoreFocus: boolean) => void;
  trigger: RefObject<HTMLElement | null>;
  /** Names the dialog; the sheet's title on phones. */
  label: string;
  locale: Locale;
  children: ReactNode;
  trap?: boolean;
  /** "dialog" for panels with several controls; "presentation" when the child is itself a listbox. */
  role?: "dialog" | "presentation";
  /** Popover min width (CSS length); default the anchor's width. */
  minWidth?: string;
  className?: string;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  // The latest onClose without re-running the open effect (which moves focus) on every render.
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });

  // Popover: line up under the anchor (or above it when there is no room below), inside the viewport.
  useLayoutEffect(() => {
    if (!open || phone) return;
    const place = () => {
      const a = anchorOf(trigger.current);
      const p = panel.current;
      if (!a || !p) return;
      const r = a.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const w = p.offsetWidth;
      const h = p.offsetHeight;
      const left = Math.max(8, Math.min(r.left, vw - w - 8));
      const below = vh - r.bottom;
      const top = below < h + 12 && r.top > below ? Math.max(8, r.top - h - 6) : r.bottom + 6;
      setPos({ top, left, minWidth: minWidth ?? Math.min(r.width, vw - 16) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, phone, trigger, minWidth]);

  useEffect(() => {
    if (!open) return;
    // First focus: a child marked data-autofocus, else the first focusable control.
    const p = panel.current;
    const first =
      p?.querySelector<HTMLElement>("[data-autofocus]") ?? p?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus({ preventScroll: true });
    if (phone) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
    // A press outside the popover (and its trigger, which toggles itself) closes it without stealing focus.
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (p?.contains(target) || anchorOf(trigger.current)?.contains(target)) return;
      close.current(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, phone, trigger]);

  if (!open || typeof document === "undefined") return null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    if (e.key !== "Tab") return;
    if (!trap && !phone) {
      // Like a native select: close, and let this Tab move on from the trigger.
      trigger.current?.focus({ preventScroll: true });
      onClose(false);
      return;
    }
    const items = [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    if (items.length === 0) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey
      ? i <= 0
        ? items[items.length - 1]
        : items[i - 1]
      : i === items.length - 1
        ? items[0]
        : items[i + 1];
    e.preventDefault();
    next?.focus();
  };

  if (phone) {
    return createPortal(
      <div
        data-picker-panel
        className="fixed inset-0 z-50 flex flex-col justify-end"
        onKeyDown={onKeyDown}
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-scrim"
          onClick={() => onClose(true)}
        />
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          className={`relative flex max-h-[85dvh] flex-col rounded-t-panel bg-surface pb-[max(env(safe-area-inset-bottom),0.75rem)] shadow-float ${className}`}
        >
          <div aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-chip bg-line" />
          <SheetHeader
            title={label}
            locale={locale}
            onClose={() => onClose(true)}
            className="px-sp-md pb-1 pt-1"
          />
          <div className="min-h-0 overflow-y-auto px-1.5 pb-1">{children}</div>
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      ref={panel}
      data-picker-panel
      role={role}
      aria-label={role === "dialog" ? label : undefined}
      onKeyDown={onKeyDown}
      // Transparent, not hidden, until placed: a hidden panel could not take focus.
      style={pos ?? { top: 0, left: 0, opacity: 0 }}
      className={`fixed z-50 max-h-[min(26rem,70vh)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-field border border-line bg-surface p-1.5 shadow-float ${className}`}
    >
      {children}
    </div>,
    document.body,
  );
}

/** A bottom sheet's first row: its title and Close. */
export function SheetHeader({
  title,
  locale,
  onClose,
  className = "",
}: {
  title: string;
  locale: Locale;
  onClose: () => void;
  className?: string;
}) {
  return (
    <div className={`flex shrink-0 items-center justify-between gap-sp-sm ${className}`}>
      <p className="text-value font-semibold text-ink">{title}</p>
      <button
        type="button"
        onClick={onClose}
        className="-mr-2 flex min-h-11 items-center rounded-chip px-3 text-small font-semibold text-ink hover:bg-surface-subtle"
      >
        {t(locale, "sheet.close")}
      </button>
    </div>
  );
}

/** The chevron at the end of every picker trigger; turns when open. */
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

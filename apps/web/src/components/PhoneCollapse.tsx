"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Chevron } from "@/components/FilterChip";

/**
 * Below 768px the search bar folds into one compact row (the place searched and a count of the filters set), so the
 * first result shows on the first screen; a tap opens the stacked bar. From 768px the bar is always open and the
 * row is hidden. The chips under it stay visible (one sideways-scrolling row).
 */
export function PhoneCollapse({
  label,
  hint,
  children,
}: {
  /** What is searched ("Madhapur", or "Search" when nothing is). */
  label: string;
  /** The filters set ("Filters · 2"), if any. */
  hint?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        data-testid="search-summary"
        onClick={() => setOpen(!open)}
        className="flex min-h-field w-full items-center gap-sp-sm rounded-search border border-line-input bg-surface px-sp-md text-left md:hidden"
      >
        <Icon name="search" size={18} />
        <span className="min-w-0 flex-1 truncate text-value">{label}</span>
        {hint && <span className="shrink-0 text-small text-ink-muted">{hint}</span>}
        <Chevron open={open} />
      </button>
      <div className={`${open ? "flex" : "hidden"} flex-col gap-sp-md md:flex`}>{children}</div>
    </>
  );
}

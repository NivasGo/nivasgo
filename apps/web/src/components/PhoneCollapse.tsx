"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Chevron } from "@/components/FilterChip";

/**
 * Below 1024px the search bar folds into one compact row (place · who · move-in · budget, with "Edit"), so the
 * first result shows on the first screen; a tap opens the stacked bar. From 1024px the bar is always open and the
 * row is hidden. The chips under it stay visible (one sideways-scrolling row).
 */
export function PhoneCollapse({
  label,
  sub,
  editLabel,
  children,
}: {
  /** What is searched ("Madhapur", or "Search" when nothing is). */
  label: string;
  /** A second, smaller line under it (the result count). */
  sub?: string | null;
  /** Accessible name of the edit affordance ("Edit search"). */
  editLabel: string;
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
        className="flex min-h-field w-full items-center gap-sp-sm rounded-search border border-line-input bg-surface px-sp-md text-left lg:hidden"
      >
        <Icon name="search" size={18} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-small font-semibold leading-snug text-ink">{label}</span>
          {sub && <span className="text-label text-ink-muted">{sub}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-small font-semibold text-ink">
          {editLabel}
          <Chevron open={open} />
        </span>
      </button>
      <div className={`${open ? "flex" : "hidden"} flex-col gap-sp-md lg:flex`}>{children}</div>
    </>
  );
}

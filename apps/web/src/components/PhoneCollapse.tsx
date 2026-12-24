"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Chevron } from "@/components/FilterChip";

/**
 * Below 768px the search bar folds into one compact row (place · who · move-in · budget, with "Edit"), so the
 * first result shows on the first screen; a tap opens the stacked bar. From 768px the bar is always open and the
 * row is hidden. The chips under it stay visible (one sideways-scrolling row).
 */
export function PhoneCollapse({
  label,
  editLabel,
  children,
}: {
  /** What is searched ("Madhapur", or "Search" when nothing is). */
  label: string;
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
        className="flex min-h-field w-full items-center gap-sp-sm rounded-search border border-line-input bg-surface px-sp-md text-left md:hidden"
      >
        <Icon name="search" size={18} />
        <span className="min-w-0 flex-1 text-small leading-snug text-ink">{label}</span>
        <span className="flex shrink-0 items-center gap-1 text-small font-semibold text-ink">
          {editLabel}
          <Chevron open={open} />
        </span>
      </button>
      <div className={`${open ? "flex" : "hidden"} flex-col gap-sp-md md:flex`}>{children}</div>
    </>
  );
}

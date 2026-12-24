"use client";

import type { CSSProperties, FormEvent, ReactNode } from "react";
import { Icon } from "@/components/icons";

/**
 * The search bar (docs/design/README.md "Search bar, chips and fields"): ONE rounded container holding the
 * segments (Where · Who's staying · Move-in · Budget), all the same height with thin dividers, and the Search
 * button integrated at its end. Phones: one card of stacked rows in the same style, then a full-width Search
 * button; tablets: two columns; from 64rem one row. Sizes, radii and spacing come from the tokens (ui-tokens
 * `searchbar` utilities), nothing is fixed in px.
 */
export function SearchBar({
  children,
  onSubmit,
  searchLabel,
  columns,
  pending = false,
  elevated = false,
  className = "",
}: {
  /** <SearchSegment>s. */
  children: ReactNode;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  /** The button's text ("Search"). */
  searchLabel: string;
  /** Widths of the segments in the one-row layout, as a CSS grid template ("1.6fr 1fr 1fr 1fr"). */
  columns?: string;
  pending?: boolean;
  /** A soft shadow (the home hero card), else flat (the results page). */
  elevated?: boolean;
  className?: string;
}) {
  return (
    <form
      role="search"
      onSubmit={onSubmit}
      className={`searchbar ${elevated ? "shadow-card" : ""} ${className}`}
      style={columns ? ({ "--sb-cols": columns } as CSSProperties) : undefined}
    >
      <div className="searchbar-segments">{children}</div>
      <div className="border-t border-line p-sp-md lg:border-t-0 lg:p-0 lg:pl-sp-xs">
        <button
          type="submit"
          disabled={pending}
          className="flex min-h-button w-full items-center justify-center gap-2 rounded-field bg-ink px-sp-lg text-value font-semibold text-surface hover:bg-ink-hover disabled:opacity-60 lg:min-h-[calc(var(--nv-control-field)_-_0.5rem)] lg:w-auto lg:rounded-bar"
        >
          <Icon name="search" size={18} />
          {searchLabel}
        </button>
      </div>
    </form>
  );
}

/**
 * One segment of the search bar: a small muted label above the value. The whole segment is the label, so a tap
 * anywhere focuses its control. Controls use the `field-control` class.
 */
export function SearchSegment({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <label htmlFor={htmlFor} className="field-seg">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

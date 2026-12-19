"use client";

import { useState, type ReactNode } from "react";

/**
 * Below 768px the search box and filter chips fold behind one button, so the first result shows on the
 * first screen. From 768px the content is always open and the button is hidden.
 */
export function PhoneCollapse({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-11 items-center gap-2 rounded-chip border border-line-input bg-surface px-4 font-semibold text-ink md:hidden"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M4 6h16M7 12h10M10 18h4" />
        </svg>
        {label}
        <span aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      <div className={`${open ? "flex" : "hidden"} flex-col gap-3 md:flex`}>{children}</div>
    </>
  );
}

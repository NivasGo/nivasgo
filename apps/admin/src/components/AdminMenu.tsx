"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * Phones (below 768px; Srini, 2026-12-07): a Menu button in the header opens the console's sections as a
 * full-screen grouped menu. Choosing a section, Close or Escape closes it.
 */
export function AdminMenu({
  label,
  closeLabel,
  children,
}: {
  label: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="flex min-h-11 items-center gap-2 rounded-chip border border-line-input px-3 font-medium text-ink md:hidden"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
        {label}
      </button>
      {open && (
        <div
          className="fixed inset-0 z-40 flex flex-col gap-4 overflow-y-auto bg-surface p-4 md:hidden"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("a")) setOpen(false);
          }}
        >
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-11 rounded-chip border border-line-input px-4 font-medium text-ink"
            >
              {closeLabel}
            </button>
          </div>
          {children}
        </div>
      )}
    </>
  );
}

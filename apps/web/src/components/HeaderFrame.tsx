"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** Sticky white header (h-header: 3.5rem phones, 4rem laptops, 4.5rem on large screens); the bottom line appears once the page scrolls. */
export function HeaderFrame({ children }: { children: ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header
      className={`sticky top-0 z-30 border-b bg-surface transition-colors print:hidden ${
        scrolled ? "border-line" : "border-transparent"
      }`}
    >
      {children}
    </header>
  );
}

/**
 * Phone menu: a menu button that opens a full-height sheet (native <dialog>: focus stays inside, Escape
 * closes). The sheet holds the nav, city, language, Log in and Sign up. Following a link closes it.
 */
export function MobileMenu({
  label,
  closeLabel,
  children,
}: {
  label: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
        className="flex size-11 items-center justify-center rounded-chip text-ink hover:bg-surface-subtle"
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>
      <dialog
        ref={ref}
        aria-label={label}
        onClick={(e) => {
          // Backdrop clicks and link clicks close the sheet.
          if (e.target === ref.current || (e.target as HTMLElement).closest("a"))
            ref.current?.close();
        }}
        className="m-0 ml-auto h-dvh max-h-none w-[min(22.5rem,100vw)] max-w-none bg-surface p-0 text-ink backdrop:bg-scrim"
      >
        <div className="flex h-full flex-col gap-2 overflow-y-auto px-5 py-4">
          <div className="flex justify-end">
            <button
              type="button"
              aria-label={closeLabel}
              onClick={() => ref.current?.close()}
              className="flex size-11 items-center justify-center rounded-chip hover:bg-surface-subtle"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}

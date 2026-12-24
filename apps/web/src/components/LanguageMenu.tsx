"use client";

import { localeNames, locales, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";

const COOKIE = "nivasgo-locale";

function rememberLocale(l: Locale) {
  document.cookie = `${COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
}

/**
 * Language menu: globe + current language + chevron; English, తెలుగు, हिन्दी (any number of languages).
 * The choice goes in a cookie and server components re-render in that language. The only language
 * control on a page (header, or the mobile menu sheet).
 */
export function LanguageMenu({
  current,
  label,
  block = false,
  compact = false,
  outline = false,
}: {
  current: Locale;
  label: string;
  block?: boolean;
  /** Below 768px show the globe and chevron only (the owner console's phone header). */
  compact?: boolean;
  /** A bordered pill (log in and sign up pages); on the dark phone header it turns white-on-ink. */
  outline?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const choose = (l: Locale) => {
    setOpen(false);
    if (l === current) return;
    rememberLocale(l);
    start(() => router.refresh());
  };

  return (
    <div ref={ref} className={`relative ${block ? "w-full" : ""}`}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${label}: ${localeNames[current]}`}
        disabled={pending}
        onClick={() => setOpen((o) => !o)}
        className={`flex min-h-11 items-center gap-2 rounded-chip px-3 text-small font-medium ${
          outline
            ? "border border-on-ink-border text-surface hover:bg-on-ink-line lg:border-line lg:text-ink lg:hover:bg-surface-subtle"
            : "text-ink hover:bg-surface-subtle"
        } ${block ? "w-full border border-line" : ""}`}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
        </svg>
        <span lang={current} className={compact ? "sr-only md:not-sr-only" : undefined}>
          {localeNames[current]}
        </span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className={block ? "ml-auto" : ""}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul
          id={id}
          role="menu"
          aria-label={label}
          className={`absolute z-40 mt-2 min-w-44 rounded-card border border-line bg-surface p-1 shadow-float ${
            block ? "left-0 right-0" : "right-0"
          }`}
        >
          {locales.map((l) => (
            <li key={l} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={l === current}
                lang={l}
                onClick={() => choose(l)}
                className={`flex min-h-11 w-full items-center justify-between rounded-control px-3 text-left text-ink hover:bg-surface-subtle ${
                  l === current ? "font-semibold" : ""
                }`}
              >
                {localeNames[l]}
                {l === current && (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                  >
                    <path d="M5 12l5 5 9-10" />
                  </svg>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

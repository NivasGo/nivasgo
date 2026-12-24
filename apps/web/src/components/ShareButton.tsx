"use client";

import { useState } from "react";

/** Native share sheet where available, else copies the link. */
export function ShareButton({
  label,
  copiedLabel,
  title,
  variant = "button",
}: {
  variant?: "button" | "icon";
  label: string;
  copiedLabel: string;
  title: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        const url = window.location.href.split("?")[0] ?? window.location.href;
        try {
          if (navigator.share) {
            await navigator.share({ title, url });
            return;
          }
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        } catch {
          /* dismissed */
        }
      }}
      aria-label={variant === "icon" ? label : undefined}
      title={variant === "icon" ? label : undefined}
      className={
        variant === "icon"
          ? "flex size-11 items-center justify-center rounded-full bg-surface/90 text-ink"
          : "flex h-11 items-center rounded-control border border-line-input bg-surface px-3 md:h-9"
      }
    >
      {variant === "icon" ? (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 15V3m0 0L8 7m4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
        </svg>
      ) : null}
      <span aria-live="polite" className={variant === "icon" ? "sr-only" : undefined}>
        {copied ? copiedLabel : variant === "icon" ? "" : label}
      </span>
    </button>
  );
}

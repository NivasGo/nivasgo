"use client";

import { useState } from "react";

/** Native share sheet where available, else copies the link. */
export function ShareButton({
  label,
  copiedLabel,
  title,
}: {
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
      className="flex h-11 items-center rounded-control border border-line-input bg-surface px-3 md:h-9"
    >
      <span aria-live="polite">{copied ? copiedLabel : label}</span>
    </button>
  );
}

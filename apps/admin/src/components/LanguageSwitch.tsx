"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { localeNames, type Locale } from "@nivasgo/i18n";

// The console's own cookie (lib/locale.ts): the public site's language choice never carries over.
const COOKIE = "nivasgo-admin-locale";

/** EN / తెలుగు switch. Stores the choice in a cookie; server components re-render in that language. */
export function LanguageSwitch({
  current,
  label,
  onDark = false,
}: {
  current: Locale;
  label: string;
  /** A white outline pill, for the dark log in page. */
  onDark?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const next: Locale = current === "en" ? "te" : "en";

  return (
    <button
      type="button"
      aria-label={`${label}: ${localeNames[next]}`}
      lang={next}
      disabled={pending}
      onClick={() => {
        document.cookie = `${COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
        startTransition(() => router.refresh());
      }}
      className={
        onDark
          ? "min-h-11 rounded-chip border border-on-ink-border px-4 text-surface hover:bg-on-ink-line"
          : "min-h-11 rounded-control px-2 text-ink hover:text-ink"
      }
    >
      {localeNames[next]}
    </button>
  );
}

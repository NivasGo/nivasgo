"use client";

import { t, type Locale } from "@nivasgo/i18n";
import { useState } from "react";

/** Error boundary for every page: plain message + retry, in the visitor's language. */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  const [locale] = useState<Locale>(() =>
    typeof document !== "undefined" && /(?:^|;\s*)nivasgo-locale=te/.test(document.cookie)
      ? "te"
      : "en",
  );
  return (
    <main id="main" className="mx-auto flex max-w-[35rem] flex-col items-start gap-3 px-4 py-16">
      <h1 className="type-h1">{t(locale, "error.pageTitle")}</h1>
      <p role="alert" className="text-ink-muted">
        {t(locale, "search.error")}
      </p>
      <button
        type="button"
        onClick={reset}
        className="h-11 rounded-chip bg-ink px-5 font-semibold text-surface hover:bg-ink-hover"
      >
        {t(locale, "retry")}
      </button>
    </main>
  );
}

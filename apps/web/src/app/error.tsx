"use client";

import { t, type Locale } from "@nivasgo/i18n";
import { useState } from "react";
import { StatusPage, statusButton } from "@/components/StatusPage";

/**
 * Error boundary for every page: a plain message, Try again, Go to home, Search places, and a reference
 * code support can look up (the server error digest, which is in the server log; a client-side error gets
 * a short local code instead). No error message or stack is shown: it could contain personal data.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [locale] = useState<Locale>(() =>
    typeof document !== "undefined" && /(?:^|;\s*)nivasgo-locale=te/.test(document.cookie)
      ? "te"
      : "en",
  );
  const [reference] = useState(
    () => error.digest ?? `C-${Date.now().toString(36).slice(-6).toUpperCase()}`,
  );
  return (
    <StatusPage
      locale={locale}
      icon="alert"
      title={t(locale, "error.pageTitle")}
      body={t(locale, "status.errorBody")}
      reference={reference}
      action={
        <button type="button" onClick={reset} className={statusButton}>
          {t(locale, "status.tryAgain")}
        </button>
      }
    />
  );
}

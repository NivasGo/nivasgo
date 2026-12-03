import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/Logo";

/**
 * The 404 and error pages (docs/design/README.md "Status pages"): the logo, an icon, a plain-words
 * message, "Go to home" and "Search places". The error page adds "Try again" (as `action`) and a reference
 * code. No API calls here: it must render even when the API or a data fetch is what failed.
 */
export function StatusPage({
  locale,
  icon,
  title,
  body,
  action,
  reference,
}: {
  locale: Locale;
  icon: "search" | "alert";
  title: string;
  body: string;
  action?: ReactNode;
  reference?: string;
}) {
  const outline =
    "flex h-12 items-center justify-center rounded-chip border border-line-input bg-surface px-6 font-semibold text-ink no-underline hover:bg-surface-subtle hover:text-ink";
  const solid =
    "flex h-12 items-center justify-center rounded-chip bg-ink px-6 font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface";
  return (
    <div className="flex min-h-dvh flex-col bg-surface-subtle">
      <header className="border-b border-line bg-surface">
        <div className="page flex h-header items-center">
          <Link href="/" className="flex min-h-11 items-center no-underline" aria-label="NivasGo">
            <Logo />
          </Link>
        </div>
      </header>
      <main id="main" className="page flex flex-1 items-center justify-center py-section">
        <div className="flex w-full max-w-[36rem] flex-col items-center gap-5 rounded-panel border border-line bg-surface px-6 py-10 text-center md:px-12 md:py-14">
          <span
            aria-hidden="true"
            className="flex size-16 items-center justify-center rounded-chip bg-surface-subtle text-ink"
          >
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              {icon === "search" ? (
                <>
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5M8.5 11h5" />
                </>
              ) : (
                <>
                  <path d="M12 3 2 20h20L12 3Z" strokeLinejoin="round" />
                  <path d="M12 10v4M12 17.5v.01" strokeLinecap="round" />
                </>
              )}
            </svg>
          </span>
          <h1 className="type-h2">{title}</h1>
          <p className="max-w-[28rem] text-lead text-ink-muted">{body}</p>
          <div className="mt-2 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
            {action}
            <Link href="/" className={action ? outline : solid}>
              {t(locale, "notFound.home")}
            </Link>
            <Link href="/search" className={outline}>
              {t(locale, "status.searchPlaces")}
            </Link>
          </div>
          {reference && (
            <p className="text-small text-ink-muted">
              {t(locale, "status.reference")}{" "}
              <code className="rounded-control bg-surface-subtle px-2 py-1 font-semibold text-ink">
                {reference}
              </code>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

export const statusButton =
  "flex h-12 items-center justify-center rounded-chip bg-ink px-6 font-semibold text-surface hover:bg-ink-hover";

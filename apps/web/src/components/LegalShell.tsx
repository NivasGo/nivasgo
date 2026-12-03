import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { PublicShell } from "@/components/PublicShell";
import { LEGAL_UPDATED, legalReviewed } from "@/lib/legal";

// A legal date needs the year ("2 Dec 2026"), in IST.
const UPDATED = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
}).format(LEGAL_UPDATED);

const NAV = [
  { href: "/legal/terms", key: "legal.nav.terms" },
  { href: "/legal/privacy", key: "legal.nav.privacy" },
  { href: "/legal/refunds", key: "legal.nav.refunds" },
  { href: "/legal/grievance", key: "legal.nav.grievance" },
] as const;

/** Frame of the legal pages: the list of documents, the draft notice until counsel signs off, the version. */
export function LegalShell({
  locale,
  city,
  active,
  title,
  version,
  children,
}: {
  locale: Locale;
  city: string;
  active: string;
  title: string;
  version?: string;
  children: ReactNode;
}) {
  return (
    <PublicShell locale={locale} city={city}>
      <div className="mx-auto flex max-w-[53.75rem] flex-col gap-4 px-4 py-8 sm:px-6">
        <nav aria-label={t(locale, "legal.nav.title")}>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-small">
            {NAV.map((n) => (
              <li key={n.href}>
                <Link
                  href={n.href}
                  aria-current={n.href === active ? "page" : undefined}
                  className={`flex min-h-11 items-center ${
                    n.href === active ? "font-semibold text-ink" : "text-ink"
                  }`}
                >
                  {t(locale, n.key)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <h1 className="type-h1">{title}</h1>
        {!legalReviewed() && (
          <p role="note" className="rounded-md bg-warn-bg p-3 text-small text-warn-text">
            {t(locale, "legal.draft")}
          </p>
        )}
        {version && (
          <p className="text-small text-ink-muted">
            {t(locale, "legal.version", { version, date: UPDATED })}
          </p>
        )}
        {children}
        <p className="border-t border-line pt-4 text-small text-ink-muted">
          {t(locale, "legal.contact")}
        </p>
      </div>
    </PublicShell>
  );
}

import { COMPANY, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { CompanyDetails } from "@/components/CompanyDetails";
import { Icon } from "@/components/icons";
import { PrintButtons } from "@/components/PrintButtons";
import { PublicShell } from "@/components/PublicShell";
import { LEGAL_UPDATED, LEGAL_VERSION, legalReviewed } from "@/lib/legal";

// A legal date needs the year ("2 Dec 2026"), in IST, in the screen's language.
const updated = (locale: Locale) =>
  new Intl.DateTimeFormat(`${locale}-IN`, {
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
  { href: "/delete-account", key: "deleteAccount.footer" },
] as const;

export type LegalSection = { id: string; title: string };

/**
 * Frame of the legal pages (section 3f): the document switcher, a contents list that sticks while scrolling
 * (a dropdown on phones), and a 46rem reading column with the draft notice, the version and date, the
 * "Summary in plain words" box, Print and Download PDF, and at the end who runs NivasGo (company details). Every
 * page shows the same version and date unless one is given. Printing leaves out the site header, footer and
 * contents list.
 */
export function LegalShell({
  locale,
  city,
  active,
  title,
  version = LEGAL_VERSION,
  sections = [],
  summary = [],
  children,
}: {
  locale: Locale;
  city: string;
  active: string;
  title: string;
  version?: string;
  sections?: LegalSection[];
  summary?: MessageKey[];
  children: ReactNode;
}) {
  const toc = sections.length > 0 && (
    <ol className="flex flex-col">
      {sections.map((s, i) => (
        <li key={s.id}>
          <a
            href={`#${s.id}`}
            className="flex min-h-11 items-center gap-2 py-1 text-small text-ink-muted no-underline hover:text-ink"
          >
            <span className="w-5 shrink-0 tabular-nums">{i + 1}.</span>
            {s.title}
          </a>
        </li>
      ))}
    </ol>
  );
  return (
    <PublicShell locale={locale} city={city}>
      <div className="page flex flex-col gap-6 py-8 md:py-12">
        <nav aria-label={t(locale, "legal.nav.title")} className="print:hidden">
          <ul className="flex flex-wrap gap-2">
            {NAV.map((n) => (
              <li key={n.href}>
                <Link
                  href={n.href}
                  aria-current={n.href === active ? "page" : undefined}
                  className={`flex h-11 items-center rounded-chip border px-4 text-small no-underline ${
                    n.href === active
                      ? "border-ink bg-ink font-semibold text-surface hover:text-surface"
                      : "border-line-input bg-surface text-ink hover:bg-surface-subtle"
                  }`}
                >
                  {t(locale, n.key)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grid gap-8 lg:grid-cols-[15rem_minmax(0,46rem)] lg:gap-12">
          {toc ? (
            <aside className="print:hidden">
              <details className="group rounded-card border border-line lg:hidden">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 font-semibold [&::-webkit-details-marker]:hidden">
                  {t(locale, "legal.toc")}
                  <Icon
                    name="chevron-down"
                    size={18}
                    className="shrink-0 text-ink-muted transition-transform group-open:rotate-180"
                  />
                </summary>
                <div className="px-4 pb-3">{toc}</div>
              </details>
              <nav
                aria-label={t(locale, "legal.toc")}
                className="sticky top-[calc(var(--spacing-header)+1.5rem)] hidden lg:block"
              >
                <p className="pb-2 text-label text-ink">{t(locale, "legal.toc")}</p>
                {toc}
              </nav>
            </aside>
          ) : (
            <span className="hidden lg:block" />
          )}
          <article className="flex min-w-0 flex-col gap-5">
            {!legalReviewed() && (
              <p role="note" className="rounded-control bg-warn-bg p-3 text-small text-warn-text">
                {t(locale, "legal.draft")}
              </p>
            )}
            <header className="flex flex-col gap-2">
              <h1 className="type-h1">{title}</h1>
              <p className="text-small text-ink-muted">
                {t(locale, "legal.version", { version, date: updated(locale) })}
              </p>
            </header>
            {summary.length > 0 && (
              <section
                aria-labelledby="summary-h"
                className="flex flex-col gap-3 rounded-card bg-surface-subtle p-5"
              >
                <h2 id="summary-h" className="type-h3">
                  {t(locale, "legal.summaryTitle")}
                </h2>
                <ul className="flex list-disc flex-col gap-1.5 pl-5">
                  {summary.map((k) => (
                    <li key={k}>{t(locale, k)}</li>
                  ))}
                </ul>
                <p className="text-small text-ink-muted">{t(locale, "legal.summaryNote")}</p>
              </section>
            )}
            <PrintButtons
              labels={{
                print: t(locale, "legal.print"),
                pdf: t(locale, "legal.downloadPdf"),
                hint: t(locale, "legal.pdfHint"),
              }}
            />
            <div className="flex flex-col gap-6 text-value leading-[1.65]">{children}</div>
            <div className="flex flex-col gap-3 border-t border-line pt-4">
              <CompanyDetails locale={locale} />
              <p className="text-small text-ink-muted">
                {t(locale, "legal.contact", { email: COMPANY.email })}
              </p>
            </div>
          </article>
        </div>
      </div>
    </PublicShell>
  );
}

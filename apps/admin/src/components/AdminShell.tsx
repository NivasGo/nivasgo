import type { Me } from "@nivasgo/api-client";
import { COMPANY, errorMessage, indiaYear, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { IdleLogout } from "./IdleLogout";
import { LanguageSwitch } from "./LanguageSwitch";
import { Logo } from "./Logo";
import { AdminMenu } from "./AdminMenu";
import { GROUPS, SECTIONS, canOpen, isOfficerOnly } from "@/lib/admin";

/** The console's sections in their groups, as 44px links (sidebar and phone menu). */
function SectionList({
  locale,
  sections,
  current,
  idPrefix,
}: {
  locale: Locale;
  sections: typeof SECTIONS;
  current?: string;
  idPrefix: string;
}) {
  return (
    <nav aria-label={t(locale, "admin.nav.label")} className="flex flex-col gap-3">
      {GROUPS.map((g) => {
        const items = sections.filter((s) => s.group === g.id);
        if (items.length === 0) return null;
        const headingId = `${idPrefix}-${g.id}`;
        return (
          <div key={g.id} className="flex flex-col gap-1">
            {g.label && (
              <p id={headingId} className="px-3 text-label font-semibold text-ink-muted">
                {t(locale, g.label)}
              </p>
            )}
            <ul aria-labelledby={g.label ? headingId : undefined} className="flex flex-col gap-1">
              {items.map((s) => (
                <li key={s.href}>
                  <Link
                    href={s.href}
                    aria-current={current === s.href ? "page" : undefined}
                    className={`flex min-h-11 items-center rounded-control border-l-[3px] px-3 py-1 text-small break-words no-underline ${
                      current === s.href
                        ? "border-ink bg-surface-subtle font-semibold text-ink"
                        : "border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink"
                    }`}
                  >
                    {t(locale, s.label)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/**
 * Admin chrome: white sidebar (active item on surface-subtle with an ink bar) with the sections this person's roles open
 * (docs/design/screens/admin/Verification.dc.html), and "every action is logged" on every page. Police and
 * officials get the Authority portal chrome instead (authority-navy, docs/design/screens/admin/Authority.dc.html).
 * From 768px the sections sit in a grouped sidebar; phones get a header with a Menu button that opens the same
 * groups full screen (Srini, 2026-12-07; docs/design/README.md "Console navigation").
 */
export function AdminShell({
  locale,
  children,
  user,
  current,
  title,
  error,
}: {
  locale: Locale;
  children: ReactNode;
  user?: Me;
  current?: string;
  title?: string;
  error?: string | null;
}) {
  const sections = user ? SECTIONS.filter((s) => canOpen(user, s.href)) : [];
  const officer = !!user && isOfficerOnly(user);
  const who = user && (
    <p className="text-small text-ink-muted">
      {user.name ?? `••${user.phone.slice(-4)}`} ·{" "}
      {user.grants
        .map((g) => g.role)
        .filter((r) => r !== "tenant")
        .join(", ")}{" "}
      {user.mfa.qa_off ? "" : "· TOTP ✓"}
    </p>
  );
  const brand = (
    <div className="flex items-center gap-2">
      <Logo height={26} />
      <span className="text-small text-ink-muted">
        {officer ? t(locale, "authp.portal") : "Admin"}
      </span>
    </div>
  );
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <header className="flex items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2 md:hidden">
        {brand}
        {sections.length > 0 && (
          <AdminMenu label={t(locale, "header.menu")} closeLabel={t(locale, "header.closeMenu")}>
            {who}
            <SectionList locale={locale} sections={sections} current={current} idPrefix="menu" />
          </AdminMenu>
        )}
      </header>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-3 overflow-y-auto border-r border-line bg-surface p-4 text-ink md:flex xl:w-64 xl:p-5">
        {brand}
        {who}
        {sections.length > 0 && (
          <SectionList locale={locale} sections={sections} current={current} idPrefix="side" />
        )}
      </aside>
      <main className="mx-auto flex w-full min-w-0 max-w-[75rem] flex-1 flex-col gap-4 p-5 md:p-8">
        {user && <IdleLogout />}
        {user?.mfa.qa_off && (
          <p
            role="status"
            data-testid="totp-off-banner"
            className="self-start rounded-chip border border-warn bg-warn-bg px-3 py-1 text-small font-semibold text-warn-text"
          >
            {t(locale, "admin.totpOff")}
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="rounded-control bg-warn-bg px-3 py-2 text-small text-warn-text">
            {t(locale, officer ? "authp.loggedNotice" : "admin.loggedNotice")}
          </p>
          <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
        </div>
        {title && <h1 className="type-h2">{title}</h1>}
        {error && (
          <p role="alert" className="rounded-card border border-danger bg-surface p-3 text-danger">
            {errorMessage(locale, error)}
          </p>
        )}
        {children}
        <p className="mt-auto pt-6 text-small text-ink-muted">
          {t(locale, "footer.copyright", { year: indiaYear(), company: COMPANY.legalName })}
        </p>
      </main>
    </div>
  );
}

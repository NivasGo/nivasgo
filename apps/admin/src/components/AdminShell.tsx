import type { Me } from "@nivasgo/api-client";
import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { IdleLogout } from "./IdleLogout";
import { LanguageSwitch } from "./LanguageSwitch";
import { Logo } from "./Logo";
import { NavTabs } from "./NavTabs";
import { SECTIONS, canOpen, isOfficerOnly } from "@/lib/admin";

/**
 * Admin chrome: white sidebar (active item on surface-subtle with an ink bar) with the sections this person's roles open
 * (docs/design/screens/admin/Verification.dc.html), and "every action is logged" on every page. Police and
 * officials get the Authority portal chrome instead (authority-navy, docs/design/screens/admin/Authority.dc.html).
 * Phones and tablets (below lg) get a top bar with a scrolling tab row instead of the sidebar, like the owner console.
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
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside className="flex flex-col gap-3 border-b border-line bg-surface p-4 text-ink lg:min-h-dvh lg:w-64 lg:border-b-0 lg:border-r lg:p-5">
        <div className="flex items-center gap-2">
          <Logo height={26} />
          <span className="text-small text-ink-muted">
            {officer ? t(locale, "authp.portal") : "Admin"}
          </span>
        </div>
        {user && (
          <p className="text-small text-ink-muted">
            {user.name ?? `••${user.phone.slice(-4)}`} ·{" "}
            {user.grants
              .map((g) => g.role)
              .filter((r) => r !== "tenant")
              .join(", ")}{" "}
            {user.mfa.qa_off ? "" : "· TOTP ✓"}
          </p>
        )}
        {sections.length > 0 && (
          <nav aria-label={t(locale, "admin.nav.label")}>
            <NavTabs>
              {sections.map((s) => (
                <li key={s.href} className="shrink-0">
                  <Link
                    href={s.href}
                    aria-current={current === s.href ? "page" : undefined}
                    className={`flex min-h-11 items-center rounded-control border-l-[3px] px-3 text-small no-underline ${
                      current === s.href
                        ? "border-ink bg-surface-subtle font-semibold text-ink"
                        : "border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink"
                    }`}
                  >
                    {t(locale, s.label)}
                  </Link>
                </li>
              ))}
            </NavTabs>
          </nav>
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
      </main>
    </div>
  );
}

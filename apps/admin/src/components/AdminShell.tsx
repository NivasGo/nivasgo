import type { Me } from "@nivasgo/api-client";
import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { IdleLogout } from "./IdleLogout";
import { LanguageSwitch } from "./LanguageSwitch";
import { SECTIONS, canOpen, isOfficerOnly } from "@/lib/admin";

/**
 * Admin chrome: admin-ink sidebar with the sections this person's roles open
 * (docs/design/screens/admin/Verification.dc.html), and "every action is logged" on every page. Police and
 * officials get the Authority portal chrome instead (authority-navy, docs/design/screens/admin/Authority.dc.html).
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
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className={`flex flex-col gap-3 p-4 text-surface md:w-64 md:p-5 bg-ink`}>
        <div className="flex items-center gap-2">
          <span className="size-7 rounded-control bg-accent" aria-hidden />
          <b className="text-lead">NivasGo</b>
          <span className="text-small text-on-ink-muted">
            {officer ? t(locale, "authp.portal") : "Admin"}
          </span>
        </div>
        {user && (
          <p className="text-small text-on-ink-muted">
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
            <ul className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
              {sections.map((s) => (
                <li key={s.href} className="shrink-0">
                  <Link
                    href={s.href}
                    aria-current={current === s.href ? "page" : undefined}
                    className={`flex min-h-11 items-center rounded-control px-3 text-surface no-underline ${
                      current === s.href ? "bg-surface/15 font-semibold" : "hover:bg-surface/10"
                    }`}
                  >
                    {t(locale, s.label)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </aside>
      <main className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-8">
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
        {title && <h1 className="type-h3">{title}</h1>}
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

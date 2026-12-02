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
      <aside
        className={`flex flex-col gap-3 p-4 text-ground md:w-64 md:p-5 ${officer ? "bg-authority-navy" : "bg-admin-ink"}`}
      >
        <div className="flex items-center gap-2">
          <span className="size-7 rounded-control bg-teal-700" aria-hidden />
          <b className="text-[18px]">NivasGo</b>
          <span className="text-[11px] text-[#C9D2DD]">
            {officer ? t(locale, "authp.portal") : "Admin"}
          </span>
        </div>
        {user && (
          <p className="text-[11px] text-[#A9AEB6]">
            {user.name ?? `••${user.phone.slice(-4)}`} ·{" "}
            {user.grants
              .map((g) => g.role)
              .filter((r) => r !== "tenant")
              .join(", ")}{" "}
            · TOTP ✓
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
                    className={`flex min-h-11 items-center rounded-control px-3 text-ground no-underline ${
                      current === s.href ? "bg-ground/15 font-semibold" : "hover:bg-ground/10"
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
        <div className="flex items-center justify-between gap-3">
          <p className="rounded-control bg-warn-bg px-3 py-2 text-caption text-warn-text">
            {t(locale, officer ? "authp.loggedNotice" : "admin.loggedNotice")}
          </p>
          <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
        </div>
        {title && <h1 className="text-[22px] font-bold">{title}</h1>}
        {error && (
          <p
            role="alert"
            className="rounded-card-sm border border-danger bg-ground p-3 text-danger"
          >
            {errorMessage(locale, error)}
          </p>
        )}
        {children}
      </main>
    </div>
  );
}

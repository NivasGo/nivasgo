import { t, type Locale } from "@nivasgo/i18n";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/login/actions";
import { LanguageMenu } from "@/components/LanguageMenu";
import { Logo } from "@/components/Logo";
import { Icon } from "@/components/icons";
import { OWNER_NAV_COOKIE, OwnerSidebar } from "@/components/owner/OwnerSidebar";
import { PropertySwitcher } from "@/components/owner/PropertySwitcher";
import { bottomNavFor, navGroupsFor, type OwnerSection } from "@/components/owner/nav";
import type { OwnerContext } from "@/lib/owner";

export type { OwnerSection } from "@/components/owner/nav";

/**
 * Owner console chrome (Srini, 2026-12-07; docs/design/README.md "Owner console navigation"):
 * - from 768px a grouped sidebar (Daily, Money, Residents, Property, Team & account), icons only on tablets until
 *   opened, always open from 1280;
 * - below 768px a bottom bar (Today · Money · Residents · Tasks · More; staff: Bed map · Tasks · Complaints ·
 *   Account), More opening the full grouped menu;
 * - at every size a slim header with the property switcher (name and chevron) and the language.
 */
export async function OwnerShell({
  ctx,
  locale,
  active,
  badge,
  children,
}: {
  ctx: OwnerContext;
  locale: Locale;
  /** None for pages outside the menu (Add property, from the property switcher). */
  active?: OwnerSection;
  badge?: Partial<Record<OwnerSection, number>>;
  children: ReactNode;
}) {
  const who = { isOwner: ctx.isOwner, canManage: ctx.canManage };
  const groups = navGroupsFor(who).map((g) => ({
    id: g.id,
    label: t(locale, g.label),
    items: g.items.map((n) => ({
      id: n.id,
      href: n.href,
      label: t(locale, n.label),
      icon: n.icon,
      badge: badge?.[n.id],
      current: active === n.id,
    })),
  }));
  const bottom = bottomNavFor(who, active);
  const open = (await cookies()).get(OWNER_NAV_COOKIE)?.value === "open";
  const menuLabel = t(locale, "oc.menu");
  return (
    <div className="flex min-h-dvh bg-surface">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-40 focus:bg-surface focus:p-2"
      >
        {t(locale, "nav.skipToContent")}
      </a>
      <OwnerSidebar
        label={menuLabel}
        groups={groups}
        initialOpen={open}
        showLabels={t(locale, "oc.nav.showLabels")}
        hideLabels={t(locale, "oc.nav.hideLabels")}
        bottom={
          <form action={logoutAction}>
            <button
              type="submit"
              className="min-h-11 w-full rounded-chip border border-line-input px-3 font-medium text-ink hover:bg-surface-subtle"
            >
              {t(locale, "logout")}
            </button>
          </form>
        }
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex min-h-14 items-center gap-2 md:gap-6 border-b border-line bg-surface px-3 md:px-8">
          {/* From 768 the logo leads the header (the sidebar keeps its height for the menu). */}
          <Link href="/" className="hidden min-h-11 shrink-0 items-center md:flex">
            <Logo height={24} />
          </Link>
          {ctx.properties.length > 0 ? (
            <PropertySwitcher
              properties={ctx.properties.map((p) => ({
                id: p.id,
                name: p.name,
                locality: p.locality,
              }))}
              current={ctx.property?.id ?? ""}
              label={t(locale, "oc.switchProperty")}
              add={
                ctx.isOwner
                  ? { href: "/owner/properties/new", label: t(locale, "oc.addProperty") }
                  : undefined
              }
            />
          ) : (
            <Link href="/" className="flex min-h-11 items-center md:hidden">
              <Logo height={24} />
            </Link>
          )}
          <span className="ms-auto flex shrink-0 items-center">
            <LanguageMenu current={locale} label={t(locale, "language.switch")} />
          </span>
        </header>
        <main
          id="main"
          className="mx-auto flex w-full min-w-0 max-w-[75rem] flex-1 flex-col gap-5 p-5 pb-28 md:p-8 [&_[id]]:scroll-mt-20"
        >
          {children}
        </main>
      </div>
      <nav
        aria-label={menuLabel}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="grid grid-flow-col auto-cols-fr">
          {bottom.map((n) => (
            <li key={n.id} className="min-w-0">
              <Link
                href={n.href}
                aria-current={n.current ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1 text-center text-label leading-tight no-underline ${
                  n.current ? "font-semibold text-ink" : "text-ink-muted hover:text-ink"
                }`}
              >
                <Icon name={n.icon} size={22} className="shrink-0" />
                <span className="max-w-full break-words">{t(locale, n.label)}</span>
                {n.current && <span aria-hidden className="h-0.5 w-6 rounded-chip bg-ink" />}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

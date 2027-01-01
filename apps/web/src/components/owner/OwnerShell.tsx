import { requestsWaiting } from "@nivasgo/api-client";
import { COMPANY, indiaYear, t, type Locale } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { logoutAction } from "@/app/login/actions";
import { LanguageMenu } from "@/components/LanguageMenu";
import { Logo } from "@/components/Logo";
import { Icon } from "@/components/icons";
import { OWNER_NAV_COOKIE, OwnerSidebar } from "@/components/owner/OwnerSidebar";
import { PropertySwitcher } from "@/components/owner/PropertySwitcher";
import { ToastHost } from "@/components/owner/Toast";
import { bottomNavFor, navGroupsFor, type OwnerSection } from "@/components/owner/nav";
import type { OwnerContext } from "@/lib/owner";

export type { OwnerSection } from "@/components/owner/nav";

/**
 * Owner console chrome (Srini, 2026-12-07; docs/design/README.md "Owner console navigation"):
 * - from 768px a grouped sidebar (Daily, Money, Residents, Property, Team & account), icons only on tablets until
 *   opened, always open from 1280; rows 40px, the sidebar scrolls when they don't fit;
 * - below 768px a bottom bar (Today · Money · Residents · Tasks · More; staff: Bed map · Tasks · Complaints ·
 *   Account), More opening the full grouped menu; the Residents tab and Requests carry the waiting requests;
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
  /** None for pages outside the menu. */
  active?: OwnerSection;
  badge?: Partial<Record<OwnerSection, number>>;
  children: ReactNode;
}) {
  const who = { isOwner: ctx.isOwner, canManage: ctx.canManage };
  // Requests waiting for an answer, on Requests (sidebar, More) and the Residents tab (Srini, 2026-12-07). Owners
  // and wardens only: staff can't open Requests, so they get no count at all (not a 0). A failed count shows none.
  const waiting =
    ctx.canManage && ctx.property
      ? ((
          await requestsWaiting({
            client: await sessionClient(WEB_SESSION),
            query: { property_id: ctx.property.id },
          }).catch(() => ({ data: undefined }))
        ).data?.waiting ?? badge?.requests)
      : undefined;
  const badges = { ...badge, requests: waiting };
  const groups = navGroupsFor(who).map((g) => ({
    id: g.id,
    label: t(locale, g.label),
    items: g.items.map((n) => ({
      id: n.id,
      href: n.href,
      label: t(locale, n.label),
      icon: n.icon,
      badge: badges[n.id],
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
              className="min-h-11 w-full rounded-chip px-3 text-start font-medium text-ink-muted hover:bg-surface-subtle hover:text-ink"
            >
              {t(locale, "logout")}
            </button>
          </form>
        }
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex min-h-14 items-center gap-2 border-b border-line bg-surface px-3 md:gap-6 md:px-8">
          {/* The brand leads the header at every width (Srini, item 5: "logo in the phone header"). */}
          <Link href="/" aria-label="NivasGo" className="flex min-h-11 shrink-0 items-center">
            <Logo height={22} />
          </Link>
          {ctx.properties.length > 0 && (
            <>
              <span aria-hidden className="h-6 w-px shrink-0 bg-line" />
              <PropertySwitcher
                properties={ctx.properties.map((p) => ({
                  id: p.id,
                  name: p.name,
                  locality: p.locality,
                }))}
                current={ctx.property?.id ?? ""}
                label={t(locale, "oc.switchProperty")}
                locale={locale}
                add={
                  ctx.isOwner
                    ? { href: "/owner/properties/new", label: t(locale, "oc.addProperty") }
                    : undefined
                }
              />
            </>
          )}
          <span className="ms-auto flex shrink-0 items-center">
            {/* Phones: the globe only (the language's name is in its label), so the property name has room. */}
            <LanguageMenu current={locale} label={t(locale, "language.switch")} compact />
          </span>
        </header>
        <main
          id="main"
          className="mx-auto flex w-full min-w-0 max-w-[75rem] flex-1 flex-col gap-5 p-5 pb-28 md:p-8 [&_[id]]:scroll-mt-20"
        >
          {/* Keyed by property: switching property remounts the screen, so no form keeps the previous property's
              values (useState starts from props only once) and a save can never write them to the new one. */}
          <Fragment key={ctx.property?.id ?? "none"}>{children}</Fragment>
          <p className="mt-auto pt-6 text-small text-ink-muted print:hidden">
            {t(locale, "footer.copyright", { year: indiaYear(), company: COMPANY.legalName })}
          </p>
        </main>
      </div>
      <ToastHost />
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
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-center text-label leading-tight no-underline ${
                  n.current ? "font-semibold text-ink" : "text-ink-muted hover:text-ink"
                }`}
              >
                {/* The current tab's icon sits on the brand's coral tint (Srini, item 5). */}
                <span
                  className={`relative flex h-8 w-14 items-center justify-center rounded-chip ${
                    n.current ? "bg-accent-tint text-accent-text" : ""
                  }`}
                >
                  <Icon name={n.icon} size={22} className="shrink-0" />
                  {n.id === "residents" && waiting ? (
                    <span
                      data-testid="residents-badge"
                      className="absolute -top-1.5 left-8 min-w-5 rounded-chip bg-accent-text px-1.5 text-center text-label font-semibold text-surface ring-2 ring-surface"
                    >
                      {waiting}
                      <span className="sr-only">
                        {" "}
                        · {t(locale, "oc.badge.waiting", { count: waiting })}
                      </span>
                    </span>
                  ) : null}
                </span>
                <span className="max-w-full">{t(locale, n.label)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

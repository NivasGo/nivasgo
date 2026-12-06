import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { PasswordPrompt } from "@/components/auth/PasswordPrompt";
import Link from "next/link";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/login/actions";
import { LanguageMenu } from "@/components/LanguageMenu";
import { Logo } from "@/components/Logo";
import { OwnerTabs } from "@/components/owner/OwnerTabs";
import { PropertySwitcher } from "@/components/owner/PropertySwitcher";
import type { OwnerContext } from "@/lib/owner";

export type OwnerSection =
  | "dashboard"
  | "tasks"
  | "complaints"
  | "beds"
  | "requests"
  | "residents"
  | "payments"
  | "book"
  | "staff"
  | "listing"
  | "reviews"
  | "rooms"
  | "compliance"
  | "team"
  | "reports"
  | "billing"
  | "account";

const NAV: {
  id: OwnerSection;
  href: string;
  label: MessageKey;
  manage?: boolean;
  owner?: boolean;
}[] = [
  { id: "dashboard", href: "/owner", label: "oc.nav.dashboard", manage: true },
  // Every operator role: staff see the tasks assigned to them (docs/adr/0032 §3).
  { id: "tasks", href: "/owner/tasks", label: "oc.nav.tasks" },
  // Every operator role: staff see the complaints assigned to them, room and bed only (docs/adr/0032 §4).
  { id: "complaints", href: "/owner/complaints", label: "oc.nav.complaints" },
  { id: "beds", href: "/owner/beds", label: "oc.nav.beds" },
  { id: "requests", href: "/owner/requests", label: "owner.requestsTitle", manage: true },
  { id: "residents", href: "/owner/residents", label: "oc.nav.residents", manage: true },
  { id: "payments", href: "/owner/payments", label: "payments", manage: true },
  { id: "book", href: "/owner/book", label: "oc.nav.book", manage: true },
  { id: "listing", href: "/owner/listing", label: "oc.nav.listing", manage: true },
  { id: "reviews", href: "/owner/reviews", label: "oc.nav.reviews", manage: true },
  { id: "rooms", href: "/owner/rooms", label: "oc.nav.rooms", manage: true },
  { id: "compliance", href: "/owner/compliance", label: "oc.nav.compliance", manage: true },
  { id: "staff", href: "/owner/staff", label: "oc.nav.staff", owner: true },
  { id: "team", href: "/owner/team", label: "oc.nav.team", owner: true },
  { id: "reports", href: "/owner/reports", label: "oc.nav.reports", owner: true },
  { id: "billing", href: "/owner/billing", label: "oc.nav.billing", owner: true },
  // Every operator role: contact details, password and authenticator, inside the console (not /account).
  { id: "account", href: "/owner/account", label: "account.title" },
];

/** Owner console chrome: white sidebar (active item on surface-subtle with an ink bar), property switcher. */
export function OwnerShell({
  ctx,
  locale,
  active,
  badge,
  hidePasswordPrompt = false,
  children,
}: {
  ctx: OwnerContext;
  locale: Locale;
  active: OwnerSection;
  badge?: Partial<Record<OwnerSection, number>>;
  /** The Account page holds the password form itself. */
  hidePasswordPrompt?: boolean;
  children: ReactNode;
}) {
  const items = NAV.filter((n) => (n.owner ? ctx.isOwner : n.manage ? ctx.canManage : true));
  return (
    <div className="flex min-h-dvh flex-col bg-surface xl:flex-row">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-surface focus:p-2"
      >
        {t(locale, "nav.skipToContent")}
      </a>
      <nav
        aria-label={t(locale, "oc.menu")}
        className="flex flex-col gap-4 border-b border-line bg-surface p-4 text-ink xl:min-h-dvh xl:w-64 xl:border-b-0 xl:border-r xl:p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/"
            className="flex min-h-11 items-center gap-2 text-ink no-underline hover:text-ink"
          >
            <Logo height={26} />
            {/* Phones: the header row holds the logo, language and Log out; the role label returns from sm. */}
            <span className="hidden text-small text-ink-muted sm:inline">
              {t(locale, "role.owner")}
            </span>
          </Link>
          {/* Phones and tablets: language and Log out sit in the header row, out of the way. */}
          <span className="flex shrink-0 items-center xl:hidden">
            <LanguageMenu current={locale} label={t(locale, "language.switch")} />
            <form action={logoutAction}>
              <button
                type="submit"
                className="min-h-11 whitespace-nowrap rounded-chip px-2 text-small font-medium text-ink underline-offset-4 hover:bg-surface-subtle hover:underline"
              >
                {t(locale, "logout")}
              </button>
            </form>
          </span>
        </div>
        {ctx.properties.length > 0 && (
          <PropertySwitcher
            properties={ctx.properties.map((p) => ({
              id: p.id,
              name: p.name,
              locality: p.locality,
            }))}
            current={ctx.property?.id ?? ""}
            label={t(locale, "oc.switchProperty")}
          />
        )}
        <OwnerTabs>
          {items.map((n) => (
            <li key={n.id} className="shrink-0">
              <Link
                href={n.href}
                aria-current={active === n.id ? "page" : undefined}
                className={`flex min-h-11 items-center justify-between gap-2 rounded-control px-3 text-small no-underline ${
                  active === n.id
                    ? "border-l-[3px] border-ink bg-surface-subtle font-semibold text-ink"
                    : "border-l-[3px] border-transparent text-ink-muted hover:bg-surface-subtle hover:text-ink"
                }`}
              >
                {t(locale, n.label)}
                {badge?.[n.id] ? (
                  <span className="rounded-chip bg-accent px-2 text-label text-ink">
                    {badge[n.id]}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </OwnerTabs>
        <div className="hidden flex-col gap-2 xl:mt-auto xl:flex">
          <span className="rounded-control">
            <LanguageMenu current={locale} label={t(locale, "language.switch")} />
          </span>
          <form action={logoutAction}>
            <button
              type="submit"
              className="min-h-11 w-full rounded-chip border border-line-input px-3 font-medium text-ink hover:bg-surface-subtle"
            >
              {t(locale, "logout")}
            </button>
          </form>
        </div>
      </nav>
      <main
        id="main"
        className="mx-auto flex w-full min-w-0 max-w-[75rem] flex-1 flex-col gap-5 p-5 md:p-8"
      >
        {ctx.user.password_prompt && !hidePasswordPrompt && (
          <PasswordPrompt locale={locale} href="/owner/account#password" />
        )}
        {children}
      </main>
    </div>
  );
}

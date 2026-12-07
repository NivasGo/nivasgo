import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { logoutAction } from "@/app/login/actions";
import { Icon } from "@/components/icons";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { navGroupsFor } from "@/components/owner/nav";
import { PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.more"), robots: { index: false, follow: false } };
}

/**
 * More (phones; Srini, 2026-12-07): the whole owner menu on one screen, in the sidebar's groups, each item a
 * full-width 48px row, then Log out. Wardens and staff see only their items.
 */
export default async function OwnerMorePage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/more");
  const groups = navGroupsFor({ isOwner: ctx.isOwner, canManage: ctx.canManage });
  return (
    <OwnerShell ctx={ctx} locale={locale} active="more">
      <PageHeader title={t(locale, "oc.nav.more")} />
      <nav aria-label={t(locale, "oc.nav.more")} className="flex flex-col gap-5">
        {groups.map((g) => (
          <section key={g.id} aria-labelledby={`more-${g.id}`} className="flex flex-col gap-1">
            <h2 id={`more-${g.id}`} className="text-small font-semibold text-ink-muted">
              {t(locale, g.label)}
            </h2>
            <ul className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface">
              {g.items.map((n) => (
                <li key={n.id}>
                  <Link
                    href={n.href}
                    className="flex min-h-12 items-center gap-3 px-4 py-2 text-ink no-underline hover:bg-surface-subtle"
                  >
                    <Icon name={n.icon} className="shrink-0 text-ink-muted" />
                    <span className="min-w-0 flex-1 break-words">{t(locale, n.label)}</span>
                    <Icon name="chevron-right" size={18} className="shrink-0 text-ink-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
      <form action={logoutAction}>
        <button
          type="submit"
          className="min-h-12 w-full rounded-chip border border-line-input px-3 font-medium text-ink hover:bg-surface-subtle"
        >
          {t(locale, "logout")}
        </button>
      </form>
    </OwnerShell>
  );
}

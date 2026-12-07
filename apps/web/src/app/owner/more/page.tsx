import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { logoutAction } from "@/app/login/actions";
import { Icon } from "@/components/icons";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { navGroupsFor } from "@/components/owner/nav";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.more"), robots: { index: false, follow: false } };
}

/**
 * More (phones; Srini, 2026-12-07): the rest of the owner menu on one screen, in the sidebar's groups, as tiles
 * three across (icon over the name, which wraps, never cut), then Log out. Today, Residents and Tasks are tabs of
 * the bottom bar and not repeated. Wardens and staff see only their items.
 */
export default async function OwnerMorePage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/more");
  // The bottom bar's own tabs (Today, Residents, Tasks) are not repeated here.
  const tabs = new Set(["dashboard", "residents", "tasks"]);
  const groups = navGroupsFor({ isOwner: ctx.isOwner, canManage: ctx.canManage })
    .map((g) => ({ ...g, items: g.items.filter((i) => !ctx.canManage || !tabs.has(i.id)) }))
    .filter((g) => g.items.length > 0);
  return (
    <OwnerShell ctx={ctx} locale={locale} active="more">
      <h1 className="sr-only">{t(locale, "oc.nav.more")}</h1>
      <nav aria-label={t(locale, "oc.nav.more")} className="flex flex-col gap-4">
        {groups.map((g) => (
          <section key={g.id} aria-labelledby={`more-${g.id}`} className="flex flex-col gap-1">
            <h2 id={`more-${g.id}`} className="text-small font-semibold text-ink-muted">
              {t(locale, g.label)}
            </h2>
            <ul className="grid grid-cols-3 gap-2">
              {g.items.map((n) => (
                <li key={n.id} className="min-w-0">
                  <Link
                    href={n.href}
                    className="flex min-h-18 h-full flex-col items-center justify-center gap-1 rounded-card border border-line bg-surface px-1 py-2 text-center text-small leading-tight text-ink no-underline hover:bg-surface-subtle"
                  >
                    <Icon name={n.icon} className="shrink-0 text-ink-muted" />
                    <span className="max-w-full break-words">{t(locale, n.label)}</span>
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

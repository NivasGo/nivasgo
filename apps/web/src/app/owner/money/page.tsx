import { bookSummary, ownerToday } from "@nivasgo/api-client";
import { formatPaise, monthBehindText, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Icon } from "@/components/icons";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { navGroupsFor } from "@/components/owner/nav";
import { Alert, Card, IconTile, Kpi, PageHeader, btn, panel } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.money"), robots: { index: false, follow: false } };
}

/**
 * Money (the phone bottom bar's second tab; Srini, 2026-12-07): "So far this month" and Pending rent first, Record
 * rent and Add expense, then Payments, Income & expenses and Reports (owners). Figures come from the same API as
 * Income & expenses and Today; nothing is computed here.
 */
export default async function OwnerMoneyPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/money");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const headers = p ? { "x-operator-id": p.operator_id } : undefined;
  const [summary, day] = p
    ? await Promise.all([
        bookSummary({ client, headers, query: { property_id: p.id } }),
        ownerToday({ client, query: { property_id: p.id } }),
      ])
    : [{ data: undefined }, { data: undefined }];
  const s = summary.data;
  const rent = day.data?.rent;
  const links =
    navGroupsFor({ isOwner: ctx.isOwner, canManage: ctx.canManage }).find((g) => g.id === "money")
      ?.items ?? [];

  return (
    <OwnerShell ctx={ctx} locale={locale} active="money">
      <PageHeader title={t(locale, "oc.nav.money")} sub={p?.name} />
      {p && (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-3">
          <Link href="/owner/payments#record" className={btn.brand}>
            <Icon name="rupee" size={18} className="shrink-0" />
            {t(locale, "today.short.recordRent")}
          </Link>
          <Link href="/owner/book/add?direction=out" className={`${btn.secondary} gap-2`}>
            <Icon name="wallet" size={18} className="shrink-0 text-accent-text" />
            {t(locale, "today.short.addExpense")}
          </Link>
        </div>
      )}
      {p && !s ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : s ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* "So far this month" (Srini, 2026-12-07): behind shows in red as an amount with a plain sentence and
              its reasons from the figures, never "-₹". */}
          <div data-testid="money-so-far" className={`flex flex-col gap-1 ${panel}`}>
            <span className="flex items-center gap-2 text-small font-medium text-ink-muted">
              <IconTile name="chart" size="sm" />
              {t(locale, "money.soFar")}
            </span>
            <b
              className={`type-h2 tabular-nums ${s.month_totals.profit_paise < 0 ? "text-danger" : "text-ink"}`}
            >
              {s.month_totals.profit_paise < 0
                ? t(locale, "money.loss", {
                    amount: formatPaise(Math.abs(s.month_totals.profit_paise)),
                  })
                : formatPaise(s.month_totals.profit_paise)}
            </b>
            {s.month_totals.profit_paise < 0 && (
              <span className="font-medium text-danger">
                {monthBehindText(locale, {
                  profitPaise: s.month_totals.profit_paise,
                  salariesPaidOn: s.month_salaries_paid_on,
                  pendingRentPaise: rent?.pending_rent_paise,
                })}
              </span>
            )}
            <span className="text-small text-ink-muted">
              {t(locale, "book.received")} {formatPaise(s.month_totals.in_paise)} ·{" "}
              {t(locale, "book.spent")} {formatPaise(s.month_totals.out_paise)}
            </span>
          </div>
          {rent && (
            <Kpi
              label={t(locale, "oc.kpi.pending")}
              icon="rupee"
              value={<span className="tabular-nums">{formatPaise(rent.pending_rent_paise)}</span>}
              tone={rent.pending_rent_paise > 0 ? "warn" : undefined}
              detail={t(
                locale,
                rent.residents_with_pending === 1
                  ? "oc.kpi.pendingDetailOne"
                  : "oc.kpi.pendingDetail",
                {
                  count: rent.residents_with_pending,
                  due: formatPaise(rent.rent_due_this_month_paise),
                },
              )}
            />
          )}
        </div>
      ) : null}
      <Card>
        <p className="text-small text-ink-muted">{t(locale, "oc.money.help")}</p>
        <ul className="flex flex-col divide-y divide-line">
          {links.map((n) => (
            <li key={n.id}>
              <Link
                href={n.href}
                className="flex min-h-14 items-center gap-3 py-2 font-medium text-ink no-underline hover:text-ink-hover"
              >
                <IconTile name={n.icon} />
                <span className="min-w-0 flex-1 break-words">{t(locale, n.label)}</span>
                <Icon name="chevron-right" size={18} className="shrink-0 text-ink-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </OwnerShell>
  );
}

import { bookSummary, listBookRows } from "@nivasgo/api-client";
import { formatPaise, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BookNav, ScopeSwitch } from "@/components/owner/BookNav";
import { BookRowItem, PeriodPicker } from "@/components/owner/BookParts";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, EmptyState, Kpi, PageHeader } from "@/components/owner/ui";
import { dayText, periodRange } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "book.deposits.title"), robots: { index: false, follow: false } };
}

/**
 * Deposits held (docs/adr/0032 §1): kept apart from income. The figure and the movements come from the rent
 * ledger (move-in, move-out); they are changed there, never here.
 */
export default async function BookDepositsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book/deposits");
  if (!ctx.canManage) redirect("/owner/beds");
  const sp = await searchParams;
  const all = sp.all === "1" || !ctx.property;
  const p = ctx.property;
  const operatorId = p?.operator_id ?? "";
  const headers = operatorId ? { "x-operator-id": operatorId } : undefined;
  const range = periodRange(sp.period, sp.from, sp.to);
  const client = await sessionClient(WEB_SESSION);
  const propertyId = all ? undefined : p?.id;
  const [summary, rows] = await Promise.all([
    bookSummary({ client, headers, query: { property_id: propertyId } }),
    listBookRows({
      client,
      headers,
      query: {
        property_id: propertyId,
        start: range.start,
        end: range.end,
        deposits: true,
        limit: 100,
      },
    }),
  ]);
  const keep: Record<string, string> = all ? { all: "1" } : {};
  const sum = (src: string) =>
    (rows.data?.items ?? [])
      .filter((r) => r.source === src)
      .reduce((a, r) => a + r.amount_paise, 0);

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader
        title={t(locale, "book.deposits.title")}
        sub={all ? t(locale, "book.allProperties") : p?.name}
      />
      <BookNav locale={locale} active="deposits" isOwner={ctx.isOwner} />
      {ctx.properties.length > 1 && (
        <ScopeSwitch locale={locale} href="/owner/book/deposits" all={all} propertyName={p?.name} />
      )}
      {!summary.data || !rows.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Kpi
              label={t(locale, "book.depositsHeld")}
              value={
                <span className="tabular-nums">
                  {formatPaise(summary.data.deposits_held_paise)}
                </span>
              }
              detail={t(locale, "book.depositsHelp")}
            />
            <Kpi
              label={t(locale, "book.cat.deposit_received")}
              value={<span className="tabular-nums">{formatPaise(sum("deposit_received"))}</span>}
              detail={`${dayText(locale, range.start)} – ${dayText(locale, range.end)}`}
            />
            <Kpi
              label={t(locale, "book.cat.deposit_refund")}
              value={<span className="tabular-nums">{formatPaise(sum("deposit_refund"))}</span>}
              detail={`${t(locale, "book.cat.deposit_deduction")}: ${formatPaise(sum("deposit_deduction"))}`}
            />
          </div>
          <Card title={t(locale, "book.deposits.movements")}>
            <p className="text-small text-ink-muted">{t(locale, "book.deposits.help")}</p>
            <PeriodPicker
              locale={locale}
              base="/owner/book/deposits"
              period={range.period}
              start={range.start}
              end={range.end}
              keep={keep}
            />
            {rows.data.items.length === 0 ? (
              <EmptyState text={t(locale, "book.deposits.none")} />
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {rows.data.items.map((r) => (
                  <BookRowItem
                    key={`${r.source}:${r.source_id}`}
                    row={r}
                    locale={locale}
                    all={all}
                  />
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </OwnerShell>
  );
}

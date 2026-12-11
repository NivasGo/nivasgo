import { bookSummary, listBookRows } from "@nivasgo/api-client";
import { errorMessage, formatPaise, profitText, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BookNav, ScopeSwitch } from "@/components/owner/BookNav";
import { BookRowItem, PeriodPicker } from "@/components/owner/BookParts";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, EmptyState, Kpi, PageHeader, btn } from "@/components/owner/ui";
import { dayText, differenceText, periodRange } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "book.title"), robots: { index: false, follow: false } };
}

/**
 * Income & expenses (docs/adr/0032 §1): one property's book with cash and bank balances, deposits held apart,
 * this month's profit, bills to pay, and every row (the book's own entries and rent-ledger money, linked to
 * its receipt). Owners and wardens; wardens don't reverse, manage categories or see reports.
 */
export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book");
  if (!ctx.canManage) redirect("/owner/beds");
  const sp = await searchParams;
  const all = sp.all === "1" || !ctx.property;
  const p = ctx.property;
  const operatorId = p?.operator_id ?? "";
  const headers = operatorId ? { "x-operator-id": operatorId } : undefined;
  const range = periodRange(sp.period, sp.from, sp.to);
  const client = await sessionClient(WEB_SESSION);
  const propertyId = all ? undefined : p?.id;
  const cursor = sp.cursor && /^[\w.-]{1,400}$/.test(sp.cursor) ? sp.cursor : undefined;
  const [summary, rows] = await Promise.all([
    bookSummary({ client, headers, query: { property_id: propertyId } }),
    listBookRows({
      client,
      headers,
      query: {
        property_id: propertyId,
        start: range.start,
        end: range.end,
        limit: 50,
        cursor,
      },
    }),
  ]);
  const s = summary.data;
  // This month is still running: a loss is "so far".
  const month = profitText(locale, s?.month_totals.profit_paise ?? 0, true);
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const keep: Record<string, string> = all ? { all: "1" } : {};
  const nextHref = rows.data?.next_cursor
    ? `/owner/book?${new URLSearchParams({
        ...keep,
        period: range.period,
        ...(range.period === "range" ? { from: range.start, to: range.end } : {}),
        cursor: rows.data.next_cursor,
      }).toString()}`
    : null;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader
        title={t(locale, "book.title")}
        sub={all ? t(locale, "book.allProperties") : p?.name}
        actions={
          p ? (
            <>
              <Link href="/owner/book/add?direction=out" className={btn.brand}>
                {t(locale, "book.addExpense")}
              </Link>
              <Link href="/owner/book/add?direction=in" className={btn.secondary}>
                {t(locale, "book.addIncome")}
              </Link>
            </>
          ) : undefined
        }
      />
      {sp.done === "saved" && sp.ref && /^MB-[A-Z0-9]{6}$/.test(sp.ref) && (
        <Alert tone="ok">{t(locale, "book.saved", { ref: sp.ref })}</Alert>
      )}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      <BookNav locale={locale} active="book" isOwner={ctx.isOwner} />
      {ctx.properties.length > 1 && (
        <ScopeSwitch locale={locale} href="/owner/book" all={all} propertyName={p?.name} />
      )}
      {!s || !rows.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi
              label={t(locale, "book.cash")}
              icon="wallet"
              value={<span className="tabular-nums">{formatPaise(s.cash.balance_paise)}</span>}
              detail={
                s.last_count
                  ? `${t(locale, "book.lastCount", {
                      date: dayText(locale, s.last_count.counted_on),
                      amount: formatPaise(s.last_count.counted_paise),
                    })} · ${differenceText(locale, s.last_count.difference_paise)}`
                  : s.cash.opening_as_of
                    ? t(locale, "book.openingFrom", {
                        amount: formatPaise(s.cash.opening_paise),
                        date: dayText(locale, s.cash.opening_as_of),
                      })
                    : t(locale, "book.noOpening")
              }
            />
            <Kpi
              label={t(locale, "book.bank")}
              icon="card"
              value={<span className="tabular-nums">{formatPaise(s.bank.balance_paise)}</span>}
              detail={
                s.bank.opening_as_of
                  ? t(locale, "book.openingFrom", {
                      amount: formatPaise(s.bank.opening_paise),
                      date: dayText(locale, s.bank.opening_as_of),
                    })
                  : t(locale, "book.noOpening")
              }
            />
            <Kpi
              label={t(locale, "book.depositsHeld")}
              icon="shield"
              value={<span className="tabular-nums">{formatPaise(s.deposits_held_paise)}</span>}
              detail={t(locale, "book.depositsHelp")}
            />
            {/* A loss reads as on Money (owner walk fixes 2026-12-07): "So far this month", the amount in red
                without a minus, "Spent more than received so far". */}
            <Kpi
              testId="book-month-profit"
              label={
                month.loss
                  ? t(locale, "money.soFar")
                  : `${t(locale, "book.profit")} · ${t(locale, "book.thisMonth")}`
              }
              icon="chart"
              tone={month.loss ? "danger" : undefined}
              value={<span className="tabular-nums">{month.amount}</span>}
              detail={
                <>
                  {month.sentence && (
                    <span className="block font-medium text-danger">{month.sentence}</span>
                  )}
                  {`${t(locale, "book.received")} ${formatPaise(s.month_totals.in_paise)} · ${t(
                    locale,
                    "book.spent",
                  )} ${formatPaise(s.month_totals.out_paise)}`}
                </>
              }
            />
          </div>
          <p className="text-small text-ink-muted tabular-nums">
            {t(locale, "book.todayLine", {
              in: formatPaise(s.today_totals.in_paise),
              out: formatPaise(s.today_totals.out_paise),
            })}
          </p>
          {s.bills_open > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-warn-bg px-3 py-2 text-warn-text">
              <span className="tabular-nums">
                {t(locale, "book.billsOpen", {
                  count: s.bills_open,
                  amount: formatPaise(s.bills_open_paise),
                })}
              </span>
              <Link
                href="/owner/book/bills"
                className="inline-flex min-h-11 items-center font-semibold text-warn-text"
              >
                {t(locale, "book.billsSee")}
              </Link>
            </div>
          )}
          <Card title={t(locale, "book.entries")}>
            <PeriodPicker
              locale={locale}
              base="/owner/book"
              period={range.period}
              start={range.start}
              end={range.end}
              keep={keep}
            />
            <p className="text-small text-ink-muted">
              {dayText(locale, range.start)} – {dayText(locale, range.end)}
            </p>
            {rows.data.items.length === 0 ? (
              <EmptyState
                text={t(locale, "book.none")}
                action={
                  p ? (
                    <Link href="/owner/book/add?direction=out" className={btn.secondary}>
                      {t(locale, "book.addExpense")}
                    </Link>
                  ) : undefined
                }
              />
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
            {nextHref && (
              <Link href={nextHref} className={`${btn.secondary} self-start`}>
                {t(locale, "book.more")}
              </Link>
            )}
          </Card>
        </>
      )}
    </OwnerShell>
  );
}

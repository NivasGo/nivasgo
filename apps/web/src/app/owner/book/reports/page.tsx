import { bookReport } from "@nivasgo/api-client";
import { formatPaise, profitText, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BookNav, ScopeSwitch } from "@/components/owner/BookNav";
import { PeriodPicker } from "@/components/owner/BookParts";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, EmptyState, Kpi, PageHeader, StatusPill, btn } from "@/components/owner/ui";
import { categoryText, dayText, periodRange, todayIst } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "book.reports.title"), robots: { index: false, follow: false } };
}

/**
 * Reports (docs/adr/0032 §1): received, spent and profit (deposits not counted) for today, this month, last month
 * or a range; per category and per property; CSV and PDF downloads (audit-logged by the API). Owners only.
 */
export default async function BookReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book/reports");
  if (!ctx.isOwner) redirect("/owner/book");
  const sp = await searchParams;
  const all = sp.all === "1" || !ctx.property;
  const p = ctx.property;
  const operatorId = p?.operator_id ?? "";
  const range = periodRange(sp.period, sp.from, sp.to);
  const propertyId = all ? undefined : p?.id;
  const { data: r } = await bookReport({
    client: await sessionClient(WEB_SESSION),
    headers: operatorId ? { "x-operator-id": operatorId } : undefined,
    query: { property_id: propertyId, start: range.start, end: range.end },
  });
  // A range that includes today is still running: a loss there is "so far".
  const running = range.end >= todayIst();
  const total = profitText(locale, r?.totals.profit_paise ?? 0, running);
  const keep: Record<string, string> = all ? { all: "1" } : {};
  const download = (kind: "csv" | "pdf") =>
    `/owner/book/reports/export?${new URLSearchParams({
      kind,
      start: range.start,
      end: range.end,
      language: locale === "te" ? "te" : "en",
      ...(propertyId ? { property: propertyId } : {}),
      ...(operatorId ? { operator: operatorId } : {}),
    }).toString()}`;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader
        title={t(locale, "book.reports.title")}
        sub={all ? t(locale, "book.allProperties") : p?.name}
        actions={
          <>
            <a href={download("pdf")} className={btn.secondary}>
              {t(locale, "book.reports.pdf")}
            </a>
            <a href={download("csv")} className={btn.secondary}>
              {t(locale, "book.reports.csv")}
            </a>
          </>
        }
      />
      <BookNav locale={locale} active="reports" isOwner={ctx.isOwner} />
      {ctx.properties.length > 1 && (
        <ScopeSwitch locale={locale} href="/owner/book/reports" all={all} propertyName={p?.name} />
      )}
      <PeriodPicker
        locale={locale}
        base="/owner/book/reports"
        period={range.period}
        start={range.start}
        end={range.end}
        keep={keep}
      />
      {!r ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <p className="text-small text-ink-muted">
            {dayText(locale, r.start)} – {dayText(locale, r.end)} · {t(locale, "book.reports.help")}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi
              label={t(locale, "book.received")}
              value={<span className="tabular-nums">{formatPaise(r.totals.in_paise)}</span>}
            />
            <Kpi
              label={t(locale, "book.spent")}
              value={<span className="tabular-nums">{formatPaise(r.totals.out_paise)}</span>}
            />
            {/* A loss in words, never "-₹" (owner walk fixes 2026-12-07); "so far" while the range runs. */}
            <Kpi
              testId="book-report-profit"
              label={t(locale, "book.profit")}
              tone={total.loss ? "danger" : undefined}
              value={<span className="tabular-nums">{total.amount}</span>}
              detail={
                total.sentence && <span className="font-medium text-danger">{total.sentence}</span>
              }
            />
            <Kpi
              label={t(locale, "book.depositsHeld")}
              value={<span className="tabular-nums">{formatPaise(r.deposits_held_paise)}</span>}
              detail={`${t(locale, "book.cat.deposit_received")} ${formatPaise(
                r.totals.deposits_received_paise,
              )} · ${t(locale, "book.cat.deposit_refund")} ${formatPaise(r.totals.deposits_refunded_paise)}`}
            />
          </div>
          <Card title={t(locale, "book.reports.byCategory")}>
            {r.categories.length === 0 ? (
              <EmptyState text={t(locale, "book.none")} />
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {r.categories.map((c) => (
                  <li
                    key={`${c.direction}:${c.category_id ?? c.category_key}`}
                    className="flex flex-wrap items-start justify-between gap-2 py-2"
                  >
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="break-words">
                        {categoryText(locale, c.category_key, c.category_name)}
                      </span>
                      <span className="flex flex-wrap gap-2 text-small text-ink-muted">
                        {t(locale, c.direction === "in" ? "book.received" : "book.spent")} ·{" "}
                        {t(locale, "book.reports.entries", { count: c.entries })}
                        {!c.in_profit && (
                          <StatusPill tone="neutral">{t(locale, "book.notInProfit")}</StatusPill>
                        )}
                      </span>
                    </span>
                    <b className="tabular-nums">
                      {c.direction === "in" ? "+" : "−"}
                      {formatPaise(c.amount_paise)}
                    </b>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {r.properties.length > 1 && (
            <Card title={t(locale, "book.reports.byProperty")}>
              <ul className="flex flex-col divide-y divide-line">
                {r.properties.map((x) => {
                  const pr = profitText(locale, x.profit_paise, running);
                  return (
                    <li key={x.property_id} className="flex flex-col gap-1 py-2">
                      <b className="break-words">{x.name}</b>
                      <span className="text-small tabular-nums text-ink-muted">
                        {t(locale, "book.received")} {formatPaise(x.in_paise)} ·{" "}
                        {t(locale, "book.spent")} {formatPaise(x.out_paise)} ·{" "}
                        {pr.loss ? (
                          <span className="font-medium text-danger">
                            {pr.sentence} {pr.amount}
                          </span>
                        ) : (
                          `${t(locale, "book.profit")} ${pr.amount}`
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </>
      )}
    </OwnerShell>
  );
}

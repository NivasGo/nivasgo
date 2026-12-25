import { bookSummary, listBookOpenings, listCashCounts } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cashCountAction, openingAction } from "@/app/owner/book/actions";
import { Select } from "@/components/ui/Select";
import { BookNav } from "@/components/owner/BookNav";
import { OwnerShell } from "@/components/owner/OwnerShell";
import {
  Alert,
  Card,
  EmptyState,
  Kpi,
  PageHeader,
  StatusPill,
  btn,
  input,
} from "@/components/owner/ui";
import { dayText, differenceText, todayIst } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";
import { DateField } from "@/components/DateField";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "book.tab.cash"), robots: { index: false, follow: false } };
}

const DONE = { counted: "book.counts.saved", opening: "app.saved" } as const;

/**
 * Cash & bank (docs/adr/0032 §1) for the property being worked on: the two balances, the daily cash count
 * (counted next to what the book expected; the difference is shown, never corrected) and opening balances
 * (owner). Counts and openings are append-only.
 */
export default async function BookCashPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book/cash");
  if (!ctx.canManage) redirect("/owner/beds");
  const sp = await searchParams;
  const p = ctx.property;
  const operatorId = p?.operator_id ?? "";
  const headers = operatorId ? { "x-operator-id": operatorId } : undefined;
  const client = await sessionClient(WEB_SESSION);
  const [summary, counts, openings] = p
    ? await Promise.all([
        bookSummary({ client, headers, query: { property_id: p.id } }),
        listCashCounts({ client, headers, query: { property_id: p.id } }),
        listBookOpenings({ client, headers, query: { property_id: p.id } }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }];
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const done = sp.done === "counted" || sp.done === "opening" ? DONE[sp.done] : null;
  const s = summary.data;
  const account = (a: string) => t(locale, a === "cash" ? "book.cash" : "book.bank");

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader title={t(locale, "book.tab.cash")} sub={p?.name} />
      {done && <Alert tone="ok">{t(locale, done)}</Alert>}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      <BookNav locale={locale} active="cash" isOwner={ctx.isOwner} />
      {!p ? (
        <Alert tone="info">{t(locale, "book.form.noProperty")}</Alert>
      ) : !s || !counts.data || !openings.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(["cash", "bank"] as const).map((a) => (
              <Kpi
                key={a}
                label={account(a)}
                value={<span className="tabular-nums">{formatPaise(s[a].balance_paise)}</span>}
                detail={
                  s[a].opening_as_of
                    ? t(locale, "book.openingFrom", {
                        amount: formatPaise(s[a].opening_paise),
                        date: dayText(locale, s[a].opening_as_of),
                      })
                    : t(locale, "book.noOpening")
                }
              />
            ))}
          </div>

          <Card title={t(locale, "book.countCash")} id="count">
            <p className="text-small text-ink-muted">{t(locale, "book.counts.help")}</p>
            <p className="tabular-nums">
              {t(locale, "book.counts.expected", { amount: formatPaise(s.cash.balance_paise) })}
            </p>
            <form action={cashCountAction.bind(null, operatorId)} className="flex flex-col gap-3">
              <input type="hidden" name="property_id" value={p.id} />
              <label className="flex flex-col gap-1">
                <span className="font-medium">{t(locale, "book.counts.counted")}</span>
                <input
                  name="counted"
                  required
                  inputMode="decimal"
                  autoComplete="off"
                  className={`${input} tabular-nums sm:w-48`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{t(locale, "book.form.note")}</span>
                <input name="note" maxLength={300} className={input} />
              </label>
              <button type="submit" className={`${btn.primary} self-start`}>
                {t(locale, "book.counts.save")}
              </button>
            </form>
          </Card>

          <Card title={t(locale, "book.counts.title")}>
            {counts.data.length === 0 ? (
              <EmptyState text={t(locale, "book.counts.none")} />
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {counts.data.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="tabular-nums">
                        {t(locale, "book.counts.line", {
                          date: dayText(locale, c.counted_on),
                          counted: formatPaise(c.counted_paise),
                          expected: formatPaise(c.expected_paise),
                        })}
                      </span>
                      {(c.note || c.by) && (
                        <span className="text-small text-ink-muted">
                          {[c.by, c.note].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </span>
                    <StatusPill tone={c.difference_paise === 0 ? "neutral" : "pending"}>
                      {differenceText(locale, c.difference_paise)}
                    </StatusPill>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t(locale, "book.openings.title")}>
            <p className="text-small text-ink-muted">{t(locale, "book.openings.help")}</p>
            {openings.data.length === 0 ? (
              <p className="text-ink-muted">{t(locale, "book.openings.none")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {openings.data.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="tabular-nums">
                      {t(locale, "book.openings.line", {
                        account: account(o.account),
                        amount: formatPaise(o.amount_paise),
                        date: dayText(locale, o.as_of),
                      })}
                    </span>
                    {o.current && (
                      <StatusPill tone="neutral">{t(locale, "book.openings.inUse")}</StatusPill>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {ctx.isOwner && (
              <form
                action={openingAction.bind(null, operatorId)}
                className="grid grid-cols-1 gap-3 sm:grid-cols-[auto_auto_auto_1fr] sm:items-end"
              >
                <input type="hidden" name="property_id" value={p.id} />
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.openings.account")}</span>
                  <Select
                    name="account"
                    className={input}
                    locale={locale}
                    label={t(locale, "book.openings.account")}
                    options={[
                      { value: "cash", label: account("cash") },
                      { value: "bank", label: account("bank") },
                    ]}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.form.amount")}</span>
                  <input
                    name="amount"
                    required
                    inputMode="decimal"
                    autoComplete="off"
                    className={`${input} tabular-nums sm:w-40`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.openings.asOf")}</span>
                  <DateField
                    locale={locale}
                    name="as_of"
                    required
                    defaultValue={todayIst()}
                    max={todayIst()}
                    className={`${input} sm:w-44`}
                  />
                </label>
                <button type="submit" className={`${btn.secondary} justify-self-start`}>
                  {t(locale, "book.openings.save")}
                </button>
              </form>
            )}
          </Card>
        </>
      )}
    </OwnerShell>
  );
}

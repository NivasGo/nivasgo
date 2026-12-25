import {
  listBookCategories,
  listBookBills,
  listBookRecurring,
  type BookBill,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  addRecurringAction,
  payBillAction,
  skipBillAction,
  toggleRecurringAction,
} from "@/app/owner/book/actions";
import { Select } from "@/components/ui/Select";
import { BookNav } from "@/components/owner/BookNav";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, EmptyState, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { categoryText, dayText, methodText, todayIst } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "book.bills.title"), robots: { index: false, follow: false } };
}

function dueTitle(locale: Locale, d: BookBill): string {
  const what = categoryText(locale, d.category_key, d.category_name);
  return d.vendor ? `${what} · ${d.vendor}` : what;
}

/**
 * Bills to pay and recurring expenses (docs/adr/0032 §1). The worker posts each recurring expense as a bill on
 * its day; marking it paid writes the expense to the book, skipping needs a reason. Owners add and pause
 * recurring expenses; wardens pay or skip bills.
 */
export default async function BookBillsPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string; error?: string; ref?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book/bills");
  if (!ctx.canManage) redirect("/owner/beds");
  const sp = await searchParams;
  const p = ctx.property;
  const operatorId = p?.operator_id ?? "";
  const headers = operatorId ? { "x-operator-id": operatorId } : undefined;
  const client = await sessionClient(WEB_SESSION);
  const [open, recent, recurring, categories] = p
    ? await Promise.all([
        listBookBills({ client, headers, query: { property_id: p.id, status: "due" } }),
        listBookBills({ client, headers, query: { property_id: p.id, status: "all" } }),
        listBookRecurring({ client, headers, query: { property_id: p.id } }),
        listBookCategories({ client, headers }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }, { data: undefined }];
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const today = todayIst();
  const closed = (recent.data ?? []).filter((d) => d.status !== "due").slice(0, 10);
  const doneText =
    sp.done === "paid" && sp.ref && /^MB-[A-Z0-9]{6}$/.test(sp.ref)
      ? t(locale, "book.bills.paidDone", { ref: sp.ref })
      : sp.done === "skipped"
        ? t(locale, "book.bills.skippedDone")
        : sp.done && ["recurring", "paused", "resumed"].includes(sp.done)
          ? t(locale, "app.saved")
          : null;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader title={t(locale, "book.bills.title")} sub={p?.name} />
      {doneText && <Alert tone="ok">{doneText}</Alert>}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      <BookNav locale={locale} active="bills" isOwner={ctx.isOwner} />
      {!p ? (
        <Alert tone="info">{t(locale, "book.form.noProperty")}</Alert>
      ) : !open.data || !recurring.data || !categories.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <Card title={t(locale, "book.bills.title")}>
            {open.data.length === 0 ? (
              <EmptyState text={t(locale, "book.bills.none")} />
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {open.data.map((d) => (
                  <li key={d.id} className="flex flex-col gap-3 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span className="flex min-w-0 flex-col gap-1">
                        <b className="break-words">{dueTitle(locale, d)}</b>
                        <span className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
                          {t(locale, "book.bills.dueOn", { date: dayText(locale, d.due_on) })} ·{" "}
                          {methodText(locale, d.method)}
                          {d.due_on < today && (
                            <StatusPill tone="pending">
                              {t(locale, "book.bills.overdue")}
                            </StatusPill>
                          )}
                        </span>
                        {d.staff_member_id && (
                          <span className="text-small text-ink-muted">
                            {t(locale, "book.bills.salaryNote", { name: d.vendor ?? "" })}
                          </span>
                        )}
                      </span>
                      <b className="tabular-nums">{formatPaise(d.amount_paise)}</b>
                    </div>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                      {/* Salaries are paid by the owner (staff.manage), as on Staff & logins. */}
                      {(ctx.isOwner || !d.staff_member_id) && (
                        <form action={payBillAction.bind(null, operatorId, d.id)}>
                          <button type="submit" className={btn.primary}>
                            {t(locale, "book.bills.markPaid")}
                          </button>
                        </form>
                      )}
                      <form
                        action={skipBillAction.bind(null, operatorId, d.id)}
                        className="flex flex-col gap-2 sm:flex-1 sm:flex-row sm:items-end"
                      >
                        <label className="flex flex-col gap-1 text-small sm:flex-1">
                          {t(locale, "book.bills.skipReason")}
                          <input
                            name="reason"
                            required
                            minLength={5}
                            maxLength={300}
                            className={input}
                          />
                        </label>
                        <button type="submit" className={`${btn.secondary} self-start`}>
                          {t(locale, "book.bills.skip")}
                        </button>
                      </form>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {closed.length > 0 && (
              <>
                <h3 className="font-semibold">{t(locale, "book.bills.done")}</h3>
                <ul className="flex flex-col divide-y divide-line">
                  {closed.map((d) => (
                    <li
                      key={d.id}
                      className="flex flex-wrap items-start justify-between gap-2 py-2"
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="break-words">{dueTitle(locale, d)}</span>
                        <span className="break-words text-small text-ink-muted">
                          {dayText(locale, d.due_on)} ·{" "}
                          {d.status === "paid"
                            ? t(locale, "book.bills.paidAs", { ref: d.paid_ref ?? "" })
                            : t(locale, "book.bills.skippedWhy", { reason: d.skip_reason ?? "" })}
                        </span>
                      </span>
                      <span className="tabular-nums">{formatPaise(d.amount_paise)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>

          <Card title={t(locale, "book.recurring.title")}>
            <p className="text-small text-ink-muted">{t(locale, "book.recurring.help")}</p>
            {recurring.data.length === 0 ? (
              <EmptyState text={t(locale, "book.recurring.none")} />
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {recurring.data.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <span className="flex min-w-0 flex-col gap-1">
                      <b className="break-words">
                        {categoryText(locale, r.category_key, r.category_name)}
                        {r.vendor ? ` · ${r.vendor}` : ""}
                      </b>
                      <span className="text-small text-ink-muted">
                        {r.frequency === "monthly"
                          ? t(locale, "book.recurring.monthlyOn", { day: r.day_of_month ?? 1 })
                          : t(locale, "book.recurring.weeklyOn", {
                              weekday: t(locale, `book.weekday.${r.weekday ?? 1}` as MessageKey),
                            })}{" "}
                        · {methodText(locale, r.method)}
                      </span>
                      <span className="text-small">
                        {r.active && r.next_due ? (
                          t(locale, "book.recurring.next", { date: dayText(locale, r.next_due) })
                        ) : (
                          <StatusPill tone="neutral">
                            {t(locale, "book.recurring.paused")}
                          </StatusPill>
                        )}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <b className="tabular-nums">{formatPaise(r.amount_paise)}</b>
                      {ctx.isOwner && (
                        <form
                          action={toggleRecurringAction.bind(
                            null,
                            operatorId,
                            {
                              id: r.id,
                              amount_paise: r.amount_paise,
                              method: r.method,
                              vendor: r.vendor,
                              note: r.note,
                            },
                            !r.active,
                          )}
                        >
                          <button type="submit" className={btn.secondary}>
                            {t(locale, r.active ? "book.recurring.pause" : "book.recurring.resume")}
                          </button>
                        </form>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {ctx.isOwner && (
            <Card title={t(locale, "book.recurring.add")} id="add">
              <form
                action={addRecurringAction.bind(null, operatorId)}
                className="grid grid-cols-1 gap-3 md:grid-cols-2"
              >
                <input type="hidden" name="property_id" value={p.id} />
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.form.category")}</span>
                  <Select
                    name="category_id"
                    required
                    className={input}
                    locale={locale}
                    label={t(locale, "book.form.category")}
                    options={categories.data
                      .filter((c) => c.direction === "out" && !c.hidden)
                      .map((c) => ({ value: c.id, label: categoryText(locale, c.key, c.name) }))}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.form.amount")}</span>
                  <input
                    name="amount"
                    required
                    inputMode="decimal"
                    autoComplete="off"
                    className={`${input} tabular-nums`}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.form.paidTo")}</span>
                  <input name="vendor" maxLength={80} className={input} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.form.paidBy")}</span>
                  <Select
                    name="method"
                    className={input}
                    defaultValue="upi"
                    locale={locale}
                    label={t(locale, "book.form.paidBy")}
                    options={(["cash", "upi", "bank", "card"] as const).map((m) => ({
                      value: m,
                      label: methodText(locale, m),
                    }))}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.recurring.frequency")}</span>
                  <Select
                    name="frequency"
                    className={input}
                    locale={locale}
                    label={t(locale, "book.recurring.frequency")}
                    options={[
                      { value: "monthly", label: t(locale, "book.recurring.monthly") },
                      { value: "weekly", label: t(locale, "book.recurring.weekly") },
                    ]}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.recurring.dayOfMonth")}</span>
                  <input
                    type="number"
                    name="day_of_month"
                    min={1}
                    max={31}
                    defaultValue={1}
                    className={input}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">{t(locale, "book.recurring.weekday")}</span>
                  <Select
                    name="weekday"
                    className={input}
                    locale={locale}
                    label={t(locale, "book.recurring.weekday")}
                    options={[1, 2, 3, 4, 5, 6, 7].map((d) => ({
                      value: String(d),
                      label: t(locale, `book.weekday.${d}` as MessageKey),
                    }))}
                  />
                </label>
                <button type="submit" className={`${btn.primary} self-end justify-self-start`}>
                  {t(locale, "book.recurring.save")}
                </button>
              </form>
            </Card>
          )}
        </>
      )}
    </OwnerShell>
  );
}

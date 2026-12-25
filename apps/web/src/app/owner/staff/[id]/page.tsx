import { getStaffMember, listStaffLogins } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { payStaffAction, salaryPostingAction, updateStaffAction } from "@/app/owner/staff/actions";
import { Select } from "@/components/ui/Select";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { StaffLoginSelect } from "@/components/owner/StaffLoginSelect";
import { Alert, Card, EmptyState, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { dayText, methodText, todayIst } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";
import { DateField } from "@/components/DateField";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "staff.title"), robots: { index: false, follow: false } };
}

const JOBS = ["cook", "cleaner", "warden", "security", "other"] as const;

/**
 * One staff member (docs/adr/0032 §2): pay a salary (holding back part of an advance) or give an advance, see what
 * was paid, change the details or mark them as left. Each payment is an Income & expenses entry (Salaries).
 */
export default async function StaffMemberPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string; error?: string; ref?: string }>;
}) {
  const locale = await getLocale();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await ownerContext(`/owner/staff/${id}`);
  if (!ctx.isOwner) redirect("/owner");
  const sp = await searchParams;
  const operatorId = ctx.property?.operator_id ?? "";
  const client = await sessionClient(WEB_SESSION);
  const headers = operatorId ? { "x-operator-id": operatorId } : undefined;
  const [{ data: m }, logins] = await Promise.all([
    getStaffMember({ client, headers, path: { staff_member_id: id } }),
    listStaffLogins({ client, headers }),
  ]);
  if (!m) notFound();
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const doneText =
    sp.done === "paid" && sp.ref && /^MB-[A-Z0-9]{6}$/.test(sp.ref)
      ? t(locale, "staff.pay.done", { ref: sp.ref })
      : sp.done && ["added", "updated"].includes(sp.done)
        ? t(locale, "app.saved")
        : sp.done === "posting_on" && m.salary_posting
          ? t(locale, "staff.posting.doneOn", { day: m.salary_posting.day_of_month })
          : sp.done === "posting_off"
            ? t(locale, "staff.posting.doneOff")
            : null;
  const posting = m.salary_posting;
  const rupees = (paise: number) =>
    paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

  return (
    <OwnerShell ctx={ctx} locale={locale} active="staff">
      <Link href="/owner/staff" className="inline-flex min-h-11 items-center text-small">
        ← {t(locale, "oc.nav.staffLogins")}
      </Link>
      <PageHeader
        title={m.name}
        sub={`${t(locale, `staff.job.${m.job}` as MessageKey)} · ${m.property}`}
      />
      {doneText && <Alert tone="ok">{doneText}</Alert>}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}

      <Card>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[12rem_1fr]">
          <dt className="text-small text-ink-muted">{t(locale, "staff.salary")}</dt>
          <dd className="tabular-nums">
            {t(locale, "staff.salaryLine", { amount: formatPaise(m.salary_paise) })}
          </dd>
          <dt className="text-small text-ink-muted">{t(locale, "staff.joinedOn")}</dt>
          <dd>{dayText(locale, m.joined_on)}</dd>
          {m.phone && (
            <>
              <dt className="text-small text-ink-muted">{t(locale, "staff.phone")}</dt>
              <dd className="tabular-nums">{m.phone}</dd>
            </>
          )}
          <dt className="text-small text-ink-muted">{t(locale, "staff.login")}</dt>
          <dd>
            {m.user_id ? (m.login_name ?? t(locale, "role.staff")) : t(locale, "staff.login.none")}
          </dd>
          <dt className="text-small text-ink-muted">{t(locale, "staff.kind.advance")}</dt>
          <dd>
            {m.advances_outstanding_paise > 0 ? (
              <StatusPill tone="pending">
                {t(locale, "staff.advanceOut", {
                  amount: formatPaise(m.advances_outstanding_paise),
                })}
              </StatusPill>
            ) : (
              t(locale, "staff.noAdvance")
            )}
          </dd>
        </dl>
        {!m.active && <StatusPill tone="neutral">{t(locale, "staff.left")}</StatusPill>}
      </Card>

      {m.active && (
        <Card title={t(locale, "staff.pay.title")} id="pay">
          <form
            action={payStaffAction.bind(null, operatorId, m.id)}
            className="grid grid-cols-1 gap-3 md:grid-cols-2"
          >
            <fieldset className="flex flex-col gap-1 md:col-span-2">
              <legend className="font-medium">{t(locale, "staff.pay.kind")}</legend>
              <div className="flex flex-wrap gap-2">
                {(["salary", "advance"] as const).map((k) => (
                  <label
                    key={k}
                    className="inline-flex min-h-11 items-center gap-2 rounded-chip border border-line-input px-3"
                  >
                    <input type="radio" name="kind" value={k} defaultChecked={k === "salary"} />
                    {t(locale, `staff.kind.${k}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t(locale, "staff.pay.amount")}</span>
              <input
                name="amount"
                required
                inputMode="decimal"
                autoComplete="off"
                defaultValue={rupees(m.salary_paise)}
                className={`${input} tabular-nums`}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t(locale, "staff.pay.recovered")}</span>
              <input
                name="recovered"
                inputMode="decimal"
                autoComplete="off"
                defaultValue="0"
                className={`${input} tabular-nums`}
              />
              {m.advances_outstanding_paise > 0 && (
                <span className="text-small text-ink-muted">
                  {t(locale, "staff.pay.recoveredHelp", {
                    amount: formatPaise(m.advances_outstanding_paise),
                  })}
                </span>
              )}
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t(locale, "book.form.paidBy")}</span>
              <Select
                name="method"
                className={input}
                defaultValue="cash"
                locale={locale}
                label={t(locale, "book.form.paidBy")}
                options={(["cash", "upi", "bank", "card"] as const).map((x) => ({
                  value: x,
                  label: methodText(locale, x),
                }))}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t(locale, "book.form.date")}</span>
              <DateField
                locale={locale}
                name="entry_date"
                max={todayIst()}
                defaultValue={todayIst()}
                className={input}
              />
            </label>
            <label className="flex flex-col gap-1 md:col-span-2">
              <span className="font-medium">{t(locale, "book.form.note")}</span>
              <input name="note" maxLength={300} className={input} />
            </label>
            <button type="submit" className={`${btn.primary} justify-self-start`}>
              {t(locale, "staff.pay.save")}
            </button>
          </form>
        </Card>
      )}

      {(m.active || posting?.on) && (
        <Card title={t(locale, "staff.posting.title")} id="posting">
          <p className="text-small text-ink-muted">
            {t(locale, "staff.posting.help", { amount: formatPaise(m.salary_paise) })}
          </p>
          <p>
            {posting?.on ? (
              <StatusPill tone="available">
                {t(locale, "staff.posting.on", {
                  date: posting.next_due ? dayText(locale, posting.next_due) : "",
                })}
              </StatusPill>
            ) : (
              <StatusPill tone="neutral">{t(locale, "staff.posting.off")}</StatusPill>
            )}
          </p>
          <form
            action={salaryPostingAction.bind(null, operatorId, m.id, true)}
            className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
          >
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t(locale, "staff.posting.day")}</span>
              <Select
                name="day"
                className={input}
                defaultValue={String(posting?.day_of_month ?? 1)}
                testId="posting-day"
                locale={locale}
                label={t(locale, "staff.posting.day")}
                options={Array.from({ length: 31 }, (_, i) => ({
                  value: String(i + 1),
                  label: String(i + 1),
                }))}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t(locale, "book.form.paidBy")}</span>
              <Select
                name="method"
                className={input}
                defaultValue={posting?.method ?? "cash"}
                locale={locale}
                label={t(locale, "book.form.paidBy")}
                options={(["cash", "upi", "bank", "card"] as const).map((x) => ({
                  value: x,
                  label: methodText(locale, x),
                }))}
              />
            </label>
            <button
              type="submit"
              className={`${posting?.on ? btn.secondary : btn.primary} self-start`}
              data-testid="posting-on"
            >
              {t(locale, posting?.on ? "staff.posting.saveDay" : "staff.posting.turnOn")}
            </button>
          </form>
          <p className="text-small text-ink-muted">{t(locale, "staff.posting.dayHelp")}</p>
          {posting?.on && (
            <form action={salaryPostingAction.bind(null, operatorId, m.id, false)}>
              <input type="hidden" name="day" value={posting.day_of_month} />
              <input type="hidden" name="method" value={posting.method} />
              <button type="submit" className={btn.secondary} data-testid="posting-off">
                {t(locale, "staff.posting.turnOff")}
              </button>
            </form>
          )}
        </Card>
      )}

      <Card title={t(locale, "staff.payments")}>
        {m.payments.length === 0 ? (
          <EmptyState text={t(locale, "staff.payments.none")} />
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {m.payments.map((x) => (
              <li key={x.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                <span className="flex min-w-0 flex-col gap-1">
                  <Link href={`/owner/book/entries/${x.id}`} className="font-semibold">
                    {t(locale, "staff.payLine", {
                      kind: t(locale, `staff.kind.${x.kind}`),
                      date: dayText(locale, x.entry_date),
                      ref: x.ref,
                    })}
                  </Link>
                  <span className="text-small text-ink-muted">
                    {methodText(locale, x.method)}
                    {x.note ? ` · ${x.note}` : ""}
                  </span>
                  {x.recovered_paise > 0 && (
                    <span className="text-small text-ink-muted">
                      {t(locale, "staff.recoveredLine", { amount: formatPaise(x.recovered_paise) })}
                    </span>
                  )}
                  {x.reversed && (
                    <StatusPill tone="neutral">{t(locale, "book.reversed")}</StatusPill>
                  )}
                </span>
                <b className={`tabular-nums ${x.reversed ? "line-through" : ""}`}>
                  {formatPaise(x.amount_paise)}
                </b>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t(locale, "staff.edit")} id="edit">
        <form
          action={updateStaffAction.bind(null, operatorId, m.id)}
          className="grid grid-cols-1 gap-3 md:grid-cols-2"
        >
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t(locale, "staff.name")}</span>
            <input
              name="name"
              required
              minLength={2}
              maxLength={80}
              defaultValue={m.name}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t(locale, "staff.job")}</span>
            <Select
              name="job"
              className={input}
              defaultValue={m.job}
              locale={locale}
              label={t(locale, "staff.job")}
              options={JOBS.map((j) => ({
                value: j,
                label: t(locale, `staff.job.${j}` as MessageKey),
              }))}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t(locale, "staff.salary")}</span>
            <input
              name="salary"
              required
              inputMode="decimal"
              autoComplete="off"
              defaultValue={rupees(m.salary_paise)}
              className={`${input} tabular-nums`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t(locale, "staff.phone")}</span>
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              maxLength={14}
              defaultValue={m.phone?.replace(/^\+91/, "") ?? ""}
              className={input}
            />
          </label>
          {logins.data && (
            <StaffLoginSelect
              locale={locale}
              logins={logins.data}
              value={m.user_id}
              valueName={m.login_name}
            />
          )}
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t(locale, "staff.status")}</span>
            <Select
              name="active"
              className={input}
              defaultValue={m.active ? "true" : "false"}
              locale={locale}
              label={t(locale, "staff.status")}
              options={[
                { value: "true", label: t(locale, "staff.active") },
                { value: "false", label: t(locale, "staff.left") },
              ]}
            />
          </label>
          <button type="submit" className={`${btn.secondary} self-end justify-self-start`}>
            {t(locale, "staff.save")}
          </button>
        </form>
      </Card>
    </OwnerShell>
  );
}

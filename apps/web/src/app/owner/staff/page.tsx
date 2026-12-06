import { listExpenseClaims, listStaff, listStaffLogins } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { addStaffAction } from "@/app/owner/staff/actions";
import { ScopeSwitch } from "@/components/owner/BookNav";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { StaffLoginSelect } from "@/components/owner/StaffLoginSelect";
import { Alert, Card, EmptyState, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { dayText, todayIst } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";
import { DateField } from "@/components/DateField";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "staff.title"), robots: { index: false, follow: false } };
}

const JOBS = ["cook", "cleaner", "warden", "security", "other"] as const;

/**
 * Staff (docs/adr/0032 §2): the people who work at the owner's properties, their monthly salary, the advance
 * still to recover and the last salary paid. Owner only; the phone number is shown on the person's page only.
 */
export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<{ all?: string; error?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/staff");
  if (!ctx.isOwner) redirect("/owner");
  const sp = await searchParams;
  const all = sp.all === "1";
  const p = ctx.property;
  const operatorId = p?.operator_id ?? "";
  const headers = operatorId ? { "x-operator-id": operatorId } : undefined;
  const client = await sessionClient(WEB_SESSION);
  const [staff, waiting, logins] = p
    ? await Promise.all([
        listStaff({ client, headers, query: all ? {} : { property_id: p.id } }),
        listExpenseClaims({ client, headers, query: { status: "submitted" } }),
        listStaffLogins({ client, headers }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }];
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="staff">
      <PageHeader title={t(locale, "staff.title")} sub={all ? undefined : p?.name} />
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      <p className="text-ink-muted">{t(locale, "staff.help")}</p>
      {(waiting.data?.length ?? 0) > 0 && (
        <Alert tone="info">
          <Link href="/owner/book/claims" className="font-semibold">
            {t(locale, "claims.title")}:{" "}
            {t(locale, "claims.waiting", { count: waiting.data?.length ?? 0 })}
          </Link>
        </Alert>
      )}
      {p && ctx.properties.length > 1 && (
        <ScopeSwitch locale={locale} href="/owner/staff" all={all} propertyName={p.name} />
      )}
      {!p ? (
        <Alert tone="info">{t(locale, "book.form.noProperty")}</Alert>
      ) : !staff.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <Card title={t(locale, "staff.title")}>
            {staff.data.length === 0 ? (
              <EmptyState text={t(locale, "staff.none")} />
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {staff.data.map((m) => (
                  <li key={m.id}>
                    <Link
                      href={`/owner/staff/${m.id}`}
                      className="flex min-h-11 flex-wrap items-start justify-between gap-2 py-3 text-ink no-underline hover:bg-surface-subtle"
                    >
                      <span className="flex min-w-0 flex-col gap-1">
                        <b className="break-words">{m.name}</b>
                        <span className="text-small text-ink-muted">
                          {t(locale, `staff.job.${m.job}` as MessageKey)}
                          {all ? ` · ${m.property}` : ""} ·{" "}
                          {m.last_salary_on
                            ? t(locale, "staff.lastSalary", { date: dayText(m.last_salary_on) })
                            : t(locale, "staff.noSalary")}
                        </span>
                        {m.user_id && (
                          <span className="text-small text-ink-muted">
                            {t(locale, "staff.login")}: {m.login_name ?? t(locale, "role.staff")}
                          </span>
                        )}
                        <span className="flex flex-wrap gap-2">
                          {!m.active && (
                            <StatusPill tone="neutral">{t(locale, "staff.left")}</StatusPill>
                          )}
                          {m.advances_outstanding_paise > 0 && (
                            <StatusPill tone="pending">
                              {t(locale, "staff.advanceOut", {
                                amount: formatPaise(m.advances_outstanding_paise),
                              })}
                            </StatusPill>
                          )}
                        </span>
                      </span>
                      <span className="tabular-nums">
                        {t(locale, "staff.salaryLine", { amount: formatPaise(m.salary_paise) })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t(locale, "staff.add")} id="add">
            <form
              action={addStaffAction.bind(null, operatorId)}
              className="grid grid-cols-1 gap-3 md:grid-cols-2"
            >
              <input type="hidden" name="property_id" value={p.id} />
              <label className="flex flex-col gap-1">
                <span className="font-medium">{t(locale, "staff.name")}</span>
                <input name="name" required minLength={2} maxLength={80} className={input} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{t(locale, "staff.job")}</span>
                <select name="job" className={input} defaultValue="cook">
                  {JOBS.map((j) => (
                    <option key={j} value={j}>
                      {t(locale, `staff.job.${j}` as MessageKey)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{t(locale, "staff.salary")}</span>
                <input
                  name="salary"
                  required
                  inputMode="decimal"
                  autoComplete="off"
                  className={`${input} tabular-nums`}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{t(locale, "staff.joinedOn")}</span>
                <DateField
                  locale={locale}
                  name="joined_on"
                  required
                  max={todayIst()}
                  defaultValue={todayIst()}
                  className={input}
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
                  className={input}
                />
                <span className="text-small text-ink-muted">{t(locale, "staff.phoneHelp")}</span>
              </label>
              <StaffLoginSelect locale={locale} logins={logins.data ?? []} />
              <button type="submit" className={`${btn.primary} self-end justify-self-start`}>
                {t(locale, "staff.add")}
              </button>
            </form>
          </Card>
        </>
      )}
    </OwnerShell>
  );
}

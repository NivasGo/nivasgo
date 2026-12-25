import {
  listExpenseClaims,
  listRoleGrants,
  listStaff,
  listStaffLogins,
  listTeamInvites,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { addStaffAction } from "@/app/owner/staff/actions";
import { ScopeSwitch } from "@/components/owner/BookNav";
import { Select } from "@/components/ui/Select";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { StaffLoginSelect } from "@/components/owner/StaffLoginSelect";
import { TeamManager } from "@/components/owner/TeamManager";
import { Alert, Card, EmptyState, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { dayText, todayIst } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";
import { DateField } from "@/components/DateField";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.staffLogins"), robots: { index: false, follow: false } };
}

const JOBS = ["cook", "cleaner", "warden", "security", "other"] as const;

/**
 * Staff & logins (Srini, 2026-12-07): one page for the people who work at the owner's properties (docs/adr/0032 §2:
 * monthly salary, the advance still to recover, the last salary paid; the phone number only on the person's page)
 * and, below, the logins that may open the console (wardens and staff, formerly Team; /owner/team redirects to
 * #logins). Owner only.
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
  const [staff, waiting, logins, grants, invites] = p
    ? await Promise.all([
        listStaff({ client, headers, query: all ? {} : { property_id: p.id } }),
        listExpenseClaims({ client, headers, query: { status: "submitted", limit: 100 } }),
        listStaffLogins({ client, headers }),
        listRoleGrants({ client, headers }),
        listTeamInvites({ client, headers }),
      ])
    : [
        { data: undefined },
        { data: undefined },
        { data: undefined },
        { data: undefined },
        { data: undefined },
      ];
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="staff">
      <PageHeader title={t(locale, "oc.nav.staffLogins")} sub={all ? undefined : p?.name} />
      <nav aria-label={t(locale, "oc.nav.staffLogins")} className="flex flex-wrap gap-2">
        {(
          [
            ["#staff", "staff.title"],
            ["#logins", "staff.logins"],
          ] as const
        ).map(([href, key]) => (
          <a
            key={href}
            href={href}
            className="flex h-11 items-center rounded-chip bg-surface-subtle px-4 text-ink no-underline hover:bg-accent-tint"
          >
            {t(locale, key)}
          </a>
        ))}
      </nav>
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      <p className="text-ink-muted">{t(locale, "staff.help")}</p>
      {(waiting.data?.items.length ?? 0) > 0 && (
        <Alert tone="info">
          <Link href="/owner/book/claims?all=1" className="font-semibold">
            {t(locale, "claims.title")}:{" "}
            {t(locale, "claims.waiting", { count: waiting.data?.items.length ?? 0 })}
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
          <Card title={t(locale, "staff.title")} id="staff" icon="users">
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
                            ? t(locale, "staff.lastSalary", {
                                date: dayText(locale, m.last_salary_on),
                              })
                            : t(locale, "staff.noSalary")}
                        </span>
                        {m.user_id && (
                          <span className="text-small text-ink-muted">
                            {t(locale, "staff.login")}: {m.login_name ?? t(locale, "role.staff")}
                          </span>
                        )}
                        {m.salary_posting?.on && (
                          <span className="text-small text-ink-muted">
                            {t(locale, "staff.posting.short", {
                              day: m.salary_posting.day_of_month,
                            })}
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
                      <span className="text-value font-semibold tabular-nums">
                        {t(locale, "staff.salaryLine", { amount: formatPaise(m.salary_paise) })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t(locale, "staff.add")} id="add" icon="plus">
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
                <Select
                  name="job"
                  className={input}
                  defaultValue="cook"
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
      <div id="logins">
        {!operatorId || !grants.data ? (
          <Alert tone="error">{t(locale, "search.error")}</Alert>
        ) : (
          <TeamManager
            locale={locale}
            operatorId={operatorId}
            grants={grants.data}
            invites={invites.data ?? []}
            property={p?.name ?? ""}
            myUserId={ctx.user.id}
          />
        )}
      </div>
    </OwnerShell>
  );
}

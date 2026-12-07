import {
  dashboard,
  getMyPlanLimits,
  ownerRequests,
  ownerToday,
  propertyWaitlist,
  type Dashboard,
  type OwnerToday,
  type WaitlistCount,
} from "@nivasgo/api-client";
import {
  badgeReasonText,
  formatDate,
  formatDayMonth,
  formatPaise,
  formatTime,
  t,
  taskReason,
  taskTitle,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { openFor, statusTone } from "@/components/ComplaintTimeline";
import { PasswordPrompt } from "@/components/auth/PasswordPrompt";
import { OpButton } from "@/components/owner/OpButton";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PlanLimitBanner } from "@/components/owner/PlanLimit";
import { Alert, Card, Kpi, PageHeader, StatusPill, btn, EmptyState } from "@/components/owner/ui";
import { roomTypeText } from "@/components/room-text";
import { dayText, differenceText } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.dashboard"), robots: { index: false, follow: false } };
}

function greeting(locale: Locale, name: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      hour12: false,
    }).format(new Date()),
  );
  const key: MessageKey =
    hour < 12 ? "oc.greeting.morning" : hour < 17 ? "oc.greeting.afternoon" : "oc.greeting.evening";
  return t(locale, key, { name });
}

function weekText(locale: Locale, w: Dashboard["this_week"][number]): string {
  const room = w.room_label ? `${w.room_label}${w.bed_label ?? ""}` : "";
  if (w.kind === "document_expiring")
    return t(locale, "oc.week.document_expiring", {
      doc: t(locale, `check.${w.detail}` as MessageKey),
    });
  return t(locale, `oc.week.${w.kind}` as MessageKey, { room, name: w.first_name ?? "" }).trim();
}

/** Where availability stands and why: confirmed, please check, "may be out of date", or out of search. */
function availabilityText(locale: Locale, d: Dashboard): string {
  const date = d.last_verified_at ? formatDayMonth(d.last_verified_at) : "";
  if (!d.last_verified_at) return t(locale, "oc.freshness.never");
  if (!d.listed || d.freshness === "fresh") return t(locale, "oc.freshness.fresh", { date });
  if (d.freshness === "remind")
    return t(locale, "oc.freshness.remind", {
      date,
      outOfDate: d.out_of_date_on ? formatDayMonth(d.out_of_date_on) : "",
    });
  if (d.freshness === "out_of_date")
    return t(locale, "oc.freshness.outOfDate", {
      date,
      hides: d.hides_on ? formatDayMonth(d.hides_on) : "",
    });
  return t(locale, "oc.freshness.hidden", { date });
}

// Today, the owner dashboard (docs/adr/0032 §5; docs/design/screens/owner/Dashboard.dc.html): the daily actions
// first, today's money, cash, Pending rent and beds, then requests, highest pending rent and this week.
export default async function OwnerDashboard() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner");
  const p = ctx.property;
  if (!ctx.canManage) {
    redirect("/owner/beds");
  }
  const client = await sessionClient(WEB_SESSION);
  const [{ data: d }, { data: reqs }, { data: waitlist }, { data: day }] = p
    ? await Promise.all([
        dashboard({ client, path: { property_id: p.id } }),
        ownerRequests({ client, query: { state: "open", property_id: p.id, limit: 5 } }),
        propertyWaitlist({ client, path: { property_id: p.id } }),
        ownerToday({ client, query: { property_id: p.id } }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }, { data: undefined }];
  // Owners over a plan limit see what changes and when (docs/adr/0031 §11); wardens can't change the plan.
  const { data: planLimits } =
    ctx.isOwner && p
      ? await getMyPlanLimits({ client, headers: { "x-operator-id": p.operator_id } })
      : { data: undefined };
  const name = (ctx.user.name ?? "").split(" ")[0] ?? "";
  const now = new Date();
  const waiting = (reqs?.items ?? []).filter(
    (r) => r.status === "requested" || r.status === "new_time_proposed",
  );

  return (
    <OwnerShell ctx={ctx} locale={locale} active="dashboard" badge={{ requests: d?.open_requests }}>
      {/* Phone: the three daily actions come first, as one row that doesn't wrap (Srini, 2026-12-06). */}
      {p && <DailyActions locale={locale} phone />}
      {ctx.user.password_prompt && (
        <PasswordPrompt locale={locale} href="/owner/account#password" variant="bar" />
      )}
      <PageHeader
        title={greeting(locale, name)}
        sub={
          <>
            <span className="whitespace-nowrap">{formatDate(now)}</span>
            {/* Each part stays whole; a line may break only between them (spaces outside the spans). */}
            {/* Phones: the property's name is already in the header line, so it isn't repeated here and the
                Safe Stay badge stays on the date's line instead of starting a stray "· Safe Stay badge" line. */}
            {p && (
              <span className="hidden md:inline">
                {" "}
                <span className="whitespace-nowrap">· {p.name}</span>
              </span>
            )}
            {d?.verified && (
              <>
                {" "}
                <span className="whitespace-nowrap text-available">
                  · {t(locale, "oc.kpi.badge")} ✓
                </span>
              </>
            )}
          </>
        }
      />
      {planLimits && (
        <PlanLimitBanner
          locale={locale}
          planName={locale === "te" ? planLimits.plan_name_te : planLimits.plan_name_en}
          limits={planLimits.limits}
        />
      )}
      {p && <DailyActions locale={locale} phone={false} />}
      {!p ? (
        <Card>
          <p>{t(locale, "oc.noProperty")}</p>
        </Card>
      ) : !d ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-card p-4 ${
              d.listed && d.freshness !== "fresh"
                ? "bg-warn-bg text-warn-text"
                : "bg-surface-subtle text-ink"
            }`}
          >
            <span role="status">{availabilityText(locale, d)}</span>
            <OpButton
              op={{ op: "confirm_vacancy", propertyId: p.id }}
              label={t(locale, "oc.bedsUpToDate")}
              kind={d.listed && d.freshness !== "fresh" ? "primary" : "secondary"}
              done={t(locale, "oc.confirmed")}
              locale={locale}
            />
          </div>
          {!day ? (
            <Alert tone="error">{t(locale, "search.error")}</Alert>
          ) : (
            <TodayFigures locale={locale} day={day} />
          )}
          {!d.verified && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-warn-bg px-3 py-2 text-warn-text">
              {/* Always give the reason: the first one, then the compliance page for the rest. */}
              <span>
                <b>{t(locale, "oc.kpi.badge")}</b> · {t(locale, "oc.badge.inactive")}
                {d.badge_reasons[0] && <> · {badgeReasonText(locale, d.badge_reasons[0])}</>}
              </span>
              <Link
                href="/owner/compliance"
                className="inline-flex min-h-11 items-center font-semibold text-warn-text"
              >
                {t(locale, "oc.badge.fix")}
              </Link>
            </div>
          )}
          {day?.tasks && <TasksCard locale={locale} tasks={day.tasks} />}
          {day?.complaints && <ComplaintsCard locale={locale} complaints={day.complaints} />}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_23.75rem]">
            <Card
              title={t(locale, "oc.requestsWaiting")}
              actions={<Link href="/owner/requests">{t(locale, "oc.viewAll")}</Link>}
            >
              {waiting.length === 0 ? (
                <EmptyState text={t(locale, "owner.noRequests")} />
              ) : (
                <ul className="flex flex-col divide-y divide-line">
                  {waiting.map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span>
                        <b>{r.tenant_first_name}</b>
                        <span className="block text-small text-ink-muted">
                          {t(locale, `request.kind.${r.kind}` as MessageKey)} ·{" "}
                          {r.kind === "visit" && r.slot_at
                            ? `${formatDate(new Date(r.slot_at))}, ${formatTime(new Date(r.slot_at))}`
                            : r.move_in_date
                              ? `${t(locale, "moveIn")} ${formatDayMonth(r.move_in_date)}`
                              : ""}
                        </span>
                      </span>
                      <Link href="/owner/requests" className={btn.secondary}>
                        {t(locale, "owner.requestsTitle")}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <div className="flex flex-col gap-4">
              <Card
                title={t(locale, "oc.topPending")}
                actions={
                  d.top_pending.length > 0 ? (
                    <OpButton
                      op={{ op: "remind", propertyId: p.id }}
                      label={t(locale, "oc.remindAll")}
                      kind="secondary"
                      done={t(locale, "oc.reminded", { count: d.residents_with_pending })}
                      locale={locale}
                    />
                  ) : undefined
                }
              >
                {d.top_pending.length === 0 ? (
                  <EmptyState text={t(locale, "oc.pay.empty")} />
                ) : (
                  <ul className="flex flex-col gap-2">
                    {d.top_pending.map((x) => (
                      <li key={x.stay_id} className="flex justify-between gap-2">
                        <span>
                          {t(locale, "oc.room", { label: `${x.room_label}${x.bed_label}` })} ·{" "}
                          {x.first_name}
                        </span>
                        <b>{formatPaise(x.pending_rent_paise)}</b>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              {waitlist && waitlist.length > 0 && <WaitlistCard locale={locale} rows={waitlist} />}
              <Card title={t(locale, "oc.thisWeek")}>
                {d.this_week.length === 0 ? (
                  <p className="text-ink-muted">{t(locale, "oc.nothingThisWeek")}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {d.this_week.map((w, i) => (
                      <li key={i} className="flex justify-between gap-2">
                        <span>{weekText(locale, w)}</span>
                        <span className="text-ink-muted">
                          {w.date === new Date().toISOString().slice(0, 10)
                            ? t(locale, "oc.today")
                            : formatDayMonth(w.date)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </OwnerShell>
  );
}

/**
 * The three things an owner does every day, first on a phone (docs/adr/0032 §5): big buttons, three across on a
 * phone, a row on wide screens. Record rent opens the Payments record form.
 */
/**
 * Record rent, Add expense, Add task. Phone (below md): the first thing on the page, three equal columns whose
 * short labels never wrap. Wider screens: under the greeting, as before.
 */
function DailyActions({ locale, phone }: { locale: Locale; phone: boolean }) {
  const actions: { href: string; label: MessageKey; short: MessageKey }[] = [
    { href: "/owner/payments#record", label: "today.recordRent", short: "today.short.recordRent" },
    {
      href: "/owner/book/add?direction=out",
      label: "book.addExpense",
      short: "today.short.addExpense",
    },
    { href: "/owner/tasks#new-task", label: "tasks.add", short: "today.short.addTask" },
  ];
  if (phone)
    return (
      <nav aria-label={t(locale, "today.actions")} className="md:hidden">
        <ul className="grid grid-cols-3 gap-2">
          {actions.map((a, i) => (
            <li key={a.href} className="min-w-0">
              <Link
                href={a.href}
                className={`flex min-h-14 w-full min-w-0 items-center justify-center overflow-hidden rounded-card px-1 py-2 text-center text-label whitespace-nowrap no-underline ${
                  i === 0
                    ? "bg-ink text-surface hover:bg-ink-hover hover:text-surface"
                    : "border border-line-input bg-surface text-ink"
                }`}
              >
                {t(locale, a.short)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    );
  return (
    <nav aria-label={t(locale, "today.actions")} className="hidden md:block">
      <ul className="flex flex-wrap gap-3">
        {actions.map((a, i) => (
          <li key={a.href} className="min-w-0">
            <Link
              href={a.href}
              className={`flex min-h-16 w-full min-w-48 items-center justify-center rounded-card px-2 py-2 text-center break-words font-semibold no-underline ${
                i === 0
                  ? "bg-ink text-surface hover:bg-ink-hover hover:text-surface"
                  : "border border-line-input bg-surface text-ink"
              }`}
            >
              {t(locale, a.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Today's figures (GET /v1/owner/today): money in and out today, cash in hand, Pending rent and beds available,
 * then bills to pay and expense claims waiting. A part the caller may not see is not sent and not shown.
 */
function TodayFigures({ locale, day }: { locale: Locale; day: OwnerToday }) {
  const { money, rent, beds, claims } = day;
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {money && (
          <Kpi
            label={t(locale, "today.money")}
            value={
              <span className="flex flex-col tabular-nums">
                <span>{t(locale, "today.in", { amount: formatPaise(money.in_paise) })}</span>
                <span>{t(locale, "today.out", { amount: formatPaise(money.out_paise) })}</span>
              </span>
            }
            detail={
              <>
                {t(locale, "today.moneyHelp")}{" "}
                <Link href="/owner/book" className="flex min-h-11 items-center self-start">
                  {t(locale, "oc.nav.book")}
                </Link>
              </>
            }
          />
        )}
        {money && (
          <Kpi
            label={t(locale, "book.cash")}
            value={<span className="tabular-nums">{formatPaise(money.cash_expected_paise)}</span>}
            detail={
              <>
                <span className="block">{t(locale, "today.cashExpected")}</span>
                <span className="block tabular-nums">
                  {money.last_count
                    ? `${t(locale, "book.lastCount", {
                        date: dayText(money.last_count.counted_on),
                        amount: formatPaise(money.last_count.counted_paise),
                      })} · ${differenceText(locale, money.last_count.difference_paise)}`
                    : t(locale, "book.noCount")}
                </span>
                <Link href="/owner/book/cash" className="flex min-h-11 items-center self-start">
                  {t(locale, "book.countCash")}
                </Link>
              </>
            }
          />
        )}
        {rent && (
          <Kpi
            label={t(locale, "oc.kpi.pending")}
            value={<span className="tabular-nums">{formatPaise(rent.pending_rent_paise)}</span>}
            tone={rent.pending_rent_paise > 0 ? "warn" : undefined}
            detail={
              <>
                {t(
                  locale,
                  rent.residents_with_pending === 1
                    ? "oc.kpi.pendingDetailOne"
                    : "oc.kpi.pendingDetail",
                  {
                    count: rent.residents_with_pending,
                    due: formatPaise(rent.rent_due_this_month_paise),
                  },
                )}{" "}
                <Link href="/owner/payments" className="flex min-h-11 items-center self-start">
                  {t(locale, "payments")}
                </Link>
              </>
            }
          />
        )}
        <Kpi
          label={t(locale, "today.bedsAvailable")}
          value={beds.available}
          tone="ok"
          detail={
            <>
              {t(locale, "today.bedsDetail", {
                occupied: beds.occupied,
                total: beds.total,
                held: beds.held,
                notice: beds.on_notice,
              })}{" "}
              <Link href="/owner/beds" className="flex min-h-11 items-center self-start">
                {t(locale, "oc.nav.beds")}
              </Link>
            </>
          }
        />
      </div>
      {money && money.bills_to_pay > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-warn-bg px-3 py-2 text-warn-text">
          <span className="tabular-nums">
            {t(locale, "book.billsOpen", {
              count: money.bills_to_pay,
              amount: formatPaise(money.bills_to_pay_paise),
            })}
            {money.bills_overdue > 0 &&
              ` · ${t(locale, "today.billsOverdue", { count: money.bills_overdue })}`}
          </span>
          <Link
            href="/owner/book/bills"
            className="inline-flex min-h-11 items-center font-semibold text-warn-text"
          >
            {t(locale, "book.billsSee")}
          </Link>
        </div>
      )}
      {claims && claims.waiting > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-surface-subtle px-3 py-2">
          <span className="tabular-nums">
            {t(locale, "today.claims", {
              count: claims.waiting,
              amount: formatPaise(claims.waiting_paise),
            })}
          </span>
          <Link
            href="/owner/book/claims"
            className="inline-flex min-h-11 items-center font-semibold"
          >
            {t(locale, "today.claimsSee")}
          </Link>
        </div>
      )}
    </>
  );
}

/** Tasks due today and overdue (the first five, overdue first), with the counts and a link to all of them. */
function TasksCard({ locale, tasks }: { locale: Locale; tasks: NonNullable<OwnerToday["tasks"]> }) {
  return (
    <Card
      title={t(locale, "oc.nav.tasks")}
      actions={<Link href="/owner/tasks">{t(locale, "oc.viewAll")}</Link>}
    >
      <p className="text-small text-ink-muted">
        {t(locale, "tasks.summary", { today: tasks.today, overdue: tasks.overdue })}
      </p>
      {tasks.items.length === 0 ? (
        <EmptyState text={t(locale, "tasks.empty.today")} />
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {tasks.items.map((task) => {
            const reason = taskReason(locale, task.reason_key, task.reason_params);
            return (
              <li key={task.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <span className="min-w-0">
                  <b>{taskTitle(locale, task)}</b>
                  {reason && <span className="block text-small text-ink-muted">{reason}</span>}
                </span>
                {task.overdue ? (
                  <StatusPill tone="issue">{t(locale, "tasks.overdue")}</StatusPill>
                ) : (
                  <StatusPill tone="neutral">{t(locale, "tasks.dueToday")}</StatusPill>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Open complaints: the count and the oldest three, with the room and how long each has been open (no names). */
function ComplaintsCard({
  locale,
  complaints,
}: {
  locale: Locale;
  complaints: NonNullable<OwnerToday["complaints"]>;
}) {
  return (
    <Card
      title={t(locale, "cp.dash.title")}
      actions={<Link href="/owner/complaints">{t(locale, "cp.dash.all")}</Link>}
    >
      {complaints.items.length === 0 ? (
        <EmptyState text={t(locale, "cp.dash.none")} />
      ) : (
        <>
          <p className="text-small text-ink-muted">
            {t(locale, "cp.dash.count", { count: complaints.open })}
          </p>
          <ul className="flex flex-col divide-y divide-line">
            {complaints.items.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/owner/complaints/${c.id}`}
                  className="flex min-h-11 flex-wrap items-start justify-between gap-2 py-2 text-ink"
                >
                  <span className="min-w-0">
                    <b>{t(locale, `cp.cat.${c.category}` as MessageKey)}</b>
                    <span className="block text-small text-ink-muted">
                      {t(locale, "oc.room", { label: c.room })} · {c.ref} ·{" "}
                      {openFor(locale, c.open_days)}
                    </span>
                  </span>
                  <StatusPill tone={statusTone(c.status)}>
                    {t(locale, `cp.status.${c.status}` as MessageKey)}
                  </StatusPill>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/** How many people wait for each room type ("Notify me"): a count only, never who. */
function WaitlistCard({ locale, rows }: { locale: Locale; rows: WaitlistCount[] }) {
  return (
    <Card title={t(locale, "oc.waitlist.title")}>
      <p className="text-small text-ink-muted">{t(locale, "oc.waitlist.help")}</p>
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li
            key={`${r.sharing}-${r.ac}-${r.attached_bath}`}
            className="flex justify-between gap-2"
          >
            <span>{roomTypeText(locale, r)}</span>
            <b>{t(locale, "oc.waitlist.count", { count: r.waiting })}</b>
          </li>
        ))}
      </ul>
    </Card>
  );
}

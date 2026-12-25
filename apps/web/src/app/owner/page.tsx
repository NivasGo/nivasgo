import {
  dashboard,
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
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PasswordPrompt } from "@/components/auth/PasswordPrompt";
import { VerifyEmailBanner } from "@/components/auth/VerifyEmailBanner";
import { NeedsYouNow } from "@/components/owner/NeedsYouNow";
import { TodayFilter } from "@/components/owner/TodayFilter";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Icon, type IconName } from "@/components/icons";
import { Alert, Card, Kpi, PageHeader, btn } from "@/components/owner/ui";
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
  const date = d.last_verified_at ? formatDayMonth(locale, d.last_verified_at) : "";
  if (!d.last_verified_at) return t(locale, "oc.freshness.never");
  if (!d.listed || d.freshness === "fresh") return t(locale, "oc.freshness.fresh", { date });
  if (d.freshness === "remind")
    return t(locale, "oc.freshness.remind", {
      date,
      outOfDate: d.out_of_date_on ? formatDayMonth(locale, d.out_of_date_on) : "",
    });
  if (d.freshness === "out_of_date")
    return t(locale, "oc.freshness.outOfDate", {
      date,
      hides: d.hides_on ? formatDayMonth(locale, d.hides_on) : "",
    });
  return t(locale, "oc.freshness.hidden", { date });
}

// Today, the owner dashboard (docs/adr/0032 §5; docs/design/screens/owner/Dashboard.dc.html; Srini, owner
// experience pass 2026-12-07): the daily actions, then "Needs you now" (one list by urgency, each item with its
// action), then the money summary (Pending rent, today's money, cash in hand) and beds, then bills, claims and
// the week. The plan-limit warning is on Plan & billing only (docs/adr/0031 §11).
export default async function OwnerDashboard({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner");
  const header = ctx.property;
  // Today shows every property unless one is chosen in its own filter (`?p=<id>`); the header switcher, which
  // scopes the other pages, is not changed by it (Srini, request 2026-12-13).
  const { p: pick } = await searchParams;
  const many = ctx.properties.length > 1;
  const only = many ? ctx.properties.find((x) => x.id === pick) : undefined;
  const all = many && !only;
  const p = only ?? header; // the property the single-property cards (this week, waitlist, badge) are about
  if (!ctx.canManage) {
    redirect("/owner/beds");
  }
  const client = await sessionClient(WEB_SESSION);
  const [{ data: d }, { data: waitlist }, { data: day }] = p
    ? await Promise.all([
        dashboard({ client, path: { property_id: p.id } }),
        propertyWaitlist({ client, path: { property_id: p.id } }),
        ownerToday({ client, query: all ? {} : { property_id: p.id } }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }];
  const name = (ctx.user.name ?? "").split(" ")[0] ?? "";
  const now = new Date();

  return (
    <OwnerShell ctx={ctx} locale={locale} active="dashboard" badge={{ requests: d?.open_requests }}>
      {/* Phone: the three daily actions come first, as one row that doesn't wrap (Srini, 2026-12-06). */}
      {p && <DailyActions locale={locale} phone />}
      {!ctx.user.email_verified && ctx.user.email ? (
        <VerifyEmailBanner locale={locale} email={ctx.user.email} owner />
      ) : (
        ctx.user.password_prompt && (
          <PasswordPrompt locale={locale} href="/owner/account#password" variant="bar" />
        )
      )}
      <PageHeader
        title={greeting(locale, name)}
        sub={
          <>
            <span className="whitespace-nowrap">{formatDate(locale, now)}</span>
            {/* Each part stays whole; a line may break only between them (spaces outside the spans). */}
            {/* Phones: the property's name is already in the header line, so it isn't repeated here and the
                Safe Stay badge stays on the date's line instead of starting a stray "· Safe Stay badge" line. */}
            {p && !all && (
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
      {p && <DailyActions locale={locale} phone={false} />}
      {p && many && (
        <TodayFilter
          properties={ctx.properties.map((x) => ({ id: x.id, name: x.name }))}
          current={only?.id ?? "all"}
          allLabel={t(locale, "today.allProperties")}
          label={t(locale, "today.showProperties")}
          locale={locale}
        />
      )}
      {!p ? (
        <Card>
          <p>{t(locale, "oc.noProperty")}</p>
        </Card>
      ) : !d || !day ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          {(day.photos_to_check ?? 0) > 0 && <FittedPhotos locale={locale} />}
          <NeedsYouNow
            locale={locale}
            needs={day.needs_you_now}
            propertyId={p.id}
            operatorId={p.operator_id}
            freshness={availabilityText(locale, d)}
            freshnessPropertyId={p.id}
            allProperties={all}
          />
          <TodayFigures locale={locale} day={day} />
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
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card
              title={many ? `${t(locale, "oc.thisWeek")} · ${p.name}` : t(locale, "oc.thisWeek")}
              icon="calendar"
            >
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
                          : formatDayMonth(locale, w.date)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            {waitlist && waitlist.length > 0 && <WaitlistCard locale={locale} rows={waitlist} />}
          </div>
        </>
      )}
    </OwnerShell>
  );
}

/**
 * "We fitted your photos" (photo editor PR 5; docs/design/APPROVED.md "Existing photos"): shown while any listing
 * photo of the property has an automatic 4:3 crop the owner hasn't checked. Phone: stacked; wider: one row.
 */
function FittedPhotos({ locale }: { locale: Locale }) {
  return (
    <section
      aria-label={t(locale, "pe.fit.cta")}
      className="flex flex-col gap-3 rounded-card bg-accent-tint p-4 md:flex-row md:items-center"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control bg-surface text-accent-text">
          <Icon name="crop" size={20} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-semibold">{t(locale, "pe.fit.title")}</p>
          <p className="text-small text-ink-muted">{t(locale, "pe.fit.why")}</p>
        </div>
      </div>
      <Link
        href="/owner/listing/check-crops"
        className={`${btn.primary} self-start md:self-center`}
      >
        {t(locale, "pe.fit.cta")}
      </Link>
    </section>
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
  const actions: { href: string; label: MessageKey; short: MessageKey; icon: IconName }[] = [
    {
      href: "/owner/payments#record",
      label: "today.recordRent",
      short: "today.short.recordRent",
      icon: "rupee",
    },
    {
      href: "/owner/book/add?direction=out",
      label: "book.addExpense",
      short: "today.short.addExpense",
      icon: "wallet",
    },
    {
      href: "/owner/tasks#new-task",
      label: "tasks.add",
      short: "today.short.addTask",
      icon: "plus",
    },
  ];
  // Record rent is the page's key action: coral (Srini, item 5). The others are quiet tiles with a coral icon.
  const look = (i: number) =>
    i === 0
      ? "bg-accent-text text-surface hover:bg-accent-hover hover:text-surface"
      : "bg-surface-subtle text-ink hover:bg-accent-tint hover:text-ink";
  if (phone)
    return (
      <nav aria-label={t(locale, "today.actions")} className="md:hidden">
        <ul className="grid grid-cols-3 gap-2">
          {actions.map((a, i) => (
            <li key={a.href} className="min-w-0">
              <Link
                href={a.href}
                className={`flex min-h-16 w-full min-w-0 flex-col items-center justify-center gap-1 overflow-hidden rounded-photo px-1 py-2 text-center text-label whitespace-nowrap no-underline ${look(i)}`}
              >
                <Icon
                  name={a.icon}
                  size={20}
                  className={`shrink-0 ${i === 0 ? "" : "text-accent-text"}`}
                />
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
              className={`flex min-h-16 w-full min-w-48 items-center justify-center gap-2 rounded-photo px-5 py-2 text-center break-words font-semibold no-underline ${look(i)}`}
            >
              <Icon
                name={a.icon}
                size={20}
                className={`shrink-0 ${i === 0 ? "" : "text-accent-text"}`}
              />
              {t(locale, a.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Today's figures (GET /v1/owner/today), after Needs you now: Pending rent, money in and out today, cash in hand
 * and beds available,
 * then bills to pay and expense claims waiting. A part the caller may not see is not sent and not shown.
 */
function TodayFigures({ locale, day }: { locale: Locale; day: OwnerToday }) {
  const { money, rent, beds, claims } = day;
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {rent && (
          <Kpi
            label={t(locale, "oc.kpi.pending")}
            icon="rupee"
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
        {money && (
          <Kpi
            label={t(locale, "today.money")}
            icon="wallet"
            size="md"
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
            icon="card"
            value={<span className="tabular-nums">{formatPaise(money.cash_expected_paise)}</span>}
            detail={
              <>
                <span className="block">{t(locale, "today.cashExpected")}</span>
                <span className="block tabular-nums">
                  {money.last_count
                    ? `${t(locale, "book.lastCount", {
                        date: dayText(locale, money.last_count.counted_on),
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
        <Kpi
          label={t(locale, "today.bedsAvailable")}
          icon="pg"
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
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel bg-surface-subtle px-4 py-2 sm:px-6">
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

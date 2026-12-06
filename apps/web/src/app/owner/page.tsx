import {
  dashboard,
  listComplaints,
  ownerRequests,
  propertyWaitlist,
  type Dashboard,
  type WaitlistCount,
} from "@nivasgo/api-client";
import {
  badgeReasonText,
  formatDate,
  formatDayMonth,
  formatPaise,
  formatTime,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { openFor } from "@/components/ComplaintTimeline";
import { OpButton } from "@/components/owner/OpButton";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, Kpi, PageHeader, btn, EmptyState } from "@/components/owner/ui";
import { roomTypeText } from "@/components/room-text";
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

// Owner dashboard (docs/design/screens/owner/Dashboard.dc.html).
export default async function OwnerDashboard() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner");
  const p = ctx.property;
  if (!ctx.canManage) {
    redirect("/owner/beds");
  }
  const client = await sessionClient(WEB_SESSION);
  const [{ data: d }, { data: reqs }, { data: waitlist }, { data: complaints }] = p
    ? await Promise.all([
        dashboard({ client, path: { property_id: p.id } }),
        ownerRequests({ client, query: { state: "open", property_id: p.id, limit: 5 } }),
        propertyWaitlist({ client, path: { property_id: p.id } }),
        listComplaints({
          client,
          headers: { "x-operator-id": p.operator_id },
          query: { state: "open", property_id: p.id, limit: 5 },
        }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }, { data: undefined }];
  const name = (ctx.user.name ?? "").split(" ")[0] ?? "";
  const now = new Date();
  const waiting = (reqs?.items ?? []).filter(
    (r) => r.status === "requested" || r.status === "new_time_proposed",
  );

  return (
    <OwnerShell ctx={ctx} locale={locale} active="dashboard" badge={{ requests: d?.open_requests }}>
      <PageHeader title={greeting(locale, name)} sub={formatDate(now)} />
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi
              label={t(locale, "oc.kpi.occupancy")}
              value={`${d.occupied_beds} / ${d.total_beds}`}
              detail={t(locale, "oc.kpi.occupancyDetail", {
                percent: d.total_beds ? Math.round((100 * d.occupied_beds) / d.total_beds) : 0,
                notices: d.on_notice,
              })}
            />
            <Kpi
              label={t(locale, "oc.kpi.available")}
              value={d.available_beds}
              tone="ok"
              detail={t(locale, "oc.kpi.availableDetail", { held: d.held_beds })}
            />
            <Kpi
              label={t(locale, "oc.kpi.pending")}
              value={formatPaise(d.pending_rent_paise)}
              tone={d.pending_rent_paise ? "warn" : undefined}
              detail={t(
                locale,
                d.residents_with_pending === 1 ? "oc.kpi.pendingDetailOne" : "oc.kpi.pendingDetail",
                {
                  count: d.residents_with_pending,
                  due: formatPaise(d.rent_due_this_month_paise),
                },
              )}
            />
            <Kpi
              label={t(locale, "oc.kpi.badge")}
              value={d.verified ? t(locale, "oc.badge.active") : t(locale, "oc.badge.inactive")}
              tone={d.verified ? "ok" : "warn"}
              detail={
                d.verified ? undefined : (
                  <>
                    {/* Always give the reason: the first one, then the compliance page for the rest. */}
                    {d.badge_reasons[0] && (
                      <span className="block text-ink">
                        {badgeReasonText(locale, d.badge_reasons[0])}
                      </span>
                    )}
                    <Link href="/owner/compliance">{t(locale, "oc.badge.fix")}</Link>
                  </>
                )
              }
            />
          </div>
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
              {complaints && (
                <Card
                  title={t(locale, "cp.dash.title")}
                  actions={<Link href="/owner/complaints">{t(locale, "cp.dash.all")}</Link>}
                >
                  {complaints.items.length === 0 ? (
                    <EmptyState text={t(locale, "cp.dash.none")} />
                  ) : (
                    <ul className="flex flex-col divide-y divide-line">
                      {complaints.items.map((c) => (
                        <li key={c.id}>
                          <Link
                            href={`/owner/complaints/${c.id}`}
                            className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 text-ink no-underline"
                          >
                            <span>
                              {t(locale, `cp.cat.${c.category}`)} ·{" "}
                              {t(locale, "cp.where", { room: c.room, bed: c.bed })}
                            </span>
                            <span className="text-small text-ink-muted tabular-nums">
                              {openFor(locale, c.open_days)}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              )}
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

import { adminBookings, adminDisputes, adminRefundEscalations } from "@nivasgo/api-client";
import { formatDayMonth, formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import {
  cancelBookingAction,
  clearRefundEscalationAction,
  resolveDisputeAction,
} from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import {
  Card,
  Empty,
  Pager,
  ReasonForm,
  Tabs,
  btn,
  input,
  when,
  withQuery,
  StatusPill,
} from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

const STATUSES = [
  "requested",
  "accepted",
  "confirmed",
  "moved_in",
  "moved_out",
  "declined",
  "expired",
  "cancelled",
] as const;
type Status = (typeof STATUSES)[number];
const STATUS_KEY: Record<Status, MessageKey> = {
  requested: "booking.requested",
  accepted: "booking.accepted",
  confirmed: "booking.confirmed",
  moved_in: "booking.movedIn",
  moved_out: "booking.movedOut",
  declined: "booking.declined",
  expired: "booking.expired",
  cancelled: "status.cancelled",
};
const OPEN: Status[] = ["requested", "accepted", "confirmed"];
/** A payment that is, or may still become, a booking amount to refund (the API checks the same). */
const REFUNDABLE = ["created", "pending", "paid"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bookings (find one, cancel with a reason), disputes (tenants' reports; resolve with an answer) and overdue UPI
 * refunds (7 days unrecorded; clear with what was checked).
 */
export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    status?: string;
    id?: string;
    state?: string;
    cursor?: string;
    error?: string;
  }>;
}) {
  const { user, locale, client } = await adminPage("/bookings");
  const sp = await searchParams;
  // Support handles disputes and unpaid bookings; a paid booking amount means a refund, so only
  // finance or a platform admin cancels those.
  const canSupport = hasRole(user, "platform_admin", "support");
  const canRefund = hasRole(user, "platform_admin", "finance");
  const view =
    canSupport && (sp.view === "disputes" || sp.view === "refunds") ? sp.view : "bookings";
  const tabs = canSupport && (
    <Tabs
      locale={locale}
      label={t(locale, "admin.nav.bookings")}
      current={view}
      tabs={[
        { key: "bookings", href: "/bookings", text: "admin.bk.bookings" },
        { key: "disputes", href: "/bookings?view=disputes", text: "admin.bk.disputes" },
        { key: "refunds", href: "/bookings?view=refunds", text: "admin.bk.refunds" },
      ]}
    />
  );

  if (view === "refunds") {
    const state = sp.state === "cleared" ? "cleared" : "open";
    const { data } = await adminRefundEscalations({
      client,
      query: { state, cursor: sp.cursor, limit: 20 },
    });
    const items = data?.items ?? [];
    return (
      <AdminShell
        locale={locale}
        user={user}
        current="/bookings"
        title={t(locale, "admin.nav.bookings")}
        error={errorCode(sp.error)}
      >
        {tabs}
        <Tabs
          locale={locale}
          label={t(locale, "admin.bk.refunds")}
          current={state}
          tabs={(["open", "cleared"] as const).map((s) => ({
            key: s,
            href: `/bookings?view=refunds&state=${s}`,
            text: `admin.bk.refund.${s}`,
          }))}
        />
        <p className="text-small text-ink-muted">{t(locale, "admin.bk.refund.help")}</p>
        {!data && <p role="alert">{t(locale, "search.error")}</p>}
        {data && items.length === 0 && <Empty locale={locale} />}
        <ul className="flex flex-col gap-3">
          {items.map((x) => (
            <li key={x.id}>
              <Card>
                <p className="font-semibold">
                  {x.operator_name} · {x.property_name} · {formatPaise(x.amount_paise)}
                </p>
                <p className="text-small text-ink-muted">
                  {[x.payer_first_name, x.payment_ref, x.booking_ref].filter(Boolean).join(" · ")}
                </p>
                <p className="text-small text-ink-muted">
                  {t(locale, "admin.bk.refund.detail", {
                    date: formatDayMonth(locale, x.due_since.slice(0, 10)),
                    when: when(locale, x.escalated_at),
                  })}
                </p>
                <p>
                  {x.refunded && x.refund_ref ? (
                    <StatusPill tone="available">
                      {t(locale, "admin.bk.refund.refunded", { ref: x.refund_ref })}
                    </StatusPill>
                  ) : (
                    <StatusPill tone="issue">{t(locale, "admin.bk.refund.notRefunded")}</StatusPill>
                  )}
                </p>
                {x.clear_reason && (
                  <p className="rounded-card bg-surface-subtle p-3">
                    <b>{t(locale, "admin.bk.resolution")}</b> {x.clear_reason}
                  </p>
                )}
                {!x.cleared_at && (
                  <ReasonForm
                    action={clearRefundEscalationAction.bind(null, x.id)}
                    locale={locale}
                    label="admin.bk.refund.clearLabel"
                    button="admin.bk.refund.clear"
                    danger={false}
                  />
                )}
              </Card>
            </li>
          ))}
        </ul>
        <Pager
          locale={locale}
          href={
            data?.next_cursor
              ? withQuery("/bookings", { view, state, cursor: data.next_cursor })
              : null
          }
        />
      </AdminShell>
    );
  }

  if (view === "disputes") {
    const state = sp.state === "resolved" ? "resolved" : "open";
    const { data } = await adminDisputes({
      client,
      query: { state, cursor: sp.cursor, limit: 20 },
    });
    const items = data?.items ?? [];
    return (
      <AdminShell
        locale={locale}
        user={user}
        current="/bookings"
        title={t(locale, "admin.nav.bookings")}
        error={errorCode(sp.error)}
      >
        {tabs}
        <Tabs
          locale={locale}
          label={t(locale, "admin.bk.disputes")}
          current={state}
          tabs={(["open", "resolved"] as const).map((s) => ({
            key: s,
            href: `/bookings?view=disputes&state=${s}`,
            text: `admin.bk.dispute.${s}`,
          }))}
        />
        {!data && <p role="alert">{t(locale, "search.error")}</p>}
        {data && items.length === 0 && <Empty locale={locale} />}
        <ul className="flex flex-col gap-3">
          {items.map((d) => (
            <li key={d.id}>
              <Card>
                <p className="font-semibold">
                  {t(locale, `dispute.kind.${d.kind}` as MessageKey)} · {d.property}
                </p>
                <p className="text-small text-ink-muted">
                  {d.booking_status && (
                    <>
                      {d.tenant_name} · {t(locale, STATUS_KEY[d.booking_status])} ·{" "}
                    </>
                  )}
                  {d.payment_ref && <>{d.payment_ref} · </>}
                  {when(locale, d.created_at)}
                  {d.booking_id && (
                    <>
                      {" "}
                      ·{" "}
                      <a href={`/bookings?id=${d.booking_id}`}>
                        {t(locale, "admin.bk.openBooking")}
                      </a>
                    </>
                  )}
                </p>
                <p className="whitespace-pre-line">{d.description}</p>
                {d.resolution && (
                  <p className="rounded-card bg-surface-subtle p-3">
                    <b>{t(locale, "admin.bk.resolution")}</b> {d.resolution}
                  </p>
                )}
                {d.status === "open" && (
                  <ReasonForm
                    action={resolveDisputeAction.bind(null, d.id)}
                    locale={locale}
                    label="admin.bk.resolutionLabel"
                    button="admin.bk.resolve"
                    danger={false}
                    name="resolution"
                  />
                )}
              </Card>
            </li>
          ))}
        </ul>
        <Pager
          locale={locale}
          href={
            data?.next_cursor
              ? withQuery("/bookings", { view, state, cursor: data.next_cursor })
              : null
          }
        />
      </AdminShell>
    );
  }

  const status = STATUSES.includes(sp.status as Status) ? (sp.status as Status) : undefined;
  // The box takes the reference people quote (BK-…); links from disputes carry the id.
  const typed = sp.id?.trim().toUpperCase();
  const ref = typed && /^BK-[2-9A-HJ-NP-Z]{6}$/.test(typed) ? typed : undefined;
  const id = !ref && sp.id && UUID.test(sp.id) ? sp.id : undefined;
  const { data } = await adminBookings({
    client,
    query: { status, booking_id: id, ref, cursor: sp.cursor, limit: 20 },
  });
  const items = data?.items ?? [];
  const here = withQuery("/bookings", { status, id });

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/bookings"
      title={t(locale, "admin.nav.bookings")}
      error={errorCode(sp.error)}
    >
      {tabs}
      <form className="flex flex-wrap gap-2" action="/bookings">
        <input
          name="id"
          defaultValue={ref ?? (id ? data?.items[0]?.ref : undefined)}
          placeholder={t(locale, "admin.bk.findId")}
          aria-label={t(locale, "admin.bk.findId")}
          className={`${input} flex-1`}
        />
        <select
          name="status"
          defaultValue={status ?? ""}
          aria-label={t(locale, "admin.bk.status")}
          className={input}
        >
          <option value="">{t(locale, "admin.bk.anyStatus")}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(locale, STATUS_KEY[s])}
            </option>
          ))}
        </select>
        <button type="submit" className={btn.secondary}>
          {t(locale, "admin.find")}
        </button>
      </form>
      <p className="text-small text-ink-muted">{t(locale, "admin.bk.logged")}</p>
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      {data && items.length === 0 && <Empty locale={locale} />}
      <ul className="flex flex-col gap-3">
        {items.map((b) => (
          <li key={b.id}>
            <Card>
              <p className="font-semibold">
                {b.property} · {t(locale, STATUS_KEY[b.status])}
                {b.open_dispute && (
                  <span className="ml-2 align-middle">
                    <StatusPill tone="issue">{t(locale, "admin.bk.hasDispute")}</StatusPill>
                  </span>
                )}
              </p>
              <p className="text-small text-ink-muted">
                {b.tenant_name} · {t(locale, "admin.bk.moveIn")}{" "}
                {formatDayMonth(locale, b.move_in_date)} · {formatPaise(b.rent_paise)} ·{" "}
                {t(locale, "admin.bk.amount")} {formatPaise(b.booking_amount_paise)}
                {b.payment_status
                  ? ` (${t(locale, `admin.pay.${b.payment_status}` as MessageKey)})`
                  : ""}{" "}
                · {when(locale, b.created_at)}
              </p>
              <p className="text-small text-ink-muted tabular-nums">{b.ref}</p>
              {OPEN.includes(b.status) &&
                (REFUNDABLE.includes(b.payment_status ?? "") ? canRefund : canSupport) && (
                  <ReasonForm
                    action={cancelBookingAction.bind(null, b.id, here)}
                    locale={locale}
                    label="admin.reasonTenant"
                    button="admin.bk.cancel"
                  />
                )}
              {OPEN.includes(b.status) &&
                REFUNDABLE.includes(b.payment_status ?? "") &&
                !canRefund && (
                  <p className="text-small text-ink-muted">
                    {t(locale, "admin.bk.paidNeedsFinance")}
                  </p>
                )}
            </Card>
          </li>
        ))}
      </ul>
      <Pager
        locale={locale}
        href={
          data?.next_cursor
            ? withQuery("/bookings", { status, id, cursor: data.next_cursor })
            : null
        }
      />
    </AdminShell>
  );
}

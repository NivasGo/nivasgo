import type { Dispute, UpiPayment } from "@nivasgo/api-client";
import { formatDayMonth, formatPaise, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { keepRefs } from "@/components/RefText";
import { ReportUpiProblem, StartAgainButton } from "@/components/UpiPay";
import { ownerFirstName, whenText } from "@/lib/upi";

export type UpiState =
  "pay" | "waiting" | "confirmed" | "not_received" | "expired" | "late" | "refunded";

/** Where an order stands, in the tenant's terms. `created` past its time is expired whatever the worker says. */
export function upiStateOf(o: UpiPayment, now = Date.now()): UpiState {
  switch (o.status) {
    case "refunded":
      return "refunded";
    case "paid":
      return o.late ? "late" : "confirmed";
    case "pending":
      return "waiting";
    case "failed":
      return "not_received";
    case "expired":
      return "expired";
    default:
      return Date.parse(o.expires_at) <= now ? "expired" : "pay";
  }
}

const TONE: Record<UpiState, string> = {
  pay: "bg-surface-subtle text-ink",
  waiting: "bg-warn-bg text-warn-text",
  confirmed: "bg-available-bg text-available",
  not_received: "bg-danger-bg text-danger",
  expired: "bg-danger-bg text-danger",
  late: "bg-warn-bg text-warn-text",
  refunded: "bg-surface-subtle text-ink",
};
const BADGE = {
  pay: "upay.state.waiting",
  waiting: "upay.state.waiting",
  confirmed: "upay.state.confirmed",
  not_received: "upay.state.notReceived",
  expired: "upay.state.expired",
  late: "upay.state.late",
  refunded: "upay.state.refunded",
} as const;
const ICON = {
  pay: "clock",
  waiting: "clock",
  confirmed: "check",
  not_received: "alert",
  expired: "alert",
  late: "clock",
  refunded: "rupee",
} as const;

/** The problems the tenant reported about this payment, with support's answer next to it. */
export function Reports({
  locale,
  order,
  disputes,
}: {
  locale: Locale;
  order: UpiPayment;
  disputes: Dispute[];
}) {
  const mine = disputes.filter((d) => d.kind === "upi_payment" && d.payment_ref === order.ref);
  return (
    <>
      {mine.map((d) => (
        <div
          key={d.id}
          data-testid="upi-report"
          data-status={d.status}
          className="rounded-card bg-surface-subtle p-3 text-small"
        >
          <b>{keepRefs(t(locale, "upay.report.reported", { ref: order.ref }))}</b> ·{" "}
          {formatDayMonth(locale, d.created_at)}
          <span className="block">
            {d.resolution
              ? t(locale, "upay.report.answer", { answer: d.resolution })
              : t(locale, "upay.report.waiting")}
          </span>
        </div>
      ))}
    </>
  );
}

/**
 * Where a payment by UPI stands, with the reason: waiting for the owner, confirmed, not received (the owner's
 * words, Pay again, Report a problem), the time ran out, arrived after the hold ended, refunded (RF- and the owner's
 * reason), and the problem the tenant reported with support's answer. `link` adds "open" to the payment's own page.
 */
export function UpiStateCard({
  order,
  disputes,
  locale,
  link = false,
  payLinkToken,
  mobileLogin = false,
}: {
  order: UpiPayment;
  disputes: Dispute[];
  locale: Locale;
  link?: boolean;
  /** Shown on a pay link's page (no login): Pay again goes through the link; no Report a problem. */
  payLinkToken?: string;
  /** SMS and WhatsApp are on only with mobile login (MOBILE_LOGIN_ENABLED); off, the copy says email. */
  mobileLogin?: boolean;
}) {
  const state = upiStateOf(order);
  const name = ownerFirstName(order.upi_name);
  const amount = formatPaise(order.amount_paise);
  // A ready reason comes as a code, shown in this reader's language; the owner's own words show as typed.
  const reason = order.not_received_reason_code
    ? t(locale, `uo.nr.${order.not_received_reason_code}`, { amount, ref: order.ref })
    : (order.not_received_reason ?? "");
  const booking = order.purpose === "booking_amount";
  const open = disputes.some(
    (d) => d.kind === "upi_payment" && d.payment_ref === order.ref && d.status === "open",
  );
  const title =
    state === "waiting"
      ? t(locale, "upay.wait.title", { name })
      : state === "confirmed"
        ? booking
          ? t(locale, "booking.confirmed")
          : t(locale, "upay.confirmed.other", { name, amount })
        : state === "not_received"
          ? t(locale, "upay.nr.title", { name, reason })
          : state === "expired"
            ? t(locale, booking ? "upay.expired.booking" : "upay.expired.other")
            : state === "late"
              ? t(
                  locale,
                  order.late_because === "cancelled"
                    ? "upay.lateCancelled.title"
                    : "upay.late.title",
                  { amount },
                )
              : state === "refunded"
                ? t(locale, "upay.refunded.title", { amount })
                : t(locale, "upay.upi");
  return (
    <section
      aria-label={`${order.ref}`}
      data-testid="upi-state"
      data-state={state}
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
    >
      <span
        className={`flex w-fit items-center gap-1.5 rounded-chip px-3 py-1 text-label ${TONE[state]}`}
      >
        <Icon name={ICON[state]} size={16} />
        {t(
          locale,
          state === "late" && order.late_because === "cancelled"
            ? "upay.state.refundDue"
            : BADGE[state],
        )}
      </span>
      <b className="text-lead">{keepRefs(title)}</b>

      {state === "waiting" && order.tenant_says_paid_at && (
        <>
          <p>
            {t(locale, "upay.wait.said", {
              amount,
              when: whenText(locale, order.tenant_says_paid_at),
            })}
          </p>
          {order.tenant_upi_ref && (
            <span className="text-ink-muted tabular-nums">
              {t(locale, "upay.wait.ref", {
                ref: order.tenant_upi_ref.replace(/(\d{4})(?=\d)/g, "$1 "),
              })}
            </span>
          )}
          <div className="flex flex-col gap-1 rounded-card bg-surface-subtle p-4">
            <b>{t(locale, "upay.wait.next")}</b>
            <ul className="ml-5 list-disc">
              <li>
                {t(locale, booking ? "upay.wait.n1.booking" : "upay.wait.n1.other", { name })}
              </li>
              <li>{t(locale, mobileLogin ? "upay.wait.n2" : "upay.wait.n2.email")}</li>
            </ul>
          </div>
        </>
      )}
      {state === "late" && (
        <p>
          {t(
            locale,
            order.late_because === "cancelled" ? "upay.lateCancelled.body" : "upay.late.body",
            { name, amount },
          )}
        </p>
      )}
      {state === "late" && order.refund_escalated && (
        <p className="font-semibold">{t(locale, "upay.refundEscalated")}</p>
      )}
      {state === "refunded" && (
        <p>
          {order.refund_ref && (
            <span className="tabular-nums">
              {keepRefs(t(locale, "ref.refund", { ref: order.refund_ref }))}
              {" · "}
            </span>
          )}
          {/* A ready reason is a code: shown in the reader's language; the owner's own words as typed. */}
          {(order.refund_reason_code || order.refund_reason) &&
            t(locale, "upay.refunded.reason", {
              reason: order.refund_reason_code
                ? t(locale, `uo.refund.why.${order.refund_reason_code}`)
                : (order.refund_reason ?? ""),
            })}
        </p>
      )}
      {state === "confirmed" && order.receipt_number && (
        <span className="font-semibold tabular-nums">
          {t(locale, "upay.receipt", { number: order.receipt_number })}
        </span>
      )}
      <span className="text-small text-ink-muted tabular-nums">
        {keepRefs(t(locale, "ref.payment", { ref: order.ref }))} · {amount}
        {order.booking_ref && <> · {keepRefs(order.booking_ref)}</>}
      </span>

      <div className="flex flex-wrap gap-2">
        {(state === "not_received" || state === "expired") && payLinkToken && (
          <Link
            href={`/pay/${payLinkToken}/upi?start=1&lang=${locale}`}
            prefetch={false}
            className="flex h-11 items-center rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:bg-ink-hover"
          >
            {t(locale, state === "expired" ? "upay.startAgain" : "upay.nr.pay")}
          </Link>
        )}
        {(state === "not_received" || state === "expired") && !payLinkToken && (
          <StartAgainButton
            orderRef={order.ref}
            locale={locale}
            label={t(locale, state === "expired" ? "upay.startAgain" : "upay.nr.pay")}
          />
        )}
        {state === "pay" && link && (
          <Link
            href={`/payment/upi/${order.ref}`}
            className="flex h-11 items-center rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:bg-ink-hover"
          >
            {t(locale, "upay.payButton", { amount })}
          </Link>
        )}
        {state !== "pay" && link && (
          <Link
            href={`/payment/upi/${order.ref}`}
            className="flex min-h-11 items-center text-small underline"
          >
            {order.ref}
          </Link>
        )}
        {!open && state !== "pay" && !payLinkToken && (
          <ReportUpiProblem paymentId={order.id} locale={locale} />
        )}
      </div>
      <Reports locale={locale} order={order} disputes={disputes} />
    </section>
  );
}

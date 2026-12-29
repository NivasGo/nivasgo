import {
  myBookings,
  payBookingAmountByUpi,
  payDepositByUpi,
  payRentByUpi,
  problemCode,
  reportUpiProblem,
  type AppRoutersUpiPaymentsMethodOut,
  type Dispute,
  type UpiPayment,
} from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  formatDayMonth,
  formatPaise,
  formatTime,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Icon, type IconName } from "@/Icon";
import { useLocale } from "@/locale";
import { keepRefs } from "@/refs";
import { Field, Note } from "@/screen";
import { useSession } from "@/session";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Button, Txt } from "@/ui";

// Pay by UPI, the tenant's side (docs/design/proposals/2026-12-11-payments, screens 1 to 3): the state of one payment
// with its reason, and the actions that follow (Pay again, Report a problem). The web twin is components/UpiState.tsx.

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

export const whenText = (locale: Locale, iso: string) =>
  `${formatDate(locale, new Date(iso))}, ${formatTime(new Date(iso))}`;

/** The owner as a person says it: the UPI name's first word, "RAMESH KUMAR" -> "Ramesh". */
export function ownerFirstName(upiName: string): string {
  const first = upiName.trim().split(/\s+/)[0] ?? upiName;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

/** Why a way to pay isn't offered, in words for the tenant ("" when it is offered). */
export const reasonKey = (reason: AppRoutersUpiPaymentsMethodOut["reason"] | undefined) =>
  reason ? (`upay.reason.${reason}` as MessageKey) : null;

/** "Pay again" / "Start again": a fresh order for the same kind of payment. Returns the new PY- or an error code. */
export function useStartAgain() {
  const { withAuth } = useSession();
  return async (order: UpiPayment): Promise<{ ref: string } | { code: string }> => {
    let r;
    if (order.purpose === "booking_amount") {
      const list = await withAuth((client) => myBookings({ client, query: { limit: 50 } }));
      const booking = list?.data?.items.find(
        (b) => b.status === "accepted" && b.ref === order.booking_ref,
      );
      if (!booking) return { code: "booking_not_payable" };
      r = await withAuth((client) =>
        payBookingAmountByUpi({ client, path: { booking_id: booking.id } }),
      );
    } else if (order.purpose === "rent") {
      r = await withAuth((client) => payRentByUpi({ client, body: { stay_ref: order.stay_ref } }));
    } else {
      r = await withAuth((client) =>
        payDepositByUpi({ client, body: { stay_ref: order.stay_ref } }),
      );
    }
    if (r?.data) return { ref: r.data.ref };
    return { code: r ? problemCode(r.error) : "network_error" };
  };
}

/** "Report a problem": what happened (20+ characters) and, if known, the 12-digit UPI reference. */
export function ReportForm({
  paymentId,
  onDone,
  onCancel,
}: {
  paymentId: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { locale, tr } = useLocale();
  const s = useS();
  const { withAuth } = useSession();
  const [text, setText] = useState("");
  const [upiRef, setUpiRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const digits = upiRef.replace(/\s/g, "");
  const send = async () => {
    if (text.trim().length < 20) return setError(tr("upay.report.help"));
    if (digits && !/^[0-9]{12}$/.test(digits)) return setError(tr("upay.refInvalid"));
    setBusy(true);
    const r = await withAuth((client) =>
      reportUpiProblem({
        client,
        body: { payment_id: paymentId, description: text.trim(), upi_ref: digits || null },
      }),
    );
    setBusy(false);
    if (r?.data) onDone();
    else setError(errorMessage(locale, r ? problemCode(r.error) : "network_error"));
  };
  return (
    <View style={s.form}>
      <Field
        label={tr("upay.report.what")}
        value={text}
        onChange={setText}
        multiline
        maxLength={1000}
        help={tr("upay.report.help")}
        testID="upi-report-text"
      />
      <Field
        label={tr("upay.ref")}
        value={upiRef}
        onChange={setUpiRef}
        keyboardType="number-pad"
        maxLength={14}
      />
      {error && <Note tone="danger">{error}</Note>}
      <View style={s.row}>
        <Button
          label={tr("upay.report.send")}
          disabled={busy}
          onPress={() => void send()}
          testID="upi-report-send"
        />
        <Button kind="secondary" label={tr("dispute.close")} onPress={onCancel} />
      </View>
    </View>
  );
}

const TONE: Record<UpiState, { bg: string; fg: string }> = {
  pay: { bg: color["surface-subtle"], fg: color.ink },
  waiting: { bg: color["warn-bg"], fg: color["warn-text"] },
  confirmed: { bg: color["available-bg"], fg: color.available },
  not_received: { bg: color["danger-bg"], fg: color.danger },
  expired: { bg: color["danger-bg"], fg: color.danger },
  late: { bg: color["warn-bg"], fg: color["warn-text"] },
  refunded: { bg: color["surface-subtle"], fg: color.ink },
};
const BADGE: Record<UpiState, MessageKey> = {
  pay: "upay.state.waiting",
  waiting: "upay.state.waiting",
  confirmed: "upay.state.confirmed",
  not_received: "upay.state.notReceived",
  expired: "upay.state.expired",
  late: "upay.state.late",
  refunded: "upay.state.refunded",
};
const ICON: Record<UpiState, IconName> = {
  pay: "clock",
  waiting: "clock",
  confirmed: "check",
  not_received: "alert",
  expired: "alert",
  late: "clock",
  refunded: "rupee",
};

/** The problems the tenant reported about this payment, with support's answer next to it. */
export function Reports({ order, disputes }: { order: UpiPayment; disputes: Dispute[] }) {
  const { locale, tr } = useLocale();
  const s = useS();
  const mine = disputes.filter((d) => d.kind === "upi_payment" && d.payment_ref === order.ref);
  return (
    <>
      {mine.map((d) => (
        <View key={d.id} style={s.report} testID="upi-report">
          <Txt size="small" weight="bold">
            {tr("upay.report.reported", { ref: order.ref })} ·{" "}
            {formatDayMonth(locale, d.created_at)}
          </Txt>
          <Txt size="small">
            {d.resolution
              ? tr("upay.report.answer", { answer: d.resolution })
              : tr("upay.report.waiting")}
          </Txt>
        </View>
      ))}
    </>
  );
}

/**
 * Where a payment by UPI stands, with the reason: waiting for the owner, confirmed (with the receipt), not received
 * (the owner's words, Pay again, Report a problem), the time ran out, arrived after the hold ended, refunded (RF- and
 * the owner's reason), and the problem the tenant reported with support's answer. `onOpen` makes the card open the
 * payment's own screen (Bookings & visits); `onReport` opens the report form.
 */
export function UpiStateCard({
  order,
  disputes,
  onReport,
  onOpen,
  onPayAgain,
}: {
  order: UpiPayment;
  disputes: Dispute[];
  /** Opens the report form; without it (a pay link, no login) there is no Report a problem. */
  onReport?: () => void;
  onOpen?: () => void;
  /** A pay link's own Pay again (through its token); default: a fresh order for the logged-in payer. */
  onPayAgain?: () => Promise<void>;
}) {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const startAgain = useStartAgain();
  const [error, setError] = useState<string | null>(null);
  const state = upiStateOf(order);
  const name = ownerFirstName(order.upi_name);
  const amount = formatPaise(order.amount_paise);
  // A ready reason comes as a code, shown in this reader's language; the owner's own words show as typed.
  const reason = order.not_received_reason_code
    ? tr(`uo.nr.${order.not_received_reason_code}`, { amount, ref: order.ref })
    : (order.not_received_reason ?? "");
  const booking = order.purpose === "booking_amount";
  const open = disputes.some(
    (d) => d.kind === "upi_payment" && d.payment_ref === order.ref && d.status === "open",
  );
  const title =
    state === "waiting"
      ? tr("upay.wait.title", { name })
      : state === "confirmed"
        ? booking
          ? tr("booking.confirmed")
          : tr("upay.confirmed.other", { name, amount })
        : state === "not_received"
          ? tr("upay.nr.title", { name, reason })
          : state === "expired"
            ? tr(booking ? "upay.expired.booking" : "upay.expired.other")
            : state === "late"
              ? tr(
                  order.late_because === "cancelled"
                    ? "upay.lateCancelled.title"
                    : "upay.late.title",
                  { amount },
                )
              : state === "refunded"
                ? tr("upay.refunded.title", { amount })
                : tr("upay.upi");
  const again = async () => {
    setError(null);
    if (onPayAgain) return onPayAgain();
    const r = await startAgain(order);
    if ("ref" in r) router.push(`/payment/upi/${r.ref}`);
    else setError(errorMessage(locale, r.code));
  };
  return (
    <View style={s.card} testID="upi-state" accessibilityLabel={`${state}`}>
      <View style={[s.badge, { backgroundColor: TONE[state].bg }]}>
        <Icon name={ICON[state]} size={m.tx(16)} tint={TONE[state].fg} />
        <Txt size="label" weight="semibold" style={{ color: TONE[state].fg }}>
          {tr(
            state === "late" && order.late_because === "cancelled"
              ? "upay.state.refundDue"
              : BADGE[state],
          )}
        </Txt>
      </View>
      <Txt weight="semibold" size="body">
        {title}
      </Txt>
      {state === "waiting" && order.tenant_says_paid_at && (
        <>
          <Txt>
            {tr("upay.wait.said", {
              amount,
              when: whenText(locale, order.tenant_says_paid_at),
            })}
          </Txt>
          {order.tenant_upi_ref && (
            <Txt tone="muted">
              {tr("upay.wait.ref", { ref: order.tenant_upi_ref.replace(/(\d{4})(?=\d)/g, "$1 ") })}
            </Txt>
          )}
          <View style={s.next}>
            <Txt weight="bold">{tr("upay.wait.next")}</Txt>
            <Txt>• {tr(booking ? "upay.wait.n1.booking" : "upay.wait.n1.other", { name })}</Txt>
            <Txt>• {tr("upay.wait.n2")}</Txt>
          </View>
        </>
      )}
      {state === "late" && (
        <Txt>
          {tr(order.late_because === "cancelled" ? "upay.lateCancelled.body" : "upay.late.body", {
            name,
            amount,
          })}
        </Txt>
      )}
      {state === "late" && order.refund_escalated && (
        <Txt weight="semibold">{tr("upay.refundEscalated")}</Txt>
      )}
      {state === "refunded" && (
        <Txt>
          {order.refund_ref ? `${tr("ref.refund", { ref: order.refund_ref })} · ` : ""}
          {/* A ready reason is a code: shown in the reader's language; the owner's own words as typed. */}
          {order.refund_reason_code
            ? tr("upay.refunded.reason", {
                reason: tr(`uo.refund.why.${order.refund_reason_code}`),
              })
            : order.refund_reason
              ? tr("upay.refunded.reason", { reason: order.refund_reason })
              : ""}
        </Txt>
      )}
      {state === "confirmed" && order.receipt_number && (
        <Txt weight="semibold">{tr("upay.receipt", { number: order.receipt_number })}</Txt>
      )}
      <Txt size="small" tone="muted">
        {tr("ref.payment", { ref: order.ref })} · {amount}
        {order.booking_ref ? ` · ${keepRefs(order.booking_ref)}` : ""}
      </Txt>
      {error && <Note tone="danger">{error}</Note>}
      <View style={s.row}>
        {(state === "not_received" || state === "expired") && (
          <Button
            label={tr(state === "expired" ? "upay.startAgain" : "upay.nr.pay")}
            onPress={() => void again()}
            testID="upi-start-again"
          />
        )}
        {state === "pay" && onOpen && (
          <Button label={tr("upay.payButton", { amount })} onPress={onOpen} />
        )}
        {state !== "pay" && onOpen && (
          <Button kind="secondary" label={order.ref} onPress={onOpen} />
        )}
        {!open && state !== "pay" && onReport && (
          <Button
            kind="secondary"
            label={tr("upay.report")}
            onPress={onReport}
            testID="upi-report-open"
          />
        )}
      </View>
      <Reports order={order} disputes={disputes} />
    </View>
  );
}

const useS = makeStyles((m) => ({
  card: {
    backgroundColor: color.surface,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: m.sp(14),
    gap: m.sm,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.sp(6),
    alignSelf: "flex-start",
    borderRadius: tokens.radius.chip,
    paddingHorizontal: m.md,
    paddingVertical: m.xs,
  },
  next: {
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.card,
    padding: m.md,
    gap: m.xs,
  },
  row: { flexDirection: "row", gap: m.sm, flexWrap: "wrap" },
  form: {
    gap: m.sp(10),
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.card,
    padding: m.md,
  },
  report: {
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.card,
    padding: m.sp(10),
    gap: m.sp(2),
  },
}));

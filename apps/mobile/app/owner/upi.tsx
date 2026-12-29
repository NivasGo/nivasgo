import {
  confirmLateUpiBooking,
  lateUpiPayments,
  receivedUpiPayments,
  upiPaymentsToConfirm,
  type LatePayment,
  type ReceivedPayment,
  type ToConfirm,
} from "@nivasgo/api-client";
import { errorMessage, formatDateTime, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { RefundButton } from "@/RefundSheet";
import { UpiPaymentActions } from "@/UpiPaymentActions";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { keepRefs } from "@/refs";
import { Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/** Why a received booking amount holds no booking, and what the owner can do about it. */
function lateKey(p: LatePayment): MessageKey {
  if (p.bed_available) return "uo.late.text";
  return p.booking_status === "cancelled" ? "uo.late.cancelledText" : "uo.late.goneText";
}

type Lists = { confirm: ToConfirm[]; late: LatePayment[]; received: ReceivedPayment[] };

/**
 * Payments to confirm (design screens 4 and 5): Pay by UPI payments waiting for Received / Not received, bookings paid
 * after the hold ended (accept again, or record the refund), and what was received in the last 90 days with Record a
 * refund (owners only). The UPI ID is never shown here. Owners and wardens.
 */
export default function OwnerUpiPayments() {
  const s = useScreenStyles();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { role } = useOwner();
  const [lists, setLists] = useState<Lists | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void Promise.all([
      withAuth((c) => upiPaymentsToConfirm({ client: c, query: { limit: 50 } })),
      withAuth((c) => lateUpiPayments({ client: c, query: { limit: 50 } })),
      withAuth((c) => receivedUpiPayments({ client: c, query: { limit: 50 } })),
    ]).then(([a, b, c]) => {
      if (a?.data && b?.data && c?.data) {
        setLists({ confirm: a.data.items, late: b.data.items, received: c.data.items });
        setError(null);
      } else {
        const e = a?.error ?? b?.error ?? c?.error;
        setError((e as { code?: string } | undefined)?.code ?? "network_error");
      }
    });
  }, [withAuth]);
  useFocusEffect(load);

  const purpose = (p: string) => tr(`uo.purpose.${p}` as MessageKey);
  const canRefund = role === "owner";

  const acceptAgain = async (id: string) => {
    setBusy(true);
    const r = await withAuth((client) =>
      confirmLateUpiBooking({ client, body: { payment_id: id } }),
    );
    setBusy(false);
    if (r?.data) {
      setMsg(tr("uo.late.confirmed", { ref: r.data.booking_ref }));
      load();
    } else
      setMsg(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
  };

  return (
    <Screen title={tr("uo.title")} onRefresh={load}>
      {error && !lists && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!lists && !error && <StateView state="loading" />}
      {msg && <Note>{msg}</Note>}
      {lists && (
        <>
          <Txt tone="muted">{tr("uo.sub")}</Txt>
          {lists.confirm.length === 0 && <StateView state="empty" message={tr("uo.empty")} />}
          {lists.confirm.map((p) => (
            <View key={p.id} style={s.panel} testID={`upi-confirm-${p.ref}`}>
              <Txt weight="semibold">
                {p.payer_first_name} · {purpose(p.purpose)} · {formatPaise(p.amount_paise)}
              </Txt>
              <Txt size="small" tone="muted">
                {[
                  p.ref,
                  p.property_name,
                  p.tenant_says_paid_at
                    ? tr("uo.says", { when: formatDateTime(locale, p.tenant_says_paid_at) })
                    : tr("uo.notPaidYet"),
                  p.tenant_upi_ref ? tr("uo.upiRef", { ref: p.tenant_upi_ref }) : tr("uo.noRef"),
                ].join(" · ")}
              </Txt>
              <Txt size="small" tone="muted">
                {tr("uo.hint", { amount: formatPaise(p.amount_paise), ref: p.ref })}
              </Txt>
              <View style={s.rowWrap}>
                <UpiPaymentActions
                  paymentId={p.id}
                  payerName={p.payer_first_name}
                  payerRef={p.ref}
                  amountPaise={p.amount_paise}
                  saysPaid={p.tenant_says_paid_at != null}
                  onChanged={load}
                  onMessage={setMsg}
                />
              </View>
            </View>
          ))}

          {lists.late.length > 0 && (
            <Txt weight="bold" size="h3" accessibilityRole="header">
              {tr("uo.late.title")}
            </Txt>
          )}
          {lists.late.map((p) => (
            <View key={p.id} style={s.panel} testID={`upi-late-${p.ref}`}>
              <Txt weight="semibold">
                {p.payer_first_name} · {formatPaise(p.amount_paise)}
              </Txt>
              <Txt size="small" tone="muted">
                {keepRefs(`${p.ref} · ${p.booking_ref}`)} · {formatDateTime(locale, p.paid_at)}
              </Txt>
              <Txt>
                {tr(lateKey(p), {
                  name: p.payer_first_name,
                  amount: formatPaise(p.amount_paise),
                  ref: p.booking_ref,
                })}
              </Txt>
              <Txt size="small" tone="muted">
                {tr("uo.late.refundHelp")}
              </Txt>
              <View style={s.rowWrap}>
                {p.bed_available && (
                  <Button
                    label={tr("uo.late.accept")}
                    disabled={busy}
                    onPress={() => void acceptAgain(p.id)}
                  />
                )}
                {canRefund && (
                  <RefundButton
                    paymentId={p.id}
                    payerName={p.payer_first_name}
                    amountPaise={p.amount_paise}
                    label={tr("uo.late.refund")}
                    ready={["booking_cancelled", "no_bed_held"]}
                    preset={p.booking_status === "cancelled" ? "booking_cancelled" : "no_bed_held"}
                    onChanged={load}
                    onMessage={setMsg}
                  />
                )}
              </View>
            </View>
          ))}

          <Txt weight="bold" size="h3" accessibilityRole="header">
            {tr("uo.recv.title")}
          </Txt>
          <Txt size="small" tone="muted">
            {tr("uo.recv.sub")}
          </Txt>
          {lists.received.length === 0 && <StateView state="empty" message={tr("uo.recv.empty")} />}
          {lists.received.map((p) => (
            <View key={p.id} style={s.panel} testID={`upi-received-${p.ref}`}>
              <Txt weight="semibold">
                {p.payer_first_name} · {purpose(p.purpose)} · {formatPaise(p.amount_paise)}
              </Txt>
              <Txt size="small" tone="muted">
                {[
                  p.ref,
                  p.property_name,
                  tr("uo.recv.paid", { date: formatDateTime(locale, p.paid_at) }),
                  p.status === "refunded" && p.refund_ref
                    ? tr("uo.recv.refunded", { ref: p.refund_ref })
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Txt>
              {p.status === "paid" && p.refund_blocked && (
                <Txt size="small" tone="muted">
                  {tr(`uo.recv.blocked.${p.refund_blocked}` as MessageKey)}
                </Txt>
              )}
              {canRefund && p.status === "paid" && !p.refund_blocked && (
                <View style={s.rowWrap}>
                  <RefundButton
                    paymentId={p.id}
                    payerName={p.payer_first_name}
                    amountPaise={p.amount_paise}
                    onChanged={load}
                    onMessage={setMsg}
                  />
                </View>
              )}
            </View>
          ))}
        </>
      )}
    </Screen>
  );
}

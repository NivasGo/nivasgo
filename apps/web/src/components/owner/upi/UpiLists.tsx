import type { LatePayment, ReceivedPayment, ToConfirm } from "@nivasgo/api-client";
import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { AcceptAgainButton } from "@/components/owner/upi/LateActions";
import { RefundForm } from "@/components/owner/upi/RefundForm";
import { UpiPaymentActions } from "@/components/owner/upi/UpiPaymentActions";
import { upiSaysPaid, whenText } from "@/components/owner/upi/format";
import { Card } from "@/components/owner/ui";
import { keepRefs } from "@/components/RefText";

/** Why a received booking amount holds no booking, and what the owner can do about it. */
function lateKey(p: LatePayment): MessageKey {
  if (p.bed_available) return "uo.late.text";
  return p.booking_status === "cancelled" ? "uo.late.cancelledText" : "uo.late.goneText";
}

function Line({
  title,
  detail,
  note,
  children,
}: {
  title: string;
  detail: string;
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
      <span className="min-w-0 flex-1 basis-48">
        <b className="block">{title}</b>
        <span className="block text-small tabular-nums text-ink-muted">{keepRefs(detail)}</span>
        {note && <span className="block text-small text-ink-muted">{keepRefs(note)}</span>}
      </span>
      <span className="flex flex-wrap items-center gap-2">{children}</span>
    </li>
  );
}

const purpose = (locale: Locale, p: string) => t(locale, `uo.purpose.${p}` as MessageKey);

/** Payments to confirm (design screen 4): who, type, amount, PY- reference, "says paid", the UPI reference. */
export function ToConfirmList({
  locale,
  items,
  operatorId,
}: {
  locale: Locale;
  items: ToConfirm[];
  operatorId: string;
}) {
  return (
    <Card title={t(locale, "uo.title")} icon="rupee" id="to-confirm">
      <p className="text-small text-ink-muted">{t(locale, "uo.sub")}</p>
      {items.length === 0 ? (
        <p className="text-ink-muted">{t(locale, "uo.empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {items.map((p) => (
            <Line
              key={p.id}
              title={`${p.payer_first_name} · ${purpose(locale, p.purpose)} · ${formatPaise(p.amount_paise)}`}
              detail={[
                p.ref,
                p.property_name,
                upiSaysPaid(locale, p.tenant_says_paid_at),
                p.tenant_upi_ref
                  ? t(locale, "uo.upiRef", { ref: p.tenant_upi_ref })
                  : t(locale, "uo.noRef"),
              ].join(" · ")}
              note={t(locale, "uo.hint", { amount: formatPaise(p.amount_paise), ref: p.ref })}
            >
              <UpiPaymentActions
                locale={locale}
                paymentId={p.id}
                operatorId={operatorId}
                payerName={p.payer_first_name}
                payerRef={p.ref}
                amountPaise={p.amount_paise}
                saysPaid={p.tenant_says_paid_at != null}
              />
            </Line>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Paid after the hold ended (design screen 5, second state): accept again, or record the refund. */
export function LateList({
  locale,
  items,
  operatorId,
  canRefund,
}: {
  locale: Locale;
  items: LatePayment[];
  operatorId: string;
  canRefund: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <Card title={t(locale, "uo.late.title")} icon="alert" id="late">
      <ul className="flex flex-col divide-y divide-line">
        {items.map((p) => (
          <Line
            key={p.id}
            title={`${p.payer_first_name} · ${formatPaise(p.amount_paise)}`}
            detail={`${p.ref} · ${p.booking_ref} · ${whenText(locale, p.paid_at)}`}
            note={t(locale, lateKey(p), {
              name: p.payer_first_name,
              amount: formatPaise(p.amount_paise),
              ref: p.booking_ref,
            })}
          >
            {p.bed_available && (
              <AcceptAgainButton locale={locale} paymentId={p.id} operatorId={operatorId} />
            )}
            {canRefund ? (
              <>
                <RefundForm
                  locale={locale}
                  paymentId={p.id}
                  operatorId={operatorId}
                  payerName={p.payer_first_name}
                  amountPaise={p.amount_paise}
                  label={t(locale, "uo.late.refund")}
                  ready={["booking_cancelled", "no_bed_held"]}
                  preset={p.booking_status === "cancelled" ? "booking_cancelled" : "no_bed_held"}
                />
              </>
            ) : null}
            <span className="w-full basis-full text-small text-ink-muted">
              {t(locale, "uo.late.refundHelp")}
            </span>
          </Line>
        ))}
      </ul>
    </Card>
  );
}

/** Received by UPI, last 90 days, with Record a refund (owners only) or why a refund can't be recorded now. */
export function ReceivedList({
  locale,
  items,
  operatorId,
  canRefund,
}: {
  locale: Locale;
  items: ReceivedPayment[];
  operatorId: string;
  canRefund: boolean;
}) {
  return (
    <Card title={t(locale, "uo.recv.title")} icon="wallet" id="received">
      <p className="text-small text-ink-muted">{t(locale, "uo.recv.sub")}</p>
      {items.length === 0 ? (
        <p className="text-ink-muted">{t(locale, "uo.recv.empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {items.map((p) => (
            <Line
              key={p.id}
              title={`${p.payer_first_name} · ${purpose(locale, p.purpose)} · ${formatPaise(p.amount_paise)}`}
              detail={[
                p.ref,
                p.property_name,
                t(locale, "uo.recv.paid", { date: whenText(locale, p.paid_at) }),
                p.status === "refunded" && p.refund_ref
                  ? t(locale, "uo.recv.refunded", { ref: p.refund_ref })
                  : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              note={
                p.status === "paid" && p.refund_blocked
                  ? t(locale, `uo.recv.blocked.${p.refund_blocked}` as MessageKey)
                  : undefined
              }
            >
              {canRefund && p.status === "paid" && !p.refund_blocked && (
                <RefundForm
                  locale={locale}
                  paymentId={p.id}
                  operatorId={operatorId}
                  payerName={p.payer_first_name}
                  amountPaise={p.amount_paise}
                />
              )}
            </Line>
          ))}
        </ul>
      )}
    </Card>
  );
}

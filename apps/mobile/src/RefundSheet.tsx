import { recordUpiRefund, type UpiRefundIn } from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { useState } from "react";
import { useLocale } from "@/locale";
import { Field } from "@/screen";
import { useSession } from "@/session";
import { Sheet } from "@/Sheet";
import { Button, Chip, Txt } from "@/ui";

export type RefundCode = NonNullable<UpiRefundIn["reason_code"]>;

/**
 * Record a refund: the owner sent the full amount back from their own UPI app and records it here (NivasGo moves no
 * money). The reason is told to the payer. Owners only (the API checks `ledger.reverse`).
 *
 * A booking amount offers ready reasons (sent as a code, so the tenant reads it in their own language), with `preset`
 * chosen: from Today, "Record a refund" then "Record refund" is two taps. Edited text goes as typed. Same as the web.
 */
export function RefundButton({
  paymentId,
  payerName,
  amountPaise,
  label,
  ready = [],
  preset,
  onChanged,
  onMessage,
}: {
  paymentId: string;
  payerName: string;
  amountPaise: number;
  label?: string;
  ready?: RefundCode[];
  preset?: RefundCode;
  onChanged: () => void;
  onMessage: (text: string) => void;
}) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const [open, setOpen] = useState(false);
  const reasons = ready.map((code) => ({ code, text: tr(`uo.refund.why.${code}`) }));
  const initial = reasons.find((r) => r.code === preset)?.text ?? reasons[0]?.text ?? "";
  const [reason, setReason] = useState(initial);
  const chosen = reasons.find((r) => r.text === reason);
  const [upiRef, setUpiRef] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = reason.trim().length >= 5 && (upiRef === "" || /^[0-9]{12}$/.test(upiRef));
  return (
    <>
      <Button
        testID={`upi-refund-${paymentId.slice(0, 4)}`}
        kind="secondary"
        label={label ?? tr("uo.refund.button")}
        onPress={() => setOpen(true)}
      />
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={tr("uo.refund.title")}
        footer={
          <Button
            label={tr("uo.refund.save")}
            disabled={busy || !valid}
            onPress={() => {
              setBusy(true);
              void withAuth((client) =>
                recordUpiRefund({
                  client,
                  body: chosen
                    ? { payment_id: paymentId, reason_code: chosen.code, upi_ref: upiRef || null }
                    : { payment_id: paymentId, reason: reason.trim(), upi_ref: upiRef || null },
                }),
              ).then((r) => {
                setBusy(false);
                if (r?.data) {
                  setOpen(false);
                  setReason(initial);
                  setUpiRef("");
                  onMessage(tr("uo.refund.done", { ref: r.data.ref }));
                  onChanged();
                } else
                  onMessage(
                    errorMessage(
                      locale,
                      (r?.error as { code?: string } | undefined)?.code ?? "network_error",
                    ),
                  );
              });
            }}
          />
        }
      >
        <Txt tone="muted">{tr("uo.refund.help", { amount: formatPaise(amountPaise) })}</Txt>
        <Field
          label={tr("uo.refund.upiRef")}
          value={upiRef}
          onChange={(v) => setUpiRef(v.replace(/\D/g, ""))}
          keyboardType="number-pad"
          maxLength={12}
        />
        {reasons.length > 0 && (
          <>
            <Txt size="label" weight="semibold">
              {tr("uo.refund.pick")}
            </Txt>
            {reasons.map((r) => (
              <Chip
                key={r.code}
                label={r.text}
                selected={reason === r.text}
                onPress={() => setReason(r.text)}
              />
            ))}
          </>
        )}
        <Field
          label={tr("uo.refund.reason", { name: payerName })}
          value={reason}
          onChange={setReason}
          maxLength={300}
        />
      </Sheet>
    </>
  );
}

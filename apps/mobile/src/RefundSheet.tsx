import { recordUpiRefund } from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { useState } from "react";
import { useLocale } from "@/locale";
import { Field } from "@/screen";
import { useSession } from "@/session";
import { Sheet } from "@/Sheet";
import { Button, Txt } from "@/ui";

/**
 * Record a refund: the owner sent the full amount back from their own UPI app and records it here (NivasGo moves no
 * money). The reason is told to the payer. Owners only (the API checks `ledger.reverse`).
 */
export function RefundButton({
  paymentId,
  payerName,
  amountPaise,
  label,
  onChanged,
  onMessage,
}: {
  paymentId: string;
  payerName: string;
  amountPaise: number;
  label?: string;
  onChanged: () => void;
  onMessage: (text: string) => void;
}) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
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
                  body: {
                    payment_id: paymentId,
                    reason: reason.trim(),
                    upi_ref: upiRef || null,
                  },
                }),
              ).then((r) => {
                setBusy(false);
                if (r?.data) {
                  setOpen(false);
                  setReason("");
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

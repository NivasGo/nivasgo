import { markUpiNotReceived, markUpiReceived, type Client } from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { s, Field } from "@/screen";
import { useSession } from "@/session";
import { Sheet } from "@/Sheet";
import { Button, Chip, Txt } from "@/ui";

/**
 * Received / Not received for one Pay by UPI payment (Today, Payments to confirm; design screens 4 and 5). Received is
 * one tap; Not received opens the reason sheet with the first reason chosen, so Send is the second tap. Owners and
 * wardens; the API checks and audits. The UPI ID is never shown here.
 */
export function UpiPaymentActions({
  paymentId,
  payerName,
  payerRef,
  amountPaise,
  onChanged,
  onMessage,
  saysPaid = true,
}: {
  paymentId: string;
  payerName: string;
  payerRef: string;
  amountPaise: number;
  onChanged: () => void;
  onMessage: (text: string) => void;
  /** Not received only once the payer said they paid (the API refuses it before). */
  saysPaid?: boolean;
}) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const reasons = [
    tr("uo.nr.e1"),
    tr("uo.nr.e2", { amount: formatPaise(amountPaise) }),
    tr("uo.nr.e3", { ref: payerRef }),
  ];
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(reasons[0] ?? "");
  const [busy, setBusy] = useState(false);
  const valid = reason.trim().length >= 5;

  const run = async (
    call: (client: Client) => Promise<{ data?: unknown; error?: unknown }>,
    done: string,
  ) => {
    setBusy(true);
    const r = await withAuth(call);
    setBusy(false);
    if (r?.data) {
      setOpen(false);
      // A booking amount received after the hold ended confirms nothing: say so, and where to act on it.
      onMessage((r.data as { late?: boolean }).late ? tr("uo.done.late", { ref: payerRef }) : done);
      onChanged();
    } else {
      onMessage(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
    }
  };

  return (
    <>
      <Button
        testID={`upi-received-${payerRef}`}
        label={tr("uo.received")}
        disabled={busy}
        onPress={() =>
          void run(
            (client) => markUpiReceived({ client, body: { payment_id: paymentId } }),
            tr("uo.done.received", { ref: payerRef }),
          )
        }
      />
      {saysPaid && (
        <Button
          testID={`upi-not-received-${payerRef}`}
          kind="secondary"
          label={tr("uo.notReceived")}
          disabled={busy}
          onPress={() => {
            setReason(reasons[0] ?? "");
            setOpen(true);
          }}
        />
      )}
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={tr("uo.nr.title")}
        footer={
          <Button
            testID="upi-nr-send"
            kind="primary"
            label={tr("uo.nr.send", { name: payerName })}
            disabled={busy || !valid}
            onPress={() =>
              void run(
                (client) =>
                  markUpiNotReceived({
                    client,
                    body: { payment_id: paymentId, reason: reason.trim() },
                  }),
                tr("uo.done.notReceived", { name: payerName }),
              )
            }
          />
        }
      >
        <Txt tone="muted">{tr("uo.nr.ask", { name: payerName })}</Txt>
        <View style={s.rowWrap}>
          {reasons.map((r) => (
            <Chip key={r} label={r} selected={reason === r} onPress={() => setReason(r)} />
          ))}
        </View>
        <Field label={tr("uo.nr.field")} value={reason} onChange={setReason} maxLength={300} />
        {!valid && (
          <Txt size="small" tone="warn">
            {tr("uo.nr.req")}
          </Txt>
        )}
      </Sheet>
    </>
  );
}

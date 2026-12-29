import { markUpiNotReceived, markUpiReceived, type Client } from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useScreenStyles, Field } from "@/screen";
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
  const s = useScreenStyles();
  const { withAuth } = useSession();
  const amount = formatPaise(amountPaise);
  // Ready reasons go to the API as codes (the tenant reads them in their own language); edited text goes as typed.
  const reasons = (["not_in_account", "amount_less", "note_missing"] as const).map((code) => ({
    code,
    text: tr(`uo.nr.${code}`, { amount, ref: payerRef }),
  }));
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(reasons[0]?.text ?? "");
  const chosen = reasons.find((r) => r.text === reason);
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
            setReason(reasons[0]?.text ?? "");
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
                    body: chosen
                      ? { payment_id: paymentId, reason_code: chosen.code }
                      : { payment_id: paymentId, reason: reason.trim() },
                  }),
                tr("uo.done.notReceived", { name: payerName }),
              )
            }
          />
        }
      >
        {/* Whose payment this is, so the sheet can't be read as the card that shows behind it. */}
        <Txt weight="semibold" testID="upi-nr-payment">
          {[payerName, amount, payerRef].join(" · ")}
        </Txt>
        <Txt tone="muted">{tr("uo.nr.ask", { name: payerName })}</Txt>
        <View style={s.rowWrap}>
          {reasons.map((r) => (
            <Chip
              key={r.code}
              label={r.text}
              selected={reason === r.text}
              onPress={() => setReason(r.text)}
            />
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

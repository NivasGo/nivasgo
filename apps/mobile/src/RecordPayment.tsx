import { errorMessage, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { rupeesToPaise } from "@/money";
import { useOffline } from "@/offline";
import { Field } from "@/screen";
import { useMetrics } from "@/theme";
import { Button, Chip, Txt } from "@/ui";

const METHODS = ["cash", "upi", "bank"] as const;

/**
 * Rent received by hand (cash, UPI to the owner, bank). Works offline: queued with an Idempotency-Key and
 * sent when the network is back, so it is recorded once. The label holds the room and bed, never a name.
 */
export function RecordPayment({
  stayId,
  label,
  suggestedPaise,
  onDone,
}: {
  stayId: string;
  label: string;
  suggestedPaise?: number;
  onDone: (message: string) => void;
}) {
  const { locale, tr } = useLocale();
  const { run } = useOffline();
  const mt = useMetrics();
  const [amount, setAmount] = useState(suggestedPaise ? String(suggestedPaise / 100) : "");
  const [method, setMethod] = useState<(typeof METHODS)[number]>("cash");
  const [ref, setRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const paise = rupeesToPaise(amount);
    if (!paise) return setError(errorMessage(locale, "validation_failed"));
    setBusy(true);
    const r = await run(
      { kind: "record_payment", stayId, amountPaise: paise, method, ref: ref.trim() || null },
      `${tr(`method.${method}` as MessageKey)} ${formatPaise(paise)} · ${label}`,
    );
    setBusy(false);
    if (r.status === "failed") return setError(errorMessage(locale, r.code));
    onDone(r.status === "sent" ? tr("oc.pay.recorded") : tr("app.queue.queued"));
  };

  return (
    <View style={{ gap: mt.sm }}>
      <Field
        label={tr("oc.mo.amount")}
        value={amount}
        onChange={setAmount}
        keyboardType="decimal-pad"
      />
      <Txt size="small" weight="medium" tone="secondary">
        {tr("oc.mi.method")}
      </Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: mt.sm }}>
        {METHODS.map((m) => (
          <Chip
            key={m}
            label={tr(`method.${m}`)}
            selected={method === m}
            onPress={() => setMethod(m)}
          />
        ))}
      </View>
      <Field
        label={tr("oc.mi.ref")}
        value={ref}
        onChange={setRef}
        help={tr("oc.pay.refHelp")}
        maxLength={64}
      />
      {error && (
        <Txt tone="danger" accessibilityRole="alert">
          {error}
        </Txt>
      )}
      <Button label={tr("oc.pay.recordButton")} onPress={() => void submit()} disabled={busy} />
    </View>
  );
}

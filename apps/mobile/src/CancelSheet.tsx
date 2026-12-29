import type { TenantBooking, TenantCancelIn } from "@nivasgo/api-client";
import { formatPaise, type MessageKey } from "@nivasgo/i18n";
import { useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useScreenStyles, Field } from "@/screen";
import { Sheet } from "@/Sheet";
import { useMetrics } from "@/theme";
import { Button, Chip, Txt } from "@/ui";

type Code = NonNullable<TenantCancelIn["reason_code"]>;
const CODES: Code[] = ["found_other", "plans_changed", "too_far"];

/** Why it was cancelled, in the reader's language: the ready reason for its code, else as typed. */
export function cancelReasonText(
  tr: (k: MessageKey) => string,
  item: { cancel_reason: string | null; cancel_reason_code?: Code | null },
): string | null {
  return item.cancel_reason_code ? tr(`cancel.${item.cancel_reason_code}`) : item.cancel_reason;
}

export type CancelMoney = {
  outcome: NonNullable<TenantBooking["if_cancelled"]>;
  amountPaise: number;
  property: string;
  bed: string | null;
};

/**
 * Cancel a visit or booking: the tenant picks a reason (a ready reason or their own words; nothing is picked for
 * them). A paid booking then asks once more, saying the amount and what happens to the money.
 */
export function CancelSheet({
  open,
  onClose,
  label,
  booking,
  money,
  busy,
  onCancel,
}: {
  open: boolean;
  onClose: () => void;
  /** "Cancel request" or "Cancel booking". */
  label: string;
  booking: boolean;
  money?: CancelMoney;
  busy: boolean;
  onCancel: (why: { reason_code: Code } | { reason: string }) => void;
}) {
  const { tr } = useLocale();
  const s = useScreenStyles();
  const m = useMetrics();
  const [choice, setChoice] = useState<Code | "other" | null>(null);
  const [own, setOwn] = useState("");
  const [step, setStep] = useState<"reason" | "confirm">("reason");
  const chosen = choice === "other" ? own.trim().length >= 3 : choice !== null;
  const amount = money ? formatPaise(money.amountPaise) : "";
  const close = () => {
    setChoice(null);
    setOwn("");
    setStep("reason");
    onClose();
  };
  const send = () =>
    onCancel(choice === "other" ? { reason: own.trim() } : { reason_code: choice! });
  const reasonText = choice === "other" ? own.trim() : choice ? tr(`cancel.${choice}`) : "";

  return (
    <Sheet
      open={open}
      onClose={close}
      testID="cancel-sheet"
      title={tr(step === "confirm" ? "cancel.confirmTitle" : "request.cancelWhy")}
      footer={
        <View style={s.rowWrap}>
          <Button
            kind="secondary"
            label={tr(
              step === "confirm" ? "cancel.back" : booking ? "cancel.keepBooking" : "request.keep",
            )}
            onPress={() => (step === "confirm" ? setStep("reason") : close())}
          />
          <Button
            testID="cancel-go"
            label={step === "reason" && money ? tr("cancel.continue") : label}
            disabled={busy || !chosen}
            onPress={() => (step === "reason" && money ? setStep("confirm") : send())}
          />
        </View>
      }
    >
      {step === "reason" ? (
        <>
          <View style={s.rowWrap}>
            {[...CODES, "other" as const].map((c) => (
              <Chip
                key={c}
                testID={`cancel-${c}`}
                label={tr(c === "other" ? "cancel.other" : `cancel.${c}`)}
                selected={choice === c}
                onPress={() => setChoice(c)}
              />
            ))}
          </View>
          {choice === "other" && (
            <Field
              label={tr("cancel.otherLabel")}
              value={own}
              onChange={setOwn}
              maxLength={200}
              testID="cancel-own"
            />
          )}
        </>
      ) : (
        <View style={{ gap: m.sm }} testID="cancel-confirm">
          <Txt weight="semibold">{tr("cancel.paid", { amount, property: money!.property })}</Txt>
          <Txt testID="cancel-money">{tr(`cancel.money.${money!.outcome}`, { amount })}</Txt>
          {money!.bed && <Txt>{tr("cancel.bedReleased", { bed: money!.bed })}</Txt>}
          <Txt size="small" tone="muted">
            {tr("cancel.reasonLine", { reason: reasonText })}
          </Txt>
        </View>
      )}
    </Sheet>
  );
}

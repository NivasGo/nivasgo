import {
  myDisputes,
  myUpiPayments,
  problemCode,
  type Dispute,
  type UpiPayment,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useLocale } from "@/locale";
import { Note, Screen } from "@/screen";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";
import { ReportForm, Reports, UpiStateCard, upiStateOf } from "@/upi";
import { UpiPayPanel } from "@/UpiPayPanel";

/** A payment by UPI by its PY- reference: pay it, then wait for the owner, then see how it ended. */
export default function UpiPaymentScreen() {
  const { ref, report } = useLocalSearchParams<{ ref: string; report?: string }>();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const [order, setOrder] = useState<UpiPayment | null>(null);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(report === "1");

  const load = useCallback(async () => {
    const [o, d] = await Promise.all([
      withAuth((client) => myUpiPayments({ client })),
      withAuth((client) => myDisputes({ client })),
    ]);
    if (!o?.data) return setError(o ? problemCode(o.error) : "network_error");
    const found = o.data.items.find((x) => x.ref === ref);
    if (!found) return setError("payment_not_found");
    setError(null);
    setOrder(found);
    setDisputes(d?.data ?? []);
  }, [withAuth, ref]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  const state = order ? upiStateOf(order) : null;
  // Until the owner answers, look again every few seconds so Received shows up by itself.
  useEffect(() => {
    if (state !== "waiting" && state !== "pay") return;
    const id = setInterval(() => void load(), 8000);
    return () => clearInterval(id);
  }, [state, load]);

  const open = disputes.some(
    (d) => d.kind === "upi_payment" && d.payment_ref === ref && d.status === "open",
  );

  return (
    <Screen
      title={
        order ? tr("upay.titleUpi", { amount: formatPaise(order.amount_paise) }) : tr("upay.upi")
      }
      onRefresh={() => void load()}
    >
      {error ? (
        <Note tone="danger">{errorMessage(locale, error)}</Note>
      ) : !order ? (
        <StateView state="loading" />
      ) : (
        <>
          <Txt tone="muted" testID="payee-paying">
            {tr("payee.paying", { payee: order.payee_name, property: order.property })}
          </Txt>
          {state === "pay" ? (
            <UpiPayPanel order={order} onPaid={() => void load()} />
          ) : (
            <UpiStateCard order={order} disputes={disputes} onReport={() => setReporting(true)} />
          )}
          {state === "pay" && (
            <>
              {!open && !reporting && (
                <Button
                  kind="secondary"
                  label={tr("upay.report")}
                  onPress={() => setReporting(true)}
                  testID="upi-report-open"
                />
              )}
              <Reports order={order} disputes={disputes} />
            </>
          )}
          {reporting && !open && (
            <ReportForm
              paymentId={order.id}
              onCancel={() => setReporting(false)}
              onDone={() => {
                setReporting(false);
                void load();
              }}
            />
          )}
        </>
      )}
    </Screen>
  );
}

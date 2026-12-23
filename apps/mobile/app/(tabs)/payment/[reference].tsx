import { paymentStatus, type PaymentStatus } from "@nivasgo/api-client";
import { formatPaise } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { publicApi } from "@/data";
import { useLocale } from "@/locale";
import { Note, Screen } from "@/screen";
import { Button, StateView, Txt } from "@/ui";

const REFERENCE = /^ng_[0-9a-f]{24}$/;
const FINAL = new Set(["paid", "failed", "expired", "refunded"]);

/** After the gateway: waits for its confirmation (webhook), polling every 3 s for up to 2 minutes. */
export default function PaymentScreen() {
  const { reference } = useLocalSearchParams<{ reference: string }>();
  const { tr } = useLocale();
  const [p, setP] = useState<PaymentStatus | null>(null);
  const [missing, setMissing] = useState(false);
  const valid = REFERENCE.test(reference ?? "");
  const gone = missing || !valid;

  useEffect(() => {
    if (!valid) return;
    let alive = true;
    let tries = 0;
    const tick = async () => {
      const r = await paymentStatus({ client: publicApi, path: { reference } }).catch(() => null);
      if (!alive) return;
      if (r?.data) setP(r.data);
      else if (r?.error) setMissing(true);
      tries += 1;
      if (!(r?.data && FINAL.has(r.data.status)) && tries < 40) setTimeout(tick, 3000);
    };
    void tick();
    return () => {
      alive = false;
    };
  }, [reference, valid]);

  return (
    <Screen title={tr("payment.title")}>
      {gone && <StateView state="error" message={tr("error.payment_not_found")} />}
      {!p && !gone && <StateView state="loading" />}
      {p && (
        <>
          <Txt weight="semibold" testID="payee-paying">
            {tr(p.status === "paid" ? "payee.paidTo" : "payee.paying", {
              payee: p.payee_name,
              property: p.property,
            })}
          </Txt>
          <Txt>{formatPaise(p.amount_paise)}</Txt>
          <Txt size="small" tone="muted">
            {tr("ref.payment", { ref: p.ref })}
            {p.refund_ref ? ` · ${tr("ref.refund", { ref: p.refund_ref })}` : ""}
          </Txt>
          {p.status === "paid" ? (
            <Note>{tr("app.pay.paid")}</Note>
          ) : p.status === "failed" || p.status === "expired" ? (
            <Note tone="danger">{tr("app.pay.notPaid")}</Note>
          ) : (
            <Note tone="warn">{tr("app.pay.waiting")}</Note>
          )}
          <Button
            label={tr("nav.bookings")}
            onPress={() => router.navigate("/bookings")}
            kind="secondary"
          />
        </>
      )}
    </Screen>
  );
}

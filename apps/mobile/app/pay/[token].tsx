import {
  getLinkUpiPayment,
  getPayLink,
  payLinkByUpi,
  problemCode,
  sayLinkPaid,
  type PayLink,
  type UpiPayment,
} from "@nivasgo/api-client";
import { errorMessage, formatMonthName, formatPaise } from "@nivasgo/i18n";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { publicApi } from "@/data";
import { useLocale } from "@/locale";
import { Note, Screen } from "@/screen";
import { useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";
import { UpiStateCard, upiStateOf } from "@/upi";
import { UpiPayPanel } from "@/UpiPayPanel";

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? "";

/**
 * A resident's pay link from SMS / WhatsApp, opened in the app when it is installed (App Links, docs/adr/0024).
 * No login: the link's secret token is the proof, for this one payment (its amount, its stay). Pay by UPI shows
 * the owner's UPI ID and "I've paid"; Pay online continues on the web page (the gateway's checkout).
 */
export default function PayLinkScreen() {
  const { token = "" } = useLocalSearchParams<{ token: string }>();
  const { locale, tr } = useLocale();
  const m = useMetrics();
  const [link, setLink] = useState<PayLink | null>(null);
  const [order, setOrder] = useState<UpiPayment | null>(null);
  const [error, setError] = useState<string | null>(
    TOKEN.test(token) ? null : "pay_link_not_found",
  );
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!TOKEN.test(token)) return;
    const r = await getPayLink({ client: publicApi, path: { token } });
    if (!r.data) return setError(problemCode(r.error));
    setLink(r.data);
  }, [token]);

  const startUpi = useCallback(async () => {
    setBusy(true);
    const r = await payLinkByUpi({ client: publicApi, path: { token } });
    setBusy(false);
    if (r.data) {
      setError(null);
      setOrder(r.data);
    } else setError(problemCode(r.error));
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Once Pay by UPI is open, look again every few seconds until the owner answers.
  const state = order ? upiStateOf(order) : null;
  const reread = useCallback(async () => {
    const r = await getLinkUpiPayment({ client: publicApi, path: { token } });
    if (r.data) setOrder(r.data);
  }, [token]);
  useEffect(() => {
    if (state !== "waiting" && state !== "pay") return;
    const id = setInterval(() => void reread(), 8000);
    return () => clearInterval(id);
  }, [state, reread]);

  const title = tr(link?.purpose === "deposit" ? "pay.titleDeposit" : "pay.title");
  const active = link?.status === "active";

  return (
    <Screen title={title} onRefresh={() => void (order ? reread() : load())}>
      {error && <Note tone="danger">{errorMessage(locale, error)}</Note>}
      {!link ? (
        !error && <StateView state="loading" />
      ) : order ? (
        <>
          <Txt tone="muted" testID="payee-paying">
            {tr("payee.paying", { payee: order.payee_name, property: order.property })}
          </Txt>
          {state === "pay" ? (
            <UpiPayPanel
              order={order}
              onPaid={() => void reread()}
              sayPaid={(upiRef) =>
                sayLinkPaid({ client: publicApi, path: { token }, body: { upi_ref: upiRef } })
              }
            />
          ) : (
            <UpiStateCard order={order} disputes={[]} onPayAgain={startUpi} />
          )}
        </>
      ) : (
        <>
          <Txt tone="muted" testID="payee-paying">
            {tr(link.status === "paid" ? "payee.paidTo" : "payee.paying", {
              payee: link.payee_name,
              property: link.property,
            })}
          </Txt>
          <Txt weight="bold" size="h2">
            {formatPaise(link.amount_paise)}
          </Txt>
          {link.purpose === "rent" && link.pending && link.pending.electricity.length > 0 && (
            <View style={{ gap: m.xs }} testID="pay-parts">
              <Txt tone="muted">
                {tr("pay.rentPart", { amount: formatPaise(link.pending.rent_paise) })}
              </Txt>
              {link.pending.electricity.map((e) => (
                <View
                  key={e.month}
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    gap: m.sm,
                  }}
                >
                  <Txt tone="muted" style={{ flexShrink: 1 }}>
                    {e.shared
                      ? tr("pay.electricityShared", {
                          month: formatMonthName(locale, e.month),
                          units: e.units,
                          rate: formatPaise(e.unit_paise),
                          total: formatPaise(e.meter_paise),
                          days: e.days,
                          all: e.all_days,
                        })
                      : tr("pay.electricityLine", {
                          month: formatMonthName(locale, e.month),
                          units: e.units,
                          rate: formatPaise(e.unit_paise),
                        })}
                  </Txt>
                  <Txt tone="muted">{formatPaise(e.unpaid_paise)}</Txt>
                </View>
              ))}
            </View>
          )}
          {link.status === "paid" && link.receipt_number && (
            <Note>{tr("pay.paid", { number: link.receipt_number })}</Note>
          )}
          {link.status === "expired" && (
            <Note>{tr("pay.expiredBody", { property: link.property })}</Note>
          )}
          {link.status === "cancelled" && (
            <Note>{tr("pay.replacedBody", { property: link.property })}</Note>
          )}
          {active && link.order_status === "pending" && <Note>{tr("pay.inProgress")}</Note>}
          {active && link.upi_offered && (
            <Button
              label={tr("upay.upi")}
              disabled={busy}
              onPress={() => void startUpi()}
              testID="pay-link-upi"
            />
          )}
          {active && link.online_available && WEB_URL && (
            <Button
              kind={link.upi_offered ? "secondary" : "primary"}
              label={tr("upay.online")}
              // In an in-app browser tab: opening our own link with Linking would come straight back here.
              onPress={() =>
                void WebBrowser.openBrowserAsync(`${WEB_URL}/pay/${token}?lang=${locale}`)
              }
              testID="pay-link-online"
            />
          )}
          {active && !link.upi_offered && !link.online_available && (
            <Note>{tr("pay.unavailable")}</Note>
          )}
        </>
      )}
    </Screen>
  );
}

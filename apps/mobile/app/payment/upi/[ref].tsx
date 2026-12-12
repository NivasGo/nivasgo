import {
  myDisputes,
  myUpiPayments,
  sayUpiPaid,
  problemCode,
  type Dispute,
  type UpiPayment,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { useLocale } from "@/locale";
import { Field, Note, Screen } from "@/screen";
import { useSession } from "@/session";
import { color, tokens } from "@/theme";
import { Button, StateView, Txt } from "@/ui";
import { ReportForm, Reports, UpiStateCard, ownerFirstName, upiStateOf, whenText } from "@/upi";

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
          <Txt tone="muted">{order.property}</Txt>
          {state === "pay" ? (
            <PayPanel order={order} onPaid={() => void load()} />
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

/** Screen 2: pay to the owner's UPI ID. Open UPI app, Show QR (another phone), Copy the note and UPI ID, I've paid. */
function PayPanel({ order, onPaid }: { order: UpiPayment; onPaid: () => void }) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState<"note" | "id" | null>(null);
  const [upiRef, setUpiRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = ownerFirstName(order.upi_name);
  const amount = formatPaise(order.amount_paise);
  const digits = upiRef.replace(/\s/g, "");
  const refBad = digits !== "" && !/^[0-9]{12}$/.test(digits);

  const copy = async (what: "note" | "id") => {
    await Clipboard.setStringAsync(what === "note" ? order.ref : order.upi_id);
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  };
  const openApp = async () => {
    setError(null);
    try {
      await Linking.openURL(order.upi_link);
    } catch {
      setError(tr("upay.noApp"));
    }
  };
  const paid = async () => {
    if (refBad) return;
    setBusy(true);
    const r = await withAuth((client) =>
      sayUpiPaid({ client, body: { payment_id: order.id, upi_ref: digits || null } }),
    );
    setBusy(false);
    if (r?.data) onPaid();
    else setError(errorMessage(locale, r ? problemCode(r.error) : "network_error"));
  };

  return (
    <>
      <Txt size="small" tone="muted">
        {tr("upay.validTill", { when: whenText(locale, order.expires_at) })}
      </Txt>
      <View style={s.card}>
        <Txt tone="muted">{tr("upay.payTo")}</Txt>
        <Txt weight="bold" size="h3">
          {order.upi_name.toUpperCase()}
        </Txt>
        <Txt weight="bold" testID="upi-id">
          {order.upi_id}
        </Txt>
        <View style={s.hint}>
          <Txt size="small" tone="muted">
            {tr("upay.shouldShow", { name: order.upi_name.toUpperCase() })}
          </Txt>
        </View>
        <Txt tone="muted">{tr("upay.amount")}</Txt>
        <Txt weight="bold" size="h2">
          {amount}
        </Txt>
      </View>
      <View style={s.note}>
        <Txt weight="bold" testID="upi-note">
          {tr("upay.note", { ref: order.ref })}
        </Txt>
        <Button
          kind="secondary"
          label={copied === "note" ? tr("upay.copied") : tr("upay.copy")}
          onPress={() => void copy("note")}
          testID="upi-copy-note"
        />
        <Txt size="small" tone="muted">
          {tr("upay.noteWhy", { name })}
        </Txt>
      </View>
      <Button label={tr("upay.open")} onPress={() => void openApp()} testID="upi-open" />
      <Button
        kind="secondary"
        label={tr(showQr ? "upay.hideQr" : "upay.showQr")}
        onPress={() => setShowQr((v) => !v)}
        testID="upi-show-qr"
      />
      {showQr ? (
        <View style={s.qr} testID="upi-qr">
          <Txt weight="bold">{tr("upay.scan")}</Txt>
          <View style={s.qrBox}>
            <QRCode
              value={order.upi_link}
              size={220}
              backgroundColor={color.surface}
              color={color.ink}
            />
          </View>
        </View>
      ) : (
        <Txt size="small" tone="muted" style={{ textAlign: "center" }}>
          {tr("upay.qrWhy")}
        </Txt>
      )}
      <Button
        kind="secondary"
        label={copied === "id" ? tr("upay.copied") : tr("upay.copyId")}
        onPress={() => void copy("id")}
        testID="upi-copy-id"
      />
      <View style={s.card}>
        <Txt weight="bold" size="body">
          {tr("upay.after")}
        </Txt>
        <Field
          label={tr("upay.ref")}
          value={upiRef}
          onChange={setUpiRef}
          keyboardType="number-pad"
          maxLength={14}
          placeholder={tr("upay.refPlaceholder")}
          help={refBad ? tr("upay.refInvalid") : tr("upay.refHelp", { name })}
          testID="upi-ref"
        />
        {error && <Note tone="danger">{error}</Note>}
        <Button
          label={tr("upay.paid")}
          disabled={busy || refBad}
          onPress={() => void paid()}
          testID="upi-paid"
        />
      </View>
    </>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: color.surface,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: 14,
    gap: 6,
  },
  hint: {
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.control,
    padding: 10,
  },
  note: {
    backgroundColor: color["danger-bg"],
    borderRadius: tokens.radius.card,
    padding: 12,
    gap: 8,
  },
  qr: {
    alignItems: "center",
    gap: 10,
    backgroundColor: color.surface,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: 16,
  },
  qrBox: { padding: 8, backgroundColor: color.surface },
});

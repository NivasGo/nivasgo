import { problemCode, sayUpiPaid, type UpiPayment } from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Linking, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { useLocale } from "@/locale";
import { Field, Note } from "@/screen";
import { useSession } from "@/session";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Button, Txt } from "@/ui";
import { ownerFirstName, whenText } from "@/upi";

type Result<T> = { data?: T; error?: unknown };

/** Screen 2: pay to the owner's UPI ID. Open UPI app, Show QR (another phone), Copy the note and UPI ID, I've paid. */
export function UpiPayPanel({
  order,
  onPaid,
  sayPaid,
}: {
  order: UpiPayment;
  onPaid: () => void;
  /** Opened from a pay link: "I've paid" through the link's token (no login). Default: the logged-in payer. */
  sayPaid?: (upiRef: string | null) => Promise<Result<UpiPayment> | undefined>;
}) {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const { withAuth } = useSession();
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState<"note" | "id" | null>(null);
  const [upiRef, setUpiRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  // "No UPI app opened" shows right under the Open UPI app button; errors from "I have paid" stay at the bottom.
  const [noApp, setNoApp] = useState(false);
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
    setNoApp(false);
    try {
      await Linking.openURL(order.upi_link);
    } catch {
      setNoApp(true);
    }
  };
  const paid = async () => {
    if (refBad) return;
    setBusy(true);
    const r = sayPaid
      ? await sayPaid(digits || null)
      : await withAuth((client) =>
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
      {noApp && (
        <Note tone="danger" reveal>
          {tr("upay.noApp")}
        </Note>
      )}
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
              size={m.tx(220)}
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

const useS = makeStyles((m) => ({
  card: {
    backgroundColor: color.surface,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: m.sp(14),
    gap: m.sp(6),
  },
  hint: {
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.control,
    padding: m.sp(10),
  },
  note: {
    backgroundColor: color["danger-bg"],
    borderRadius: tokens.radius.card,
    padding: m.md,
    gap: m.sm,
  },
  qr: {
    alignItems: "center",
    gap: m.sp(10),
    backgroundColor: color.surface,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: m.lg,
  },
  qrBox: { padding: m.sm, backgroundColor: color.surface },
}));

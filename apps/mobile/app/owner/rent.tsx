import {
  pendingRent,
  remindPendingRent,
  upiPaymentsToConfirm,
  type PendingRentRow,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { RecordPayment } from "@/RecordPayment";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Note, QueueBanner, Row, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/** Pending rent for the chosen PG: record cash/UPI received (works offline), remind everyone. */
export default function OwnerRent() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const s = useScreenStyles();
  const [rows, setRows] = useState<PendingRentRow[] | null>(null);
  const [total, setTotal] = useState(0); // from the API: every page, never a client-side sum
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // Today's "Record rent" on a resident who hasn't paid opens that resident's form (?stay=).
  const { stay } = useLocalSearchParams<{ stay?: string }>();
  const [open, setOpen] = useState<string | null>(stay ?? null);
  const [busy, setBusy] = useState(false);
  // Pay by UPI payments waiting for Received / Not received (their list sits above Record rent).
  const [toConfirm, setToConfirm] = useState(0);

  const load = useCallback(() => {
    withAuth((client) =>
      pendingRent({ client, query: { limit: 100, property_id: property?.id } }),
    ).then((r) => {
      if (r?.data) {
        setRows(r.data.items);
        setTotal(r.data.total_paise);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
    void withAuth((client) => upiPaymentsToConfirm({ client, query: { limit: 50 } })).then((r) =>
      // Only those the tenant says are paid need checking (an opened Pay by UPI isn't a payment yet).
      setToConfirm(r?.data ? r.data.items.filter((i) => i.tenant_says_paid_at != null).length : 0),
    );
  }, [withAuth, property]);
  useFocusEffect(load);

  const remind = async () => {
    if (!property) return;
    setBusy(true);
    const r = await withAuth((client) =>
      remindPendingRent({ client, body: { property_id: property.id } }),
    );
    setBusy(false);
    setMsg(
      r?.data
        ? tr("oc.reminded", { count: r.data.sent })
        : errorMessage(
            locale,
            (r?.error as { code?: string } | undefined)?.code ?? "network_error",
          ),
    );
  };

  return (
    <Screen title={tr("oc.kpi.pending")} onRefresh={load}>
      <QueueBanner />
      {toConfirm > 0 && (
        <Row
          testID="rent-upi-to-confirm"
          icon="rupee"
          label={tr("uo.open", { count: toConfirm })}
          onPress={() => router.push("/owner/upi")}
        />
      )}
      {error && !rows && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!rows && !error && <StateView state="loading" />}
      {rows && rows.length === 0 && <StateView state="empty" message={tr("oc.pay.empty")} />}
      {rows && rows.length > 0 && (
        <>
          <Txt weight="semibold">
            {tr("oc.pay.total", { amount: formatPaise(total), count: rows.length })}
          </Txt>
          <Button
            label={tr("oc.remindAll")}
            onPress={() => void remind()}
            kind="secondary"
            disabled={busy}
          />
        </>
      )}
      {msg && <Note>{msg}</Note>}
      {rows?.map((x) => (
        <View key={x.stay_id} style={s.panel}>
          <Row
            label={`${x.room} ${x.bed} · ${x.resident}`}
            detail={formatPaise(x.rent_outstanding_paise)}
            onPress={() => router.push(`/owner/resident/${x.stay_id}`)}
          />
          {open === x.stay_id ? (
            <RecordPayment
              stayId={x.stay_id}
              label={`${x.room} ${x.bed}`}
              suggestedPaise={x.rent_outstanding_paise}
              onDone={(text) => {
                setOpen(null);
                setMsg(text);
                load();
              }}
            />
          ) : (
            <Button
              label={tr("oc.pay.record")}
              onPress={() => setOpen(x.stay_id)}
              kind="secondary"
            />
          )}
        </View>
      ))}
    </Screen>
  );
}

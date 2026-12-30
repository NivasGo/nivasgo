import { listResidents, type ResidentRow } from "@nivasgo/api-client";
import { errorMessage, formatPaise, whatsAppUrl } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Linking, TextInput, View } from "react-native";
import { PropertyLine } from "@/PropertyLine";
import { RecordPayment } from "@/RecordPayment";
import { RemindButton } from "@/RemindButton";
import { useLocale } from "@/locale";
import { canSeeResidents, useOwner } from "@/owner";
import { Note, Row, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, TEXT_SCALING, useMetrics, useType } from "@/theme";
import { Button, StateView } from "@/ui";

/** Lower case, no spaces or dashes: "A-101 b" and "a101B" match each other. */
const squash = (v: string) => v.toLowerCase().replace(/[\s-]/g, "");

/** Part of the name, the room and bed, or at least 3 digits of the phone (same rule as the web console). */
function matches(r: ResidentRow, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  if (r.full_name.toLowerCase().includes(q.toLowerCase())) return true;
  if (squash(q) && squash(`${r.room_label}${r.bed_label}`).includes(squash(q))) return true;
  const digits = q.replace(/\D/g, "");
  return digits.length >= 3 && r.phone.replace(/\D/g, "").includes(digits);
}

/**
 * Residents (the third owner tab; Srini, 2026-12-07): Requests first (with the number waiting) and the bed map,
 * then search by name, room or phone (filtered on the phone over the residents loaded, so nothing typed leaves
 * it) and everyone living at the property now. Each card: Call, WhatsApp and, while they owe, Record rent; a tap
 * on the name opens the resident. Owners and wardens only.
 */
export default function OwnerResidents() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property, role, waiting, refreshWaiting } = useOwner();
  const s = useScreenStyles();
  const m = useMetrics();
  const type = useType();
  const [rows, setRows] = useState<ResidentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!property) return;
    refreshWaiting();
    void withAuth((client) =>
      listResidents({
        client,
        path: { property_id: property.id },
        query: { state: "current", limit: 100 },
      }),
    ).then((r) => {
      if (r?.data) {
        setRows(r.data.items);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [property, withAuth, refreshWaiting]);
  useFocusEffect(load);

  const shown = rows?.filter((r) => matches(r, query)) ?? null;

  return (
    <Screen
      title={tr("oc.nav.residents")}
      back={false}
      brand
      right={<PropertyLine compact />}
      onRefresh={load}
    >
      <View style={s.panelList}>
        <Row
          testID="residents-requests"
          icon="inbox"
          label={tr("app.owner.requests")}
          detail={waiting ? tr("oc.badge.waiting", { count: waiting }) : undefined}
          onPress={() => router.navigate("/owner/requests")}
        />
        <Row
          testID="residents-beds"
          icon="pg"
          label={tr("oc.nav.beds")}
          onPress={() => router.navigate("/owner/beds")}
        />
        {canSeeResidents(role) && (
          <Row
            testID="residents-meter-readings"
            icon="bolt"
            label={tr("meter.list.link")}
            detail={tr("meter.list.linkSub")}
            onPress={() => router.push("/owner/meter-readings")}
          />
        )}
      </View>
      {rows && rows.length > 0 && (
        <TextInput
          {...TEXT_SCALING}
          testID="residents-search"
          accessibilityLabel={tr("oc.res.search")}
          value={query}
          onChangeText={setQuery}
          placeholder={tr("oc.res.search")}
          placeholderTextColor={color["ink-muted"]}
          autoCorrect={false}
          style={[s.input, type(locale, "regular")]}
        />
      )}
      {msg && <Note>{msg}</Note>}
      {error && !rows && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!rows && !error && <StateView state="loading" />}
      {shown && rows && rows.length > 0 && shown.length === 0 && (
        <StateView state="empty" message={tr("oc.res.noMatch")} />
      )}
      {shown?.map((r) => {
        const digits = r.phone.replace(/\D/g, "");
        return (
          <View key={r.stay_id} style={s.panel}>
            <Row
              label={r.full_name}
              detail={`${tr("oc.room", { label: `${r.room_label}${r.bed_label}` })}${
                r.pending_rent_paise > 0
                  ? ` · ${tr("oc.kpi.pending")} ${formatPaise(r.pending_rent_paise)}`
                  : ""
              }`}
              onPress={() => router.push(`/owner/resident/${r.stay_id}`)}
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: m.sm }}>
              <Button
                label={tr("oc.res.call")}
                kind="secondary"
                onPress={() => void Linking.openURL(`tel:+${digits}`).catch(() => undefined)}
                style={{ flexGrow: 1 }}
              />
              {r.pending_rent_paise > 0 ? (
                // While they owe: a pre-written reminder (owner walk fixes 2026-12-07).
                <RemindButton
                  stayId={r.stay_id}
                  name={r.full_name}
                  onError={setMsg}
                  style={{ flexGrow: 1 }}
                />
              ) : (
                <Button
                  label={tr("oc.res.whatsapp")}
                  kind="secondary"
                  onPress={() => void Linking.openURL(whatsAppUrl(r.phone)).catch(() => undefined)}
                  style={{ flexGrow: 1 }}
                />
              )}
              {r.pending_rent_paise > 0 && open !== r.stay_id && (
                <Button
                  label={tr("today.short.recordRent")}
                  kind="secondary"
                  onPress={() => setOpen(r.stay_id)}
                  style={{ flexGrow: 1 }}
                />
              )}
            </View>
            {open === r.stay_id && (
              <RecordPayment
                stayId={r.stay_id}
                label={`${r.room_label} ${r.bed_label}`}
                suggestedPaise={r.pending_rent_paise}
                onDone={(text) => {
                  setOpen(null);
                  setMsg(text);
                  load();
                }}
              />
            )}
          </View>
        );
      })}
    </Screen>
  );
}

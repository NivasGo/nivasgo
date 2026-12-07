import { listResidents, type ResidentRow } from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { PropertyLine } from "@/PropertyLine";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Row, Screen, s } from "@/screen";
import { useSession } from "@/session";
import { StateView } from "@/ui";

/**
 * Residents (the third owner tab; Srini, 2026-12-07): requests and the bed map first, then everyone living at the
 * property now with their room, bed and Pending rent; a tap opens the resident. Owners and wardens only.
 */
export default function OwnerResidents() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [rows, setRows] = useState<ResidentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!property) return;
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
  }, [property, withAuth]);
  useFocusEffect(load);

  return (
    <Screen title={tr("oc.nav.residents")} back={false} onRefresh={load}>
      <PropertyLine />
      <View style={s.card}>
        <Row
          testID="residents-requests"
          label={tr("app.owner.requests")}
          onPress={() => router.navigate("/owner/requests")}
        />
        <Row
          testID="residents-beds"
          label={tr("oc.nav.beds")}
          onPress={() => router.navigate("/owner/beds")}
        />
      </View>
      {error && !rows && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!rows && !error && <StateView state="loading" />}
      {rows && (
        <View style={s.card}>
          {rows.map((r) => (
            <Row
              key={r.stay_id}
              label={r.full_name}
              detail={`${tr("oc.room", { label: `${r.room_label}${r.bed_label}` })}${
                r.pending_rent_paise > 0
                  ? ` · ${tr("oc.kpi.pending")} ${formatPaise(r.pending_rent_paise)}`
                  : ""
              }`}
              onPress={() => router.push(`/owner/resident/${r.stay_id}`)}
            />
          ))}
        </View>
      )}
    </Screen>
  );
}

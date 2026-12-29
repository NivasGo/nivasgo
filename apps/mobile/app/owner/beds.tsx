import { propertyBedMap, type BedMap } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { istToday } from "@/date-core";
import { useLocale } from "@/locale";
import { canSeeResidents, useOwner } from "@/owner";
import { QueueBanner, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, tokens, useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

type Bed = BedMap["rooms"][number]["beds"][number];

const STATUS: Record<Bed["status"], MessageKey> = {
  available: "bed.available",
  held: "bed.held",
  occupied: "bed.occupied",
  on_notice: "bed.onNotice",
  repair: "bed.repair",
};
const TONE: Record<Bed["status"], string> = {
  available: color["surface-subtle"],
  held: color["warn-bg"],
  occupied: color["surface-subtle"],
  on_notice: color["warn-bg"],
  repair: color["surface-subtle"],
};

/** Bed map by room. Staff see first names only; owners and wardens open the resident or move someone in. */
export default function OwnerBeds() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property, role } = useOwner();
  const [map, setMap] = useState<BedMap | null>(null);
  const s = useScreenStyles();
  const m = useMetrics();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const ops = canSeeResidents(role);

  const load = useCallback(() => {
    if (!property) return;
    withAuth((client) => propertyBedMap({ client, path: { property_id: property.id } })).then(
      (r) => {
        if (r?.data) {
          setMap(r.data);
          setError(null);
        } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
      },
    );
  }, [property, withAuth]);
  useFocusEffect(load);

  return (
    <Screen title={tr("oc.nav.beds")} back={ops} onRefresh={load}>
      <QueueBanner />
      {error && !map && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!map && !error && <StateView state="loading" />}
      {!ops && <Txt tone="muted">{tr("oc.staffNote")}</Txt>}
      {map?.rooms.map((room) => (
        <View key={room.room_id} style={s.panel}>
          <Txt weight="semibold">
            {tr("oc.room", { label: room.label })} · {formatPaise(room.monthly_rent_paise)}
          </Txt>
          <View style={s.rowWrap}>
            {room.beds.map((b) => {
              const selected = open === b.bed_id;
              return (
                <Pressable
                  key={b.bed_id}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: selected }}
                  accessibilityLabel={tr("oc.bed.aria", {
                    bed: b.label,
                    status: tr(STATUS[b.status]),
                  })}
                  onPress={() => setOpen(selected ? null : b.bed_id)}
                  style={{
                    minWidth: m.tx(96),
                    minHeight: m.tx(64),
                    padding: m.sm,
                    borderRadius: tokens.radius.control,
                    backgroundColor: TONE[b.status],
                    borderWidth: selected ? 2 : 1,
                    borderColor: selected ? color.ink : color.line,
                  }}
                >
                  <Txt weight="bold">{b.label}</Txt>
                  <Txt size="small">{b.resident_first_name ?? tr(STATUS[b.status])}</Txt>
                  {b.available_from && b.available_from > istToday() && (
                    <Txt size="small" tone="muted">
                      {tr("oc.bed.availableFrom", {
                        date: formatDayMonth(locale, b.available_from),
                      })}
                    </Txt>
                  )}
                </Pressable>
              );
            })}
          </View>
          {room.beds
            .filter((b) => b.bed_id === open)
            .map((b) => (
              <View key={b.bed_id} style={{ gap: m.sm }}>
                {b.pending_rent_paise ? (
                  <Txt size="small" tone="warn">
                    {tr("oc.rentDue")}: {formatPaise(b.pending_rent_paise)}
                  </Txt>
                ) : null}
                {ops && b.stay_id && (
                  <Button
                    label={tr("oc.action.viewResident")}
                    onPress={() => router.push(`/owner/resident/${b.stay_id}`)}
                  />
                )}
                {ops && (b.status === "available" || b.status === "held") && (
                  <Button
                    label={tr("oc.action.moveIn")}
                    onPress={() =>
                      router.push({
                        pathname: "/owner/move-in",
                        params: { bedId: b.bed_id, deposit: String(room.deposit_paise / 100) },
                      })
                    }
                  />
                )}
              </View>
            ))}
        </View>
      ))}
    </Screen>
  );
}

import {
  problemCode,
  propertyMeterReadings,
  recordMeterReadings,
  type PropertyMeterReadings,
  type PropertyMeterRow,
} from "@nivasgo/api-client";
import { errorMessage, formatMonthName, formatPaise } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { TextInput, View } from "react-native";
import { formatReading, isUnusual, readingOf } from "@/MeterCard";
import { PropertyLine } from "@/PropertyLine";
import { useLocale } from "@/locale";
import { useOwner, canSeeResidents } from "@/owner";
import { Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, TEXT_SCALING, useType } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

const rowKey = (r: PropertyMeterRow) =>
  r.kind === "room" ? `room:${r.room_id}` : `own:${r.stay_id}`;

/**
 * Meter readings for the property (owner and warden): one row per room meter (shared by the room's residents) and
 * per own meter, one reading box each, saved together with Save all; each row is saved or refused on its own.
 * Same rules as the web console's list.
 */
export default function MeterReadingsScreen() {
  const s = useScreenStyles();
  const type = useType();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { role, property } = useOwner();
  const [data, setData] = useState<PropertyMeterReadings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [refused, setRefused] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!property) return;
    void withAuth((client) =>
      propertyMeterReadings({ client, path: { property_id: property.id } }),
    ).then((r) => {
      if (r?.data) {
        setData(r.data);
        setError(null);
      } else
        setError(
          (r as { response?: Response } | null)?.response?.status === 403
            ? "meter_no_access"
            : "network_error",
        );
    });
  }, [property, withAuth]);
  useFocusEffect(load);

  const rows = data?.rows ?? [];
  const unitPaise = data?.unit_paise ?? 0;
  const filled = rows
    .filter((r) => !r.this_month && readingOf(values[rowKey(r)] ?? "") !== null)
    .map((r) => ({
      ...(r.kind === "room" ? { room_id: r.room_id } : { stay_id: r.stay_id ?? undefined }),
      reading: Number(values[rowKey(r)]),
    }));

  const saveAll = async () => {
    if (!property || !data) return;
    setMessage(null);
    setRefused({});
    if (filled.length === 0) return setMessage({ ok: false, text: tr("meter.list.nothing") });
    setBusy(true);
    const r = await withAuth((client) =>
      recordMeterReadings({
        client,
        path: { property_id: property.id },
        body: { readings: filled },
      }),
    );
    setBusy(false);
    if (!r?.data)
      return setMessage({
        ok: false,
        text: errorMessage(locale, r?.error ? problemCode(r.error) : "network_error"),
      });
    const saved = r.data.saved.map((x) =>
      x.kind === "room" ? `room:${x.room_id}` : `own:${x.stay_id}`,
    );
    setRefused(
      Object.fromEntries(
        r.data.not_saved.map((n) => [
          n.stay_id ? `own:${n.stay_id}` : `room:${n.room_id}`,
          errorMessage(locale, n.code),
        ]),
      ),
    );
    setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !saved.includes(k))));
    setMessage({
      ok: r.data.not_saved.length === 0,
      text: tr("meter.list.savedCount", { count: saved.length }),
    });
    load();
  };

  return (
    <Screen title={tr("meter.list.title")} right={<PropertyLine compact />} onRefresh={load}>
      {!canSeeResidents(role) && <Note tone="warn">{tr("meter.list.noAccess")}</Note>}
      {canSeeResidents(role) && error && !data && (
        <StateView
          state="error"
          message={
            error === "meter_no_access" ? tr("meter.list.noAccess") : tr("meter.list.loadError")
          }
          onRetry={load}
        />
      )}
      {canSeeResidents(role) && !data && !error && <StateView state="loading" />}
      {data && !data.metered && (
        <View style={s.panel} testID="meter-not-metered">
          <Txt>{tr("meter.list.notMetered")}</Txt>
        </View>
      )}
      {data?.metered && (
        <>
          <Txt tone="muted">
            {tr("meter.list.sub", {
              month: formatMonthName(locale, data.month),
              rate: formatPaise(unitPaise),
            })}
          </Txt>
          {rows.length === 0 && <StateView state="empty" message={tr("meter.list.empty")} />}
          {rows.map((r) => {
            const key = rowKey(r);
            const typed = readingOf(values[key] ?? "");
            const units = typed !== null && r.last ? typed - r.last.reading : null;
            const name = r.residents.join(", ");
            const label =
              r.kind === "room"
                ? tr("meter.list.room", { room: r.room, names: name })
                : tr("meter.list.own", { room: r.room, bed: r.bed ?? "", name });
            return (
              <View key={key} style={s.panel} testID="meter-row">
                <Txt weight="semibold">{label}</Txt>
                <Txt size="small" tone="muted">
                  {r.last
                    ? tr("meter.list.last", { reading: formatReading(r.last.reading) })
                    : tr("meter.list.noLast")}
                </Txt>
                {r.this_month ? (
                  <>
                    <Txt testID="meter-recorded">
                      {tr("meter.recorded", { reading: formatReading(r.this_month.reading) })}
                      {r.this_month.units !== null &&
                        ` · ${formatPaise(r.this_month.amount_paise)}`}
                    </Txt>
                    {r.kind === "room" && r.this_month.units !== null && (
                      <Txt size="small" tone="muted">
                        {tr("meter.list.split")}
                      </Txt>
                    )}
                  </>
                ) : (
                  <>
                    <TextInput
                      {...TEXT_SCALING}
                      testID={`meter-input-${r.room}-${r.bed ?? "room"}`}
                      accessibilityLabel={`${tr("meter.readingNow")} · ${label}`}
                      value={values[key] ?? ""}
                      onChangeText={(v) =>
                        setValues((all) => ({ ...all, [key]: v.replace(/\D/g, "") }))
                      }
                      placeholder={tr("meter.readingNow")}
                      placeholderTextColor={color["ink-muted"]}
                      keyboardType="number-pad"
                      maxLength={9}
                      style={[s.input, type(locale, "regular")]}
                    />
                    {units !== null && units >= 0 && (
                      <Txt size="small" tone="muted">
                        {tr("meter.units", {
                          units: formatReading(units),
                          rate: formatPaise(unitPaise),
                          amount: formatPaise(units * unitPaise),
                        })}
                        {r.kind === "room" ? ` ${tr("meter.list.split")}` : ""}
                      </Txt>
                    )}
                    {units !== null && units < 0 && (
                      <Txt size="small" tone="danger">
                        {errorMessage(locale, "meter_reading_decreased")}
                      </Txt>
                    )}
                    {isUnusual(units, r.usual_units) && r.usual_units !== null && (
                      <Note tone="warn">
                        {tr("meter.unusual", { usual: formatReading(r.usual_units) })}
                      </Note>
                    )}
                    {!r.last && typed !== null && (
                      <Txt size="small" tone="muted">
                        {tr("meter.firstNote")}
                      </Txt>
                    )}
                    {refused[key] && (
                      <Txt size="small" tone="danger">
                        {refused[key] ?? ""}
                      </Txt>
                    )}
                  </>
                )}
              </View>
            );
          })}
          {rows.length > 0 && (
            <Button
              label={tr("meter.list.saveAll")}
              onPress={() => void saveAll()}
              disabled={busy}
              testID="meter-save-all"
            />
          )}
          {message && <Note tone={message.ok ? "info" : "danger"}>{message.text}</Note>}
        </>
      )}
    </Screen>
  );
}

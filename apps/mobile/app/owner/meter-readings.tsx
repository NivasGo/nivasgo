import {
  problemCode,
  propertyMeterReadings,
  recordMeterReadings,
  type PropertyMeterReadings,
} from "@nivasgo/api-client";
import { errorMessage, formatMonthName, formatPaise } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { TextInput, View } from "react-native";
import { formatReading, readingOf } from "@/MeterCard";
import { PropertyLine } from "@/PropertyLine";
import { useLocale } from "@/locale";
import { useOwner, canSeeResidents } from "@/owner";
import { Note, Screen, s } from "@/screen";
import { useSession } from "@/session";
import { color, font, TEXT_SCALING } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

/** This month as "YYYY-MM" in India time. */
const thisMonth = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" })
    .format(new Date())
    .slice(0, 7);

/**
 * Meter readings for the property (owner and warden): every current resident with one reading box each, saved
 * together with Save all; each row is saved or refused on its own. Same rules as the web console's list.
 */
export default function MeterReadingsScreen() {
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
      propertyMeterReadings({
        client,
        path: { property_id: property.id },
        query: { month: thisMonth() },
      }),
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

  const rows = data
    ? [...data.rows].sort(
        (a, b) =>
          a.room.localeCompare(b.room, undefined, { numeric: true }) ||
          a.bed.localeCompare(b.bed, undefined, { numeric: true }),
      )
    : [];
  const unitPaise = data?.unit_paise ?? 0;
  const filled = rows
    .filter((r) => !r.this_month && readingOf(values[r.stay_id] ?? "") !== null)
    .map((r) => ({ stay_id: r.stay_id, reading: Number(values[r.stay_id]) }));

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
        body: { month: data.month.slice(0, 7), readings: filled },
      }),
    );
    setBusy(false);
    if (!r?.data)
      return setMessage({
        ok: false,
        text: errorMessage(locale, r?.error ? problemCode(r.error) : "network_error"),
      });
    const saved = r.data.saved.map((x) => x.stay_id);
    setRefused(
      Object.fromEntries(r.data.not_saved.map((n) => [n.stay_id, errorMessage(locale, n.code)])),
    );
    setValues((v) => Object.fromEntries(Object.entries(v).filter(([id]) => !saved.includes(id))));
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
            const typed = readingOf(values[r.stay_id] ?? "");
            const units = typed !== null && r.last ? typed - r.last.reading : null;
            return (
              <View key={r.stay_id} style={s.panel} testID="meter-row">
                <Txt weight="semibold">
                  {r.room} {r.bed} · {r.first_name}
                </Txt>
                <Txt size="small" tone="muted">
                  {r.last
                    ? tr("meter.list.last", { reading: formatReading(r.last.reading) })
                    : tr("meter.list.noLast")}
                </Txt>
                {r.this_month ? (
                  <Txt testID="meter-recorded">
                    {tr("meter.recorded", { reading: formatReading(r.this_month.reading) })}
                    {r.this_month.units !== null && ` · ${formatPaise(r.this_month.amount_paise)}`}
                  </Txt>
                ) : (
                  <>
                    <TextInput
                      {...TEXT_SCALING}
                      testID={`meter-input-${r.room}-${r.bed}`}
                      accessibilityLabel={`${tr("meter.readingNow")} · ${r.room} ${r.bed}`}
                      value={values[r.stay_id] ?? ""}
                      onChangeText={(v) =>
                        setValues((all) => ({ ...all, [r.stay_id]: v.replace(/\D/g, "") }))
                      }
                      placeholder={tr("meter.readingNow")}
                      placeholderTextColor={color["ink-muted"]}
                      keyboardType="number-pad"
                      maxLength={9}
                      style={[s.input, font(locale, "regular")]}
                    />
                    {units !== null && units >= 0 && (
                      <Txt size="small" tone="muted">
                        {tr("meter.units", {
                          units: formatReading(units),
                          rate: formatPaise(unitPaise),
                          amount: formatPaise(units * unitPaise),
                        })}
                      </Txt>
                    )}
                    {units !== null && units < 0 && (
                      <Txt size="small" tone="danger">
                        {errorMessage(locale, "meter_reading_decreased")}
                      </Txt>
                    )}
                    {!r.last && typed !== null && (
                      <Txt size="small" tone="muted">
                        {tr("meter.firstNote")}
                      </Txt>
                    )}
                    {refused[r.stay_id] && (
                      <Txt size="small" tone="danger">
                        {refused[r.stay_id] ?? ""}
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

import {
  problemCode,
  recordMeterReading,
  stayMeterReadings,
  type MeterReading,
  type StayMeter,
} from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, formatMonthName, formatPaise } from "@nivasgo/i18n";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { Field, Note, s } from "@/screen";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/** Readings as numbers with Indian grouping: 4,248. */
export const formatReading = (n: number): string => new Intl.NumberFormat("en-IN").format(n);

/** Digits only, 1 to 9 of them (the API's limit); anything else is not a reading yet. */
export const readingOf = (v: string): number | null => (/^\d{1,9}$/.test(v) ? Number(v) : null);

/**
 * The resident screen's "Meter reading for <month>" card (owner and warden): enter this month's reading, or see
 * and correct it. Nothing shows when the property is not metered or the role may not see readings (403); a failed
 * load shows an error with Try again. Same behaviour as the web console's MeterCard.
 */
export function MeterCard({ stayId, onSaved }: { stayId: string; onSaved?: () => void }) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const [meter, setMeter] = useState<StayMeter | "error" | null>(null);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void withAuth((client) => stayMeterReadings({ client, path: { stay_id: stayId } })).then(
      (r) => {
        if (r?.data) setMeter(r.data);
        else if ((r as { response?: Response } | null)?.response?.status === 403) setMeter(null);
        else setMeter("error");
      },
    );
  }, [stayId, withAuth]);
  useEffect(load, [load]);

  if (meter === "error")
    return (
      <View style={s.panel} testID="meter-card-error">
        <StateView state="error" message={tr("meter.loadError")} onRetry={load} />
      </View>
    );
  if (!meter?.metered) return null;

  const month = meter.this_month.slice(0, 10);
  const unitPaise = meter.unit_paise ?? 0;
  const recorded: MeterReading | undefined = meter.readings.find(
    (r) => r.month.slice(0, 10) === month,
  );
  // The reading to count units from: the one before this month's (when correcting, the recorded one's previous).
  const last: MeterReading | undefined = recorded
    ? undefined
    : meter.readings.find((r) => r.month.slice(0, 10) < month);
  const base = recorded ? recorded.previous_reading : (last?.reading ?? null);
  const typed = readingOf(value);
  const units = typed !== null && base !== null ? typed - base : null;
  const decreased = units !== null && units < 0;
  const editing = !recorded || correcting;
  const unitsLine = (u: number, rate: number) =>
    tr("meter.units", {
      units: formatReading(u),
      rate: formatPaise(rate),
      amount: formatPaise(u * rate),
    });

  const save = async () => {
    setError(null);
    setSaved(false);
    if (typed === null || decreased) return;
    if (correcting && reason.trim().length < 5) return setError(tr("meter.reasonShort"));
    setBusy(true);
    const r = await withAuth((client) =>
      recordMeterReading({
        client,
        path: { stay_id: stayId },
        body: {
          month: month.slice(0, 7),
          reading: typed,
          correction_reason: correcting ? reason.trim() : null,
        },
      }),
    );
    setBusy(false);
    if (!r?.data) return setError(errorMessage(locale, problemCode(r?.error ?? null)));
    setValue("");
    setReason("");
    setCorrecting(false);
    setSaved(true);
    load();
    onSaved?.();
  };

  return (
    <View style={s.panel} testID="meter-card">
      <Txt weight="semibold">{tr("meter.title", { month: formatMonthName(locale, month) })}</Txt>
      <Txt size="small" tone="muted">
        {tr("meter.note", { rate: formatPaise(unitPaise) })}
      </Txt>
      {recorded && !correcting && (
        <>
          <Txt testID="meter-recorded">
            {tr("meter.recorded", { reading: formatReading(recorded.reading) })}
          </Txt>
          {recorded.units !== null ? (
            <Txt weight="semibold">
              {unitsLine(recorded.units, recorded.unit_paise ?? unitPaise)}
            </Txt>
          ) : (
            <Txt tone="muted">{tr("meter.startingRecorded")}</Txt>
          )}
          {recorded.correction_reason && (
            <Txt size="small" tone="muted">
              {recorded.correction_reason}
            </Txt>
          )}
          <Button
            label={tr("meter.correct")}
            kind="secondary"
            testID="meter-correct"
            onPress={() => {
              setCorrecting(true);
              setSaved(false);
              setValue(String(recorded.reading));
            }}
          />
        </>
      )}
      {editing && (
        <>
          <Field
            label={tr("meter.readingNow")}
            value={value}
            onChange={(v) => setValue(v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={9}
            testID="meter-input"
          />
          {last && (
            <Txt size="small" tone="muted">
              {tr("meter.last", {
                reading: formatReading(last.reading),
                date: formatDayMonth(locale, last.created_at),
              })}
            </Txt>
          )}
          {!recorded && !last && <Txt tone="muted">{tr("meter.firstNote")}</Txt>}
          {units !== null &&
            (decreased ? (
              <Txt tone="danger">{errorMessage(locale, "meter_reading_decreased")}</Txt>
            ) : (
              <Txt weight="semibold">{unitsLine(units, unitPaise)}</Txt>
            ))}
          {correcting && (
            <Field
              label={tr("meter.correctReason")}
              value={reason}
              onChange={setReason}
              maxLength={200}
              testID="meter-reason"
            />
          )}
          <Button
            label={correcting ? tr("meter.correctSave") : tr("meter.save")}
            disabled={busy || typed === null || decreased}
            onPress={() => void save()}
            testID="meter-save"
          />
          {correcting && (
            <Button
              label={tr("meter.correctCancel")}
              kind="secondary"
              onPress={() => {
                setCorrecting(false);
                setError(null);
                setValue("");
              }}
            />
          )}
        </>
      )}
      {saved && <Note>{tr("meter.saved")}</Note>}
      {error && <Note tone="danger">{error}</Note>}
    </View>
  );
}

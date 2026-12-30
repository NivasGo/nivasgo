import {
  problemCode,
  propertyMeterReadings,
  recordOwnMeterReading,
  recordRoomMeterReading,
  stayMeterReadings,
  type MeterReading,
  type StayMeter,
} from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, formatMonthName, formatPaise } from "@nivasgo/i18n";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Field, Note, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/** Readings as numbers with Indian grouping: 4,248. */
export const formatReading = (n: number): string => new Intl.NumberFormat("en-IN").format(n);

/** Digits only, 1 to 9 of them (the API's limit); anything else is not a reading yet. */
export const readingOf = (v: string): number | null => (/^\d{1,9}$/.test(v) ? Number(v) : null);

/** More than 3 times the meter's usual units: a warning to check the reading, never a refusal. */
export const isUnusual = (units: number | null, usual: number | null): boolean =>
  units !== null && usual !== null && usual > 0 && units > 3 * usual;

/**
 * The resident screen's "Meter reading for <month>" card (owner and warden): which meter charges this resident
 * (the room's, shared; or their own), enter this month's reading, or see and correct it. Nothing shows when the
 * property is not metered or the role may not see readings (403); a failed load shows an error with Try again.
 * Same behaviour as the web console's MeterCard.
 */
export function MeterCard({
  stayId,
  firstName,
  onSaved,
}: {
  stayId: string;
  firstName: string;
  onSaved?: () => void;
}) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const s = useScreenStyles();
  const [meter, setMeter] = useState<StayMeter | "error" | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);
  const [ownValue, setOwnValue] = useState("");
  const [busy, setBusy] = useState(false);
  const propertyId = property?.id;

  const load = useCallback(() => {
    void withAuth(async (client) => {
      const r = await stayMeterReadings({ client, path: { stay_id: stayId } });
      // Whom the room meter charges ("shared with Sana, Kiran"): from the property's meter list.
      if (r.data?.metered && r.data.meter.kind === "room" && propertyId) {
        const list = await propertyMeterReadings({
          client,
          path: { property_id: propertyId },
          query: { month: r.data.this_month.slice(0, 7) },
        });
        const row = list.data?.rows.find(
          (x) => x.kind === "room" && x.room_id === r.data?.meter.room_id,
        );
        setNames(row?.residents ?? []);
      }
      return r;
    }).then((r) => {
      if (r?.data) setMeter(r.data);
      else if ((r as { response?: Response } | null)?.response?.status === 403) setMeter(null);
      else setMeter("error");
    });
  }, [stayId, propertyId, withAuth]);
  useEffect(load, [load]);

  if (meter === "error")
    return (
      <View style={s.panel} testID="meter-card-error">
        <StateView state="error" message={tr("meter.loadError")} onRetry={load} />
      </View>
    );
  if (!meter?.metered) return null;

  const m = meter.meter;
  const isRoom = m.kind === "room";
  const month = meter.this_month.slice(0, 10);
  const unitPaise = meter.unit_paise ?? 0;
  const recorded: MeterReading | undefined = m.readings.find((r) => r.month.slice(0, 10) === month);
  // The reading to count units from: the latest one before this month's (when correcting, the recorded one's previous).
  const last: MeterReading | undefined = recorded
    ? undefined
    : m.readings.find((r) => r.month.slice(0, 10) < month);
  const base = recorded ? recorded.previous_reading : (last?.reading ?? null);
  const typed = readingOf(value);
  const units = typed !== null && base !== null ? typed - base : null;
  const decreased = units !== null && units < 0;
  const unusual = isUnusual(units, m.usual_units);
  const editing = !recorded || correcting;
  const me = names.indexOf(firstName);
  const others = names.filter((_, i) => i !== me);
  const meterLine = !isRoom
    ? tr("meter.own")
    : others.length > 0
      ? tr("meter.roomShared", { room: m.room, names: others.join(", ") })
      : tr("meter.roomAlone", { room: m.room });
  const unitsLine = (u: number, rate: number) =>
    tr("meter.units", {
      units: formatReading(u),
      rate: formatPaise(rate),
      amount: formatPaise(u * rate),
    });
  const usualNote = (usual: number) => tr("meter.unusual", { usual: formatReading(usual) });

  const post = (reading: number, correction: string | null, own: boolean) =>
    withAuth((client) =>
      own || !isRoom
        ? recordOwnMeterReading({
            client,
            path: { stay_id: stayId },
            body: { reading, correction_reason: correction },
          })
        : recordRoomMeterReading({
            client,
            path: { room_id: m.room_id },
            body: { reading, correction_reason: correction },
          }),
    );

  const save = async () => {
    setError(null);
    setSaved(false);
    if (typed === null || decreased) return;
    if (correcting && reason.trim().length < 5) return setError(tr("meter.reasonShort"));
    setBusy(true);
    const r = await post(typed, correcting ? reason.trim() : null, false);
    setBusy(false);
    if (!r?.data) return setError(errorMessage(locale, problemCode(r?.error ?? null)));
    setValue("");
    setReason("");
    setCorrecting(false);
    setSaved(true);
    load();
    onSaved?.();
  };

  const startOwn = async () => {
    const n = readingOf(ownValue);
    if (n === null) return;
    setError(null);
    setBusy(true);
    const r = await post(n, null, true);
    setBusy(false);
    if (!r?.data) return setError(errorMessage(locale, problemCode(r?.error ?? null)));
    setOwnValue("");
    setOwnOpen(false);
    load();
    onSaved?.();
  };

  return (
    <View style={s.panel} testID="meter-card">
      <Txt weight="semibold">{tr("meter.title", { month: formatMonthName(locale, month) })}</Txt>
      <Txt weight="semibold" testID="meter-which">
        {meterLine}
      </Txt>
      <Txt size="small" tone="muted">
        {tr("meter.note", { rate: formatPaise(unitPaise) })}
        {isRoom && ` ${tr("meter.split")}`}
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
          {recorded.unusual && recorded.usual_units !== null && (
            <Note tone="warn">{usualNote(recorded.usual_units)}</Note>
          )}
          {recorded.shares.length > 0 && (
            <View testID="meter-shares">
              <Txt size="small" weight="semibold">
                {tr("meter.sharesTitle")}
              </Txt>
              {recorded.shares.map((sh) => (
                <Txt key={sh.stay_id} size="small">
                  {tr("meter.share", {
                    bed: sh.bed,
                    name: sh.first_name,
                    days: sh.days,
                    amount: formatPaise(sh.amount_paise),
                  })}
                </Txt>
              ))}
            </View>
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
                date: formatDayMonth(locale, last.read_on),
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
          {unusual && m.usual_units !== null && <Note tone="warn">{usualNote(m.usual_units)}</Note>}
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
      {isRoom && !ownOpen && (
        <Button
          label={tr("meter.giveOwn", { name: firstName })}
          kind="secondary"
          testID="meter-give-own"
          onPress={() => setOwnOpen(true)}
        />
      )}
      {isRoom && ownOpen && (
        <>
          <Field
            label={tr("meter.giveOwn", { name: firstName })}
            help={tr("meter.giveOwnHelp", { name: firstName })}
            value={ownValue}
            onChange={(v) => setOwnValue(v.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={9}
            testID="meter-own-input"
          />
          <Button
            label={tr("meter.giveOwnSave")}
            kind="secondary"
            disabled={busy || readingOf(ownValue) === null}
            onPress={() => void startOwn()}
            testID="meter-own-save"
          />
          <Button
            label={tr("meter.correctCancel")}
            kind="secondary"
            onPress={() => setOwnOpen(false)}
          />
        </>
      )}
    </View>
  );
}

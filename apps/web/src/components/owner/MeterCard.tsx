"use client";

import type { MeterReading, StayMeter } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDayMonth,
  formatMonthName,
  formatPaise,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { recordMeterReadingAction } from "@/app/owner/actions";
import { Icon } from "@/components/icons";
import { btn, input } from "@/components/owner/ui";

/** Readings as numbers with Indian grouping: 4,248. */
export const formatReading = (n: number): string => new Intl.NumberFormat("en-IN").format(n);

const digits = (s: string): number | null => (/^\d{1,9}$/.test(s) ? Number(s) : null);

/** The "64 units × ₹10 = ₹640" line (or the "starting reading" note when there is no earlier reading). */
export function UnitsLine({
  locale,
  units,
  unitPaise,
}: {
  locale: Locale;
  units: number;
  unitPaise: number;
}) {
  return (
    <b className="tabular-nums">
      {t(locale, "meter.units", {
        units: formatReading(units),
        rate: formatPaise(unitPaise),
        amount: formatPaise(units * unitPaise),
      })}
    </b>
  );
}

/** The resident page's "Meter reading for <month>" card: enter this month's reading, or see and correct it. */
export function MeterCard({
  meter,
  stayId,
  locale,
}: {
  meter: StayMeter;
  stayId: string;
  locale: Locale;
}) {
  const router = useRouter();
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const month = meter.this_month.slice(0, 10);
  const monthName = formatMonthName(locale, month);
  const unitPaise = meter.unit_paise ?? 0;
  const recorded: MeterReading | undefined = meter.readings.find(
    (r) => r.month.slice(0, 10) === month,
  );
  // The reading to count units from: the one before this month's (when correcting, the recorded one's previous).
  const last: MeterReading | undefined = recorded
    ? undefined
    : meter.readings.find((r) => r.month.slice(0, 10) < month);
  const base = recorded ? recorded.previous_reading : (last?.reading ?? null);
  const typed = digits(value);
  const units = typed !== null && base !== null ? typed - base : null;
  const decreased = units !== null && units < 0;
  const editing = !recorded || correcting;

  const save = () =>
    start(async () => {
      setError(null);
      setSaved(false);
      if (typed === null) return;
      if (correcting && reason.trim().length < 5) {
        setError(tr("meter.reasonShort"));
        return;
      }
      const res = await recordMeterReadingAction({
        stayId,
        month: month.slice(0, 7),
        reading: typed,
        reason: correcting ? reason.trim() : undefined,
      });
      if (!res.ok) {
        setError(errorMessage(locale, res.code));
        return;
      }
      setValue("");
      setReason("");
      setCorrecting(false);
      setSaved(true);
      router.refresh();
    });

  return (
    <section
      aria-labelledby={`meter-${stayId}`}
      data-testid="meter-card"
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
    >
      <h2 id={`meter-${stayId}`} className="flex items-center gap-2 type-h3">
        <Icon name="bolt" size={20} className="shrink-0 text-accent-text" />
        {tr("meter.title", { month: monthName })}
      </h2>
      <p className="text-small text-ink-muted">
        {tr("meter.note", { rate: formatPaise(unitPaise) })}
      </p>
      {recorded && !correcting && (
        <div className="flex flex-col gap-1">
          <span>{tr("meter.recorded", { reading: formatReading(recorded.reading) })}</span>
          {recorded.units !== null ? (
            <UnitsLine
              locale={locale}
              units={recorded.units}
              unitPaise={recorded.unit_paise ?? unitPaise}
            />
          ) : (
            <span className="text-ink-muted">{tr("meter.startingRecorded")}</span>
          )}
          {recorded.correction_reason && (
            <span className="text-small text-ink-muted">{recorded.correction_reason}</span>
          )}
          <button
            type="button"
            className={`${btn.secondary} mt-2 self-start`}
            onClick={() => {
              setCorrecting(true);
              setSaved(false);
              setValue(String(recorded.reading));
            }}
          >
            {tr("meter.correct")}
          </button>
        </div>
      )}
      {editing && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed !== null && !decreased) save();
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="font-semibold">{tr("meter.readingNow")}</span>
            <input
              inputMode="numeric"
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))}
              className={`${input} tabular-nums`}
            />
          </label>
          {last && (
            <span className="text-small text-ink-muted">
              {tr("meter.last", {
                reading: formatReading(last.reading),
                date: formatDayMonth(locale, last.created_at),
              })}
            </span>
          )}
          {!recorded && !last && <p className="text-ink-muted">{tr("meter.firstNote")}</p>}
          {units !== null &&
            (decreased ? (
              <p className="text-danger">{errorMessage(locale, "meter_reading_decreased")}</p>
            ) : (
              <UnitsLine locale={locale} units={units} unitPaise={unitPaise} />
            ))}
          {correcting && (
            <label className="flex flex-col gap-1">
              <span className="font-semibold">{tr("meter.correctReason")}</span>
              <input
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
                className={input}
              />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={pending || typed === null || decreased}
              className={btn.primary}
            >
              {correcting ? tr("meter.correctSave") : tr("meter.save")}
            </button>
            {correcting && (
              <button
                type="button"
                className={btn.secondary}
                onClick={() => {
                  setCorrecting(false);
                  setError(null);
                  setValue("");
                }}
              >
                {tr("meter.correctCancel")}
              </button>
            )}
          </div>
        </form>
      )}
      {saved && (
        <p role="status" className="text-available">
          {tr("meter.saved")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/** The card could not be loaded (not a 403): say so, with a way to try again. */
export function MeterCardError({ locale }: { locale: Locale }) {
  const router = useRouter();
  return (
    <section
      data-testid="meter-card-error"
      className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4"
    >
      <p role="alert" className="text-danger">
        {t(locale, "meter.loadError")}
      </p>
      <button
        type="button"
        className={`${btn.secondary} self-start`}
        onClick={() => router.refresh()}
      >
        {t(locale, "retry")}
      </button>
    </section>
  );
}

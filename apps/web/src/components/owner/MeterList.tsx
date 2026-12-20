"use client";

import type { PropertyMeterRow } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { recordMeterReadingsAction } from "@/app/owner/actions";
import { formatReading } from "@/components/owner/MeterCard";
import { Alert, btn, input } from "@/components/owner/ui";

/** Every current resident of a metered property with one reading box each, saved together ("Save all"). */
export function MeterList({
  locale,
  propertyId,
  month,
  unitPaise,
  rows,
}: {
  locale: Locale;
  propertyId: string;
  /** "YYYY-MM" */
  month: string;
  unitPaise: number;
  rows: PropertyMeterRow[];
}) {
  const router = useRouter();
  const tr = (k: Parameters<typeof t>[1], v?: Record<string, string | number>) => t(locale, k, v);
  const [values, setValues] = useState<Record<string, string>>({});
  const [refused, setRefused] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const sorted = [...rows].sort(
    (a, b) =>
      a.room.localeCompare(b.room, undefined, { numeric: true }) ||
      a.bed.localeCompare(b.bed, undefined, { numeric: true }),
  );
  const filled = sorted
    .filter((r) => !r.this_month && /^\d{1,9}$/.test(values[r.stay_id] ?? ""))
    .map((r) => ({ stay_id: r.stay_id, reading: Number(values[r.stay_id]) }));

  const saveAll = () =>
    start(async () => {
      setMessage(null);
      setRefused({});
      if (filled.length === 0) {
        setMessage({ ok: false, text: tr("meter.list.nothing") });
        return;
      }
      const res = await recordMeterReadingsAction({ propertyId, month, readings: filled });
      if (!res.ok || !res.data) {
        setMessage({ ok: false, text: errorMessage(locale, res.ok ? "internal" : res.code) });
        return;
      }
      const { saved, notSaved } = res.data;
      setRefused(Object.fromEntries(notSaved.map((n) => [n.stayId, errorMessage(locale, n.code)])));
      setValues((v) => Object.fromEntries(Object.entries(v).filter(([id]) => !saved.includes(id))));
      setMessage({
        ok: notSaved.length === 0,
        text: tr("meter.list.savedCount", { count: saved.length }),
      });
      router.refresh();
    });

  if (rows.length === 0) return <p className="text-ink-muted">{tr("meter.list.empty")}</p>;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        saveAll();
      }}
    >
      <ul className="flex flex-col divide-y divide-line rounded-panel bg-surface-subtle px-4">
        {sorted.map((r) => {
          const typed = /^\d{1,9}$/.test(values[r.stay_id] ?? "")
            ? Number(values[r.stay_id])
            : null;
          const units = typed !== null && r.last ? typed - r.last.reading : null;
          const id = `meter-${r.stay_id}`;
          return (
            <li
              key={r.stay_id}
              data-testid="meter-row"
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <b>
                  {r.room} {r.bed} · {r.first_name}
                </b>
                <div className="text-small text-ink-muted">
                  {r.last
                    ? tr("meter.list.last", { reading: formatReading(r.last.reading) })
                    : tr("meter.list.noLast")}
                </div>
              </div>
              <div className="flex flex-col gap-1 sm:w-56">
                {r.this_month ? (
                  <span className="tabular-nums" data-testid="meter-recorded">
                    {tr("meter.recorded", { reading: formatReading(r.this_month.reading) })}
                    {r.this_month.units !== null && ` · ${formatPaise(r.this_month.amount_paise)}`}
                  </span>
                ) : (
                  <>
                    <label htmlFor={id} className="sr-only">
                      {tr("meter.readingNow")} · {r.room} {r.bed}
                    </label>
                    <input
                      id={id}
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder={tr("meter.readingNow")}
                      value={values[r.stay_id] ?? ""}
                      onChange={(e) =>
                        setValues((v) => ({ ...v, [r.stay_id]: e.target.value.replace(/\D/g, "") }))
                      }
                      className={`${input} tabular-nums`}
                    />
                    {units !== null && units >= 0 && (
                      <span className="text-small tabular-nums text-ink-muted">
                        {tr("meter.units", {
                          units: formatReading(units),
                          rate: formatPaise(unitPaise),
                          amount: formatPaise(units * unitPaise),
                        })}
                      </span>
                    )}
                    {!r.last && typed !== null && (
                      <span className="text-small text-ink-muted">{tr("meter.firstNote")}</span>
                    )}
                    {refused[r.stay_id] && (
                      <span role="alert" className="text-small text-danger">
                        {refused[r.stay_id]}
                      </span>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={btn.primary}>
          {tr("meter.list.saveAll")}
        </button>
      </div>
      {message && <Alert tone={message.ok ? "ok" : "error"}>{message.text}</Alert>}
    </form>
  );
}

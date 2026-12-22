"use client";

import type { PropertyMeterRow } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { recordMeterReadingsAction } from "@/app/owner/actions";
import { formatReading, isUnusual, UnusualWarning } from "@/components/owner/MeterCard";
import { Alert, btn, input } from "@/components/owner/ui";

const rowKey = (r: PropertyMeterRow) =>
  r.kind === "room" ? `room:${r.room_id}` : `own:${r.stay_id}`;

/** Every meter of a metered property (a room's, shared; or a resident's own) with one reading box each, saved together ("Save all"). */
export function MeterList({
  locale,
  propertyId,
  unitPaise,
  rows,
}: {
  locale: Locale;
  propertyId: string;
  unitPaise: number;
  rows: PropertyMeterRow[];
}) {
  const router = useRouter();
  const tr = (k: Parameters<typeof t>[1], v?: Record<string, string | number>) => t(locale, k, v);
  const [values, setValues] = useState<Record<string, string>>({});
  const [refused, setRefused] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const valid = (r: PropertyMeterRow) => /^\d{1,9}$/.test(values[rowKey(r)] ?? "");
  const filled = rows
    .filter((r) => !r.this_month && valid(r))
    .map((r) => ({
      ...(r.kind === "room" ? { room_id: r.room_id } : { stay_id: r.stay_id ?? undefined }),
      reading: Number(values[rowKey(r)]),
    }));

  const saveAll = () =>
    start(async () => {
      setMessage(null);
      setRefused({});
      if (filled.length === 0) {
        setMessage({ ok: false, text: tr("meter.list.nothing") });
        return;
      }
      const res = await recordMeterReadingsAction({ propertyId, readings: filled });
      if (!res.ok || !res.data) {
        setMessage({ ok: false, text: errorMessage(locale, res.ok ? "internal" : res.code) });
        return;
      }
      const { saved, notSaved } = res.data;
      setRefused(Object.fromEntries(notSaved.map((n) => [n.key, errorMessage(locale, n.code)])));
      const keys = saved.map((x) => x.key);
      setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !keys.includes(k))));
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
        {rows.map((r) => {
          const key = rowKey(r);
          const typed = valid(r) ? Number(values[key]) : null;
          const units = typed !== null && r.last ? typed - r.last.reading : null;
          const id = `meter-${key.replace(":", "-")}`;
          const name = r.residents.join(", ");
          const label =
            r.kind === "room"
              ? tr("meter.list.room", { room: r.room, names: name })
              : tr("meter.list.own", { room: r.room, bed: r.bed ?? "", name });
          return (
            <li
              key={key}
              data-testid="meter-row"
              data-kind={r.kind}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0">
                <b>{label}</b>
                <div className="text-small text-ink-muted">
                  {r.last
                    ? tr("meter.list.last", { reading: formatReading(r.last.reading) })
                    : tr("meter.list.noLast")}
                </div>
              </div>
              <div className="flex flex-col gap-1 sm:w-64">
                {r.this_month ? (
                  <>
                    <span className="tabular-nums" data-testid="meter-recorded">
                      {tr("meter.recorded", { reading: formatReading(r.this_month.reading) })}
                      {r.this_month.units !== null &&
                        ` · ${formatPaise(r.this_month.amount_paise)}`}
                    </span>
                    {r.kind === "room" && r.this_month.units !== null && (
                      <span className="text-small text-ink-muted">{tr("meter.list.split")}</span>
                    )}
                  </>
                ) : (
                  <>
                    <label htmlFor={id} className="sr-only">
                      {tr("meter.readingNow")} · {label}
                    </label>
                    <input
                      id={id}
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder={tr("meter.readingNow")}
                      value={values[key] ?? ""}
                      onChange={(e) =>
                        setValues((v) => ({ ...v, [key]: e.target.value.replace(/\D/g, "") }))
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
                    {units !== null && units >= 0 && r.kind === "room" && (
                      <span className="text-small text-ink-muted">{tr("meter.list.split")}</span>
                    )}
                    {units !== null && units < 0 && (
                      <span role="alert" className="text-small text-danger">
                        {errorMessage(locale, "meter_reading_decreased")}
                      </span>
                    )}
                    {isUnusual(units, r.usual_units) && r.usual_units !== null && (
                      <UnusualWarning locale={locale} usual={r.usual_units} />
                    )}
                    {!r.last && typed !== null && (
                      <span className="text-small text-ink-muted">{tr("meter.firstNote")}</span>
                    )}
                    {refused[key] && (
                      <span role="alert" className="text-small text-danger">
                        {refused[key]}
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

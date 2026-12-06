"use client";

import type { BedMap } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDayMonth,
  formatPaise,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { ownerOp } from "@/app/owner/actions";
import { btn, input } from "@/components/owner/ui";
import { DateField } from "@/components/DateField";

type Bed = BedMap["rooms"][number]["beds"][number];
const STATUS_KEY: Record<Bed["status"], MessageKey> = {
  available: "bed.available",
  held: "bed.held",
  occupied: "bed.occupied",
  on_notice: "bed.onNotice",
  repair: "bed.repair",
};
const STYLE: Record<Bed["status"], string> = {
  available: "bg-available-bg border-available text-available",
  held: "bg-warn-bg border-dashed border-warn text-warn-text",
  occupied: "bg-surface border-ink-muted text-ink",
  on_notice: "bg-warn-bg border-warn text-warn-text",
  repair: "bg-surface-subtle border-line-input text-ink-muted",
};

/** Bed map (docs/design/screens/owner/BedMap.dc.html): floors, rooms, beds, selected-bed panel. */
export function BedMapView({
  map,
  locale,
  canManage,
}: {
  map: BedMap;
  locale: Locale;
  canManage: boolean;
}) {
  const router = useRouter();
  const floors = useMemo(
    () => [...new Set(map.rooms.map((r) => r.floor))].sort((a, b) => a - b),
    [map],
  );
  const [floor, setFloor] = useState(floors[0] ?? 0);
  const [selected, setSelected] = useState<{ bed: Bed; room: BedMap["rooms"][number] } | null>(
    null,
  );
  const [noticeDate, setNoticeDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const floorName = (f: number) => (f === 0 ? tr("oc.floor.ground") : tr("oc.floor.n", { n: f }));

  const run = (op: Parameters<typeof ownerOp>[0]) =>
    start(async () => {
      setError(null);
      const r = await ownerOp(op);
      if (r.ok) {
        setSelected(null);
        router.refresh();
      } else setError(errorMessage(locale, r.code));
    });

  const bed = selected?.bed;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {floors.length > 1 && (
          <div
            role="tablist"
            aria-label={tr("oc.floors")}
            className="flex flex-wrap gap-1 rounded-control bg-surface p-1"
          >
            {floors.map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={floor === f}
                onClick={() => setFloor(f)}
                className={`h-11 rounded-chip px-4 md:h-9 ${floor === f ? "bg-ink font-semibold text-surface" : ""} hover:bg-ink-hover`}
              >
                {floorName(f)}
              </button>
            ))}
          </div>
        )}
        <ul aria-label={tr("oc.legend")} className="flex flex-wrap gap-3 text-small">
          {(Object.keys(STATUS_KEY) as Bed["status"][]).map((s) => (
            <li key={s} className="flex items-center gap-1.5">
              <span aria-hidden className={`size-3.5 rounded border-[1.5px] ${STYLE[s]}`} />
              {tr(STATUS_KEY[s])} ({map.counts[s] ?? 0})
            </li>
          ))}
          {canManage && (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-full bg-danger" />
              {tr("oc.rentDue")}
            </li>
          )}
        </ul>
      </div>
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
        <section
          aria-label={floorName(floor)}
          className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3"
        >
          {map.rooms
            .filter((r) => r.floor === floor)
            .map((room) => (
              <div
                key={room.room_id}
                className="flex flex-col gap-2 rounded-card border border-line bg-surface p-3"
              >
                <div className="flex justify-between gap-2">
                  <b>{tr("oc.room", { label: room.label })}</b>
                  <span className="text-small text-ink-muted">
                    {room.sharing === 1
                      ? tr("sharing.single")
                      : tr("sharing.n", { n: room.sharing })}
                    {room.ac ? ` · ${tr("room.ac")}` : ""} · {formatPaise(room.monthly_rent_paise)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {room.beds.map((b) => {
                    const text =
                      b.resident_first_name ??
                      (b.status === "occupied" ? "" : tr(STATUS_KEY[b.status]));
                    return (
                      <button
                        key={b.bed_id}
                        type="button"
                        aria-label={tr("oc.bed.aria", {
                          bed: `${room.label}${b.label}`,
                          status: `${tr(STATUS_KEY[b.status])}${b.resident_first_name ? ` · ${b.resident_first_name}` : ""}`,
                        })}
                        aria-pressed={bed?.bed_id === b.bed_id}
                        onClick={() => {
                          setSelected({ bed: b, room });
                          setError(null);
                        }}
                        className={`relative flex min-h-14 min-w-[4rem] flex-col items-center justify-center rounded-card border-[1.5px] px-2 py-1 ${STYLE[b.status]} ${
                          bed?.bed_id === b.bed_id ? "ring-[3px] ring-ink" : ""
                        }`}
                      >
                        <b>{b.label}</b>
                        {/* Wraps rather than cuts ("Held for booking" on two lines at 390). */}
                        <span className="max-w-[6.5rem] break-words text-center text-small leading-tight">
                          {text}
                        </span>
                        {(b.pending_rent_paise ?? 0) > 0 && (
                          <span
                            aria-hidden
                            className="absolute right-1 top-1 size-2.5 rounded-full bg-danger"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
        </section>
        <aside
          aria-label={tr("oc.selectBed")}
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 xl:sticky xl:top-4 xl:w-[21.25rem]"
        >
          {!selected || !bed ? (
            <p className="text-ink-muted">{tr("oc.selectBed")}</p>
          ) : (
            <>
              <div>
                <b className="text-body">
                  {tr("oc.room", { label: selected.room.label })} · {tr("oc.mi.bed")} {bed.label}
                </b>
                <div className="text-small text-ink-muted">
                  {tr(STATUS_KEY[bed.status])}
                  {bed.available_from && bed.status !== "available"
                    ? ` · ${tr("oc.bed.availableFrom", { date: formatDayMonth(bed.available_from) })}`
                    : ""}
                </div>
              </div>
              {bed.resident_first_name && <b>{bed.resident_first_name}</b>}
              {canManage && bed.pending_rent_paise != null && bed.pending_rent_paise > 0 && (
                <p className="text-danger">
                  {tr("pendingRent")}: {formatPaise(bed.pending_rent_paise)}
                </p>
              )}
              {canManage && (
                <div className="flex flex-col gap-2">
                  {bed.status === "available" && (
                    <Link href={`/owner/move-in?bed=${bed.bed_id}`} className={btn.primary}>
                      {tr("oc.action.moveIn")}
                    </Link>
                  )}
                  {bed.stay_id && (
                    <>
                      <Link href={`/owner/residents?stay=${bed.stay_id}`} className={btn.secondary}>
                        {tr("oc.action.viewResident")}
                      </Link>
                      {bed.status === "occupied" && (
                        <form
                          className="flex flex-wrap items-end gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (noticeDate)
                              run({ op: "notice", stayId: bed.stay_id!, date: noticeDate });
                          }}
                        >
                          <label className="flex flex-1 flex-col gap-1 text-small">
                            {tr("oc.notice.date")}
                            <DateField
                              locale={locale}
                              required
                              value={noticeDate}
                              onChange={(v) => setNoticeDate(v)}
                              className={input}
                            />
                          </label>
                          <button type="submit" disabled={pending} className={btn.secondary}>
                            {tr("oc.notice.save")}
                          </button>
                        </form>
                      )}
                      <Link href={`/owner/move-out/${bed.stay_id}`} className={btn.secondary}>
                        {tr("oc.action.moveOut")}
                      </Link>
                    </>
                  )}
                  {bed.status === "available" && (
                    <button
                      type="button"
                      disabled={pending}
                      className={btn.secondary}
                      onClick={() => run({ op: "bed_active", bedId: bed.bed_id, active: false })}
                    >
                      {tr("oc.action.repair")}
                    </button>
                  )}
                  {bed.status === "repair" && (
                    <button
                      type="button"
                      disabled={pending}
                      className={btn.secondary}
                      onClick={() => run({ op: "bed_active", bedId: bed.bed_id, active: true })}
                    >
                      {tr("oc.action.repaired")}
                    </button>
                  )}
                </div>
              )}
              {error && (
                <p role="alert" className="text-danger">
                  {error}
                </p>
              )}
              <p className="text-small text-ink-muted">{tr("oc.staffNote")}</p>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

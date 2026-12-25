"use client";

import type { MapRoom } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { ownerOp, type OwnerOp } from "@/app/owner/actions";
import { PlanLimitRefusal, planLimitKey } from "@/components/owner/PlanLimit";
import { Select } from "@/components/ui/Select";
import { Alert, Card, btn, input } from "@/components/owner/ui";

const BED_STATUS: Record<MapRoom["beds"][number]["status"], MessageKey> = {
  available: "bed.available",
  held: "bed.held",
  occupied: "bed.occupied",
  on_notice: "bed.onNotice",
  repair: "bed.repair",
};
const rupees = (v: string) => v.replace(/\D/g, "");
const nextBedLabel = (labels: string[]) => {
  for (let c = 65; c < 91; c++)
    if (!labels.includes(String.fromCharCode(c))) return String.fromCharCode(c);
  return String(labels.length + 1);
};

/**
 * Rooms and beds (docs/design/screens/owner/RoomsBuilder.dc.html). An addition beyond the plan's bed limit is
 * refused next to the button that asked for it, with "See plans" (owner) or "Ask the owner" (warden).
 */
export function RoomsBuilder({
  locale,
  propertyId,
  rooms,
  isOwner,
}: {
  locale: Locale;
  propertyId: string;
  rooms: MapRoom[];
  isOwner: boolean;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [refused, setRefused] = useState<{
    at: string;
    code: string;
    counts?: Record<string, number>;
  } | null>(null);
  const [pending, start] = useTransition();
  const run = (op: OwnerOp, done?: string) =>
    start(async () => {
      setMsg(null);
      setRefused(null);
      const r = await ownerOp(op);
      const at = op.op === "add_room" ? "add_room" : op.op === "add_bed" ? op.roomId : null;
      if (!r.ok && at && planLimitKey(r.code)) {
        setRefused({ at, code: r.code, counts: r.counts });
        return;
      }
      setMsg(
        r.ok
          ? done
            ? { ok: true, text: done }
            : null
          : { ok: false, text: errorMessage(locale, r.code) },
      );
      if (r.ok) router.refresh();
    });
  const refusalAt = (at: string): ReactNode =>
    refused?.at === at ? (
      <PlanLimitRefusal
        locale={locale}
        code={refused.code}
        counts={refused.counts}
        isOwner={isOwner}
      />
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-small text-ink-muted">{tr("oc.rooms.rentNote")}</p>
      {msg && <Alert tone={msg.ok ? "ok" : "error"}>{msg.text}</Alert>}
      {rooms.length === 0 && <Alert>{tr("oc.rooms.empty")}</Alert>}
      {rooms.map((room) => (
        <RoomCard
          key={room.room_id}
          locale={locale}
          room={room}
          pending={pending}
          run={run}
          refusal={refusalAt(room.room_id)}
        />
      ))}
      <AddRoom
        locale={locale}
        propertyId={propertyId}
        pending={pending}
        run={run}
        refusal={refusalAt("add_room")}
      />
    </div>
  );
}

function RoomCard({
  locale,
  room,
  pending,
  run,
  refusal,
}: {
  locale: Locale;
  room: MapRoom;
  pending: boolean;
  run: (op: OwnerOp, done?: string) => void;
  refusal: ReactNode;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const [f, setF] = useState({
    label: room.label,
    floor: String(room.floor),
    ac: room.ac,
    attached_bath: room.attached_bath,
    rent: String(room.monthly_rent_paise / 100),
    deposit: "",
  });
  const dirty =
    f.label !== room.label ||
    f.floor !== String(room.floor) ||
    f.ac !== room.ac ||
    f.attached_bath !== room.attached_bath ||
    f.rent !== String(room.monthly_rent_paise / 100) ||
    f.deposit !== "";
  const lbl = "flex flex-col gap-1";

  return (
    <Card title={tr("oc.room", { label: room.label })} id={`room-${room.room_id}`}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            {
              op: "edit_room",
              roomId: room.room_id,
              body: {
                label: f.label.trim(),
                floor: Number(f.floor || 0),
                ac: f.ac,
                attached_bath: f.attached_bath,
                monthly_rent_paise: Math.round(Number(f.rent) * 100),
                ...(f.deposit ? { deposit_paise: Math.round(Number(f.deposit) * 100) } : {}),
              },
            },
            tr("oc.le.saved"),
          );
        }}
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className={lbl}>
            <span className="font-medium">{tr("oc.rooms.label")}</span>
            <input
              value={f.label}
              required
              maxLength={20}
              onChange={(e) => setF({ ...f, label: e.target.value })}
              className={input}
            />
          </label>
          <label className={lbl}>
            <span className="font-medium">{tr("oc.rooms.floor")}</span>
            <input
              inputMode="numeric"
              value={f.floor}
              onChange={(e) => setF({ ...f, floor: e.target.value.replace(/[^\d-]/g, "") })}
              className={input}
            />
          </label>
          <label className={lbl}>
            <span className="font-medium">{tr("oc.rooms.rent")}</span>
            <input
              inputMode="numeric"
              required
              value={f.rent}
              onChange={(e) => setF({ ...f, rent: rupees(e.target.value) })}
              className={input}
            />
          </label>
          <label className={lbl}>
            <span className="font-medium">{tr("oc.rooms.newDeposit")}</span>
            <input
              inputMode="numeric"
              value={f.deposit}
              onChange={(e) => setF({ ...f, deposit: rupees(e.target.value) })}
              className={input}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-x-4">
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5 accent-ink"
              checked={f.ac}
              onChange={(e) => setF({ ...f, ac: e.target.checked })}
            />
            {tr("room.ac")}
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5 accent-ink"
              checked={f.attached_bath}
              onChange={(e) => setF({ ...f, attached_bath: e.target.checked })}
            />
            {tr("room.attachedBath")}
          </label>
        </div>
        {dirty && (
          <button
            type="submit"
            disabled={pending || !f.rent}
            className={`${btn.primary} self-start`}
          >
            {tr("oc.rooms.save")}
          </button>
        )}
      </form>
      <h3 className="font-semibold">{tr("oc.rooms.beds", { count: room.beds.length })}</h3>
      <ul className="flex flex-col divide-y divide-line">
        {room.beds.map((b) => (
          <li key={b.bed_id} className="flex flex-wrap items-center justify-between gap-2 py-1">
            <span>
              {tr("oc.bed.aria", { bed: b.label, status: tr(BED_STATUS[b.status]) })}
              {b.resident_first_name ? ` · ${b.resident_first_name}` : ""}
            </span>
            {b.status === "available" && (
              <button
                type="button"
                disabled={pending}
                onClick={() => run({ op: "bed_active", bedId: b.bed_id, active: false })}
                className={btn.secondary}
              >
                {tr("oc.action.repair")}
              </button>
            )}
            {b.status === "repair" && (
              <button
                type="button"
                disabled={pending}
                onClick={() => run({ op: "bed_active", bedId: b.bed_id, active: true })}
                className={btn.secondary}
              >
                {tr("oc.action.repaired")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          run({
            op: "add_bed",
            roomId: room.room_id,
            label: nextBedLabel(room.beds.map((b) => b.label)),
          })
        }
        className={`${btn.secondary} self-start`}
      >
        {tr("oc.rooms.addBed")}
      </button>
      {refusal}
      <p className="text-small text-ink-muted">
        {tr("oc.rooms.summary", {
          rent: formatPaise(room.monthly_rent_paise),
          sharing: room.sharing,
        })}
      </p>
    </Card>
  );
}

function AddRoom({
  locale,
  propertyId,
  pending,
  run,
  refusal,
}: {
  locale: Locale;
  propertyId: string;
  pending: boolean;
  run: (op: OwnerOp, done?: string) => void;
  refusal: ReactNode;
}) {
  const tr = (k: MessageKey) => t(locale, k);
  const empty = {
    label: "",
    floor: "0",
    sharing: "2",
    ac: false,
    attached_bath: true,
    rent: "",
    deposit: "",
  };
  const [f, setF] = useState(empty);
  const lbl = "flex flex-col gap-1";
  return (
    <Card title={tr("oc.rooms.add")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run({
            op: "add_room",
            propertyId,
            body: {
              label: f.label.trim(),
              floor: Number(f.floor || 0),
              sharing: Number(f.sharing),
              ac: f.ac,
              attached_bath: f.attached_bath,
              monthly_rent_paise: Math.round(Number(f.rent) * 100),
            },
            depositPaise: f.deposit ? Math.round(Number(f.deposit) * 100) : null,
          });
          setF(empty);
        }}
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <label className={lbl}>
            <span className="font-medium">{tr("oc.rooms.label")}</span>
            <input
              value={f.label}
              required
              maxLength={20}
              onChange={(e) => setF({ ...f, label: e.target.value })}
              className={input}
            />
          </label>
          <label className={lbl}>
            <span className="font-medium">{tr("oc.rooms.floor")}</span>
            <input
              inputMode="numeric"
              value={f.floor}
              onChange={(e) => setF({ ...f, floor: e.target.value.replace(/[^\d-]/g, "") })}
              className={input}
            />
          </label>
          <label className={lbl}>
            <span className="font-medium">{tr("oc.rooms.sharing")}</span>
            <Select
              value={String(f.sharing)}
              onChange={(v) => setF({ ...f, sharing: v })}
              className={input}
              locale={locale}
              label={tr("oc.rooms.sharing")}
              options={[1, 2, 3, 4, 5, 6, 8, 10].map((n) => ({
                value: String(n),
                label: String(n),
              }))}
            />
          </label>
          <label className={lbl}>
            <span className="font-medium">{tr("oc.rooms.rent")}</span>
            <input
              inputMode="numeric"
              required
              value={f.rent}
              onChange={(e) => setF({ ...f, rent: rupees(e.target.value) })}
              className={input}
            />
          </label>
          <label className={`${lbl} col-span-2 md:col-span-1`}>
            <span className="font-medium">{tr("oc.rooms.deposit")}</span>
            <input
              inputMode="numeric"
              value={f.deposit}
              onChange={(e) => setF({ ...f, deposit: rupees(e.target.value) })}
              className={input}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-x-4">
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5 accent-ink"
              checked={f.ac}
              onChange={(e) => setF({ ...f, ac: e.target.checked })}
            />
            {tr("room.ac")}
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5 accent-ink"
              checked={f.attached_bath}
              onChange={(e) => setF({ ...f, attached_bath: e.target.checked })}
            />
            {tr("room.attachedBath")}
          </label>
        </div>
        <button
          type="submit"
          disabled={pending || !f.label || !f.rent}
          className={`${btn.primary} self-start`}
        >
          {tr("oc.rooms.add")}
        </button>
        {refusal}
      </form>
    </Card>
  );
}

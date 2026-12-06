"use client";

import type { CandidateBed, OwnerRequest } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  formatDayMonth,
  formatPaise,
  formatPhone,
  formatTime,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
import { loadBeds, loadSlots, ownerAction } from "@/app/owner/requests/actions";
import { Countdown } from "@/components/RequestActions";
import { roomTypeText } from "@/components/room-text";

const when = (iso: string) => `${formatDate(new Date(iso))}, ${formatTime(new Date(iso))}`;
const DECLINE = ["decline.bed_taken", "decline.dates", "decline.visit_first"] as const;

/** One request in the owner's inbox (docs/design/screens/ownerapp/Requests.dc.html). */
export function OwnerRequestCard({
  item,
  locale,
  canMarkPaid,
  holdHours,
}: {
  item: OwnerRequest;
  locale: Locale;
  canMarkPaid: boolean;
  holdHours: number;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [beds, setBeds] = useState<CandidateBed[] | null>(null);
  const [bed, setBed] = useState<string | undefined>();
  const [reason, setReason] = useState<string>("");
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slot, setSlot] = useState("");
  const [reference, setReference] = useState("");
  const isBooking = item.kind === "booking";
  const waiting = item.status === "requested" || item.status === "new_time_proposed";

  useEffect(() => {
    if (isBooking && item.status === "requested") {
      loadBeds(item.id).then((b) => {
        setBeds(b);
        setBed(b[0]?.bed_id);
      });
    }
  }, [isBooking, item.id, item.status]);

  const run = (a: Parameters<typeof ownerAction>[0]) =>
    start(async () => {
      setError(null);
      const r = await ownerAction(a);
      if (r.ok) router.refresh();
      else setError(errorMessage(locale, r.code));
    });

  const chosenBed = beds?.find((b) => b.bed_id === bed);
  const status = isBooking
    ? tr(
        (
          {
            requested: "booking.requested",
            accepted: "booking.accepted",
            confirmed: "booking.confirmed",
            moved_in: "booking.movedIn",
            moved_out: "booking.movedOut",
            declined: "booking.declined",
            expired: "booking.expired",
            cancelled: "status.cancelled",
          } as Record<string, MessageKey>
        )[item.status] ?? "booking.requested",
      )
    : tr(
        (
          {
            requested: "visit.requested",
            confirmed: "visit.confirmed",
            new_time_proposed: "visit.newTimeProposed",
            completed: "visit.completed",
            declined: "visit.declined",
            expired: "visit.expired",
            cancelled: "status.cancelled",
          } as Record<string, MessageKey>
        )[item.status] ?? "visit.requested",
      );

  const btn = "h-11 rounded-control px-4 font-semibold disabled:opacity-60";
  return (
    <article
      aria-labelledby={`${id}-h`}
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-10 items-center justify-center rounded-full bg-surface-subtle font-semibold text-ink-hover"
          >
            {item.tenant_first_name.charAt(0)}
          </span>
          <div>
            <b id={`${id}-h`}>
              {item.tenant_first_name} · {tr(`request.kind.${item.kind}` as MessageKey)}
            </b>
            <div className="text-small text-ink-muted">
              {[item.occupation, item.employer_or_institute].filter(Boolean).join(" · ") ||
                item.property_name}
            </div>
            <div className="text-small text-ink-muted tabular-nums">
              {tr("ref.label", { ref: item.ref })}
            </div>
          </div>
        </div>
        <span className="rounded-chip bg-surface-subtle px-2 py-0.5 text-small font-semibold">
          {status}
        </span>
      </header>

      {waiting && (
        <p className="text-small text-warn-text">
          <Countdown until={item.respond_by} locale={locale} labelKey="owner.replyWithin" />
        </p>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-body">
        <dt className="text-ink-muted">{tr("tab.overview")}</dt>
        <dd>{item.property_name}</dd>
        {isBooking ? (
          <>
            <dt className="text-ink-muted">{tr("owner.wants")}</dt>
            <dd>
              {roomTypeText(locale, {
                sharing: item.sharing ?? 1,
                ac: !!item.ac,
                attached_bath: !!item.attached_bath,
              })}{" "}
              · {formatPaise(item.rent_paise ?? 0)}
            </dd>
            <dt className="text-ink-muted">{tr("moveIn")}</dt>
            <dd>{item.move_in_date ? formatDayMonth(item.move_in_date) : ""}</dd>
            <dt className="text-ink-muted">{tr("owner.stay")}</dt>
            <dd>{item.stay_months ? tr(`stay.${item.stay_months}` as MessageKey) : ""}</dd>
          </>
        ) : (
          <>
            <dt className="text-ink-muted">{tr("owner.visitTime")}</dt>
            <dd>
              {item.slot_at && when(item.slot_at)} ·{" "}
              {tr(item.mode === "video" ? "visit.video" : "visit.inPerson")}
              {item.proposed_slot_at && ` → ${when(item.proposed_slot_at)}`}
            </dd>
          </>
        )}
        {item.note && (
          <>
            <dt className="text-ink-muted">{tr("owner.note")}</dt>
            <dd>“{item.note}”</dd>
          </>
        )}
        {item.bed && (
          <>
            <dt className="text-ink-muted">{tr("bed.held")}</dt>
            <dd>{tr("owner.bedOption", { room: item.bed.room_label, bed: item.bed.bed_label })}</dd>
          </>
        )}
      </dl>
      <p className="text-small text-ink-muted">
        {item.tenant_phone ? (
          <TenantPhone locale={locale} phone={item.tenant_phone} />
        ) : (
          tr("owner.phoneAfter")
        )}
      </p>
      {(item.decline_reason || item.cancel_reason) && (
        <p className="text-small text-ink-muted">{item.decline_reason ?? item.cancel_reason}</p>
      )}

      {isBooking && item.status === "requested" && (
        <>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">{tr("owner.holdWhich")}</legend>
            {beds === null ? (
              <span className="text-ink-muted">{tr("loading")}</span>
            ) : beds.length === 0 ? (
              <span className="text-ink-muted">{tr("owner.noBeds")}</span>
            ) : (
              beds.map((b) => (
                <label key={b.bed_id} className="flex min-h-11 items-center gap-2">
                  <input
                    type="radio"
                    name={`${id}-bed`}
                    className="size-5 accent-ink"
                    checked={bed === b.bed_id}
                    onChange={() => setBed(b.bed_id)}
                  />
                  {tr("owner.bedOption", { room: b.room_label, bed: b.bed_label })}
                </label>
              ))
            )}
          </fieldset>
          <p className="rounded-card bg-surface-subtle p-3 text-small">
            {tr("owner.holdInfo", {
              hours: holdHours,
              name: item.tenant_first_name,
              amount: formatPaise(item.booking_amount_paise ?? 0),
            })}
          </p>
        </>
      )}

      {waiting && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-semibold">{tr("owner.declineWhy")}</legend>
          <div className="flex flex-wrap gap-2">
            {DECLINE.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={reason === tr(k)}
                onClick={() => setReason(tr(k))}
                className={`min-h-11 rounded-chip border px-3 ${reason === tr(k) ? "border-ink bg-surface-subtle" : "border-line-input"}`}
              >
                {tr(k)}
              </button>
            ))}
          </div>
          <input
            aria-label={tr("decline.reasonLabel")}
            placeholder={tr("decline.reasonLabel")}
            value={reason}
            maxLength={200}
            onChange={(e) => setReason(e.target.value)}
            className="h-11 rounded-control border border-line-input px-3"
          />
        </fieldset>
      )}

      {!isBooking && (item.status === "requested" || item.status === "confirmed") && (
        <div className="flex flex-wrap items-center gap-2">
          {slots === null ? (
            <button
              type="button"
              className={`${btn} border border-line-input`}
              onClick={() => loadSlots(item.property_slug).then(setSlots)}
            >
              {tr("owner.suggestTime")}
            </button>
          ) : (
            <>
              <select
                aria-label={tr("owner.suggestTime")}
                value={slot}
                onChange={(e) => setSlot(e.target.value)}
                className="h-11 rounded-control border border-line-input px-2"
              >
                <option value="">{tr("visit.pickTime")}</option>
                {slots.map((s) => (
                  <option key={s} value={s}>
                    {when(s)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!slot || pending}
                className={`${btn} border border-ink text-ink`}
                onClick={() => run({ do: "propose_visit", id: item.id, slotAt: slot })}
              >
                {tr("owner.sendTime")}
              </button>
            </>
          )}
        </div>
      )}

      {item.status === "accepted" && item.hold_expires_at && (
        <p className="text-small text-warn-text">
          <Countdown
            until={item.hold_expires_at}
            locale={locale}
            labelKey="owner.awaitingPayment"
          />
        </p>
      )}
      {item.status === "accepted" && canMarkPaid && (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label={tr("owner.paidRef")}
            placeholder={tr("owner.paidRef")}
            value={reference}
            maxLength={80}
            onChange={(e) => setReference(e.target.value)}
            className="h-11 flex-1 rounded-control border border-line-input px-3"
          />
          <button
            type="button"
            disabled={reference.trim().length < 3 || pending}
            className={`${btn} bg-ink text-surface`}
            onClick={() => run({ do: "mark_paid", id: item.id, reference })}
          >
            {tr("owner.markPaid")}
          </button>
        </div>
      )}

      {isBooking && (item.status === "accepted" || item.status === "confirmed") && (
        <input
          aria-label={tr("decline.reasonLabel")}
          placeholder={tr("decline.reasonLabel")}
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          className="h-11 rounded-control border border-line-input px-3"
        />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {waiting && (
          <button
            type="button"
            disabled={reason.trim().length < 3 || pending}
            className={`${btn} border border-line-input`}
            onClick={() =>
              run(
                isBooking
                  ? { do: "decline_booking", id: item.id, reason }
                  : { do: "decline_visit", id: item.id, reason },
              )
            }
          >
            {tr("owner.decline")}
          </button>
        )}
        {isBooking && item.status === "requested" && (
          <button
            type="button"
            disabled={!bed || pending}
            className={`${btn} bg-ink text-surface`}
            onClick={() => run({ do: "accept_booking", id: item.id, bedId: bed })}
          >
            {tr("owner.acceptHold", {
              bed: chosenBed ? `${chosenBed.room_label} ${chosenBed.bed_label}` : "",
            })}
          </button>
        )}
        {!isBooking && item.status === "requested" && (
          <button
            type="button"
            disabled={pending}
            className={`${btn} bg-ink text-surface`}
            onClick={() => run({ do: "confirm_visit", id: item.id })}
          >
            {tr("owner.confirmVisit")}
          </button>
        )}
        {!isBooking && item.status === "confirmed" && (
          <button
            type="button"
            disabled={pending}
            className={`${btn} border border-line-input`}
            onClick={() => run({ do: "complete_visit", id: item.id })}
          >
            {tr("owner.completeVisit")}
          </button>
        )}
        {isBooking && (item.status === "accepted" || item.status === "confirmed") && (
          <button
            type="button"
            disabled={reason.trim().length < 3 || pending}
            title={tr("decline.reasonLabel")}
            className={`${btn} border border-line-input`}
            onClick={() => run({ do: "cancel_booking", id: item.id, reason })}
          >
            {tr("owner.cancelBooking")}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </article>
  );
}

/** "Phone: +91 90008 29660" with the number as a tel: link. */
function TenantPhone({ locale, phone }: { locale: Locale; phone: string }) {
  const [before = "", after = ""] = t(locale, "owner.tenantPhone", { phone: "{phone}" }).split(
    "{phone}",
  );
  return (
    <>
      {before}
      <a
        href={`tel:${phone.replace(/[^\d+]/g, "")}`}
        className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-2 tabular-nums"
      >
        {formatPhone(phone)}
      </a>
      {after}
    </>
  );
}

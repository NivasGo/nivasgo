"use client";

import type { OwnerRequest } from "@nivasgo/api-client";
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
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { loadSlots, ownerAction } from "@/app/owner/requests/actions";
import { Countdown } from "@/components/RequestActions";
import { AcceptButton, bedName } from "@/components/owner/AcceptSheet";
import { roomTypeText } from "@/components/room-text";
import { cancelReasonText } from "@/lib/cancel";

const when = (locale: Locale, iso: string) =>
  `${formatDate(locale, new Date(iso))}, ${formatTime(new Date(iso))}`;
const DECLINE = ["decline.bed_taken", "decline.dates", "decline.visit_first"] as const;

/** One request in the owner's inbox (docs/design/screens/ownerapp/Requests.dc.html). */
export function OwnerRequestCard({
  item,
  locale,
  canMarkPaid,
  holdHours,
  reply,
}: {
  item: OwnerRequest;
  locale: Locale;
  canMarkPaid: boolean;
  holdHours: number;
  /** Opened from Accept or Decline in the owner's message: open the Accept sheet or go to the decline reasons. */
  reply?: "accept" | "decline";
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [reason, setReason] = useState<string>("");
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slot, setSlot] = useState("");
  const [reference, setReference] = useState("");
  const isBooking = item.kind === "booking";
  const waiting = item.status === "requested" || item.status === "new_time_proposed";
  const card = useRef<HTMLElement>(null);
  const firstReason = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!reply) return;
    card.current?.scrollIntoView({ block: "start" });
    if (reply === "decline") firstReason.current?.focus();
    // Once only: a later refresh (after Undo, say) must not open it again.
    const url = new URL(window.location.href);
    url.searchParams.delete("reply");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }, [reply]);

  const run = (a: Parameters<typeof ownerAction>[0]) =>
    start(async () => {
      setError(null);
      const r = await ownerAction(a);
      if (r.ok) router.refresh();
      else setError(errorMessage(locale, r.code));
    });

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
      ref={card}
      aria-labelledby={`${id}-h`}
      data-testid={reply ? "request-focus" : undefined}
      className={`flex flex-col gap-4 rounded-panel bg-surface-subtle p-4 sm:p-6 ${reply ? "ring-2 ring-ink" : ""}`}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-10 items-center justify-center rounded-full bg-accent-tint font-semibold text-accent-text"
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
        <span className="rounded-chip bg-surface px-2 py-0.5 text-small font-semibold">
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
            <dd>{item.move_in_date ? formatDayMonth(locale, item.move_in_date) : ""}</dd>
            <dt className="text-ink-muted">{tr("owner.stay")}</dt>
            <dd>{item.stay_months ? tr(`stay.${item.stay_months}` as MessageKey) : ""}</dd>
          </>
        ) : (
          <>
            <dt className="text-ink-muted">{tr("owner.visitTime")}</dt>
            <dd>
              {item.slot_at && when(locale, item.slot_at)} ·{" "}
              {tr(item.mode === "video" ? "visit.video" : "visit.inPerson")}
              {item.proposed_slot_at && ` → ${when(locale, item.proposed_slot_at)}`}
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
            <dd className="font-semibold tabular-nums">{bedName(item.bed)}</dd>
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
      {(item.decline_reason || item.cancel_reason || item.cancel_reason_code) && (
        <p className="text-small text-ink-muted">
          {item.decline_reason ?? cancelReasonText(locale, item)}
        </p>
      )}

      {waiting && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-semibold">{tr("owner.declineWhy")}</legend>
          <div className="flex flex-wrap gap-2">
            {DECLINE.map((k, i) => (
              <button
                key={k}
                ref={i === 0 ? firstReason : undefined}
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
                    {when(locale, s)}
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
          <AcceptButton
            locale={locale}
            holdHours={holdHours}
            openOnMount={reply === "accept"}
            request={{
              id: item.id,
              firstName: item.tenant_first_name,
              occupation: item.occupation,
              sharing: item.sharing,
              ac: item.ac,
              attachedBath: item.attached_bath,
              rentPaise: item.rent_paise,
              moveInDate: item.move_in_date,
              bookingAmountPaise: item.booking_amount_paise,
            }}
          />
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

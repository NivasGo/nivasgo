"use client";

import type { CandidateBed } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  formatPaise,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { loadBeds, ownerAction } from "@/app/owner/requests/actions";
import { roomTypeText } from "@/components/room-text";
import { UNDO_MS, showToast } from "@/components/owner/Toast";
import { btn } from "@/components/owner/ui";

/** What the sheet shows about a request to book (from Today's item or the Requests card). */
export type AcceptRequest = {
  id: string;
  firstName: string;
  occupation?: string | null;
  sharing?: number | null;
  ac?: boolean | null;
  attachedBath?: boolean | null;
  rentPaise?: number | null;
  moveInDate?: string | null;
  bookingAmountPaise?: number | null;
};

/** "102 C": a bed as owners see it elsewhere (room label, then bed label). */
export const bedName = (b: { room_label: string; bed_label: string }) =>
  `${b.room_label} ${b.bed_label}`;

/**
 * Accept a request to book (Srini, owner walk fixes 2026-12-07, item 1), on Today and Requests: Accept opens a small
 * sheet with who (first name, occupation), the room type and rent, the move-in date and a bed picker with the
 * suggested bed chosen, and "Accept & hold 102 C". After accepting, a toast says which bed is held for whom and
 * what they were asked to pay, with Undo for 10 seconds (the server allows 60; the tenant's message waits).
 */
export function AcceptButton({
  request,
  locale,
  holdHours,
  className = btn.primary,
  openOnMount = false,
}: {
  request: AcceptRequest;
  locale: Locale;
  holdHours: number;
  className?: string;
  /** Opened from Accept in the owner's WhatsApp/email: show the sheet at once (it still needs Accept & hold). */
  openOnMount?: boolean;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [beds, setBeds] = useState<CandidateBed[] | null>(null);
  const [bed, setBed] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const chosen = beds?.find((b) => b.bed_id === bed);
  const amount =
    request.bookingAmountPaise != null ? formatPaise(request.bookingAmountPaise) : null;

  const open = () => {
    setError(null);
    setBeds(null);
    dialog.current?.showModal();
    loadBeds(request.id).then((b) => {
      setBeds(b);
      setBed((b.find((x) => x.suggested) ?? b[0])?.bed_id);
    });
  };

  const opened = useRef(false);
  useEffect(() => {
    if (!openOnMount || opened.current || dialog.current?.open) return;
    opened.current = true;
    open();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival from the message
  }, [openOnMount]);

  const undo = async () => {
    const r = await ownerAction({ do: "undo_accept", id: request.id });
    showToast({
      text: r.ok ? tr("accept.undone", { name: request.firstName }) : errorMessage(locale, r.code),
    });
    router.refresh();
  };

  const accept = () =>
    start(async () => {
      if (!chosen) return;
      setError(null);
      const r = await ownerAction({ do: "accept_booking", id: request.id, bedId: chosen.bed_id });
      if (!r.ok) {
        setError(errorMessage(locale, r.code));
        if (r.code === "bed_not_available") loadBeds(request.id).then(setBeds);
        return;
      }
      dialog.current?.close();
      showToast({
        text: tr("accept.done", {
          bed: bedName(chosen),
          name: request.firstName,
          hours: holdHours,
          amount: amount ?? "",
        }),
        action: { label: tr("accept.undo"), run: undo },
        ms: UNDO_MS,
      });
      router.refresh();
    });

  const room =
    request.sharing != null
      ? [
          roomTypeText(locale, {
            sharing: request.sharing,
            ac: !!request.ac,
            attached_bath: !!request.attachedBath,
          }),
          request.rentPaise != null
            ? tr("accept.rent", { rent: formatPaise(request.rentPaise) })
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  const who = [request.firstName, request.occupation].filter(Boolean).join(" · ");

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={open}
        data-testid="accept-open"
        aria-haspopup="dialog"
      >
        {tr("nyn.accept")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        className="m-auto w-[min(30rem,100vw-2rem)] rounded-panel bg-surface p-5 backdrop:bg-ink/40 max-md:mb-0 max-md:w-full max-md:max-w-full max-md:rounded-b-none"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            accept();
          }}
        >
          <h2 id={`${uid}-h`} className="type-h3">
            {tr("accept.title")}
          </h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-ink-muted">{tr("accept.who")}</dt>
            <dd className="font-semibold">{who}</dd>
            {room && (
              <>
                <dt className="text-ink-muted">{tr("accept.room")}</dt>
                <dd className="tabular-nums">{room}</dd>
              </>
            )}
            {request.moveInDate && (
              <>
                <dt className="text-ink-muted">{tr("moveIn")}</dt>
                <dd>{formatDate(locale, new Date(`${request.moveInDate}T12:00:00+05:30`))}</dd>
              </>
            )}
          </dl>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">{tr("owner.holdWhich")}</legend>
            {beds === null ? (
              <span className="text-ink-muted">{tr("loading")}</span>
            ) : beds.length === 0 ? (
              <span className="text-ink-muted">{tr("owner.noBeds")}</span>
            ) : (
              <div className="flex flex-wrap gap-2">
                {beds.map((b) => (
                  <label
                    key={b.bed_id}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-chip px-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${
                      bed === b.bed_id ? "bg-ink text-surface" : "bg-surface-subtle text-ink"
                    }`}
                  >
                    <input
                      type="radio"
                      name={`${uid}-bed`}
                      className="sr-only"
                      checked={bed === b.bed_id}
                      onChange={() => setBed(b.bed_id)}
                    />
                    <span className="font-semibold tabular-nums">{bedName(b)}</span>
                    {b.suggested && <span className="text-small">· {tr("accept.suggested")}</span>}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          {amount && (
            <p className="rounded-card bg-surface-subtle p-3 text-small">
              {tr("owner.holdInfo", { hours: holdHours, name: request.firstName, amount })}
            </p>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => dialog.current?.close()} className={btn.secondary}>
              {tr("action.cancel")}
            </button>
            <button
              type="submit"
              disabled={!chosen || pending}
              className={btn.primary}
              data-testid="accept-confirm"
            >
              {tr("owner.acceptHold", { bed: chosen ? bedName(chosen) : "" }).trim()}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

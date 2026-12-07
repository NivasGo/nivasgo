"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { ownerAction } from "@/app/owner/requests/actions";
import { AcceptButton, type AcceptRequest } from "@/components/owner/AcceptSheet";
import { btn } from "@/components/owner/ui";

const DECLINE = ["decline.bed_taken", "decline.dates", "decline.visit_first"] as const;

/**
 * Today's quick reply to a request (Needs you now): Accept a booking request (opens the Accept sheet: which bed to
 * hold, then a toast with Undo) or Confirm a visit, or Decline with a reason in a dialog.
 */
export function RequestReply({
  kind,
  id,
  locale,
  accept,
  holdHours,
}: {
  kind: "visit" | "booking";
  id: string;
  locale: Locale;
  /** Bookings: what the Accept sheet shows. */
  accept?: AcceptRequest;
  holdHours: number;
}) {
  const tr = (k: MessageKey) => t(locale, k);
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [reason, setReason] = useState<string>(tr(DECLINE[0]));
  const [error, setError] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const [pending, start] = useTransition();
  const run = (a: Parameters<typeof ownerAction>[0], close = false) =>
    start(async () => {
      setError(null);
      const r = await ownerAction(a);
      if (!r.ok) {
        setError(errorMessage(locale, r.code));
        return;
      }
      if (close) dialog.current?.close();
      setDeclining(false);
      router.refresh();
    });
  return (
    <>
      {kind === "booking" ? (
        <AcceptButton
          request={accept ?? { id, firstName: "" }}
          locale={locale}
          holdHours={holdHours}
        />
      ) : (
        <button
          type="button"
          disabled={pending}
          className={btn.primary}
          onClick={() => run({ do: "confirm_visit", id })}
        >
          {tr("nyn.confirm")}
        </button>
      )}
      <button
        type="button"
        disabled={pending}
        className={btn.secondary}
        onClick={() => {
          setError(null);
          setDeclining(true);
          dialog.current?.showModal();
        }}
      >
        {tr("owner.decline")}
      </button>
      {error && !declining && (
        <span role="alert" className="basis-full text-small text-danger">
          {error}
        </span>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        onClose={() => setDeclining(false)}
        className="m-auto w-[min(27.5rem,100vw-2rem)] rounded-card bg-surface p-5 backdrop:bg-ink/40"
      >
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              kind === "booking"
                ? { do: "decline_booking", id, reason }
                : { do: "decline_visit", id, reason },
              true,
            );
          }}
        >
          <h2 id={`${uid}-h`} className="type-h3">
            {tr("nyn.declineTitle")}
          </h2>
          <p className="text-ink-muted">{tr("owner.declineWhy")}</p>
          {DECLINE.map((k) => (
            <label key={k} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name={`${uid}-r`}
                className="size-5 accent-ink"
                checked={reason === tr(k)}
                onChange={() => setReason(tr(k))}
              />
              {tr(k)}
            </label>
          ))}
          <textarea
            aria-label={tr("decline.reasonLabel")}
            rows={2}
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="rounded-control border border-line-input p-3"
          />
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => dialog.current?.close()} className={btn.secondary}>
              {tr("request.keep")}
            </button>
            <button
              type="submit"
              disabled={pending || reason.trim().length < 3}
              className={btn.danger}
            >
              {tr("owner.decline")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { acceptTimeAction, cancelRequestAction } from "@/app/bookings/actions";

/** "Bed held for you · 18 h 20 m left" (updates every 30 s). */
export function Countdown({
  until,
  locale,
  labelKey,
}: {
  until: string;
  locale: Locale;
  labelKey: MessageKey;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const ms = Math.max(0, new Date(until).getTime() - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return <span>{t(locale, labelKey, { time: t(locale, "duration.hm", { h, m }) })}</span>;
}

const PRESETS = ["cancel.found_other", "cancel.plans_changed", "cancel.too_far"] as const;

/** Cancel with a reason (presets or own words), confirmed in a dialog. */
export function CancelRequestButton({
  kind,
  id,
  locale,
  labelKey = "request.cancel",
}: {
  kind: "visit" | "booking";
  id: string;
  locale: Locale;
  /** "Cancel booking" once the owner accepted (a paid booking is no longer a request). */
  labelKey?: MessageKey;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [reason, setReason] = useState<string>(t(locale, PRESETS[0]));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="flex h-11 items-center rounded-chip border border-line-input bg-surface px-4"
      >
        {t(locale, labelKey)}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        className="m-auto w-[min(27.5rem,100vw-2rem)] rounded-card bg-surface p-5 backdrop:bg-ink/40"
      >
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await cancelRequestAction(kind, id, reason);
              if (!r.ok) {
                setError(errorMessage(locale, r.code));
                return;
              }
              dialog.current?.close();
              router.refresh();
            });
          }}
        >
          <h2 id={`${uid}-h`} className="type-h3">
            {t(locale, "request.cancelWhy")}
          </h2>
          {PRESETS.map((k) => (
            <label key={k} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name={`${uid}-r`}
                className="size-5 accent-ink"
                checked={reason === t(locale, k)}
                onChange={() => setReason(t(locale, k))}
              />
              {t(locale, k)}
            </label>
          ))}
          <textarea
            aria-label={t(locale, "request.cancelWhy")}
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
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="h-11 rounded-chip border border-line-input px-4"
            >
              {t(locale, "request.keep")}
            </button>
            <button
              type="submit"
              disabled={pending || reason.trim().length < 3}
              className="h-11 rounded-chip bg-danger px-4 font-semibold text-surface disabled:opacity-60"
            >
              {t(locale, labelKey)}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

export function AcceptTimeButton({ id, locale }: { id: string; locale: Locale }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="flex flex-col gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await acceptTimeAction(id);
            if (r.ok) router.refresh();
            else setError(errorMessage(locale, r.code));
          })
        }
        className="h-11 rounded-chip bg-ink px-4 font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover"
      >
        {t(locale, "visit.acceptTime")}
      </button>
      {error && (
        <span role="alert" className="text-small text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

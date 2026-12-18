"use client";

import type { TenantBooking } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import {
  acceptTimeAction,
  cancelRequestAction,
  type CancelReasonCode,
} from "@/app/bookings/actions";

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
  // The server and the browser read the clock a moment apart; the minute can differ (then React would re-render).
  return (
    <span suppressHydrationWarning>
      {t(locale, labelKey, { time: t(locale, "duration.hm", { h, m }) })}
    </span>
  );
}

const CODES = ["found_other", "plans_changed", "too_far"] as const satisfies CancelReasonCode[];

/** What a paid booking's amount does if the tenant cancels (TenantBooking.if_cancelled), for the confirm step. */
export type CancelMoney = {
  outcome: NonNullable<TenantBooking["if_cancelled"]>;
  amountPaise: number;
  property: string;
  bed: string | null;
};

/**
 * Cancel with a reason the tenant chooses (a ready reason or their own words; nothing is picked for them). A paid
 * booking then asks once more, saying the amount and what happens to the money.
 */
export function CancelRequestButton({
  kind,
  id,
  locale,
  labelKey = "request.cancel",
  money,
}: {
  kind: "visit" | "booking";
  id: string;
  locale: Locale;
  /** "Cancel booking" once the owner accepted (a paid booking is no longer a request). */
  labelKey?: MessageKey;
  money?: CancelMoney;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [choice, setChoice] = useState<CancelReasonCode | "other" | null>(null);
  const [own, setOwn] = useState("");
  const [step, setStep] = useState<"reason" | "confirm">("reason");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const chosen = choice === "other" ? own.trim().length >= 3 : choice !== null;
  const reasonText = choice === "other" ? own.trim() : choice ? t(locale, `cancel.${choice}`) : "";
  const amount = money ? formatPaise(money.amountPaise) : "";
  const keepKey: MessageKey =
    kind === "booking" && labelKey === "request.cancelBooking"
      ? "cancel.keepBooking"
      : "request.keep";
  const open = () => {
    setChoice(null);
    setOwn("");
    setStep("reason");
    setError(null);
    dialog.current?.showModal();
  };
  const submit = () =>
    start(async () => {
      const why = choice === "other" ? { reason: own.trim() } : { reason_code: choice! };
      const r = await cancelRequestAction(kind, id, why);
      if (!r.ok) {
        setError(errorMessage(locale, r.code));
        return;
      }
      dialog.current?.close();
      router.refresh();
    });
  return (
    <>
      <button
        type="button"
        onClick={open}
        className="flex h-11 items-center rounded-chip border border-line-input bg-surface px-4"
      >
        {t(locale, labelKey)}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        data-testid="cancel-dialog"
        className="m-auto w-[min(27.5rem,100vw-2rem)] rounded-card bg-surface p-5 backdrop:bg-ink/40"
      >
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!chosen) return;
            if (step === "reason" && money) setStep("confirm");
            else submit();
          }}
        >
          {step === "reason" ? (
            <>
              <h2 id={`${uid}-h`} className="type-h3">
                {t(locale, "request.cancelWhy")}
              </h2>
              <div role="radiogroup" aria-labelledby={`${uid}-h`} className="flex flex-col">
                {[...CODES, "other" as const].map((c) => (
                  <label key={c} className="flex min-h-11 items-center gap-2">
                    <input
                      type="radio"
                      name={`${uid}-r`}
                      value={c}
                      className="size-5 accent-ink"
                      checked={choice === c}
                      onChange={() => setChoice(c)}
                    />
                    {t(locale, c === "other" ? "cancel.other" : `cancel.${c}`)}
                  </label>
                ))}
              </div>
              {choice === "other" && (
                <textarea
                  aria-label={t(locale, "cancel.otherLabel")}
                  placeholder={t(locale, "cancel.otherLabel")}
                  rows={2}
                  maxLength={200}
                  value={own}
                  autoFocus
                  onChange={(e) => setOwn(e.target.value)}
                  className="rounded-control border border-line-input p-3"
                />
              )}
            </>
          ) : (
            <div className="flex flex-col gap-2" data-testid="cancel-confirm">
              <h2 id={`${uid}-h`} className="type-h3">
                {t(locale, "cancel.confirmTitle")}
              </h2>
              <p className="font-semibold">
                {t(locale, "cancel.paid", { amount, property: money!.property })}
              </p>
              <p data-testid="cancel-money">
                {t(locale, `cancel.money.${money!.outcome}`, { amount })}
              </p>
              {money!.bed && <p>{t(locale, "cancel.bedReleased", { bed: money!.bed })}</p>}
              <p className="text-small text-ink-muted">
                {t(locale, "cancel.reasonLine", { reason: reasonText })}
              </p>
            </div>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => (step === "confirm" ? setStep("reason") : dialog.current?.close())}
              className="h-11 rounded-chip border border-line-input px-4"
            >
              {t(locale, step === "confirm" ? "cancel.back" : keepKey)}
            </button>
            <button
              type="submit"
              disabled={pending || !chosen}
              className="h-11 rounded-chip bg-danger px-4 font-semibold text-surface disabled:opacity-60"
            >
              {t(locale, step === "reason" && money ? "cancel.continue" : labelKey)}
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

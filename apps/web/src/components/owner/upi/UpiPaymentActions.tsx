"use client";

import { errorMessage, formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useId, useState, useTransition } from "react";
import { upiNotReceivedAction, upiReceivedAction } from "@/app/owner/payments/upi-actions";
import { btn, input } from "@/components/owner/ui";

/**
 * Received / Not received for one Pay by UPI payment (Today, Payments to confirm). Received is one tap. Not received
 * opens the reason sheet (design screen 5: three ready reasons, the first one chosen, a reason of at least 5
 * characters is required), so it takes two taps from Today. Not received only once the payer said they paid. After
 * an answer the row keeps its message (the lists are fresh on the next visit). Owners and wardens only; the API checks.
 */
export function UpiPaymentActions({
  locale,
  paymentId,
  operatorId,
  payerName,
  payerRef,
  amountPaise,
  saysPaid = true,
}: {
  locale: Locale;
  paymentId: string;
  operatorId: string;
  payerName: string;
  payerRef: string;
  amountPaise: number;
  saysPaid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const amount = formatPaise(amountPaise);
  // Ready reasons go to the API as codes (the tenant reads them in their own language); edited text goes as typed.
  const reasons = (["not_in_account", "amount_less", "note_missing"] as const).map((code) => ({
    code,
    text: t(locale, `uo.nr.${code}`, { amount, ref: payerRef }),
  }));
  const [reason, setReason] = useState(reasons[0]?.text ?? "");
  const chosen = reasons.find((r) => r.text === reason);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const fieldId = useId();
  const valid = reason.trim().length >= 5;

  const run = (
    fn: () => Promise<{ ok: true; data?: { late: boolean } } | { ok: false; code: string }>,
    doneText: string,
  ) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        // A booking amount received after the hold ended confirms nothing: say so, and where to act on it.
        setMsg({
          ok: true,
          text: r.data?.late ? t(locale, "uo.done.late", { ref: payerRef }) : doneText,
        });
        setOpen(false);
        setDone(true);
      } else setMsg({ ok: false, text: errorMessage(locale, r.code) });
    });

  if (done && msg)
    return (
      <span role="status" className="w-full basis-full text-small text-available">
        {msg.text}
      </span>
    );
  return (
    <>
      <button
        type="button"
        className={btn.primary}
        disabled={pending}
        onClick={() =>
          run(
            () => upiReceivedAction(paymentId, operatorId),
            t(locale, "uo.done.received", { ref: payerRef }),
          )
        }
      >
        {t(locale, "uo.received")}
      </button>
      {saysPaid && (
        <button
          type="button"
          className={btn.secondary}
          aria-expanded={open}
          disabled={pending}
          onClick={() => setOpen(!open)}
        >
          {t(locale, "uo.notReceived")}
        </button>
      )}
      {open && saysPaid && (
        <div
          role="group"
          aria-label={t(locale, "uo.nr.title")}
          className="flex w-full basis-full flex-col gap-2 rounded-card bg-surface p-3"
        >
          <b>{t(locale, "uo.nr.title")}</b>
          {/* Whose payment this is: name, amount and reference. */}
          <span data-testid="upi-nr-payment" className="font-semibold">
            {[payerName, amount, payerRef].join(" · ")}
          </span>
          <span className="text-small text-ink-muted">
            {t(locale, "uo.nr.ask", { name: payerName })}
          </span>
          <span className="flex flex-wrap gap-2">
            {reasons.map((r) => (
              <button
                key={r.code}
                type="button"
                aria-pressed={reason === r.text}
                className={`inline-flex min-h-11 items-center rounded-chip border px-3 text-small ${
                  reason === r.text
                    ? "border-accent-text bg-accent-tint text-ink"
                    : "border-line-input bg-surface text-ink"
                }`}
                onClick={() => setReason(r.text)}
              >
                {r.text}
              </button>
            ))}
          </span>
          <label htmlFor={fieldId} className="text-small text-ink-muted">
            {t(locale, "uo.nr.field")}
          </label>
          <input
            id={fieldId}
            className={input}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
          />
          {!valid && <span className="text-small text-warn-text">{t(locale, "uo.nr.req")}</span>}
          <span>
            <button
              type="button"
              className={btn.danger}
              disabled={pending || !valid}
              onClick={() =>
                run(
                  () =>
                    upiNotReceivedAction(
                      paymentId,
                      chosen ? { reason_code: chosen.code } : { reason },
                      operatorId,
                    ),
                  t(locale, "uo.done.notReceived", { name: payerName }),
                )
              }
            >
              {t(locale, "uo.nr.send", { name: payerName })}
            </button>
          </span>
        </div>
      )}
      {msg && (
        <span
          role={msg.ok ? "status" : "alert"}
          className={`w-full basis-full text-small ${msg.ok ? "text-available" : "text-danger"}`}
        >
          {msg.text}
        </span>
      )}
    </>
  );
}

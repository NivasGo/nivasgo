"use client";

import { errorMessage, formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { upiRecordRefundAction, type RefundCode } from "@/app/owner/payments/upi-actions";
import { btn, input } from "@/components/owner/ui";

/**
 * Record a refund: the owner sent the full amount back from their own UPI app, and records it here (NivasGo moves no
 * money). The reason is told to the payer. Owners only (the API checks `ledger.reverse`).
 *
 * A booking amount offers ready reasons (sent as a code, so the tenant reads it in their own language), with `preset`
 * chosen: from Today, "Record a refund" then "Record refund" is two taps. Edited text goes as typed.
 */
export function RefundForm({
  locale,
  paymentId,
  operatorId,
  payerName,
  amountPaise,
  label,
  ready = [],
  preset,
}: {
  locale: Locale;
  paymentId: string;
  operatorId: string;
  payerName: string;
  amountPaise: number;
  label?: string;
  ready?: RefundCode[];
  preset?: RefundCode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const reasons = ready.map((code) => ({ code, text: t(locale, `uo.refund.why.${code}`) }));
  const [reason, setReason] = useState(
    reasons.find((r) => r.code === preset)?.text ?? reasons[0]?.text ?? "",
  );
  const chosen = reasons.find((r) => r.text === reason);
  const [upiRef, setUpiRef] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const id = useId();
  const refOk = upiRef === "" || /^[0-9]{12}$/.test(upiRef);
  const valid = reason.trim().length >= 5 && refOk;

  return (
    <>
      <button
        type="button"
        className={btn.secondary}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label ?? t(locale, "uo.refund.button")}
      </button>
      {open && (
        <form
          className="flex w-full basis-full flex-col gap-2 rounded-card bg-surface p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await upiRecordRefundAction(
                paymentId,
                chosen ? { reason_code: chosen.code } : { reason },
                upiRef,
                operatorId,
              );
              if (r.ok) {
                setMsg({ ok: true, text: t(locale, "uo.refund.done", { ref: r.data ?? "" }) });
                setOpen(false);
                router.refresh();
              } else setMsg({ ok: false, text: errorMessage(locale, r.code) });
            });
          }}
        >
          <b>{t(locale, "uo.refund.title")}</b>
          <span className="text-small text-ink-muted">
            {t(locale, "uo.refund.help", { amount: formatPaise(amountPaise) })}
          </span>
          <label htmlFor={`${id}-ref`} className="text-small text-ink-muted">
            {t(locale, "uo.refund.upiRef")}
          </label>
          <input
            id={`${id}-ref`}
            className={input}
            inputMode="numeric"
            value={upiRef}
            maxLength={12}
            onChange={(e) => setUpiRef(e.target.value.replace(/\D/g, ""))}
          />
          {reasons.length > 0 && (
            <span
              role="group"
              aria-label={t(locale, "uo.refund.pick")}
              className="flex flex-col gap-2"
            >
              <span className="text-small text-ink-muted">{t(locale, "uo.refund.pick")}</span>
              <span className="flex flex-wrap gap-2">
                {reasons.map((r) => (
                  <button
                    key={r.code}
                    type="button"
                    aria-pressed={reason === r.text}
                    className={`inline-flex min-h-11 items-center rounded-card border px-3 py-2 text-left text-small ${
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
            </span>
          )}
          <label htmlFor={`${id}-reason`} className="text-small text-ink-muted">
            {t(locale, "uo.refund.reason", { name: payerName })}
          </label>
          <input
            id={`${id}-reason`}
            className={input}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
          />
          <span>
            <button type="submit" className={btn.primary} disabled={pending || !valid}>
              {t(locale, "uo.refund.save")}
            </button>
          </span>
        </form>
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

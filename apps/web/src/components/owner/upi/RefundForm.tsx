"use client";

import { errorMessage, formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { upiRecordRefundAction } from "@/app/owner/payments/upi-actions";
import { btn, input } from "@/components/owner/ui";

/**
 * Record a refund: the owner sent the full amount back from their own UPI app, and records it here (NivasGo moves no
 * money). The reason is told to the payer. Owners only (the API checks `ledger.reverse`).
 */
export function RefundForm({
  locale,
  paymentId,
  operatorId,
  payerName,
  amountPaise,
  label,
}: {
  locale: Locale;
  paymentId: string;
  operatorId: string;
  payerName: string;
  amountPaise: number;
  label?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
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
              const r = await upiRecordRefundAction(paymentId, reason, upiRef, operatorId);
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

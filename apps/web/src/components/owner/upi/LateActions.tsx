"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { upiConfirmLateAction } from "@/app/owner/payments/upi-actions";
import { btn } from "@/components/owner/ui";

/** Accept again: the booking amount arrived after the hold ended and the bed is still available. */
export function AcceptAgainButton({
  locale,
  paymentId,
  operatorId,
}: {
  locale: Locale;
  paymentId: string;
  operatorId: string;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button
        type="button"
        className={btn.primary}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await upiConfirmLateAction(paymentId, operatorId);
            if (r.ok) {
              setMsg({ ok: true, text: t(locale, "uo.late.confirmed", { ref: r.data ?? "" }) });
              router.refresh();
            } else setMsg({ ok: false, text: errorMessage(locale, r.code) });
          })
        }
      >
        {t(locale, "uo.late.accept")}
      </button>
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

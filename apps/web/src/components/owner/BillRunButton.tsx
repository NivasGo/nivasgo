"use client";

import { errorMessage, formatMonthName, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { runBillingAction } from "@/app/owner/actions";
import { btn } from "@/components/owner/ui";

/**
 * "Add this month's rent". The message says what happened, with the month from the API: "December rent added
 * for 5 residents" the first time, "December rent already added" when it had been done (running it again adds
 * nothing).
 */
export function BillRunButton({
  period,
  operatorId,
  locale,
}: {
  period: string;
  operatorId: string;
  locale: Locale;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={pending}
        className={btn.secondary}
        onClick={() =>
          start(async () => {
            const r = await runBillingAction(period, operatorId);
            if (!r.ok) {
              setMsg({ ok: false, text: errorMessage(locale, r.code) });
              return;
            }
            const month = formatMonthName(locale, r.data?.period ?? period);
            const created = r.data?.created ?? 0;
            setMsg({
              ok: true,
              text:
                created === 0
                  ? t(locale, "oc.pay.alreadyBilled", { month })
                  : created === 1
                    ? t(locale, "oc.pay.billedMonthOne", { month })
                    : t(locale, "oc.pay.billedMonth", { month, count: created }),
            });
            router.refresh();
          })
        }
      >
        {t(locale, "oc.pay.billRun")}
      </button>
      {msg && (
        <span
          role={msg.ok ? "status" : "alert"}
          className={`text-small ${msg.ok ? "text-available" : "text-danger"}`}
        >
          {msg.text}
        </span>
      )}
    </span>
  );
}

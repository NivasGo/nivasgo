"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useState, useTransition } from "react";
import { confirmOnlineChangeByEmailAction } from "@/app/owner/payments/upi-actions";
import { btn } from "@/components/owner/ui";

/** Confirm on the emailed link's page: nothing changes until the owner taps Confirm here. */
export function ConfirmChangeByEmail({
  locale,
  token,
  operatorId,
}: {
  locale: Locale;
  token: string;
  operatorId: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  const confirm = () =>
    start(async () => {
      setError(null);
      const r = await confirmOnlineChangeByEmailAction(token, operatorId);
      if (!r.ok) return setError(errorMessage(locale, r.code));
      setDone(true);
    });

  if (done)
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className="rounded-card bg-available-bg p-3 text-available">
          {t(locale, "uo.ps.change.done")}
        </p>
        <Link href="/owner/payments/settings" className={`${btn.secondary} self-start`}>
          {t(locale, "uo.ps.cc.back")}
        </Link>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="rounded-card bg-danger-bg p-3 text-danger">
          {error}
        </p>
      )}
      <span className="flex flex-wrap gap-2">
        <button type="button" className={btn.primary} disabled={pending} onClick={confirm}>
          {t(locale, "uo.ps.cc.confirm")}
        </button>
        <Link href="/owner/payments/settings" className={btn.secondary}>
          {t(locale, "uo.ps.cc.back")}
        </Link>
      </span>
    </div>
  );
}

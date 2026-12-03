"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { simulatedOutcomeAction } from "@/app/payment/actions";

/** Pay / Fail buttons of the simulated gateway: each posts a signed webhook through the real handler. */
export function SimulatedPay({
  locale,
  reference,
  open,
}: {
  locale: Locale;
  reference: string;
  open: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const go = (outcome: "success" | "failure") =>
    start(async () => {
      const r = await simulatedOutcomeAction(reference, outcome);
      if (r.ok) router.push(`/payment/${reference}`);
      else setError(errorMessage(locale, r.code));
    });
  if (!open) {
    return <p>{t(locale, "sim.done")}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => go("success")}
        className="flex h-12 items-center justify-center rounded-chip bg-ink font-semibold text-surface hover:bg-ink-hover"
      >
        {t(locale, "sim.pay")}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() => go("failure")}
        className="flex h-12 items-center justify-center rounded-control border border-line-input"
      >
        {t(locale, "sim.fail")}
      </button>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

"use client";

import type { PaymentStart } from "@nivasgo/api-client";
import { errorMessage, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Result } from "@/app/payment/actions";
import { openGateway } from "@/components/gateway";

/**
 * Starts a payment and opens the gateway: Razorpay's payment sheet, Cashfree's hosted page, or the
 * simulated page in development. Afterwards the payer lands on /payment/<reference>, which waits
 * for the gateway's confirmation (the webhook), never trusting the browser alone.
 */
export function PayButton({
  label,
  start,
  locale,
  className,
}: {
  label: React.ReactNode;
  start: () => Promise<Result<PaymentStart>>;
  locale: Locale;
  className: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, begin] = useTransition();

  const open = async (p: PaymentStart) => {
    if ((await openGateway(p, (path) => router.push(path))) === "error") {
      setError(errorMessage(locale, "payments_unavailable"));
    }
  };

  return (
    <span className="flex flex-col gap-1">
      <button
        type="button"
        disabled={pending}
        className={className}
        onClick={() =>
          begin(async () => {
            setError(null);
            const r = await start();
            if (r.ok) await open(r.data);
            else setError(errorMessage(locale, r.code));
          })
        }
      >
        {label}
      </button>
      {error && (
        <span role="alert" className="text-small text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

"use client";

import type { PaymentStart } from "@nivasgo/api-client";
import { errorMessage, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Result } from "@/app/payment/actions";

type RazorpayOptions = {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  handler: () => void;
  modal: { ondismiss: () => void };
};
type GatewayWindow = Window & {
  Razorpay?: new (o: RazorpayOptions) => { open: () => void };
  Cashfree?: (o: { mode: string }) => {
    checkout: (o: { paymentSessionId: string; redirectTarget: string }) => Promise<unknown>;
  };
};

// Gateway browser SDKs (loaded only when someone pays; nothing else on the page talks to them).
const SDK = {
  razorpay: "https://checkout.razorpay.com/v1/checkout.js",
  cashfree: "https://sdk.cashfree.com/js/v3/cashfree.js",
} as const;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("sdk"));
    document.head.appendChild(s);
  });
}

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
  label: string;
  start: () => Promise<Result<PaymentStart>>;
  locale: Locale;
  className: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, begin] = useTransition();

  const open = (p: PaymentStart) =>
    new Promise<void>((resolve) => {
      const done = `/payment/${p.reference}`;
      const g = p.gateway;
      const w = window as GatewayWindow;
      if (p.provider === "simulated") {
        router.push(new URL(String(g.url)).pathname);
        return resolve();
      }
      if (p.provider === "razorpay") {
        void loadScript(SDK.razorpay)
          .then(() => {
            if (!w.Razorpay) throw new Error("sdk");
            new w.Razorpay({
              key: String(g.key_id),
              order_id: String(g.order_id),
              amount: Number(g.amount_paise),
              currency: String(g.currency),
              name: "NivasGo",
              description: String(g.description),
              handler: () => router.push(done),
              modal: { ondismiss: () => resolve() },
            }).open();
          })
          .catch(() => {
            setError(errorMessage(locale, "payments_unavailable"));
            resolve();
          });
        return;
      }
      void loadScript(SDK.cashfree)
        .then(() => {
          if (!w.Cashfree) throw new Error("sdk");
          // Cashfree returns to /payment/<reference> (return_url set by the API).
          return w.Cashfree({ mode: String(g.mode) }).checkout({
            paymentSessionId: String(g.payment_session_id),
            redirectTarget: "_self",
          });
        })
        .catch(() => setError(errorMessage(locale, "payments_unavailable")))
        .finally(() => resolve());
    });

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
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

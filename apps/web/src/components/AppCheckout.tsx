"use client";

import type { PaymentStart } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";
import { useEffect, useState } from "react";
import { openGateway } from "@/components/gateway";

export const APP_FLAG = "nivasgo.app";
const PROVIDERS = ["razorpay", "cashfree", "simulated"];

/** The PaymentStart the app put in the fragment, if it is well-formed and for this reference. */
function fromFragment(reference: string): PaymentStart | null {
  try {
    const raw = new URLSearchParams(window.location.hash.slice(1)).get("p");
    const p = raw ? (JSON.parse(raw) as PaymentStart) : null;
    if (!p || p.reference !== reference || !PROVIDERS.includes(p.provider)) return null;
    if (typeof p.gateway !== "object" || p.gateway === null) return null;
    return p;
  } catch {
    return null;
  }
}

/**
 * Opens the gateway for the app (docs/adr/0024). Marks this browser tab as the app's (sessionStorage), so
 * the return page offers "Back to the NivasGo app". If the sheet is closed or can't load, it says so and
 * links back to the app; nothing was taken.
 */
export function AppCheckout({ locale, reference }: { locale: Locale; reference: string }) {
  const [state, setState] = useState<"opening" | "dismissed" | "error">("opening");

  useEffect(() => {
    const p = fromFragment(reference);
    try {
      window.sessionStorage.setItem(APP_FLAG, "1");
    } catch {
      /* storage blocked: the return page then shows the plain web outcome */
    }
    history.replaceState(null, "", window.location.pathname); // drop the fragment from the address bar
    const outcome = p
      ? openGateway(p, (path) => window.location.assign(path))
      : Promise.resolve("error" as const);
    void outcome.then((o) => {
      if (o !== "opened") setState(o);
    });
  }, [reference]);

  const back = `nivasgo://payment/${reference}`;
  if (state === "opening") {
    return (
      <p role="status" aria-live="polite" className="text-ink-muted">
        {t(locale, "app.web.opening")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-card bg-surface-subtle p-5" role="status">
      <b>{t(locale, state === "error" ? "error.payments_unavailable" : "app.web.closed")}</b>
      <span className="text-ink-muted">{t(locale, "payment.noMoneyTaken")}</span>
      <a href={back} className="flex min-h-11 items-center font-semibold">
        {t(locale, "app.web.backToApp")}
      </a>
    </div>
  );
}

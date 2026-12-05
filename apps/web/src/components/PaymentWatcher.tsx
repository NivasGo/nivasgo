"use client";

import type { PaymentStatus } from "@nivasgo/api-client";
import { formatPaise, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { statusAction } from "@/app/payment/actions";

const SETTLED = ["paid", "failed", "expired", "refunded"];

/** True when this tab was opened by the NivasGo app (components/AppCheckout.tsx). */
function useFromApp(): boolean {
  return useSyncExternalStore(
    () => () => undefined,
    () => {
      try {
        return window.sessionStorage.getItem("nivasgo.app") === "1";
      } catch {
        return false;
      }
    },
    () => false,
  );
}

/** "Back to the NivasGo app": closes the in-app browser and opens the app's payment screen. */
function BackToApp({ locale, reference }: { locale: Locale; reference: string }) {
  if (!useFromApp()) return null;
  return (
    <a href={`nivasgo://payment/${reference}`} className="flex min-h-11 items-center font-semibold">
      {t(locale, "app.web.backToApp")}
    </a>
  );
}

/** Waits for the gateway's confirmation (webhook) and shows the outcome. Polls for up to 2 minutes. */
export function PaymentWatcher({ locale, initial }: { locale: Locale; initial: PaymentStatus }) {
  const [p, setP] = useState(initial);
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    if (SETTLED.includes(p.status)) return;
    let tries = 0;
    const id = window.setInterval(async () => {
      tries += 1;
      const r = await statusAction(p.reference);
      if (r.ok) setP(r.data);
      if (tries >= 60) {
        window.clearInterval(id);
        setGaveUp(true);
      }
    }, 2000);
    return () => window.clearInterval(id);
  }, [p.reference, p.status]);

  const amount = formatPaise(p.amount_paise);
  const booking = p.purpose === "booking_amount";
  const box = "flex flex-col gap-2 rounded-card p-5";
  // The readable reference to quote to the owner or support (never the ng_ one in the address bar).
  const refLine = (
    <span className="text-small text-ink-muted tabular-nums">
      {t(locale, "ref.payment", { ref: p.ref })}
      {p.refund_ref && ` · ${t(locale, "ref.refund", { ref: p.refund_ref })}`}
    </span>
  );

  if (p.status === "paid" || (p.status === "refunded" && p.refund_status !== "processed")) {
    return (
      <div className={`${box} bg-available-bg text-available`} role="status">
        <b className="type-h3">{t(locale, "payment.paid", { amount })}</b>
        <span className="text-ink-muted">
          {booking ? t(locale, "payment.paidBooking") : t(locale, "payment.paidRent")}
        </span>
        {p.refund_status && (
          <span className="text-ink-muted">{t(locale, "payment.refunding", { amount })}</span>
        )}
        {booking && (
          <Link
            href="/bookings"
            className="flex h-11 w-fit items-center rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:text-surface"
          >
            {t(locale, "bookingsAndVisits")}
          </Link>
        )}
        {refLine}
        <BackToApp locale={locale} reference={p.reference} />
      </div>
    );
  }
  if (p.status === "refunded") {
    return (
      <div className={`${box} bg-surface-subtle`} role="status">
        <b>{t(locale, "payment.refunded", { amount })}</b>
        {refLine}
      </div>
    );
  }
  if (p.status === "failed" || p.status === "expired") {
    return (
      <div className={`${box} bg-danger-bg text-danger`} role="alert">
        <b>{t(locale, p.status === "failed" ? "payment.failed" : "payment.expired")}</b>
        <span className="text-ink-muted">{t(locale, "payment.noMoneyTaken")}</span>
        {booking && (
          <Link href="/bookings" className="flex min-h-11 items-center font-semibold">
            {t(locale, "payment.tryAgain")}
          </Link>
        )}
        {refLine}
        <BackToApp locale={locale} reference={p.reference} />
      </div>
    );
  }
  return (
    <div className={`${box} bg-surface-subtle`} role="status" aria-live="polite">
      <b>{t(locale, gaveUp ? "payment.stillWaiting" : "payment.confirming")}</b>
      <span className="text-ink-muted">{t(locale, "payment.dontPayTwice", { amount })}</span>
      {refLine}
      <BackToApp locale={locale} reference={p.reference} />
    </div>
  );
}

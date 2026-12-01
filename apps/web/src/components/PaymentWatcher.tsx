"use client";

import type { PaymentStatus } from "@nivasgo/api-client";
import { formatPaise, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useEffect, useState } from "react";
import { statusAction } from "@/app/payment/actions";

const SETTLED = ["paid", "failed", "expired", "refunded"];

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

  if (p.status === "paid" || (p.status === "refunded" && p.refund_status !== "processed")) {
    return (
      <div className={`${box} bg-available-bg text-available`} role="status">
        <b className="text-section">{t(locale, "payment.paid", { amount })}</b>
        <span className="text-ink-700">
          {booking ? t(locale, "payment.paidBooking") : t(locale, "payment.paidRent")}
        </span>
        {p.refund_status && (
          <span className="text-ink-700">{t(locale, "payment.refunding", { amount })}</span>
        )}
        {booking && (
          <Link href="/bookings" className="flex min-h-11 items-center font-semibold">
            {t(locale, "nav.bookings")}
          </Link>
        )}
      </div>
    );
  }
  if (p.status === "refunded") {
    return (
      <div className={`${box} bg-ground-muted`} role="status">
        <b>{t(locale, "payment.refunded", { amount })}</b>
      </div>
    );
  }
  if (p.status === "failed" || p.status === "expired") {
    return (
      <div className={`${box} bg-danger-bg text-danger`} role="alert">
        <b>{t(locale, p.status === "failed" ? "payment.failed" : "payment.expired")}</b>
        <span className="text-ink-700">{t(locale, "payment.noMoneyTaken")}</span>
        {booking && (
          <Link href="/bookings" className="flex min-h-11 items-center font-semibold">
            {t(locale, "payment.tryAgain")}
          </Link>
        )}
      </div>
    );
  }
  return (
    <div className={`${box} bg-ground-muted`} role="status" aria-live="polite">
      <b>{t(locale, gaveUp ? "payment.stillWaiting" : "payment.confirming")}</b>
      <span className="text-ink-700">{t(locale, "payment.dontPayTwice", { amount })}</span>
    </div>
  );
}

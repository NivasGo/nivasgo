"use client";

import { errorMessage, rentReminderText, whatsAppUrl, type Locale } from "@nivasgo/i18n";
import { useState } from "react";
import { rentReminderAction } from "@/app/owner/actions";

/**
 * "Remind" for a resident with Pending rent (Srini, owner walk fixes 2026-12-07): opens the owner's own WhatsApp
 * (wa.me) with a pre-written reminder in the resident's language (chosen at move-in): first name, amount, the month
 * and, when online payment is on, their pay link. Nothing goes through NivasGo's messaging and the text is never
 * logged. Owners and wardens only (the API needs ledger.write and residents.read).
 */
export function RemindButton({
  stayId,
  label,
  locale,
  className,
  ariaLabel,
}: {
  stayId: string;
  label: string;
  locale: Locale;
  className: string;
  ariaLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={busy}
        aria-label={ariaLabel}
        data-testid="remind"
        className={className}
        onClick={async () => {
          setError(null);
          // Open the tab inside the click (a tab opened after waiting for the API is blocked), then send it to
          // wa.me once the reminder is ready.
          const tab = window.open("", "_blank");
          setBusy(true);
          const r = await rentReminderAction(stayId);
          setBusy(false);
          if (!r.ok || !r.data) {
            tab?.close();
            setError(errorMessage(locale, r.ok ? "network_error" : r.code));
            return;
          }
          const d = r.data;
          const url = whatsAppUrl(
            d.phone,
            rentReminderText(d.language, {
              name: d.first_name,
              property: d.property_name,
              amountPaise: d.amount_paise,
              period: d.month,
              payUrl: d.pay_url,
            }),
          );
          if (tab) {
            tab.opener = null;
            tab.location.href = url;
          } else window.location.href = url;
        }}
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

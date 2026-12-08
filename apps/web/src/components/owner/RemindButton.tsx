"use client";

import { errorMessage, rentReminderText, whatsAppUrl, type Locale } from "@nivasgo/i18n";
import { useState } from "react";
import { rentReminderAction } from "@/app/owner/actions";

/** The console's desktop layout starts at 768 (the sidebar; docs/design/README.md "Console navigation"). */
const DESKTOP = "(min-width: 768px)";

/**
 * "Remind" for a resident with Pending rent (Srini, owner walk fixes 2026-12-07): opens the owner's own WhatsApp
 * (wa.me) with a pre-written reminder in the resident's language (chosen at move-in): first name, amount, the month
 * and, when online payment is on, their pay link. Nothing goes through NivasGo's messaging and the text is never
 * logged. Owners and wardens only (the API needs ledger.write and residents.read). On a desktop it opens in a new
 * tab (noopener); on a phone in the same tab, which hands over to the WhatsApp app.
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
          // Desktop (768 and wider): a new tab, so the console stays open; open it inside the click (a tab opened
          // after waiting for the API is blocked), then send it to wa.me once the reminder is ready. wa.me hands
          // over to WhatsApp Desktop or WhatsApp Web. Phones: the same tab, which hands over to the WhatsApp app.
          const desktop = window.matchMedia(DESKTOP).matches;
          const tab = desktop ? window.open("", "_blank") : null;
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
            tab.opener = null; // noopener: wa.me never reaches back into the console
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

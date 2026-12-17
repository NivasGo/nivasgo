"use client";

import type { OnlineChange } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, t, type Locale } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import {
  confirmOnlineChangeAction,
  emailOnlineChangeLinkAction,
} from "@/app/owner/payments/upi-actions";
import { useReauth } from "@/components/auth/ConfirmItsYou";
import { btn } from "@/components/owner/ui";

/**
 * NivasGo asked to change the owner's online payment account (PR 211): it takes effect when the owner confirms with a
 * code to their mobile (never a password) or a second NivasGo admin approves; the current account stays until then.
 * While SMS codes are off (mobileLogin false) the owner asks for a confirm link to their verified email instead and
 * confirms on the page it opens (/owner/payments/confirm-change), signed in as themselves.
 */
// The Telugu label takes two lines at 360-390 px: the button grows instead of clipping it (still 44 px at least).
const wrapping = btn.primary.replace("h-11", "min-h-11 py-2 text-center");

export function OnlineChangeCard({
  locale,
  change,
  operatorId,
  supportPhone,
  phone,
  hasPassword,
  mobileLogin,
}: {
  locale: Locale;
  change: OnlineChange;
  operatorId: string;
  supportPhone: string | null;
  phone: string;
  hasPassword: boolean;
  mobileLogin: boolean;
}) {
  const reauth = useReauth({ locale, phone, hasPassword });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [linkSent, setLinkSent] = useState(false);
  const [pending, start] = useTransition();

  const confirm = () =>
    start(async () => {
      setError(null);
      const r = await reauth.run(() => confirmOnlineChangeAction(change.id, operatorId));
      if (!r) return; // closed "Confirm it's you"
      if (!r.ok) return setError(errorMessage(locale, r.code));
      setDone(true);
    });

  const emailLink = () =>
    start(async () => {
      setError(null);
      const r = await emailOnlineChangeLinkAction(change.id, operatorId);
      if (!r.ok) return setError(errorMessage(locale, r.code));
      setLinkSent(true);
    });

  if (done)
    return (
      <p role="status" className="rounded-card bg-available-bg p-3 text-available">
        {t(locale, "uo.ps.change.done")}
      </p>
    );
  // The dialog sits outside the warning box so it doesn't take the box's colours.
  return (
    <>
      <div className="flex flex-col gap-2 rounded-card bg-warn-bg p-3 text-warn-text">
        <b>{t(locale, "uo.ps.change.title")}</b>
        <span>
          {t(locale, "uo.ps.change.text", {
            bank: change.bank_last4 ? `•• ${change.bank_last4}` : "—",
            date: formatDayMonth(locale, change.requested_at.slice(0, 10)),
          })}
        </span>
        <span>{t(locale, "uo.ps.change.notYou")}</span>
        {linkSent && (
          <p role="status" className="font-medium">
            {t(locale, "uo.ps.change.linkSent")}
          </p>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <span className="flex flex-wrap gap-2 pt-1">
          {mobileLogin ? (
            <button type="button" className={btn.primary} disabled={pending} onClick={confirm}>
              {t(locale, "uo.ps.change.confirm")}
            </button>
          ) : (
            <button type="button" className={wrapping} disabled={pending} onClick={emailLink}>
              {t(locale, linkSent ? "uo.ps.change.emailAgain" : "uo.ps.change.emailLink")}
            </button>
          )}
          {/* Tap to call; until SUPPORT_PHONE is set, the contact page. */}
          <a
            href={supportPhone ? `tel:${supportPhone.replace(/[^\d+]/g, "")}` : "/contact"}
            className={btn.secondary}
            data-testid="call-support"
          >
            {t(locale, "uo.ps.change.call")}
          </a>
        </span>
      </div>
      {reauth.dialog}
    </>
  );
}

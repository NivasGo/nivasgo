"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { requestErasureAction } from "@/app/account/actions";
import { useReauth } from "@/components/auth/ConfirmItsYou";

/**
 * "Delete my account and data": explains what is kept, asks to confirm, then sends the request ("Confirm
 * it's you" first if this login is more than 10 minutes old).
 */
export function ErasureForm({
  locale,
  phone,
  hasPassword,
}: {
  locale: Locale;
  phone: string;
  hasPassword: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const reauth = useReauth({ locale, phone, hasPassword });

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-11 items-center self-start rounded-control border border-danger px-4 text-danger"
      >
        {t(locale, "account.erase")}
      </button>
    );
  return (
    <>
      <form
        className="flex flex-col gap-3 rounded-card-sm border border-danger p-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setError(null);
            const r = await reauth.run(() => requestErasureAction(reason));
            if (r && !r.ok) setError(errorMessage(locale, r.code));
          });
        }}
      >
        <p>{t(locale, "account.eraseExplain")}</p>
        <label className="flex flex-col gap-1">
          <span>{t(locale, "account.eraseReason")}</span>
          <textarea
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="rounded-control border border-line-input p-3"
          />
        </label>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={pending}
            className="flex h-11 items-center rounded-control bg-danger px-4 font-semibold text-ground disabled:opacity-60"
          >
            {t(locale, "account.eraseConfirm")}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex h-11 items-center rounded-control border border-line-input px-4"
          >
            {t(locale, "account.keep")}
          </button>
        </div>
      </form>
      {reauth.dialog}
    </>
  );
}

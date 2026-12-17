"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useState, useTransition } from "react";
import { confirmGuestAction, type GuestConfirmResult } from "@/app/login/actions";
import { ErrorNote, ui } from "@/components/auth/fields";

/** "Confirm request": sends the guest's held request to the owner. Nobody is signed in by it. */
export function GuestConfirm({ locale, token }: { locale: Locale; token: string }) {
  const [done, setDone] = useState<Extract<GuestConfirmResult, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (done) {
    return (
      <div className="flex flex-col gap-3">
        <p role="status" data-testid="guest-confirmed">
          {t(locale, done.kind === "visit" ? "guest.confirmedVisit" : "guest.confirmedBooking", {
            property: done.property,
            ref: done.ref,
          })}
        </p>
        {done.hasPassword ? (
          <Link
            href="/login?next=/bookings"
            className={`${ui.primary} flex items-center justify-center no-underline`}
          >
            {t(locale, "login")}
          </Link>
        ) : (
          <>
            <p className="text-ink-muted">{t(locale, "guest.confirmedPassword")}</p>
            <Link
              href="/forgot-password"
              className={`${ui.primary} flex items-center justify-center no-underline`}
            >
              {t(locale, "password.set")}
            </Link>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-muted">{t(locale, "guest.confirmExplain")}</p>
      <button
        type="button"
        className={ui.primary}
        disabled={pending || !token}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await confirmGuestAction(token);
            if (r.ok) setDone(r);
            else setError(errorMessage(locale, r.code));
          })
        }
      >
        {t(locale, "guest.confirm")}
      </button>
      <ErrorNote message={token ? error : errorMessage(locale, "link_invalid")} />
    </div>
  );
}

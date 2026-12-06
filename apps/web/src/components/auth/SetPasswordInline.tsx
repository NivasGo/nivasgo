"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useState, useTransition } from "react";
import { setPasswordAction } from "@/app/account/actions";
import { FieldError, PasswordField, maskedPhone, ui } from "@/components/auth/fields";

/**
 * "Set a password to track this request", on the request-sent summary, for an account with no password
 * (a guest, or a tenant who logged in with a code). The session was just confirmed with a code, so no
 * other proof is needed; if it is older, the Account page asks for one.
 */
export function SetPasswordInline({
  locale,
  last4,
  hasPassword,
}: {
  locale: Locale;
  last4: string;
  hasPassword: boolean;
}) {
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsProof, setNeedsProof] = useState(false);
  const [pending, start] = useTransition();
  // Setting the password re-renders the page (hasPassword turns true); this stays mounted, so the
  // "Password set" line survives that render. An account that already had a password sees nothing.
  if (hasPassword && !done) return null;
  if (done) {
    return (
      <p role="status" className="border-t border-line pt-4 font-semibold">
        {t(locale, "sent.setPasswordSaved")}
      </p>
    );
  }
  return (
    <form
      className="flex flex-col gap-3 border-t border-line pt-4 [&>*]:max-w-[30rem]"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const r = await setPasswordAction({ password });
          if (r.ok) setDone(true);
          else if (r.code === "reauth_required") setNeedsProof(true);
          else setError(errorMessage(locale, r.code));
        });
      }}
    >
      <h3 className="font-body text-lead font-semibold">{t(locale, "guest.setPasswordTitle")}</h3>
      <p className="text-small text-ink-muted">
        {t(locale, "guest.setPasswordText", { phone: maskedPhone(last4) })}
      </p>
      {needsProof ? (
        <Link href="/account#password" className="flex min-h-11 items-center self-start">
          {t(locale, "password.set")}
        </Link>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <PasswordField locale={locale} value={password} onChange={setPassword} isNew />
            <FieldError message={error} />
          </div>
          <button
            type="submit"
            className={`${ui.primary} self-start`}
            disabled={pending || !password}
          >
            {t(locale, "password.set")}
          </button>
        </>
      )}
    </form>
  );
}

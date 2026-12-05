"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useState, useTransition } from "react";
import { guestSetPasswordAction } from "@/app/login/actions";
import {
  CodeField,
  EmailField,
  FieldError,
  MobileField,
  NameField,
  PasswordField,
  TermsField,
  maskedPhone,
  ui,
} from "@/components/auth/fields";

export type Guest = {
  name: string;
  phone: string;
  email: string;
  code: string;
  terms: boolean;
  codeSent: boolean;
};

export const emptyGuest: Guest = {
  name: "",
  phone: "",
  email: "",
  code: "",
  terms: false,
  codeSent: false,
};

/** Before a visitor's Schedule visit / Request to book: "Log in" or "Continue as guest". */
export function GuestChoice({
  locale,
  loginHref,
  onGuest,
}: {
  locale: Locale;
  loginHref: string;
  onGuest: () => void;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
      <p>{t(locale, "guest.choose")}</p>
      <div className="flex flex-wrap gap-3">
        <Link
          href={loginHref}
          className="flex h-11 items-center rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
        >
          {t(locale, "login")}
        </Link>
        <button type="button" className={ui.secondary} onClick={onGuest}>
          {t(locale, "guest.continue")}
        </button>
      </div>
    </section>
  );
}

/** Name, mobile and email (all required), then the 6-digit code on the same screen. No password. */
export function GuestDetails({
  locale,
  guest,
  onChange,
  onChangeNumber,
}: {
  locale: Locale;
  guest: Guest;
  onChange: (g: Guest) => void;
  onChangeNumber: () => void;
}) {
  const set = (patch: Partial<Guest>) => onChange({ ...guest, ...patch });
  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-line p-4">
      <legend className="px-1 font-semibold">{t(locale, "guest.details")}</legend>
      <p className="text-small text-ink-muted">{t(locale, "guest.detailsHelp")}</p>
      <NameField locale={locale} value={guest.name} onChange={(name) => set({ name })} />
      <MobileField
        locale={locale}
        value={guest.phone}
        onChange={(phone) => set({ phone })}
        disabled={guest.codeSent}
      />
      <EmailField locale={locale} value={guest.email} onChange={(email) => set({ email })} />
      <TermsField locale={locale} checked={guest.terms} onChange={(terms) => set({ terms })} />
      {guest.codeSent && (
        <>
          <p role="status" className="text-small text-ink-muted">
            {t(locale, "login.codeSent", { phone: `+91 ${guest.phone}` })}
          </p>
          <CodeField locale={locale} value={guest.code} onChange={(code) => set({ code })} />
          <button type="button" className={`${ui.link} self-start`} onClick={onChangeNumber}>
            {t(locale, "login.changeNumber")}
          </button>
        </>
      )}
    </fieldset>
  );
}

/**
 * After a guest's request: where it is saved, and how to track it. A guest whose account has no password
 * yet gets "Set a password to track this request" (a one-time ticket in an httpOnly cookie, 15 minutes),
 * so they can log in later without waiting for a code.
 */
export function GuestSent({
  locale,
  last4,
  canSetPassword,
}: {
  locale: Locale;
  last4: string;
  canSetPassword: boolean;
}) {
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const phone = maskedPhone(last4);
  return (
    <section
      role="status"
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5"
    >
      <h2 className="type-h3">{t(locale, "guest.sentTitle")}</h2>
      <p>{t(locale, "guest.saved", { phone })}</p>
      {canSetPassword && !done && (
        <form
          className="flex flex-col gap-3 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              setError(null);
              const r = await guestSetPasswordAction(password);
              if (r.ok) setDone(true);
              else setError(errorMessage(locale, r.code, r.retryAfter));
            });
          }}
        >
          <h3 className="font-body text-lead font-semibold">
            {t(locale, "guest.setPasswordTitle")}
          </h3>
          <p className="text-small text-ink-muted">
            {t(locale, "guest.setPasswordText", { phone })}
          </p>
          <div className="flex flex-col gap-1">
            <PasswordField locale={locale} value={password} onChange={setPassword} isNew />
            <FieldError message={error} />
          </div>
          <button type="submit" className={ui.primary} disabled={pending || !password}>
            {password ? t(locale, "password.set") : t(locale, "auth.need.password")}
          </button>
        </form>
      )}
      {done && <p className="font-semibold">{t(locale, "guest.passwordSet")}</p>}
      <Link
        href="/login?next=/bookings"
        className="flex h-11 items-center self-start rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
      >
        {t(locale, "login")}
      </Link>
    </section>
  );
}

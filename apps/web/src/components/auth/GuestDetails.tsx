"use client";

import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { EmailField, MobileField, NameField, ui } from "@/components/auth/fields";

export type Guest = { name: string; phone: string; email: string; terms: boolean };

export const emptyGuest: Guest = { name: "", phone: "", email: "", terms: false };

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

/**
 * Name, mobile and email (all required). No password and no SMS: the request waits until the guest opens the link
 * emailed to them (docs/adr/0036 §6). The Terms box sits with the request's other consent, next to the button
 * (RequestForm).
 */
export function GuestDetails({
  locale,
  guest,
  onChange,
}: {
  locale: Locale;
  guest: Guest;
  onChange: (g: Guest) => void;
}) {
  const set = (patch: Partial<Guest>) => onChange({ ...guest, ...patch });
  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-line p-4">
      <legend className="px-1 font-semibold">{t(locale, "guest.details")}</legend>
      <p className="text-small text-ink-muted">{t(locale, "guest.detailsHelp")}</p>
      <NameField locale={locale} value={guest.name} onChange={(name) => set({ name })} />
      <EmailField
        locale={locale}
        label="guest.emailRequired"
        value={guest.email}
        onChange={(email) => set({ email })}
      />
      <MobileField locale={locale} value={guest.phone} onChange={(phone) => set({ phone })} />
    </fieldset>
  );
}

/** After a guest's request: "Check your email" (nothing reaches the owner until the link is opened). */
export function GuestCheckEmail({ locale, email }: { locale: Locale; email: string }) {
  return (
    <section
      role="status"
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5"
    >
      <h2 className="font-body text-lead font-semibold">{t(locale, "signup.checkEmail")}</h2>
      <p className="text-ink-muted">{t(locale, "guest.checkEmailText", { email })}</p>
    </section>
  );
}

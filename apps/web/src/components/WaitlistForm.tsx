"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useId, useState, useTransition } from "react";
import { confirmWaitlist, joinWaitlist } from "@/app/contact/actions";
import { Turnstile } from "@/components/Turnstile";
import { submitWhenComplete } from "@/components/auth/fields";

type Step =
  { kind: "ask" } | { kind: "email" } | { kind: "code"; phone: string } | { kind: "done" };

const inputClass =
  "min-h-12 min-w-0 flex-1 rounded-control border border-line-input bg-surface px-3.5 text-body focus:border-ink focus:outline-none";
const buttonClass =
  "flex h-12 items-center rounded-chip bg-ink px-6 font-semibold text-surface hover:bg-ink-hover disabled:opacity-60";

/**
 * "Tell me when it's ready" on /app. Double opt-in: an email gets a confirm link (/app/confirm), a mobile number
 * a 6-digit code to type here. Only confirmed entries get the launch notice.
 */
export function WaitlistForm({ locale, siteKey }: { locale: Locale; siteKey: string }) {
  const id = useId();
  const [value, setValue] = useState("");
  const [code, setCode] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: "ask" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fail = (c: string) =>
    setError(
      c === "contact_required" ? t(locale, "contact.contactInvalid") : errorMessage(locale, c),
    );

  if (step.kind === "done")
    return (
      <p role="status" className="font-semibold text-available">
        {t(locale, "app.notify.done")}
      </p>
    );
  if (step.kind === "email")
    return (
      <p role="status" className="font-semibold text-ink">
        {t(locale, "app.notify.checkEmail")}
      </p>
    );

  const alert = error && (
    <p role="alert" className="text-small text-danger">
      {error}
    </p>
  );

  if (step.kind === "code")
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setError(null);
            const r = await confirmWaitlist({ phone: step.phone, code: code.trim() });
            if (r.ok) setStep({ kind: "done" });
            else fail(r.code);
          });
        }}
      >
        <label htmlFor={`${id}-code`} className="font-semibold">
          {t(locale, "app.notify.code")}
        </label>
        <span className="text-small text-ink-muted">{t(locale, "app.notify.codeSent")}</span>
        <div className="flex flex-wrap gap-2">
          <input
            id={`${id}-code`}
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            value={code}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "");
              setCode(v);
              if (v !== code) submitWhenComplete(e.currentTarget, v);
            }}
            className={inputClass}
          />
          <button type="submit" disabled={pending || code.length !== 6} className={buttonClass}>
            {t(locale, "app.notify.confirm")}
          </button>
        </div>
        {alert}
      </form>
    );

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const r = await joinWaitlist(value, locale, token);
          if (!r.ok) return fail(r.code);
          setStep(
            r.confirmBy === "sms_code" && r.phone
              ? { kind: "code", phone: r.phone }
              : { kind: "email" },
          );
        });
      }}
    >
      <label htmlFor={`${id}-c`} className="font-semibold">
        {t(locale, "contact.contact")}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={`${id}-c`}
          required
          maxLength={254}
          inputMode="email"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={inputClass}
        />
        <button type="submit" disabled={pending || !token} className={buttonClass}>
          {t(locale, "app.notify.cta")}
        </button>
      </div>
      <Turnstile siteKey={siteKey} onToken={setToken} locale={locale} />
      {alert}
      <p className="text-small text-ink-muted">{t(locale, "app.notify.optIn")}</p>
      <p className="text-small text-ink-muted">{t(locale, "contact.privacy")}</p>
    </form>
  );
}

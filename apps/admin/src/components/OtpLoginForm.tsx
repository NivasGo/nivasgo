"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { requestOtpAction, verifyOtpAction, type ActionResult } from "@/app/login/actions";
import { submitWhenComplete } from "@/lib/code-input";

/** Phone -> 6-digit code -> logged in. Tokens are set as httpOnly cookies by the server action. */
export function OtpLoginForm({ locale, next }: { locale: Locale; next?: string }) {
  const router = useRouter();
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const fail = (r: ActionResult) => {
    if (!r.ok) setError(errorMessage(locale, r.code, r.retryAfter));
  };

  const send = () =>
    start(async () => {
      setError(null);
      const r = await requestOtpAction(phone, locale);
      if (r.ok) setStep("code");
      else fail(r);
    });

  const verify = () =>
    start(async () => {
      setError(null);
      const r = await verifyOtpAction(phone, code, terms, locale);
      if (r.ok) {
        router.push(r.next ?? next ?? "/dashboard");
        router.refresh();
      } else fail(r);
    });

  const input = "h-11 rounded-control border border-line-input px-3 text-body text-ink";
  const primary =
    "h-11 rounded-chip bg-ink px-4 text-body font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover";

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (step === "phone") send();
        else verify();
      }}
    >
      {step === "phone" ? (
        <>
          <label className="flex flex-col gap-1 text-small font-medium text-ink-muted">
            {tr("login.phone")}
            <span className="flex items-center gap-2">
              <span className="text-body text-ink">+91</span>
              <input
                className={`${input} flex-1`}
                inputMode="tel"
                autoComplete="tel-national"
                maxLength={14}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="98765 43210"
                required
              />
            </span>
          </label>
          <button type="submit" className={primary} disabled={pending}>
            {tr("login.sendOtp")}
          </button>
        </>
      ) : (
        <>
          <p className="text-small text-ink-muted">
            {tr("login.codeSent", { phone: `+91 ${phone}` })}
          </p>
          <label className="flex flex-col gap-1 text-small font-medium text-ink-muted">
            {tr("login.code")}
            <input
              className={`${input} tracking-[0.3em]`}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              value={code}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "");
                setCode(v);
                if (v !== code && terms) submitWhenComplete(e.currentTarget, v);
              }}
              required
            />
          </label>
          <label className="flex min-h-11 items-start gap-2 text-small text-ink">
            <input
              type="checkbox"
              className="mt-0.5 size-5"
              checked={terms}
              onChange={(e) => setTerms(e.target.checked)}
            />
            {tr("login.acceptTerms")}
          </label>
          <button type="submit" className={primary} disabled={pending || code.length !== 6}>
            {tr("login.verify")}
          </button>
          <div className="flex justify-between text-small">
            <button type="button" className="min-h-11 text-ink" onClick={() => setStep("phone")}>
              {tr("login.changeNumber")}
            </button>
            <button type="button" className="min-h-11 text-ink" onClick={send} disabled={pending}>
              {tr("login.resend")}
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="rounded-control bg-danger-bg px-3 py-2 text-small text-danger">
          {error}
        </p>
      )}
    </form>
  );
}

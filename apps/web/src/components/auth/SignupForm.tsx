"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { sendCodeAction, verifyCodeAction } from "@/app/login/actions";
import {
  CodeField,
  EmailField,
  ErrorNote,
  MobileField,
  NameField,
  PasswordField,
  TermsField,
  ui,
} from "@/components/auth/fields";

/**
 * Sign up: name and mobile (verified with a code on this screen); an email comes with a password (optional
 * for tenants; owners give both). A number that already has an account just logs in. When an email is
 * given the next screen says "Check your email" whatever happened (a verify link, or "you already have an
 * account" if the address belongs to another account), so nothing is revealed here.
 */
export function SignupForm({
  locale,
  next,
  audience = "tenant",
}: {
  locale: Locale;
  next?: string;
  audience?: "tenant" | "owner";
}) {
  const router = useRouter();
  const owner = audience === "owner";
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [checkEmail, setCheckEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = () =>
    start(async () => {
      setError(null);
      if (!terms) return setError(errorMessage(locale, "terms_not_accepted"));
      if (email && !password) return setError(errorMessage(locale, "password_required"));
      const r = await sendCodeAction(phone, locale);
      if (r.ok) setSent(true);
      else setError(errorMessage(locale, r.code, r.retryAfter));
    });

  const destination = (to?: string) =>
    next ?? (owner && to !== "/owner" ? "/list-your-pg" : (to ?? "/"));

  const verify = () =>
    start(async () => {
      setError(null);
      const r = await verifyCodeAction({
        phone,
        code,
        acceptTerms: terms,
        language: locale,
        profile: { name, email: email || undefined, password: email ? password : undefined },
      });
      if (!r.ok) return setError(errorMessage(locale, r.code, r.retryAfter));
      const to = destination("next" in r ? r.next : undefined);
      if (email) return setCheckEmail(to);
      router.push(to);
      router.refresh();
    });

  if (checkEmail) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <h2 className="text-[18px] font-bold">{t(locale, "signup.checkEmail")}</h2>
        <p className="text-ink-700">{t(locale, "signup.checkEmailText", { email })}</p>
        <button
          type="button"
          className={ui.primary}
          onClick={() => {
            router.push(checkEmail);
            router.refresh();
          }}
        >
          {t(locale, "signup.continue")}
        </button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (sent) verify();
        else send();
      }}
    >
      <NameField locale={locale} value={name} onChange={setName} />
      <MobileField locale={locale} value={phone} onChange={setPhone} disabled={sent} />
      <EmailField
        locale={locale}
        value={email}
        onChange={setEmail}
        required={owner}
        label={owner ? "auth.emailLabel" : "signup.emailOptional"}
        disabled={sent}
      />
      {(owner || email) && (
        <PasswordField locale={locale} value={password} onChange={setPassword} isNew />
      )}
      {owner && <p className="text-caption text-ink-600">{t(locale, "signup.ownerEmailHelp")}</p>}
      <TermsField locale={locale} checked={terms} onChange={setTerms} />
      {sent ? (
        <>
          <p role="status" className="text-caption text-ink-600">
            {t(locale, "login.codeSent", { phone: `+91 ${phone}` })}
          </p>
          <CodeField locale={locale} value={code} onChange={setCode} />
          <button type="submit" className={ui.primary} disabled={pending || code.length !== 6}>
            {t(locale, "login.verify")}
          </button>
          <div className="flex justify-between text-caption">
            <button
              type="button"
              className={ui.link}
              onClick={() => {
                setSent(false);
                setCode("");
              }}
            >
              {t(locale, "login.changeNumber")}
            </button>
            <button type="button" className={ui.link} onClick={send} disabled={pending}>
              {t(locale, "login.resend")}
            </button>
          </div>
        </>
      ) : (
        <button type="submit" className={ui.primary} disabled={pending || name.trim().length < 2}>
          {t(locale, "login.sendOtp")}
        </button>
      )}
      <ErrorNote message={error} />
    </form>
  );
}

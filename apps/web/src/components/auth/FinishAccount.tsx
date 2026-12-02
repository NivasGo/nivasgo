"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { finishAccountAction, sendCodeAction } from "@/app/login/actions";
import {
  CodeField,
  EmailField,
  ErrorNote,
  MobileField,
  NameField,
  TermsField,
  ui,
} from "@/components/auth/fields";

export type Finish = {
  token: string;
  verified: "phone" | "email";
  needs: ("name" | "phone")[];
  /** The number or address just verified, as the person typed it. */
  shown: string;
};

/**
 * "Finish creating your account" after a verified code for an identifier with no account: a name; a
 * mobile number with its code when it started from an email; and, for owners, an email (it gets a code
 * and link; a listing goes live only once it is verified).
 */
export function FinishAccount({
  locale,
  finish,
  audience,
  onDone,
}: {
  locale: Locale;
  finish: Finish;
  audience: "tenant" | "owner";
  onDone: (next?: string) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneCode, setPhoneCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const needsPhone = finish.needs.includes("phone");
  const askEmail = finish.verified === "phone";

  const sendPhoneCode = () =>
    start(async () => {
      setError(null);
      const r = await sendCodeAction({ phone }, locale);
      if (r.ok) setCodeSent(true);
      else setError(errorMessage(locale, r.code, r.retryAfter));
    });

  const submit = () =>
    start(async () => {
      setError(null);
      if (!terms) {
        setError(errorMessage(locale, "terms_not_accepted"));
        return;
      }
      const r = await finishAccountAction({
        token: finish.token,
        name,
        email: askEmail && email ? email : undefined,
        phone: needsPhone ? phone : undefined,
        phoneCode: needsPhone ? phoneCode : undefined,
        acceptTerms: terms,
        language: locale,
      });
      if (r.ok) onDone("next" in r ? r.next : undefined);
      else setError(errorMessage(locale, r.code, r.retryAfter));
    });

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (needsPhone && !codeSent) sendPhoneCode();
        else submit();
      }}
    >
      <h2 className="text-[18px] font-bold">{t(locale, "finish.title")}</h2>
      <p className="text-caption text-ink-600">
        {t(locale, "finish.verified", { id: finish.shown })}
      </p>
      <NameField locale={locale} value={name} onChange={setName} />
      {askEmail && (
        <EmailField
          locale={locale}
          value={email}
          onChange={setEmail}
          required={audience === "owner"}
          label={audience === "owner" ? "auth.emailLabel" : "signup.emailOptional"}
        />
      )}
      {needsPhone && (
        <>
          <p className="text-caption text-ink-600">{t(locale, "finish.addMobile")}</p>
          <MobileField locale={locale} value={phone} onChange={setPhone} disabled={codeSent} />
          {codeSent && (
            <>
              <p role="status" className="text-caption text-ink-600">
                {t(locale, "login.codeSent", { phone: `+91 ${phone}` })}
              </p>
              <CodeField locale={locale} value={phoneCode} onChange={setPhoneCode} />
            </>
          )}
        </>
      )}
      <TermsField locale={locale} checked={terms} onChange={setTerms} />
      {needsPhone && !codeSent ? (
        <button type="submit" className={ui.primary} disabled={pending || name.trim().length < 2}>
          {t(locale, "login.sendOtp")}
        </button>
      ) : (
        <button
          type="submit"
          className={ui.primary}
          disabled={pending || name.trim().length < 2 || (needsPhone && phoneCode.length !== 6)}
        >
          {t(locale, "finish.submit")}
        </button>
      )}
      <ErrorNote message={error} />
    </form>
  );
}

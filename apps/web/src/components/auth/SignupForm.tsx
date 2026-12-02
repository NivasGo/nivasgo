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
  TermsField,
  ui,
} from "@/components/auth/fields";

/**
 * Sign up: name, mobile, email; the mobile is verified with a code on the same screen. If the number
 * already has an account this simply logs in (same response either way). The email gets a code and
 * link (tenants may verify it later; owners need it verified before a listing goes live).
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
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [terms, setTerms] = useState(false);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = () =>
    start(async () => {
      setError(null);
      if (!terms) {
        setError(errorMessage(locale, "terms_not_accepted"));
        return;
      }
      const r = await sendCodeAction({ phone }, locale);
      if (r.ok) setSent(true);
      else setError(errorMessage(locale, r.code, r.retryAfter));
    });

  const verify = () =>
    start(async () => {
      setError(null);
      const r = await verifyCodeAction({
        target: { phone },
        code,
        acceptTerms: terms,
        language: locale,
        profile: { name, email: email || undefined },
      });
      if (!r.ok) {
        setError(errorMessage(locale, r.code, r.retryAfter));
        return;
      }
      const to = "next" in r ? r.next : undefined;
      // Owners continue straight to adding their PG; existing owners land in the console.
      router.push(
        next ?? (audience === "owner" && to !== "/owner" ? "/list-your-pg" : (to ?? "/")),
      );
      router.refresh();
    });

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
        required={audience === "owner"}
        label={audience === "owner" ? "auth.emailLabel" : "signup.emailOptional"}
      />
      {audience === "owner" && (
        <p className="text-caption text-ink-600">{t(locale, "signup.ownerEmailHelp")}</p>
      )}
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

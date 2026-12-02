"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  passwordLoginAction,
  sendCodeAction,
  verifyCodeAction,
  type ActionResult,
} from "@/app/login/actions";
import { FinishAccount } from "@/components/auth/FinishAccount";
import {
  ChannelChoice,
  CodeField,
  EmailField,
  ErrorNote,
  MobileField,
  PasswordField,
  TermsField,
  ui,
} from "@/components/auth/fields";

/**
 * Log in: "Mobile | Email". Mobile: a 6-digit code ("We've sent a code", never whether an account
 * exists); a number with no account goes on to "Finish creating your account". Email: email + password;
 * anything wrong is "Email or password is incorrect". Tokens become httpOnly cookies on the server.
 */
export function LoginForm({
  locale,
  next,
  audience = "tenant",
}: {
  locale: Locale;
  next?: string;
  audience?: "tenant" | "owner";
}) {
  const router = useRouter();
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const [channel, setChannel] = useState<"phone" | "email">("phone");
  const [step, setStep] = useState<"id" | "code">("id");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [askTerms, setAskTerms] = useState(false);
  const [terms, setTerms] = useState(false);
  const [finish, setFinish] = useState<{ token: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const fail = (r: ActionResult) => {
    if (r.ok) return;
    if (r.code === "terms_not_accepted") setAskTerms(true);
    setError(errorMessage(locale, r.code, r.retryAfter));
  };
  const go = (to?: string) => {
    router.push(next ?? to ?? (audience === "owner" ? "/owner" : "/"));
    router.refresh();
  };

  const send = () =>
    start(async () => {
      setError(null);
      const r = await sendCodeAction(phone, locale);
      if (r.ok) setStep("code");
      else fail(r);
    });

  const verify = () =>
    start(async () => {
      setError(null);
      const r = await verifyCodeAction({ phone, code, acceptTerms: terms, language: locale });
      if (!r.ok) return fail(r);
      if ("finish" in r) setFinish(r.finish);
      else go(r.next);
    });

  const passwordLogin = () =>
    start(async () => {
      setError(null);
      const r = await passwordLoginAction(email, password);
      if (r.ok && !("finish" in r)) go(r.next);
      else fail(r);
    });

  if (finish) {
    return (
      <FinishAccount
        locale={locale}
        token={finish.token}
        shown={`+91 ${phone}`}
        audience={audience}
        onDone={go}
      />
    );
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (channel === "email") passwordLogin();
        else if (step === "id") send();
        else verify();
      }}
    >
      {step === "id" && (
        <ChannelChoice
          locale={locale}
          value={channel}
          onChange={(c) => {
            setChannel(c);
            setError(null);
          }}
        />
      )}
      {channel === "email" ? (
        <>
          <EmailField locale={locale} value={email} onChange={setEmail} />
          <PasswordField locale={locale} value={password} onChange={setPassword} />
          <button type="submit" className={ui.primary} disabled={pending}>
            {tr("login")}
          </button>
          <Link href="/forgot-password" className="flex min-h-11 items-center self-start">
            {tr("password.forgot")}
          </Link>
        </>
      ) : step === "id" ? (
        <>
          <MobileField locale={locale} value={phone} onChange={setPhone} />
          <button type="submit" className={ui.primary} disabled={pending}>
            {tr("login.sendOtp")}
          </button>
        </>
      ) : (
        <>
          <p role="status" className="text-caption text-ink-600">
            {tr("login.codeSent", { phone: `+91 ${phone}` })}
          </p>
          <CodeField locale={locale} value={code} onChange={setCode} />
          {askTerms && <TermsField locale={locale} checked={terms} onChange={setTerms} />}
          <button type="submit" className={ui.primary} disabled={pending || code.length !== 6}>
            {tr("login.verify")}
          </button>
          <div className="flex justify-between text-caption">
            <button
              type="button"
              className={ui.link}
              onClick={() => {
                setStep("id");
                setCode("");
              }}
            >
              {tr("login.changeNumber")}
            </button>
            <button type="button" className={ui.link} onClick={send} disabled={pending}>
              {tr("login.resend")}
            </button>
          </div>
        </>
      )}
      <ErrorNote message={error} />
    </form>
  );
}

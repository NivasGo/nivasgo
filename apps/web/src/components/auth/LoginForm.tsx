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
  FieldError,
  MobileField,
  PasswordField,
  ResendCode,
  TermsField,
  fieldFor,
  ui,
  validMobile,
  type FieldName,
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
  const [error, setError] = useState<{ field: FieldName; message: string } | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [pending, start] = useTransition();
  const errorFor = (f: FieldName) => (error?.field === f ? error.message : null);

  const fail = (r: ActionResult) => {
    if (r.ok) return;
    if (r.code === "terms_not_accepted") setAskTerms(true);
    const field = fieldFor(r.code);
    setError({
      field: channel === "email" && field === "code" ? "password" : field,
      message: errorMessage(locale, r.code, r.retryAfter),
    });
  };
  const go = (to?: string) => {
    router.push(next ?? to ?? (audience === "owner" ? "/owner" : "/"));
    router.refresh();
  };

  const send = () =>
    start(async () => {
      setError(null);
      const r = await sendCodeAction(phone, locale);
      if (r.ok) {
        setStep("code");
        setSentAt(Date.now());
      } else fail(r);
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
          <EmailField locale={locale} value={email} onChange={setEmail} error={errorFor("email")} />
          <div className="flex flex-col gap-1">
            <PasswordField locale={locale} value={password} onChange={setPassword} />
            <FieldError message={errorFor("password")} />
            <Link
              href="/forgot-password"
              className="flex min-h-11 items-center self-end text-small font-semibold"
            >
              {tr("password.forgot")}
            </Link>
          </div>
          <button
            type="submit"
            className={ui.primary}
            disabled={pending || !email.includes("@") || !password}
          >
            {!email.includes("@")
              ? tr("auth.need.email")
              : !password
                ? tr("auth.need.password")
                : tr("login")}
          </button>
        </>
      ) : step === "id" ? (
        <>
          <MobileField
            locale={locale}
            value={phone}
            onChange={setPhone}
            error={errorFor("phone")}
          />
          <button type="submit" className={ui.primary} disabled={pending || !validMobile(phone)}>
            {validMobile(phone) ? tr("login.sendOtp") : tr("auth.need.phone")}
          </button>
        </>
      ) : (
        <>
          <p role="status" className="text-small text-ink-muted">
            {tr("login.codeSent", { phone: `+91 ${phone}` })}
          </p>
          <CodeField locale={locale} value={code} onChange={setCode} error={errorFor("code")} />
          {askTerms && (
            <TermsField
              locale={locale}
              checked={terms}
              onChange={setTerms}
              error={errorFor("terms")}
            />
          )}
          <button type="submit" className={ui.primary} disabled={pending || code.length !== 6}>
            {code.length === 6 ? tr("login.verify") : tr("auth.need.code")}
          </button>
          <div className="flex items-center justify-between text-small">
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
            <ResendCode locale={locale} sentAt={sentAt} onResend={send} disabled={pending} />
          </div>
        </>
      )}
      <ErrorNote message={errorFor("form")} />
    </form>
  );
}

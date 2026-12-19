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
import { useTurnstile } from "@/components/Turnstile";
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
 * Log in with email + password (docs/adr/0036). Only while mobile login is on (`mobileLogin`, from GET
 * /v1/auth/options) is there "Mobile | Email" (docs/adr/0022, amended 2026-12-05). Mobile: mobile + password, which sends
 * no SMS; "Use a code instead" sends a 6-digit code ("We've sent a code", never whether an account
 * exists), and a number with no account goes on to "Finish creating your account". Email: email +
 * password. Anything wrong is "Mobile number (Email) or password is incorrect". Tokens become httpOnly
 * cookies on the server. Password login carries a Cloudflare Turnstile token (`siteKey`).
 */
export function LoginForm({
  locale,
  next,
  audience = "tenant",
  mobileLogin = false,
  siteKey = null,
}: {
  locale: Locale;
  next?: string;
  audience?: "tenant" | "owner";
  /** MOBILE_LOGIN_ENABLED: offer the Mobile tab (mobile + password, or a code). */
  mobileLogin?: boolean;
  /** Turnstile site key for the bot check on password login (TURNSTILE_SITE_KEY). */
  siteKey?: string | null;
}) {
  const router = useRouter();
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const [channel, setChannel] = useState<"phone" | "email">(mobileLogin ? "phone" : "email");
  // The Mobile tab: a password first; a code is the fallback (and the way in for a new number).
  const [withCode, setWithCode] = useState(false);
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
  const captcha = useTurnstile(siteKey, locale);
  const errorFor = (f: FieldName) => (error?.field === f ? error.message : null);

  const fail = (r: ActionResult) => {
    if (r.ok) return;
    if (r.code === "terms_not_accepted") setAskTerms(true);
    const field = fieldFor(r.code);
    const byPassword = channel === "email" || !withCode;
    setError({
      field: byPassword && field === "code" ? "password" : field,
      message:
        channel === "phone" && r.code === "login_failed"
          ? tr("login.mobilePasswordIncorrect")
          : errorMessage(locale, r.code, r.retryAfter),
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
      const r = await passwordLoginAction(
        channel === "phone" ? { phone } : { email },
        password,
        captcha.token,
      );
      captcha.reset();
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
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (channel === "email" || !withCode) passwordLogin();
        else if (step === "id") send();
        else verify();
      }}
    >
      {step === "id" && mobileLogin && (
        <ChannelChoice
          locale={locale}
          value={channel}
          onChange={(c) => {
            setChannel(c);
            setWithCode(false);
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
              href="/forgot-password?via=email"
              className="flex min-h-11 items-center self-end text-small font-semibold"
            >
              {tr("password.forgot")}
            </Link>
          </div>
          {captcha.widget}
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
          {captcha.note}
        </>
      ) : !withCode ? (
        <>
          <MobileField
            locale={locale}
            value={phone}
            onChange={setPhone}
            error={errorFor("phone")}
          />
          <div className="flex flex-col gap-1">
            <PasswordField locale={locale} value={password} onChange={setPassword} />
            <FieldError message={errorFor("password")} />
            <Link
              href="/forgot-password?via=mobile"
              className="flex min-h-11 items-center self-end text-small font-semibold"
            >
              {tr("password.forgot")}
            </Link>
          </div>
          {captcha.widget}
          <button
            type="submit"
            className={ui.primary}
            disabled={pending || !validMobile(phone) || !password}
          >
            {!validMobile(phone)
              ? tr("auth.need.phone")
              : !password
                ? tr("auth.need.password")
                : tr("login")}
          </button>
          {captcha.note}
          <p className="text-center text-small text-ink-muted">{tr("login.noPasswordYet")}</p>
          <button
            type="button"
            className={ui.secondary}
            onClick={() => {
              setWithCode(true);
              setError(null);
            }}
          >
            {tr("login.useCode")}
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
          <button
            type="button"
            className={`${ui.link} self-center text-small`}
            onClick={() => {
              setWithCode(false);
              setError(null);
            }}
          >
            {tr("login.usePassword")}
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

"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  sendCodeAction,
  verifyCodeAction,
  type ActionResult,
  type Target,
} from "@/app/login/actions";
import { FinishAccount, type Finish } from "@/components/auth/FinishAccount";
import {
  ChannelChoice,
  CodeField,
  EmailField,
  ErrorNote,
  MobileField,
  TermsField,
  ui,
} from "@/components/auth/fields";

/**
 * Log in: "Mobile | Email", then a 6-digit code. It always says "We've sent a code" (never whether an
 * account exists). A verified identifier without an account goes on to "Finish creating your account".
 * Tokens are set as httpOnly cookies by the server action.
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
  const [code, setCode] = useState("");
  const [askTerms, setAskTerms] = useState(false);
  const [terms, setTerms] = useState(false);
  const [finish, setFinish] = useState<Finish | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const target: Target = channel === "phone" ? { phone } : { email };
  const shown = channel === "phone" ? `+91 ${phone}` : email;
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
      const r = await sendCodeAction(target, locale);
      if (r.ok) setStep("code");
      else fail(r);
    });

  const verify = () =>
    start(async () => {
      setError(null);
      const r = await verifyCodeAction({ target, code, acceptTerms: terms, language: locale });
      if (!r.ok) return fail(r);
      if ("finish" in r) setFinish({ ...r.finish, shown });
      else go(r.next);
    });

  if (finish) {
    return <FinishAccount locale={locale} finish={finish} audience={audience} onDone={go} />;
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (step === "id") send();
        else verify();
      }}
    >
      {step === "id" ? (
        <>
          <ChannelChoice
            locale={locale}
            value={channel}
            onChange={(c) => {
              setChannel(c);
              setError(null);
            }}
          />
          {channel === "phone" ? (
            <MobileField locale={locale} value={phone} onChange={setPhone} />
          ) : (
            <EmailField locale={locale} value={email} onChange={setEmail} />
          )}
          <button type="submit" className={ui.primary} disabled={pending}>
            {tr("login.sendOtp")}
          </button>
        </>
      ) : (
        <>
          <p role="status" className="text-caption text-ink-600">
            {tr("login.codeSent", { phone: shown })}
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
              {tr(channel === "phone" ? "login.changeNumber" : "auth.changeEmail")}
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

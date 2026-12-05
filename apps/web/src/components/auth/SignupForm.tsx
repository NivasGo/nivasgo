"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { sendCodeAction, verifyCodeAction } from "@/app/login/actions";
import {
  CodeField,
  EmailField,
  ErrorNote,
  FieldError,
  MobileField,
  NameField,
  PasswordField,
  ResendCode,
  TermsField,
  fieldFor,
  ui,
  validMobile,
  type FieldName,
} from "@/components/auth/fields";

type Audience = "tenant" | "owner";

const CHOICES: { value: Audience; title: MessageKey; text: MessageKey; icon: string }[] = [
  {
    value: "tenant",
    title: "auth.choose.tenant",
    text: "auth.choose.tenantText",
    icon: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  },
  {
    value: "owner",
    title: "auth.choose.owner",
    text: "auth.choose.ownerText",
    icon: "M4 20V10l8-6 8 6v10h-5v-6H9v6z",
  },
];

/**
 * Sign up. First a choice of two cards ("I'm looking for a place" / "I own a property") unless the page
 * fixes it (/owner/signup). Then name and mobile (verified with ONE code here: six boxes, paste works, a
 * new code after 30 seconds) and a password to log in with from then on (owners must; tenants may skip
 * it and log in with codes); an email comes with a password (optional for tenants; owners give both);
 * one consent line. A number that already has an account just logs in. When an email is given the next
 * screen says "Check your email" whatever happened, so nothing is revealed here. Errors show under their
 * field; a disabled button says what is missing.
 */
export function SignupForm({
  locale,
  next,
  audience,
}: {
  locale: Locale;
  next?: string;
  /** Fixed by the page (/owner/signup); otherwise the person chooses first. */
  audience?: Audience;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Audience | null>(audience ?? null);
  const owner = chosen === "owner";
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [checkEmail, setCheckEmail] = useState<string | null>(null);
  const [error, setError] = useState<{ field: FieldName; message: string } | null>(null);
  const [pending, start] = useTransition();
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const errorFor = (f: FieldName) => (error?.field === f ? error.message : null);
  const fail = (code: string, retryAfter?: number) =>
    setError({ field: fieldFor(code), message: errorMessage(locale, code, retryAfter) });

  const send = () =>
    start(async () => {
      setError(null);
      if (!terms) return fail("terms_not_accepted");
      if ((owner || email) && !password) return fail("password_required");
      const r = await sendCodeAction(phone, locale);
      if (r.ok) {
        setSent(true);
        setSentAt(Date.now());
      } else fail(r.code, r.retryAfter);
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
        profile: { name, email: email || undefined, password: password || undefined },
      });
      if (!r.ok) return fail(r.code, r.retryAfter);
      const to = destination("next" in r ? r.next : undefined);
      if (email) return setCheckEmail(to);
      router.push(to);
      router.refresh();
    });

  if (checkEmail) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <h2 className="font-body text-lead font-semibold">{tr("signup.checkEmail")}</h2>
        <p className="text-ink-muted">{tr("signup.checkEmailText", { email })}</p>
        <button
          type="button"
          className={ui.primary}
          onClick={() => {
            router.push(checkEmail);
            router.refresh();
          }}
        >
          {tr("signup.continue")}
        </button>
      </div>
    );
  }

  if (!chosen) {
    return (
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-lead text-ink-muted">{tr("auth.choose.title")}</legend>
        {CHOICES.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => setChosen(c.value)}
            className="flex items-start gap-4 rounded-card border border-line-input bg-surface p-5 text-left hover:border-ink hover:bg-surface-subtle"
          >
            <span className="flex size-11 flex-none items-center justify-center rounded-chip bg-surface-subtle text-ink">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              >
                <path d={c.icon} />
              </svg>
            </span>
            <span className="flex flex-col gap-1">
              <span className="text-lead font-semibold">{tr(c.title)}</span>
              <span className="text-ink-muted">{tr(c.text)}</span>
            </span>
          </button>
        ))}
      </fieldset>
    );
  }

  // What is still missing, in order: shown on the disabled button.
  const missing: MessageKey | null =
    name.trim().length < 2
      ? "auth.need.name"
      : !validMobile(phone)
        ? "auth.need.phone"
        : owner && !email.includes("@")
          ? "auth.need.email"
          : (owner || email) && !password
            ? "auth.need.password"
            : !terms
              ? "auth.need.terms"
              : null;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (sent) verify();
        else send();
      }}
    >
      {!audience && (
        <p className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
          {tr(owner ? "auth.choose.owner" : "auth.choose.tenant")}
          <button
            type="button"
            className={`${ui.link} text-small`}
            disabled={sent}
            onClick={() => setChosen(null)}
          >
            {tr("auth.choose.change")}
          </button>
        </p>
      )}
      <NameField locale={locale} value={name} onChange={setName} />
      <MobileField
        locale={locale}
        value={phone}
        onChange={setPhone}
        disabled={sent}
        error={errorFor("phone")}
      />
      <EmailField
        locale={locale}
        value={email}
        onChange={setEmail}
        required={owner}
        label={owner ? "auth.emailLabel" : "signup.emailOptional"}
        disabled={sent}
        error={errorFor("email")}
      />
      {/* One code proves the mobile; the password is how they log in from then on (no more SMS). */}
      <div className="flex flex-col gap-1">
        <PasswordField
          locale={locale}
          value={password}
          onChange={setPassword}
          isNew
          required={owner || !!email}
          label={owner || email ? "password" : "signup.passwordOptional"}
          help={owner ? "signup.passwordHelpOwner" : "signup.passwordHelpTenant"}
        />
        <FieldError message={errorFor("password")} />
      </div>
      {owner && <p className="text-small text-ink-muted">{tr("signup.ownerEmailHelp")}</p>}
      <TermsField locale={locale} checked={terms} onChange={setTerms} error={errorFor("terms")} />
      {sent ? (
        <>
          <p role="status" className="text-small text-ink-muted">
            {tr("login.codeSent", { phone: `+91 ${phone}` })}
          </p>
          <CodeField locale={locale} value={code} onChange={setCode} error={errorFor("code")} />
          <button type="submit" className={ui.primary} disabled={pending || code.length !== 6}>
            {code.length === 6 ? tr("login.verify") : tr("auth.need.code")}
          </button>
          <div className="flex items-center justify-between text-small">
            <button
              type="button"
              className={ui.link}
              onClick={() => {
                setSent(false);
                setCode("");
              }}
            >
              {tr("login.changeNumber")}
            </button>
            <ResendCode locale={locale} sentAt={sentAt} onResend={send} disabled={pending} />
          </div>
        </>
      ) : (
        <button type="submit" className={ui.primary} disabled={pending || missing !== null}>
          {missing ? tr(missing) : tr("login.sendOtp")}
        </button>
      )}
      <ErrorNote message={errorFor("form")} />
    </form>
  );
}

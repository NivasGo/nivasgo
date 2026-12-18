"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { signUpAction } from "@/app/login/actions";
import { useTurnstile } from "@/components/Turnstile";
import {
  EmailField,
  ErrorNote,
  FieldError,
  MobileField,
  NameField,
  PasswordField,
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
 * Sign up (docs/adr/0036 §4). First a choice of two cards ("I'm looking for a place" / "I own a property") unless
 * the page fixes it (/owner/signup). Then name, email (the login), mobile (a contact for owners, not for logging
 * in), a password, and for owners "Property name or legal name"; one consent line. No SMS. The next screen says
 * "Check your email" whatever happened (a new account is signed in; an email that already has one is told by
 * email instead), so nothing is revealed here. Errors show under their field; a disabled button says what is
 * missing. A Cloudflare Turnstile check (`siteKey`) goes with the form.
 */
export function SignupForm({
  locale,
  next,
  audience,
  siteKey = null,
}: {
  locale: Locale;
  next?: string;
  /** Fixed by the page (/owner/signup); otherwise the person chooses first. */
  audience?: Audience;
  /** Turnstile site key (TURNSTILE_SITE_KEY). */
  siteKey?: string | null;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Audience | null>(audience ?? null);
  const owner = chosen === "owner";
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [business, setBusiness] = useState("");
  const [terms, setTerms] = useState(false);
  const [checkEmail, setCheckEmail] = useState<string | null>(null);
  const [error, setError] = useState<{ field: FieldName; message: string } | null>(null);
  const [pending, start] = useTransition();
  const captcha = useTurnstile(siteKey);
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const errorFor = (f: FieldName) => (error?.field === f ? error.message : null);
  const fail = (code: string, retryAfter?: number) =>
    setError({ field: fieldFor(code), message: errorMessage(locale, code, retryAfter) });

  const submit = () =>
    start(async () => {
      setError(null);
      if (!terms) return fail("terms_not_accepted");
      const r = await signUpAction({
        name,
        email,
        phone,
        password,
        acceptTerms: terms,
        language: locale,
        businessName: owner ? business : undefined,
        turnstileToken: captcha.token,
      });
      captcha.reset();
      if (!r.ok) return fail(r.code, r.retryAfter);
      // Signed in (a new account) or not (the email already has one): the same screen either way.
      const to = "next" in r && r.next ? r.next : undefined;
      setCheckEmail(next ?? (owner && to !== "/owner" ? "/list-your-pg" : (to ?? "/")));
      router.refresh();
    });

  if (checkEmail) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <h2 className="font-body text-lead font-semibold">{tr("signup.checkEmail")}</h2>
        <p className="text-ink-muted">{tr("signup.checkEmailText", { email: email.trim() })}</p>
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
      : !email.includes("@")
        ? "auth.need.email"
        : !validMobile(phone)
          ? "auth.need.phone"
          : !password
            ? "auth.need.password"
            : owner && business.trim().length < 3
              ? "auth.need.businessName"
              : !terms
                ? "auth.need.terms"
                : null;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!audience && (
        <p className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
          {tr(owner ? "auth.choose.owner" : "auth.choose.tenant")}
          <button type="button" className={`${ui.link} text-small`} onClick={() => setChosen(null)}>
            {tr("auth.choose.change")}
          </button>
        </p>
      )}
      <NameField locale={locale} value={name} onChange={setName} />
      <EmailField locale={locale} value={email} onChange={setEmail} error={errorFor("email")} />
      <div className="flex flex-col gap-1">
        <MobileField locale={locale} value={phone} onChange={setPhone} error={errorFor("phone")} />
        <p className="text-small text-ink-muted">{tr("signup.mobileHelp")}</p>
      </div>
      <div className="flex flex-col gap-1">
        <PasswordField
          locale={locale}
          value={password}
          onChange={setPassword}
          isNew
          help="signup.passwordHelpEmail"
        />
        <FieldError message={errorFor("password")} />
      </div>
      {owner && (
        <label className={ui.label}>
          {tr("signup.businessName")}
          <span className="text-small text-ink-muted">{tr("signup.businessNameHelp")}</span>
          <input
            className={ui.input}
            autoComplete="organization"
            minLength={3}
            maxLength={80}
            value={business}
            onChange={(e) => setBusiness(e.target.value)}
            required
          />
        </label>
      )}
      <TermsField locale={locale} checked={terms} onChange={setTerms} error={errorFor("terms")} />
      {captcha.widget}
      <button type="submit" className={ui.primary} disabled={pending || missing !== null}>
        {missing ? tr(missing) : tr("signup.create")}
      </button>
      <ErrorNote message={errorFor("form")} />
    </form>
  );
}

"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { Field } from "@/components/Field";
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

const CHOICES: { value: Audience; title: MessageKey; text: MessageKey }[] = [
  { value: "tenant", title: "signup.tenantShort", text: "signup.tenantShortText" },
  { value: "owner", title: "signup.ownerShort", text: "signup.ownerShortText" },
];

/**
 * Sign up (docs/adr/0036 §4; layout approved 2026-12-19). A two-way choice at the top ("Looking for a place" /
 * "Property owner"; /owner/signup opens on owner), then name, email (the login), mobile (a contact for owners, not for logging
 * in), a password, and for owners "Property name or legal name"; one consent line. No SMS. The next screen says
 * "Check your email" whatever happened (a new account is signed in; an email that already has one is told by
 * email instead), so nothing is revealed here. Errors show under their field; the button always reads "Create account"
 * and, tapped with something missing, shows what under that field. A Cloudflare Turnstile check (`siteKey`) goes with the form.
 */
export function SignupForm({
  locale,
  next,
  audience,
  siteKey = null,
}: {
  locale: Locale;
  next?: string;
  /** Which choice is on when the page opens (/owner/signup: owner); the person can switch. */
  audience?: Audience;
  /** Turnstile site key (TURNSTILE_SITE_KEY). */
  siteKey?: string | null;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Audience>(audience ?? "tenant");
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
  const captcha = useTurnstile(siteKey, locale, "auth.protectedNoSms");
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const [tried, setTried] = useState(false);
  // What is missing, per field (shown under the field after the first tap on Create account).
  const need: Partial<Record<FieldName | "name" | "business", MessageKey>> = {
    ...(name.trim().length < 2 && { name: "auth.need.name" as const }),
    ...(!email.includes("@") && { email: "auth.need.email" as const }),
    ...(!validMobile(phone) && { phone: "auth.need.phone" as const }),
    ...(!password && { password: "auth.need.password" as const }),
    ...(owner && business.trim().length < 3 && { business: "auth.need.businessName" as const }),
    ...(!terms && { terms: "auth.need.terms" as const }),
  };
  const errorFor = (f: FieldName | "name" | "business") =>
    error?.field === f ? error.message : tried && need[f] ? t(locale, need[f]!) : null;
  const fail = (code: string, retryAfter?: number) =>
    setError({ field: fieldFor(code), message: errorMessage(locale, code, retryAfter) });

  const submit = () =>
    start(async () => {
      setError(null);
      setTried(true);
      if (Object.keys(need).length > 0) return;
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

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div
        role="radiogroup"
        aria-label={tr("signup.iAm")}
        className="grid grid-cols-1 gap-2.5 min-[26rem]:grid-cols-2"
      >
        {CHOICES.map((c) => {
          const on = chosen === c.value;
          return (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={on}
              data-testid={`signup-as-${c.value}`}
              onClick={() => setChosen(c.value)}
              className={`flex min-h-[4.5rem] flex-col items-start gap-0.5 rounded-control border px-3.5 py-3 text-left ${
                on ? "border-2 border-ink bg-surface-subtle" : "border-line bg-surface"
              }`}
            >
              <span className="font-semibold">{tr(c.title)}</span>
              <span className="text-small text-ink-muted">{tr(c.text)}</span>
            </button>
          );
        })}
      </div>
      <NameField locale={locale} value={name} onChange={setName} error={errorFor("name")} />
      <div className="flex flex-col gap-1">
        <EmailField locale={locale} value={email} onChange={setEmail} error={errorFor("email")} />
        <p className="text-small text-ink-subtle">{tr("signup.emailHint")}</p>
      </div>
      <div className="flex flex-col gap-1">
        <MobileField locale={locale} value={phone} onChange={setPhone} error={errorFor("phone")} />
        <p className="text-small text-ink-subtle">{tr("signup.mobileHint")}</p>
      </div>
      <div className="flex flex-col gap-1">
        <PasswordField locale={locale} value={password} onChange={setPassword} isNew />
        <FieldError message={errorFor("password")} />
      </div>
      {owner && (
        <div className="flex flex-col gap-1">
          <p className="text-small text-ink-muted">{tr("signup.businessNameHelp")}</p>
          <Field label={tr("signup.businessName")} error={errorFor("business")}>
            {(id) => (
              <input
                id={id}
                className="field-control"
                autoComplete="organization"
                minLength={3}
                maxLength={80}
                value={business}
                onChange={(e) => setBusiness(e.target.value)}
                required
              />
            )}
          </Field>
        </div>
      )}
      <TermsField
        locale={locale}
        checked={terms}
        onChange={setTerms}
        error={errorFor("terms")}
        notice
      />
      {captcha.widget}
      <button type="submit" className={ui.primary} disabled={pending}>
        {tr("signup.create")}
      </button>
      {captcha.note}
      <ErrorNote message={errorFor("form")} />
    </form>
  );
}

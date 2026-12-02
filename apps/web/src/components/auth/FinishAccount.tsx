"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { finishAccountAction } from "@/app/login/actions";
import {
  EmailField,
  ErrorNote,
  NameField,
  PasswordField,
  TermsField,
  ui,
} from "@/components/auth/fields";

/**
 * "Finish creating your account" after a verified mobile code for a number with no account: a name, and
 * an email with a password (optional for tenants; owners give both, and their email must be verified
 * before a listing goes live).
 */
export function FinishAccount({
  locale,
  token,
  shown,
  audience,
  onDone,
}: {
  locale: Locale;
  token: string;
  /** The number just verified, as the person typed it. */
  shown: string;
  audience: "tenant" | "owner";
  onDone: (next?: string) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const owner = audience === "owner";

  const submit = () =>
    start(async () => {
      setError(null);
      if (!terms) {
        setError(errorMessage(locale, "terms_not_accepted"));
        return;
      }
      const r = await finishAccountAction({
        token,
        name,
        email: email || undefined,
        password: email ? password : undefined,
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
        submit();
      }}
    >
      <h2 className="text-[18px] font-bold">{t(locale, "finish.title")}</h2>
      <p className="text-caption text-ink-600">{t(locale, "finish.verified", { id: shown })}</p>
      <NameField locale={locale} value={name} onChange={setName} />
      <EmailField
        locale={locale}
        value={email}
        onChange={setEmail}
        required={owner}
        label={owner ? "auth.emailLabel" : "signup.emailOptional"}
      />
      {(owner || email) && (
        <PasswordField locale={locale} value={password} onChange={setPassword} isNew />
      )}
      <TermsField locale={locale} checked={terms} onChange={setTerms} />
      <button type="submit" className={ui.primary} disabled={pending || name.trim().length < 2}>
        {t(locale, "finish.submit")}
      </button>
      <ErrorNote message={error} />
    </form>
  );
}

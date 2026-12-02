"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useState, useTransition } from "react";
import { forgotPasswordAction, resetPasswordAction } from "@/app/login/actions";
import { EmailField, ErrorNote, PasswordField, ui } from "@/components/auth/fields";

export function ForgotPasswordForm({ locale }: { locale: Locale }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (sent) {
    return (
      <p role="status" className="text-ink-700">
        {t(locale, "password.linkSent")}
      </p>
    );
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const r = await forgotPasswordAction(email);
          if (r.ok) setSent(true);
          else setError(errorMessage(locale, r.code, r.retryAfter));
        });
      }}
    >
      <p className="text-caption text-ink-600">{t(locale, "password.forgotHelp")}</p>
      <EmailField locale={locale} value={email} onChange={setEmail} />
      <button type="submit" className={ui.primary} disabled={pending}>
        {t(locale, "password.sendLink")}
      </button>
      <ErrorNote message={error} />
    </form>
  );
}

export function ResetPasswordForm({ locale, token }: { locale: Locale; token: string }) {
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(
    token ? null : errorMessage(locale, "link_invalid"),
  );
  const [pending, start] = useTransition();
  if (done) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <p>{t(locale, "password.resetDone")}</p>
        <Link href="/login" className="flex min-h-11 items-center font-semibold">
          {t(locale, "login")}
        </Link>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const r = await resetPasswordAction(token, password);
          if (r.ok) setDone(true);
          else setError(errorMessage(locale, r.code, r.retryAfter));
        });
      }}
    >
      <PasswordField
        locale={locale}
        value={password}
        onChange={setPassword}
        label="password.new"
        isNew
      />
      <button type="submit" className={ui.primary} disabled={pending || !token}>
        {t(locale, "password.reset")}
      </button>
      <ErrorNote message={error} />
    </form>
  );
}

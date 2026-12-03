"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { forgotPasswordAction, resetPasswordAction } from "@/app/login/actions";
import { EmailField, ErrorNote, PasswordField, ui } from "@/components/auth/fields";

export function ForgotPasswordForm({ locale }: { locale: Locale }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (sent) {
    return (
      <p role="status" className="text-ink-muted">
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
      <p className="text-small text-ink-muted">{t(locale, "password.forgotHelp")}</p>
      <EmailField locale={locale} value={email} onChange={setEmail} />
      <button type="submit" className={ui.primary} disabled={pending}>
        {t(locale, "password.sendLink")}
      </button>
      <ErrorNote message={error} />
    </form>
  );
}

/**
 * The reset link's token is read from the address bar once, kept in memory only, and removed from the
 * URL at once (history.replaceState), so it is not left in history, bookmarks, screenshots or a shared
 * link. The page is served with Referrer-Policy: no-referrer (next.config.ts).
 */
export function ResetPasswordForm({ locale }: { locale: Locale }) {
  // null until read from the address bar (after hydration); "" when the URL had none.
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get("token");
    if (fromUrl) {
      url.searchParams.delete("token");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
    // Reading the address bar is syncing from an external system, once; a second run (Strict Mode)
    // finds the URL already cleaned and keeps the token it read first.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken((prev) => prev || fromUrl || "");
  }, []);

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
          const r = await resetPasswordAction(token ?? "", password);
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
      <ErrorNote message={error ?? (token === "" ? errorMessage(locale, "link_invalid") : null)} />
    </form>
  );
}

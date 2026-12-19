"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { passwordLoginAction } from "@/app/login/actions";
import { useTurnstile } from "@/components/Turnstile";

/**
 * Email + password: the admin console's only way in (docs/adr/0036 §3; no mobile login, no codes). Anything wrong is
 * "Email or password is incorrect". Tokens are set as httpOnly cookies by the server action; the password goes
 * straight to the API. TOTP follows for platform and authority roles where it is required.
 */
export function EmailLoginForm({
  locale,
  next,
  forgotHref,
  siteKey,
}: {
  locale: Locale;
  next?: string;
  /** "Forgot password?" on the public site (the reset link comes by email). */
  forgotHref: string;
  /** Turnstile site key (TURNSTILE_SITE_KEY): the bot check on login. */
  siteKey: string | null;
}) {
  const router = useRouter();
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const captcha = useTurnstile(siteKey);

  const input =
    "h-12 w-full rounded-control border border-line-input bg-surface px-3.5 text-body text-ink focus:border-2 focus:border-focus focus:outline-none";
  const primary =
    "h-12 rounded-control bg-ink px-4 text-body font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover";
  const label = "text-label text-ink";
  const emailId = `${id}-email`;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const r = await passwordLoginAction(email, password, captcha.token);
          captcha.reset();
          if (r.ok) {
            router.push(r.next ?? next ?? "/dashboard");
            router.refresh();
          } else setError(errorMessage(locale, r.code, r.retryAfter));
        });
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={emailId} className={label}>
          {tr("admin.login.email")}
        </label>
        <input
          id={emailId}
          className={input}
          type="email"
          inputMode="email"
          autoComplete="username"
          placeholder="name@nivasgo.com"
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={id} className={label}>
            {tr("password")}
          </label>
          <a
            href={forgotHref}
            className="flex min-h-11 items-center text-small font-medium no-underline"
          >
            {tr("password.forgot")}
          </a>
        </div>
        <span className="relative -mt-2.5 block">
          <input
            id={id}
            className={`${input} pr-20`}
            type={shown ? "text" : "password"}
            autoComplete="current-password"
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button
            type="button"
            className="absolute right-1 top-1 h-11 px-3.5 text-small font-semibold text-ink"
            aria-pressed={shown}
            onClick={() => setShown(!shown)}
          >
            {tr(shown ? "password.hide" : "password.show")}
          </button>
        </span>
      </div>
      {captcha.widget}
      <button
        type="submit"
        className={primary}
        disabled={pending || !email.includes("@") || !password}
      >
        {!email.includes("@")
          ? tr("auth.need.email")
          : !password
            ? tr("auth.need.password")
            : tr("login")}
      </button>
      {error && (
        <p role="alert" className="rounded-control bg-danger-bg px-3 py-2 text-small text-danger">
          {error}
        </p>
      )}
    </form>
  );
}

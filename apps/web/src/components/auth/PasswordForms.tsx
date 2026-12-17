"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  forgotByMobileAction,
  forgotPasswordAction,
  resetByCodeAction,
  resetPasswordAction,
} from "@/app/login/actions";
import {
  ChannelChoice,
  CodeField,
  EmailField,
  ErrorNote,
  FieldError,
  MobileField,
  PasswordField,
  ResendCode,
  fieldFor,
  ui,
  validMobile,
  type FieldName,
} from "@/components/auth/fields";

/**
 * "Forgot password?": Email (a link), or, only while mobile login is on (docs/adr/0036 §2), Mobile (a reset code to
 * the mobile, then a new password, and you're logged in). The same answer whether or not there's an account.
 */
export function ForgotPasswordForm({
  locale,
  via = "email",
  mobileLogin = false,
}: {
  locale: Locale;
  via?: "phone" | "email";
  mobileLogin?: boolean;
}) {
  const router = useRouter();
  const [channel, setChannel] = useState<"phone" | "email">(mobileLogin ? via : "email");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [error, setError] = useState<{ field: FieldName; message: string } | null>(null);
  const [pending, start] = useTransition();
  const errorFor = (f: FieldName) => (error?.field === f ? error.message : null);
  const fail = (code: string, retryAfter?: number) =>
    setError({ field: fieldFor(code), message: errorMessage(locale, code, retryAfter) });

  const sendCode = () =>
    start(async () => {
      setError(null);
      const r = await forgotByMobileAction(phone, locale);
      if (r.ok) {
        setSent(true);
        setSentAt(Date.now());
      } else fail(r.code, r.retryAfter);
    });

  if (sent && channel === "email") {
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
        if (channel === "phone" && !sent) return sendCode();
        start(async () => {
          setError(null);
          if (channel === "email") {
            const r = await forgotPasswordAction(email);
            if (r.ok) setSent(true);
            else fail(r.code, r.retryAfter);
            return;
          }
          const r = await resetByCodeAction({ phone, code, password });
          if (!r.ok) return fail(r.code, r.retryAfter);
          router.push("next" in r && r.next ? r.next : "/");
          router.refresh();
        });
      }}
    >
      {!sent && mobileLogin && (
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
          <p className="text-small text-ink-muted">{t(locale, "password.forgotHelp")}</p>
          <EmailField locale={locale} value={email} onChange={setEmail} error={errorFor("email")} />
          <button type="submit" className={ui.primary} disabled={pending}>
            {t(locale, "password.sendLink")}
          </button>
        </>
      ) : !sent ? (
        <>
          <p className="text-small text-ink-muted">{t(locale, "password.forgotMobileHelp")}</p>
          <MobileField
            locale={locale}
            value={phone}
            onChange={setPhone}
            error={errorFor("phone")}
          />
          <button type="submit" className={ui.primary} disabled={pending || !validMobile(phone)}>
            {validMobile(phone) ? t(locale, "login.sendOtp") : t(locale, "auth.need.phone")}
          </button>
        </>
      ) : (
        <>
          <p role="status" className="text-small text-ink-muted">
            {t(locale, "password.resetCodeHelp", { phone: `+91 ${phone}` })}
          </p>
          <CodeField locale={locale} value={code} onChange={setCode} error={errorFor("code")} />
          <div className="flex flex-col gap-1">
            <PasswordField
              locale={locale}
              value={password}
              onChange={setPassword}
              label="password.new"
              isNew
            />
            <FieldError message={errorFor("password")} />
          </div>
          <button
            type="submit"
            className={ui.primary}
            disabled={pending || code.length !== 6 || !password}
          >
            {code.length !== 6
              ? t(locale, "auth.need.code")
              : !password
                ? t(locale, "auth.need.password")
                : t(locale, "password.reset")}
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
              {t(locale, "login.changeNumber")}
            </button>
            <ResendCode locale={locale} sentAt={sentAt} onResend={sendCode} disabled={pending} />
          </div>
        </>
      )}
      <ErrorNote message={errorFor("form")} />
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

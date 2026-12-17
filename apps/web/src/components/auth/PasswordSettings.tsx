"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { sendReauthCodeAction, setPasswordAction } from "@/app/account/actions";
import { useReauth } from "@/components/auth/ConfirmItsYou";
import { CodeField, ErrorNote, PasswordField, ui } from "@/components/auth/fields";

/**
 * "Set password" or "Change password". A change takes the current password or a code to my own mobile in
 * the same form; setting the first one asks "Confirm it's you" if this login is more than 10 minutes old.
 * Every other session ends; the person is told by email or push (SMS only without either).
 */
export function PasswordSettings({
  locale,
  phone,
  hasPassword,
  mobileLogin = false,
}: {
  locale: Locale;
  phone: string;
  hasPassword: boolean;
  /** MOBILE_LOGIN_ENABLED: a code to the mobile may stand in for the current password. */
  mobileLogin?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [useCode, setUseCode] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const reauth = useReauth({ locale, phone, hasPassword, mobileLogin });
  const title = hasPassword ? "password.change" : "password.set";

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await reauth.run(() =>
        setPasswordAction({
          password,
          currentPassword: hasPassword && !useCode ? current : undefined,
          phoneCode: hasPassword && useCode ? code : undefined,
        }),
      );
      if (!r) return;
      if (!r.ok) return setError(errorMessage(locale, r.code));
      setOpen(false);
      setDone(true);
      router.refresh();
    });

  const sendCode = () =>
    start(async () => {
      setError(null);
      const r = await sendReauthCodeAction();
      if (r.ok) setCodeSent(true);
      else setError(errorMessage(locale, r.code));
    });

  return (
    <section
      id="password"
      className="flex scroll-mt-24 flex-col gap-3 rounded-card border border-line bg-surface p-5"
    >
      <h2 className="type-h3">{t(locale, "password")}</h2>
      <p className="text-small text-ink-muted">
        {t(locale, hasPassword ? "password.changeHelp" : "password.setHelp")}
      </p>
      {done && (
        <p role="status" className="rounded-card bg-surface-subtle p-3 text-ink-hover">
          {t(locale, "password.saved")}
        </p>
      )}
      {!open ? (
        <button
          type="button"
          className={`${ui.secondary} self-start sm:w-auto`}
          onClick={() => setOpen(true)}
        >
          {t(locale, title)}
        </button>
      ) : (
        <form
          className="flex flex-col gap-3 rounded-card bg-surface-subtle p-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {hasPassword && !useCode && (
            <PasswordField
              locale={locale}
              value={current}
              onChange={setCurrent}
              label="password.current"
            />
          )}
          {hasPassword && useCode && (
            <>
              {codeSent ? (
                <>
                  <p role="status" className="text-small text-ink-muted">
                    {t(locale, "login.codeSent", { phone })}
                  </p>
                  <CodeField locale={locale} value={code} onChange={setCode} />
                </>
              ) : (
                <button
                  type="button"
                  className={`${ui.secondary} self-start sm:w-auto`}
                  onClick={sendCode}
                >
                  {t(locale, "login.sendOtp")}
                </button>
              )}
            </>
          )}
          {hasPassword && mobileLogin && (
            <button
              type="button"
              className={`${ui.link} self-start`}
              onClick={() => {
                setUseCode(!useCode);
                setError(null);
              }}
            >
              {t(locale, useCode ? "password.useCurrent" : "password.useCode")}
            </button>
          )}
          <PasswordField
            locale={locale}
            value={password}
            onChange={setPassword}
            label="password.new"
            isNew
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={`${ui.primary} sm:w-auto`}
              disabled={pending || !password}
            >
              {t(locale, title)}
            </button>
            <button
              type="button"
              className={`${ui.secondary} sm:w-auto`}
              onClick={() => setOpen(false)}
            >
              {t(locale, "account.cancel")}
            </button>
          </div>
          <ErrorNote message={error} />
        </form>
      )}
      {reauth.dialog}
    </section>
  );
}

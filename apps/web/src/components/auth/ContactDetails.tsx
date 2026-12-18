"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  editContactPhoneAction,
  sendContactCodeAction,
  verifyContactAction,
} from "@/app/account/actions";
import { useReauth } from "@/components/auth/ConfirmItsYou";
import {
  CodeField,
  EmailField,
  ErrorNote,
  MobileField,
  PasswordField,
  ui,
} from "@/components/auth/fields";

/**
 * My mobile and email. Changing either sends a code to the new one; the old one is told, other devices
 * are logged out and the change is logged. An email waiting for verification can be verified with a new
 * code here. Changes that need it ask "Confirm it's you" first (the API says when).
 */
export function ContactDetails({
  locale,
  phone,
  phoneVerified = true,
  email,
  emailVerified,
  hasPassword,
  mobileLogin = false,
}: {
  locale: Locale;
  phone: string;
  /** False: a contact number typed in while mobile login is off (not used to log in). */
  phoneVerified?: boolean;
  email: string | null;
  emailVerified: boolean;
  hasPassword: boolean;
  /** MOBILE_LOGIN_ENABLED: a new mobile gets a code. Off: the mobile is a contact number, saved without one. */
  mobileLogin?: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<"phone" | "email" | null>(null);
  const [value, setValue] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"contact" | "mobile" | false>(false);
  const [pending, start] = useTransition();
  const reauth = useReauth({ locale, phone, hasPassword, mobileLogin });

  const open = (kind: "phone" | "email", initial = "") => {
    setEditing(kind);
    setValue(initial);
    setCode("");
    setPassword("");
    setSent(false);
    setError(null);
    setDone(false);
  };
  const target = editing === "phone" ? { phone: value } : { email: value };

  const submit = () =>
    start(async () => {
      setError(null);
      if (sent && editing === "email") {
        // An email is verified by the link it gets (no code): close the form; the page shows it unverified.
        setEditing(null);
        router.refresh();
        return;
      }
      if (editing === "phone" && !mobileLogin) {
        // No SMS while mobile login is off: the number is a contact detail, saved as it is (not verified).
        const r = await reauth.run(() => editContactPhoneAction(value));
        if (!r) return;
        if (!r.ok) return setError(errorMessage(locale, r.code));
        setEditing(null);
        setDone("mobile");
        router.refresh();
        return;
      }
      if (!sent) {
        const r = await reauth.run(() => sendContactCodeAction(target, password || undefined));
        if (!r) return;
        if (r.ok) setSent(true);
        else setError(errorMessage(locale, r.code));
        return;
      }
      const r = await reauth.run(() => verifyContactAction(target, code));
      if (!r) return;
      if (!r.ok) return setError(errorMessage(locale, r.code));
      setEditing(null);
      setDone("contact");
      router.refresh();
    });

  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
      <h2 className="type-h3">{t(locale, "account.contact")}</h2>
      <p className="text-small text-ink-muted">
        {t(locale, mobileLogin ? "account.contactHelp" : "account.contactHelp.email")}
      </p>
      <dl className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <dt className="text-small text-ink-muted">{t(locale, "auth.mobile")}</dt>
            <dd className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{phone}</span>
              {!phoneVerified && (
                <span className="rounded-chip bg-warn-bg px-2 text-small text-warn-text">
                  {t(locale, "account.emailUnverified")}
                </span>
              )}
            </dd>
          </div>
          <button
            type="button"
            className={`${ui.secondary} sm:w-auto`}
            onClick={() => open("phone")}
          >
            {t(locale, "account.change")}
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <dt className="text-small text-ink-muted">{t(locale, "auth.email")}</dt>
            <dd className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="break-all">{email ?? "—"}</span>
              {email && (
                <span
                  className={`rounded-chip px-2 text-small ${emailVerified ? "bg-surface-subtle text-ink-hover" : "bg-warn-bg text-warn-text"}`}
                >
                  {t(locale, emailVerified ? "account.emailVerified" : "account.emailUnverified")}
                </span>
              )}
            </dd>
          </div>
          <div className="flex flex-wrap gap-2">
            {email && !emailVerified && (
              <button
                type="button"
                className={`${ui.secondary} sm:w-auto`}
                onClick={() => open("email", email)}
              >
                {t(locale, "login.verify")}
              </button>
            )}
            <button
              type="button"
              className={`${ui.secondary} sm:w-auto`}
              onClick={() => open("email")}
            >
              {t(locale, email ? "account.change" : "account.addEmail")}
            </button>
          </div>
        </div>
      </dl>
      {done && (
        <p role="status" className="rounded-card bg-surface-subtle p-3 text-ink-hover">
          {t(locale, done === "mobile" ? "account.mobileSaved" : "account.contactSaved")}
        </p>
      )}
      {editing && (
        <form
          className="flex flex-col gap-3 rounded-card bg-surface-subtle p-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {editing === "phone" ? (
            <MobileField
              locale={locale}
              value={value}
              onChange={setValue}
              label="account.newMobile"
              disabled={sent}
            />
          ) : (
            <EmailField
              locale={locale}
              value={value}
              onChange={setValue}
              label="account.newEmail"
              disabled={sent}
            />
          )}
          {editing === "email" && !hasPassword && !sent && (
            <PasswordField
              locale={locale}
              value={password}
              onChange={setPassword}
              label="password.set"
              isNew
            />
          )}
          {sent && editing === "email" && (
            <p role="status" className="text-ink-hover">
              {t(locale, "account.emailLinkSent", { email: value })}
            </p>
          )}
          {sent && editing === "phone" && (
            <>
              <p role="status" className="text-small text-ink-muted">
                {t(locale, "login.codeSent", { phone: `+91 ${value}` })}
              </p>
              <CodeField locale={locale} value={code} onChange={setCode} />
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={`${ui.primary} sm:w-auto`}
              disabled={pending || !value || (sent && editing === "phone" && code.length !== 6)}
            >
              {t(
                locale,
                !sent
                  ? editing === "email"
                    ? "account.sendLink"
                    : mobileLogin
                      ? "login.sendOtp"
                      : "account.saveMobile"
                  : editing === "email"
                    ? "account.done"
                    : "login.verify",
              )}
            </button>
            {!(sent && editing === "email") && (
              <button
                type="button"
                className={`${ui.secondary} sm:w-auto`}
                onClick={() => setEditing(null)}
              >
                {t(locale, "account.cancel")}
              </button>
            )}
          </div>
          <ErrorNote message={error} />
        </form>
      )}
      {reauth.dialog}
    </section>
  );
}

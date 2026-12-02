"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { sendContactCodeAction, verifyContactAction } from "@/app/account/actions";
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
  email,
  emailVerified,
  hasPassword,
}: {
  locale: Locale;
  phone: string;
  email: string | null;
  emailVerified: boolean;
  hasPassword: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<"phone" | "email" | null>(null);
  const [value, setValue] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const reauth = useReauth({ locale, phone, hasPassword });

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
      setDone(true);
      router.refresh();
    });

  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-ground p-5">
      <h2 className="text-[18px] font-bold">{t(locale, "account.contact")}</h2>
      <p className="text-caption text-ink-600">{t(locale, "account.contactHelp")}</p>
      <dl className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <dt className="text-caption text-ink-600">{t(locale, "auth.mobile")}</dt>
            <dd>{phone}</dd>
          </div>
          <button type="button" className={ui.secondary} onClick={() => open("phone")}>
            {t(locale, "account.change")}
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <dt className="text-caption text-ink-600">{t(locale, "auth.email")}</dt>
            <dd>
              {email ?? "—"}
              {email && (
                <span
                  className={`ml-2 rounded-chip px-2 text-caption ${emailVerified ? "bg-teal-50 text-teal-800" : "bg-warn-bg text-warn-text"}`}
                >
                  {t(locale, emailVerified ? "account.emailVerified" : "account.emailUnverified")}
                </span>
              )}
            </dd>
          </div>
          <div className="flex flex-wrap gap-2">
            {email && !emailVerified && (
              <button type="button" className={ui.secondary} onClick={() => open("email", email)}>
                {t(locale, "login.verify")}
              </button>
            )}
            <button type="button" className={ui.secondary} onClick={() => open("email")}>
              {t(locale, email ? "account.change" : "account.addEmail")}
            </button>
          </div>
        </div>
      </dl>
      {done && (
        <p role="status" className="rounded-card-sm bg-teal-50 p-3 text-teal-800">
          {t(locale, "account.contactSaved")}
        </p>
      )}
      {editing && (
        <form
          className="flex flex-col gap-3 rounded-card-sm bg-ground-muted p-4"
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
          {sent && (
            <>
              <p role="status" className="text-caption text-ink-600">
                {t(locale, "login.codeSent", {
                  phone: editing === "phone" ? `+91 ${value}` : value,
                })}
              </p>
              <CodeField locale={locale} value={code} onChange={setCode} />
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={ui.primary}
              disabled={pending || !value || (sent && code.length !== 6)}
            >
              {t(locale, sent ? "login.verify" : "login.sendOtp")}
            </button>
            <button type="button" className={ui.secondary} onClick={() => setEditing(null)}>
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

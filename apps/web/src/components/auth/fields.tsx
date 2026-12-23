"use client";

import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useEffect, useId, useState } from "react";

/** Shared pieces of the log in, sign up, finish and guest forms (tokens only, 44px+ targets). */
export const ui = {
  input:
    "h-12 w-full rounded-control border border-line-input bg-surface px-3.5 text-body text-ink placeholder:text-ink-subtle disabled:bg-surface-subtle",
  label: "flex flex-col gap-1.5 text-label text-ink",
  primary:
    "h-12 w-full rounded-chip bg-ink px-5 text-body font-semibold text-surface hover:bg-ink-hover disabled:bg-surface-subtle disabled:text-ink-muted",
  secondary:
    "h-12 w-full rounded-chip border border-line-input bg-surface px-5 text-body font-semibold text-ink disabled:opacity-60",
  link: "min-h-11 font-medium text-ink underline-offset-4 hover:underline",
};

/** Which field an API error belongs under (inline errors); "form" = under the button. */
export type FieldName = "phone" | "code" | "email" | "password" | "terms" | "name" | "form";
export function fieldFor(code: string): FieldName {
  if (code.startsWith("otp_")) return "code";
  if (code === "phone_in_use") return "phone";
  if (code === "email_in_use") return "email";
  if (code === "terms_not_accepted") return "terms";
  if (code.startsWith("password_") || code === "login_failed") return "password";
  return "form";
}

/** An error under its field: danger red with an icon, announced to screen readers. */
export function FieldError({ id, message }: { id?: string; message?: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-small text-danger">
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="mt-0.5 flex-none"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5h.01" />
      </svg>
      <span>{message}</span>
    </p>
  );
}

export function MobileField({
  locale,
  value,
  onChange,
  label = "login.phone",
  disabled,
  error,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  disabled?: boolean;
  error?: string | null;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label text-ink">
        {t(locale, label)}
      </label>
      <span
        className={`flex h-12 items-stretch overflow-hidden rounded-control border bg-surface focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus ${
          error ? "border-danger" : "border-line-input"
        } ${disabled ? "bg-surface-subtle" : ""}`}
      >
        <span className="flex items-center border-r border-line px-3.5 text-body font-medium text-ink">
          +91
        </span>
        <input
          id={id}
          className="min-w-0 flex-1 bg-transparent px-3.5 text-body text-ink outline-none placeholder:text-ink-subtle"
          inputMode="tel"
          autoComplete="tel-national"
          maxLength={14}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="90004 43210"
          disabled={disabled}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-e` : undefined}
          required
        />
      </span>
      <FieldError id={`${id}-e`} message={error} />
    </div>
  );
}

/** A 10-digit Indian mobile number (spaces and a leading +91 / 0 allowed). */
export function validMobile(v: string): boolean {
  return /^[6-9]\d{9}$/.test(v.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""));
}

export function EmailField({
  locale,
  value,
  onChange,
  label = "auth.emailLabel",
  required = true,
  disabled,
  error,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  required?: boolean;
  disabled?: boolean;
  error?: string | null;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label text-ink">
        {t(locale, label)}
      </label>
      <input
        id={id}
        className={`${ui.input} ${error ? "border-danger" : ""}`}
        type="email"
        inputMode="email"
        autoComplete="email"
        maxLength={254}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        required={required}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-e` : undefined}
      />
      <FieldError id={`${id}-e`} message={error} />
    </div>
  );
}

export function NameField({
  locale,
  value,
  onChange,
  error,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className={ui.label}>
        {t(locale, "signup.name")}
        <input
          className={ui.input}
          autoComplete="name"
          minLength={2}
          maxLength={80}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
        />
      </label>
      <FieldError message={error} />
    </div>
  );
}

/**
 * Once the sixth digit is in, send the form the code belongs to (typed, pasted or autofilled), as long as
 * the rest of the form is filled in. A form that isn't ready waits for its button.
 */
export function submitWhenComplete(input: HTMLInputElement, digits: string): void {
  if (digits.length !== 6) return;
  // After React has rendered the new value (and enabled the button).
  window.setTimeout(() => {
    const form = input.form;
    if (form && form.checkValidity()) form.requestSubmit();
  }, 0);
}

/**
 * The 6-digit code as six boxes. One real input sits over the boxes, so the label, paste (all six digits
 * at once), SMS autofill (one-time-code) and screen readers work as for any input. Six digits send the form.
 */
export function CodeField({
  locale,
  value,
  onChange,
  error,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
}) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label text-ink">
        {t(locale, "login.code")}
      </label>
      <div className="relative">
        <div aria-hidden className="grid grid-cols-6 gap-2">
          {Array.from({ length: 6 }, (_, i) => {
            const active = focused && i === Math.min(value.length, 5);
            return (
              <span
                key={i}
                className={`flex h-14 items-center justify-center rounded-control border bg-surface type-h3 tabular-nums ${
                  error
                    ? "border-danger"
                    : active
                      ? "border-ink outline-2 outline-offset-2 outline-focus"
                      : "border-line-input"
                }`}
              >
                {value[i] ?? ""}
              </span>
            );
          })}
        </div>
        <input
          id={id}
          className="absolute inset-0 h-full w-full cursor-text bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          value={value}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
            onChange(digits);
            if (digits !== value) submitWhenComplete(e.currentTarget, digits);
          }}
          onPaste={(e) => {
            const digits = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
            if (digits) {
              e.preventDefault();
              onChange(digits);
              submitWhenComplete(e.currentTarget, digits);
            }
          }}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-e` : undefined}
          required
        />
      </div>
      <FieldError id={`${id}-e`} message={error} />
    </div>
  );
}

/** "Send a new code in 27s", then a button. Starts again each time `sentAt` changes. */
export function ResendCode({
  locale,
  sentAt,
  onResend,
  disabled,
}: {
  locale: Locale;
  sentAt: number;
  onResend: () => void;
  disabled?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [sentAt]);
  const left = Math.max(0, 30 - Math.floor((now - sentAt) / 1000));
  if (left > 0) {
    return (
      <span className="flex min-h-11 items-center text-small text-ink-muted" aria-live="off">
        {t(locale, "login.resendIn", { seconds: left })}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`${ui.link} text-small`}
      onClick={onResend}
      disabled={disabled}
    >
      {t(locale, "login.resend")}
    </button>
  );
}

/** One consent line: "I agree to the Terms and Privacy Policy", both words linked in the sentence. */
export function TermsField({
  locale,
  checked,
  onChange,
  error,
  notice = false,
}: {
  locale: Locale;
  checked: boolean;
  onChange: (v: boolean) => void;
  error?: string | null;
  /** The sign-up wording: "Terms" and "Privacy notice", and NivasGo keeping the details as described. */
  notice?: boolean;
}) {
  const text = t(locale, notice ? "signup.terms" : "login.acceptTerms");
  const links: [string, string][] = [
    [t(locale, "auth.termsLink"), "/legal/terms"],
    [t(locale, notice ? "signup.privacyWord" : "auth.privacyLink"), "/legal/privacy"],
  ];
  // Link the words where the sentence contains them; otherwise add the links after it.
  const parts: (string | [string, string])[] = [text];
  const missing: [string, string][] = [];
  for (const [word, href] of links) {
    const i = parts.findIndex((p) => typeof p === "string" && p.includes(word));
    if (i < 0) {
      missing.push([word, href]);
      continue;
    }
    const [before, ...rest] = (parts[i] as string).split(word);
    parts.splice(i, 1, before ?? "", [word, href], rest.join(word));
  }
  const link = (word: string, href: string) => (
    <a
      key={href}
      href={href}
      target="_blank"
      rel="noopener"
      className="font-semibold text-ink underline underline-offset-2"
    >
      {word}
    </a>
  );
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-11 items-start gap-3 text-ink">
        <input
          type="checkbox"
          className="mt-0.5 size-6 flex-none accent-ink"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={!!error}
        />
        <span>
          {parts.map((p) => (typeof p === "string" ? p : link(p[0], p[1])))}
          {missing.length > 0 && <> ({missing.map(([w, h]) => link(w, h))})</>}
        </span>
      </label>
      <FieldError message={error} />
    </div>
  );
}

/** An error that belongs to no single field, under the button. */
export function ErrorNote({ message }: { message: string | null }) {
  return <FieldError message={message} />;
}

/** "Mobile | Email" tabs. */
export function ChannelChoice({
  locale,
  value,
  onChange,
}: {
  locale: Locale;
  value: "phone" | "email";
  onChange: (v: "phone" | "email") => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={t(locale, "auth.via")}
      className="grid grid-cols-2 gap-1 rounded-chip bg-surface-subtle p-1"
    >
      {(["phone", "email"] as const).map((c) => (
        <button
          key={c}
          type="button"
          role="tab"
          aria-selected={value === c}
          onClick={() => onChange(c)}
          className={`h-11 rounded-chip font-medium ${
            value === c ? "bg-ink font-semibold text-surface" : "text-ink-muted hover:text-ink"
          }`}
        >
          {t(locale, c === "phone" ? "auth.mobile" : "auth.email")}
        </button>
      ))}
    </div>
  );
}

/** "+91 XXXXX X1234": enough to recognise the number, without showing it in full. */
export function maskedPhone(last4: string): string {
  // Non-breaking spaces: the number never breaks across two lines.
  return ["+91", "XXXXX", `X${last4}`].join(String.fromCharCode(0xa0));
}

/** A hint, never a blocking meter: the server applies the real rules (length, common, personal). */
function strengthHint(password: string): MessageKey | null {
  if (!password) return null;
  if (password.length < 8) return "password.hintShort";
  if (password.length < 12) return "password.hintLonger";
  return "password.hintGood";
}

export function PasswordField({
  locale,
  value,
  onChange,
  label = "password",
  isNew = false,
  required = true,
  help,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  /** A new password: show the strength hint, and let the browser suggest one. */
  isNew?: boolean;
  /** Tenants may skip a password at sign-up. */
  required?: boolean;
  /** Shown under the label, before the rules. */
  help?: MessageKey;
}) {
  const [shown, setShown] = useState(false);
  const id = useId();
  const hint = isNew ? strengthHint(value) : null;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label text-ink">
        {t(locale, label)}
      </label>
      {help && <p className="text-small text-ink-muted">{t(locale, help)}</p>}
      <span className="relative block">
        <input
          id={id}
          className={`${ui.input} min-w-0 flex-1 pr-20`}
          type={shown ? "text" : "password"}
          autoComplete={isNew ? "new-password" : "current-password"}
          maxLength={128}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required={required}
        />
        <button
          type="button"
          className="absolute right-1 top-1 h-11 px-3.5 text-small font-semibold text-ink"
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
        >
          {t(locale, shown ? "password.hide" : "password.show")}
        </button>
      </span>
      {isNew && (
        <p className="text-small text-ink-muted" aria-live="polite">
          {t(locale, hint ?? "password.rules")}
        </p>
      )}
    </div>
  );
}

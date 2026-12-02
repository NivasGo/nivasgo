"use client";

import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useId, useState } from "react";

/** Shared pieces of the log in, sign up, finish and guest forms (tokens only, 44px targets). */
export const ui = {
  input: "h-11 rounded-control border border-line-input bg-ground px-3 text-[15px] text-ink-900",
  label: "flex flex-col gap-1 text-caption font-medium text-ink-600",
  primary:
    "h-11 rounded-control bg-teal-700 px-4 text-[15px] font-semibold text-ground disabled:opacity-60",
  secondary:
    "h-11 rounded-control border border-line-input bg-ground px-4 text-[15px] font-semibold text-ink-900 disabled:opacity-60",
  link: "min-h-11 text-teal-700",
};

export function MobileField({
  locale,
  value,
  onChange,
  label = "login.phone",
  disabled,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  disabled?: boolean;
}) {
  return (
    <label className={ui.label}>
      {t(locale, label)}
      <span className="flex items-center gap-2">
        <span className="text-body text-ink-900">+91</span>
        <input
          className={`${ui.input} min-w-0 flex-1`}
          inputMode="tel"
          autoComplete="tel-national"
          maxLength={14}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="98765 43210"
          disabled={disabled}
          required
        />
      </span>
    </label>
  );
}

export function EmailField({
  locale,
  value,
  onChange,
  label = "auth.emailLabel",
  required = true,
  disabled,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  required?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className={ui.label}>
      {t(locale, label)}
      <input
        className={ui.input}
        type="email"
        inputMode="email"
        autoComplete="email"
        maxLength={254}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        required={required}
      />
    </label>
  );
}

export function NameField({
  locale,
  value,
  onChange,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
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
  );
}

export function CodeField({
  locale,
  value,
  onChange,
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className={ui.label}>
      {t(locale, "login.code")}
      <input
        className={`${ui.input} tracking-[0.3em]`}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
        required
      />
    </label>
  );
}

export function TermsField({
  locale,
  checked,
  onChange,
}: {
  locale: Locale;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-start gap-2 text-caption text-ink-900">
      <input
        type="checkbox"
        className="mt-0.5 size-5 accent-teal-700"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {t(locale, "login.acceptTerms")}{" "}
        <span className="whitespace-nowrap">
          (
          <a href="/legal/terms" target="_blank" rel="noopener" className="text-teal-700 underline">
            {t(locale, "legal.nav.terms")}
          </a>
          {" · "}
          <a
            href="/legal/privacy"
            target="_blank"
            rel="noopener"
            className="text-teal-700 underline"
          >
            {t(locale, "legal.nav.privacy")}
          </a>
          )
        </span>
      </span>
    </label>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-control bg-warn-bg px-3 py-2 text-caption text-warn-text">
      {message}
    </p>
  );
}

/** "Mobile | Email" choice. */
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
      role="group"
      aria-label={t(locale, "auth.via")}
      className="grid grid-cols-2 gap-1 rounded-card-sm bg-ground-muted p-1"
    >
      {(["phone", "email"] as const).map((c) => (
        <button
          key={c}
          type="button"
          aria-pressed={value === c}
          onClick={() => onChange(c)}
          className={`h-11 rounded-control ${value === c ? "bg-ground font-bold shadow-sm" : "text-ink-700"}`}
        >
          {t(locale, c === "phone" ? "auth.mobile" : "auth.email")}
        </button>
      ))}
    </div>
  );
}

/** "+91 XXXXX X1234": enough to recognise the number, without showing it in full. */
export function maskedPhone(last4: string): string {
  return `+91 XXXXX X${last4}`;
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
}: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  label?: MessageKey;
  /** A new password: show the strength hint, and let the browser suggest one. */
  isNew?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const id = useId();
  const hint = isNew ? strengthHint(value) : null;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-caption font-medium text-ink-600">
        {t(locale, label)}
      </label>
      <span className="flex items-center gap-2">
        <input
          id={id}
          className={`${ui.input} min-w-0 flex-1`}
          type={shown ? "text" : "password"}
          autoComplete={isNew ? "new-password" : "current-password"}
          maxLength={128}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
        />
        <button
          type="button"
          className="min-h-11 px-2 text-caption text-teal-700"
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
        >
          {t(locale, shown ? "password.hide" : "password.show")}
        </button>
      </span>
      {isNew && (
        <p className="text-caption text-ink-600" aria-live="polite">
          {t(locale, hint ?? "password.rules")}
        </p>
      )}
    </div>
  );
}

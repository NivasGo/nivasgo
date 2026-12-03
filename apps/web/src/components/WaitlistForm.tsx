"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useId, useState, useTransition } from "react";
import { joinWaitlist } from "@/app/contact/actions";

/** "Tell me when it's ready" on /app: a mobile number or an email, stored once. */
export function WaitlistForm({ locale }: { locale: Locale }) {
  const id = useId();
  const [value, setValue] = useState("");
  const [state, setState] = useState<{ ok: boolean; code?: string } | null>(null);
  const [pending, start] = useTransition();
  if (state?.ok)
    return (
      <p role="status" className="font-semibold text-available">
        {t(locale, "app.notify.done")}
      </p>
    );
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setState(await joinWaitlist(value, locale)));
      }}
    >
      <label htmlFor={`${id}-c`} className="font-semibold">
        {t(locale, "contact.contact")}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={`${id}-c`}
          required
          maxLength={254}
          inputMode="email"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="min-h-12 min-w-0 flex-1 rounded-control border border-line-input bg-surface px-3.5 text-body focus:border-ink focus:outline-none"
        />
        <button
          type="submit"
          disabled={pending}
          className="flex h-12 items-center rounded-chip bg-ink px-6 font-semibold text-surface hover:bg-ink-hover disabled:opacity-60"
        >
          {t(locale, "app.notify.cta")}
        </button>
      </div>
      {state && !state.ok && (
        <p role="alert" className="text-small text-danger">
          {state.code === "contact_required"
            ? t(locale, "contact.contactInvalid")
            : errorMessage(locale, state.code ?? "generic")}
        </p>
      )}
      <p className="text-small text-ink-muted">{t(locale, "contact.privacy")}</p>
    </form>
  );
}

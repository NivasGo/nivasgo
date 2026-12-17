"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { resendVerifyLinkAction } from "@/app/login/actions";

/** "Resend link": a new verify link to the signed-in account's email (3 per 15 minutes). */
export function ResendLink({ locale }: { locale: Locale }) {
  const [state, setState] = useState<"idle" | "sent" | string>("idle");
  const [pending, start] = useTransition();
  if (state === "sent") {
    return (
      <p role="status" className="flex min-h-11 items-center font-semibold">
        {t(locale, "verify.resent")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        className="min-h-11 self-start font-semibold text-ink underline underline-offset-4 disabled:opacity-60"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await resendVerifyLinkAction();
            setState(r.ok ? "sent" : errorMessage(locale, r.code, r.retryAfter));
          })
        }
      >
        {t(locale, "verify.resend")}
      </button>
      {state !== "idle" && <p className="text-small text-danger">{state}</p>}
    </div>
  );
}

/**
 * "Verify your email" (docs/adr/0036 §5): shown to a signed-in account whose email isn't verified yet, with the
 * reason (no Schedule visit / Request to book; an owner's listing can't go live) and "Resend link". "bar": one slim
 * line for the owner console.
 */
export function VerifyEmailBanner({
  locale,
  email,
  owner = false,
  className = "",
}: {
  locale: Locale;
  email: string;
  owner?: boolean;
  className?: string;
}) {
  return (
    <aside
      aria-labelledby="verify-email-title"
      data-testid="verify-email-banner"
      className={`flex flex-col gap-1 rounded-card border border-line bg-surface-subtle p-4 ${className}`}
    >
      <h2 id="verify-email-title" className="font-body text-lead font-semibold">
        {t(locale, "verify.title")}
      </h2>
      <p className="break-words text-small text-ink-muted">
        {t(locale, owner ? "verify.textOwner" : "verify.text", { email })}
      </p>
      <ResendLink locale={locale} />
    </aside>
  );
}
